import { dictate, cancelDictation } from "./dictation";
import dns from "node:dns";
try {
  dns.setDefaultResultOrder?.("ipv4first");
} catch {
  // Ignore environments without setDefaultResultOrder
}
import {
  app,
  BrowserWindow,
  ipcMain,
  desktopCapturer,
  session,
  safeStorage,
  dialog,
  globalShortcut,
  clipboard,
  screen,
  nativeTheme,
  net,
  Tray,
  Menu,
  nativeImage,
  shell,
} from "electron";
import { join, basename } from "node:path";
import { readFileSync, statSync } from "node:fs";
import { config as loadEnv } from "dotenv";
import { z } from "zod";
import { LocalStore } from "./storage";
import { Controller } from "./controller";
import { applyAppearance } from "./appearance";
import {
  checkForUpdatesNow,
  getUpdateStatus,
  installUpdateNow,
  startAutoUpdate,
} from "./updater";
import { readResume } from "../services/interview/resume-file";
import { allowCapturePermission } from "./capture-permissions";
import { getPrimaryDisplaySource } from "./display-source";
import {
  GatewaySessionManager,
  type SessionVault,
  type StoredGatewaySession,
} from "./gateway-session";
import { toGeminiError } from "../services/gateway/gateway-client";
import { type AppState, type Command, type Result } from "../shared/contracts";

loadEnv({ quiet: true });
const dev = process.argv.includes("--dev") && !app.isPackaged;

if (process.platform === "win32") {
  // Disable WGC (Windows Graphics Capture) for WebRTC screen capture.
  // WGC crashes with "The target source has been closed" / "GetFrame failed"
  // on multi-monitor setups, breaking system loopback audio capture.
  // Disabling WGC allows Chromium to use stable DXGI Desktop Duplication / GDI capture.
  app.commandLine.appendSwitch(
    "disable-features",
    "WebRtcAllowWgcScreenCapturer,WebRtcAllowWgcWindowCapturer",
  );
}
// Scoped content protection is applied only to the floating stealth window in createWindow.
let mainWindow: BrowserWindow | null = null;
let floating: BrowserWindow | null = null;
let controller: Controller;
let store: LocalStore;
let sourceId = "";
let quitting = false;
let appTray: Tray | null = null;
const windows = () =>
  [mainWindow, floating].filter(
    (w): w is BrowserWindow => !!w && !w.isDestroyed(),
  );
const sentHistory = new WeakMap<BrowserWindow, AppState["floatingHistory"]>();
const broadcast = (state: AppState) =>
  windows().forEach((w) => {
    // A growing conversation is sent only when it changes, not on each diagnostic/audio event.
    w.webContents.send(
      "copilot:state",
      {
        ...state,
        windowMaximized: w.isMaximized(),
        floatingHistory: sentHistory.get(w) === state.floatingHistory ? undefined : state.floatingHistory,
      },
    );
    sentHistory.set(w, state.floatingHistory);
  });
function action(value: string) {
  if (mainWindow && !mainWindow.isDestroyed())
    mainWindow.webContents.send("copilot:action", value);
}
function trusted(contentsId: number, frameUrl: string) {
  return windows().some(
    (w) =>
      w.webContents.id === contentsId &&
      frameUrl.split("#")[0] === w.webContents.getURL().split("#")[0],
  );
}
async function secureStorage() {
  return (
    (await safeStorage.isAsyncEncryptionAvailable()) &&
    (process.platform !== "linux" ||
      safeStorage.getSelectedStorageBackend() !== "basic_text")
  );
}
function restoreBounds(
  key: string,
  fallback: { width: number; height: number },
) {
  const parsed = z
    .object({
      x: z.number(),
      y: z.number(),
      width: z.number().min(360).max(5000),
      height: z.number().min(300).max(5000),
    })
    .safeParse(store.get(key));
  if (!parsed.success) return fallback;
  const b = parsed.data;
  const display = screen.getDisplayMatching(b).workArea;
  return {
    width: Math.min(b.width, display.width),
    height: Math.min(b.height, display.height),
    x: Math.max(
      display.x,
      Math.min(
        b.x,
        display.x + display.width - Math.min(b.width, display.width),
      ),
    ),
    y: Math.max(
      display.y,
      Math.min(
        b.y,
        display.y + display.height - Math.min(b.height, display.height),
      ),
    ),
  };
}
async function createWindow(isFloat = false) {
  const inTray = !!controller?.state?.settings?.systemTray;
  const key = isFloat ? "floatBounds" : "mainBounds";
  const w = new BrowserWindow({
    icon: appIconPath(),
    ...restoreBounds(
      key,
      isFloat ? { width: 520, height: 680 } : { width: 1240, height: 860 },
    ),
    minWidth: isFloat ? 380 : 800,
    minHeight: isFloat ? 320 : 600,
    frame: false,
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : undefined,
    trafficLightPosition:
      process.platform === "darwin" ? { x: 14, y: 14 } : undefined,
    backgroundColor: "#101216",
    show: false,
    title: "Interview Copilot",
    alwaysOnTop: isFloat && controller.state.settings.alwaysOnTop,
    skipTaskbar: inTray,
    webPreferences: {
      preload: join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      backgroundThrottling: false,
    },
  });
  if (isFloat) floating = w;
  else {
    mainWindow = w;
    w.on("maximize", () => broadcast(controller.state));
    w.on("unmaximize", () => broadcast(controller.state));
    w.on("hide", cancelDictation);
    w.on("minimize", cancelDictation);
    w.on("closed", cancelDictation);
    w.webContents.on("render-process-gone", cancelDictation);
  }
  if (isFloat) {
    w.on("show", () => controller.setFloatingVisible(true));
    w.on("hide", () => controller.setFloatingVisible(false));
    if (process.platform === "win32" || process.platform === "darwin") {
      w.setContentProtection(true);
    }
  }
  w.setOpacity(isFloat ? controller.state.settings.opacity : 1);
  applyAppearance(w, controller.state.settings, isFloat);
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  w.webContents.on("will-navigate", (e) => e.preventDefault());
  w.webContents.on("will-attach-webview", (e) => e.preventDefault());
  w.on("close", (e) => {
    if (!isFloat && !quitting) {
      if (controller.state.sessionId) {
        e.preventDefault();
        w.hide();
        void showFloat();
        return;
      }
      if (controller.state.settings.systemTray) {
        e.preventDefault();
        w.hide();
        return;
      }
    }
    store.set(key, w.getBounds());
    if (isFloat && !quitting && mainWindow && !mainWindow.isVisible())
      void showMain();
    if (!isFloat && controller.state.sessionId) controller.stop();
  });
  w.on("closed", () => {
    if (isFloat) {
      floating = null;
      controller.setFloatingVisible(false);
    } else {
      mainWindow = null;
    }
  });
  w.webContents.on("render-process-gone", () => {
    if (!isFloat) {
      controller.stop();
    }
  });
  w.once("ready-to-show", () => w.show());
  if (dev)
    await w.loadURL(`http://127.0.0.1:5173/${isFloat ? "#floating" : ""}`);
  else
    await w.loadFile(join(__dirname, "../renderer/index.html"), {
      hash: isFloat ? "floating" : "",
    });
  return w;
}
async function showMain() {
  if (!mainWindow) await createWindow();
  if (mainWindow?.isMinimized()) mainWindow.restore();
  mainWindow?.show();
  mainWindow?.focus();
}
// Signed out means the login screen is the only usable surface. Anything that would open the
// floating answer window or start AI work brings the login window forward instead.
const signedOut = () =>
  !!controller?.state.gatewaySession && !controller.state.gatewaySession.loggedIn;
async function showFloat() {
  if (signedOut()) {
    if (floating && !floating.isDestroyed()) floating.hide();
    await showMain();
    return;
  }
  if (!floating) await createWindow(true);
  floating?.show();
  floating?.focus();
}
function appIconPath() {
  return join(app.getAppPath(), "assets", "interview-copilot.png");
}

function updateTrayAndTaskbar() {
  const inTray = !!controller?.state?.settings?.systemTray;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setSkipTaskbar(inTray);
  }
  if (floating && !floating.isDestroyed()) {
    floating.setSkipTaskbar(inTray);
  }
  if (inTray) {
    if (!appTray) {
      try {
        appTray = new Tray(nativeImage.createFromPath(appIconPath()).resize({ width: 16, height: 16 }));
        appTray.setToolTip("Interview Copilot");
        const contextMenu = Menu.buildFromTemplate([
          {
            label: "Open Workspace",
            click: () => {
              void showMain();
            },
          },
          {
            label: "Toggle Floating Panel",
            click: () => {
              if (floating && floating.isVisible()) {
                floating.hide();
              } else {
                void showFloat();
              }
            },
          },
          { type: "separator" },
          {
            label: "Show in Taskbar",
            click: async () => {
              await controller.command({
                type: "settings",
                value: { ...controller.state.settings, systemTray: false },
              });
              windows().forEach((w) =>
                applyAppearance(w, controller.state.settings, w !== mainWindow),
              );
              updateTrayAndTaskbar();
            },
          },
          {
            label: "Quit",
            click: () => {
              quitting = true;
              app.quit();
            },
          },
        ]);
        appTray.setContextMenu(contextMenu);
        appTray.on("click", () => {
          void showMain();
        });
        appTray.on("double-click", () => {
          void showMain();
        });
      } catch (err) {
        console.error("Failed to create system tray:", err);
      }
    }
  } else {
    if (appTray) {
      appTray.destroy();
      appTray = null;
    }
  }
}
function shortcuts() {
  globalShortcut.unregisterAll();
  const failures: string[] = [];
  const callbacks = {
    toggle: () => {
      if (signedOut()) void showMain();
      else if (floating?.isVisible()) floating.hide();
      else void showFloat();
    },
    pause: () => {
      if (signedOut()) void showMain();
      else controller.pause();
    },
    chat: () => {
      void showMain().then(() => {
        if (!signedOut()) action("chat");
      });
    },
    copy: () => {
      if (controller.state.answer)
        void clipboard.writeText(
          [
            controller.state.answer.answer,
            controller.state.answer.code,
            controller.state.answer.codeExplanation,
          ]
            .filter(Boolean)
            .join("\n\n"),
        ).catch(() => console.warn("Clipboard write failed."));
    },
  };
  const registered = new Set<string>();
  for (const [key, accelerator] of Object.entries(
    controller.state.settings.shortcuts,
  )) {
    if (!accelerator) continue;
    if (registered.has(accelerator.toLowerCase())) {
      failures.push(accelerator);
      continue;
    }
    registered.add(accelerator.toLowerCase());
    try {
      if (
        !globalShortcut.register(
          accelerator,
          callbacks[key as keyof typeof callbacks],
        )
      )
        failures.push(accelerator);
    } catch {
      failures.push(accelerator);
    }
  }
  if (failures.length) {
    controller.state.error = `Some shortcuts are unavailable: ${failures.join(", ")}. Change them in Settings.`;
    controller.emit();
  }
}
async function nativeCommand(
  command: Command,
  sender: Electron.WebContents,
): Promise<unknown> {
  switch (command.type) {
    case "start":
      if (sender !== mainWindow?.webContents) {
        const wasMissing = !mainWindow || mainWindow.isDestroyed();
        if (wasMissing) await createWindow();
        if (wasMissing) setTimeout(() => action("start"), 150);
        else action("start");
        return null;
      }
      return controller.command(command);
    case "float":
      await showFloat();
      return;
    case "workspace":
      await showMain();
      return;
    case "sources": {
      if (process.platform !== "win32") return [];
      const sources = await desktopCapturer.getSources({
        types: ["screen"],
        thumbnailSize: { width: 0, height: 0 },
      });
      const primary = getPrimaryDisplaySource(sources, screen);
      if (!primary) return [];
      // Treat the main display as the sole loopback audio source to prevent
      // multi-monitor routing conflicts and capture all system audio reliably.
      return [
        {
          id: primary.id,
          name: "Main display",
        },
      ];
    }
    case "selectSource": {
      if (sender !== mainWindow?.webContents)
        throw new Error("Audio is owned by the main window.");
      const id = z.string().max(200).parse(command.value);
      const sources = await desktopCapturer.getSources({
        types: ["screen"],
        thumbnailSize: { width: 0, height: 0 },
      });
      const primary = getPrimaryDisplaySource(sources, screen);
      sourceId = primary ? primary.id : id;
      return;
    }
    case "copy":
      await clipboard.writeText(z.string().max(100000).parse(command.value));
      return;
    case "window": {
      const window = BrowserWindow.fromWebContents(sender);
      if (!window) return;
      switch (z.enum(["minimize", "toggleMaximize", "close", "compact"]).parse(command.value)) {
        case "toggleMaximize":
          if (window === mainWindow) {
            if (window.isMaximized()) window.unmaximize();
            else window.maximize();
          }
          break;
        case "minimize":
          if (window === mainWindow && controller.state.settings.systemTray) {
            window.hide();
          } else {
            window.minimize();
          }
          break;
        case "close":
          window.close();
          break;
        case "compact":
          if (window === floating)
            window.setSize(440, window.getBounds().height > 400 ? 340 : 680);
          break;
      }
      return;
    }
    case "importMaterial":
    case "importResume": {
      const result = await dialog.showOpenDialog({
        title:
          command.type === "importMaterial"
            ? "Import prepared project, job or study material"
            : "Import resume and extract facts",
        properties: ["openFile"],
        filters: [
          {
            name: "Documents",
            extensions:
              command.type === "importResume"
                ? ["pdf", "docx", "txt", "md"]
                : ["txt", "md"],
          },
        ],
      });
      if (result.canceled) return null;
      if (command.type === "importResume") {
        const worker = app.isPackaged
          ? join(
              process.resourcesPath,
              "app.asar.unpacked",
              "dist/main/resume-worker.cjs",
            )
          : join(app.getAppPath(), "dist/main/resume-worker.cjs");
        return controller.importResume(
          await readResume(result.filePaths[0], worker),
        );
      }
      if (statSync(result.filePaths[0]).size > 120000)
        throw new Error("Resume text must be under 120 KB.");
      const text = readFileSync(result.filePaths[0], "utf8").slice(0, 30000);
      return { name: basename(result.filePaths[0]), text };
    }
    default: {
      if (
        sender !== mainWindow?.webContents &&
        [
          "start",
          "audio",
          "captureStatus",
          "audioWarning",
          "selectSource",
        ].includes(command.type)
      )
        throw new Error("Audio is owned by the main window.");
      const value = await controller.command(command);
      if (command.type === "appearance" || command.type === "settings") {
        windows().forEach((w) =>
          applyAppearance(w, controller.state.settings, w !== mainWindow),
        );
      }
      if (command.type === "settings") {
        floating?.setAlwaysOnTop(controller.state.settings.alwaysOnTop);
        floating?.setOpacity(controller.state.settings.opacity);
        shortcuts();
        updateTrayAndTaskbar();
      }
      return value;
    }
  }
}
async function boot() {
  await app.whenReady();
  const testPath = !app.isPackaged && process.env.COPILOT_TEST_USER_DATA;
  if (testPath) app.setPath("userData", testPath);
  store = await LocalStore.open(
    join(app.getPath("userData"), "copilot.db"),
    app.isPackaged
      ? join(process.resourcesPath, "sql-wasm.wasm")
      : join(app.getAppPath(), "node_modules/sql.js/dist/sql-wasm.wasm"),
  );
  // Provider keys are no longer supported. Remove any key saved by an older version.
  store.remove("encryptedKey");
  const electronFetch: typeof fetch = async (input, init) => {
    try {
      if (typeof net !== "undefined" && typeof net.fetch === "function") {
        return await (net.fetch as typeof fetch)(input, init);
      }
    } catch (err) {
      // A cancelled request (a lost race or a user cancel) must not be sent again.
      if (init?.signal?.aborted) throw err;
      console.warn("net.fetch failed, falling back to global fetch:", err);
    }
    return fetch(input, init);
  };
  // Tokens live only in an OS-encrypted blob (safeStorage). Without OS encryption nothing is saved.
  const vault: SessionVault = {
    available: secureStorage,
    async load() {
      const blob = store.get<string>("gatewaySession");
      if (!blob) return null;
      const decrypted = await safeStorage.decryptStringAsync(
        Buffer.from(blob, "base64"),
      );
      return JSON.parse(decrypted.result) as StoredGatewaySession;
    },
    async save(session) {
      store.set(
        "gatewaySession",
        (await safeStorage.encryptStringAsync(JSON.stringify(session))).toString(
          "base64",
        ),
      );
    },
    async clear() {
      store.set("gatewaySession", "");
    },
  };
  const gatewaySession = new GatewaySessionManager({
    vault,
    defaultGatewayUrl:
      process.env.AIMAGIC_GATEWAY_URL?.trim() || "https://aimagicbackend.onrender.com",
    fetch: electronFetch,
    version: app.getVersion(),
  });
  await gatewaySession.restore();
  controller = new Controller(
    store,
    () => "",
    "none",
    broadcast,
    electronFetch,
    undefined,
    app.isPackaged
      ? join(
          process.resourcesPath,
          "app.asar.unpacked/dist/main/code-worker.cjs",
        )
      : join(__dirname, "code-worker.cjs"),
    gatewaySession.client,
  );
  controller.attachSession(gatewaySession);
  gatewaySession.onChange(() => {
    controller.syncSession();
    if (!gatewaySession.isSignedIn()) {
      if (floating && !floating.isDestroyed()) floating.hide();
      void showMain();
    }
  });
  const gatewayHandlers = {
    "dictation:start": dictate,
    "dictation:cancel": async () => cancelDictation(),
    "gateway:request-otp": (i: { gatewayUrl: string; email: string }) =>
      gatewaySession.requestOtp(i.gatewayUrl, i.email),
    "gateway:verify-otp": (i: {
      gatewayUrl: string;
      email: string;
      otp: string;
      referralCode?: string;
    }) => gatewaySession.verifyOtp(i.gatewayUrl, i.email, i.otp, i.referralCode),
    "gateway:logout": () => gatewaySession.logout(),
    "gateway:session-status": () => gatewaySession.status(),
    "gateway:account-usage": async () => {
      gatewaySession.assertSignedIn();
      return gatewaySession.client.accountUsage();
    },
    "gateway:usage-summary": (i?: { from?: string; to?: string }) =>
      gatewaySession.usageSummary(i),
    "gateway:usage-events": (i?: { limit?: number; cursor?: string }) =>
      gatewaySession.usageEvents(i),
    "update:status": async () => getUpdateStatus(),
    "update:check": () => checkForUpdatesNow(),
    "update:install": async () => installUpdateNow(),
    "update:open-releases": async () => {
      await shell.openExternal("https://github.com/thecoatcard/interview/releases");
      return true;
    },
  };
  startAutoUpdate((s) =>
    windows().forEach((w) => w.webContents.send("update:status", s)),
  );
  for (const [channel, handler] of Object.entries(gatewayHandlers)) {
    ipcMain.handle(channel, async (event, input): Promise<Result> => {
      if (
        !trusted(event.sender.id, event.senderFrame?.url ?? "") ||
        event.senderFrame !== event.sender.mainFrame
      )
        return { ok: false, error: "Untrusted sender." };
      try {
        const value = await (handler as (i: unknown) => Promise<unknown>)(input);
        return { ok: true, value };
      } catch (error) {
        // Messages come from the gateway or our own validation; they never contain tokens.
        return {
          ok: false,
          error:
            error instanceof Error && error.name !== "GatewayError"
              ? error.message
              : toGeminiError(error).message,
        };
      }
    });
  }
  // Warm the prepared answers once startup settles; a live question cancels this.
  setTimeout(() => void controller.prepareAnswers(), 5000).unref();
  session.defaultSession.setPermissionRequestHandler(
    (contents, permission, callback, details) =>
      callback(
        allowCapturePermission({
          isAppMainFrame:
            !!contents &&
            (contents === mainWindow?.webContents ||
              contents === floating?.webContents) &&
            details.isMainFrame &&
            trusted(contents.id, details.requestingUrl),
          capture: controller.state.capture,
          hasSession: !!controller.state.sessionId,
          permission,
          mediaTypes: "mediaTypes" in details ? details.mediaTypes : undefined,
        }),
      ),
  );
  session.defaultSession.setPermissionCheckHandler(
    (contents, permission, _origin, details) =>
      allowCapturePermission({
        isAppMainFrame:
          !!contents &&
          (contents === mainWindow?.webContents ||
            contents === floating?.webContents) &&
          details.isMainFrame &&
          trusted(contents.id, details.requestingUrl ?? contents.getURL()),
        capture: controller.state.capture, hasSession: !!controller.state.sessionId,
        permission,
        mediaType: details.mediaType,
      }),
  );
  session.defaultSession.setDisplayMediaRequestHandler(
    async (request, callback) => {
      const isTrustedFrame =
        !!request.frame &&
        (request.frame === mainWindow?.webContents.mainFrame ||
          request.frame === floating?.webContents.mainFrame);
      if (
        process.platform !== "win32" ||
        !isTrustedFrame ||
        !["STARTING", "CAPTURING"].includes(controller.state.capture)
      ) {
        callback({});
        return;
      }
      try {
        const sources = await desktopCapturer.getSources({
          types: ["screen"],
          thumbnailSize: { width: 0, height: 0 },
        });
        // Windows system audio (WASAPI loopback) is hosted on the primary desktop.
        // Always select the primary/main display so multiple screens do not cause audio dropouts.
        const primary = getPrimaryDisplaySource(sources, screen);
        const selected =
          primary ??
          (sourceId ? sources.find((s) => s.id === sourceId) : undefined) ??
          sources[0];
        if (
          !selected ||
          !["STARTING", "CAPTURING"].includes(controller.state.capture)
        )
          callback({});
        else callback({ video: selected, audio: "loopback" });
      } catch {
        callback({});
      }
    },
  );
  ipcMain.handle("copilot:state", (event) => {
    if (!trusted(event.sender.id, event.senderFrame?.url ?? ""))
      throw new Error("Untrusted sender.");
    return { ...controller.state, windowMaximized: BrowserWindow.fromWebContents(event.sender)?.isMaximized() };
  });
  ipcMain.handle("copilot:command", async (event, raw): Promise<Result> => {
    if (
      !trusted(event.sender.id, event.senderFrame?.url ?? "") ||
      event.senderFrame !== event.sender.mainFrame
    )
      return { ok: false, error: "Untrusted sender." };
    try {
      const parsed = z
        .object({ type: z.string().min(1).max(50) })
        .passthrough()
        .parse(raw);
      return {
        ok: true,
        value: await nativeCommand(parsed as Command, event.sender),
      };
    } catch (error) {
      // Display only controlled application messages; never echo provider response bodies or credentials.
      const nativeMessages = [
        "Invalid",
        "Desktop:",
        "This action",
        "Open and select",
        "Operating system",
        "Sign in",
        "Audio source",
        "Audio is owned",
        "Resume text",
        "Resume must",
        "Resume PDF",
        "Resume parsing",
        "Unable to read resume",
        "No readable resume",
        "Choose a PDF",
        "Invalid DOCX",
        "DOCX document",
        "Gemini Live",
        "Use a relative",
        "Linked paths",
        "Working folder",
        "File must",
        "That file",
        "Choose a supported",
      ];
      const message =
        error instanceof Error &&
        nativeMessages.some((s) => error.message.startsWith(s))
          ? error.message
          : controller.fail(error);
      return { ok: false, error: message };
    }
  });
  await createWindow();
  updateTrayAndTaskbar();
  nativeTheme.on("updated", () =>
    windows().forEach((w) =>
      applyAppearance(w, controller.state.settings, w !== mainWindow),
    ),
  );
  shortcuts();
  if (process.platform === "darwin") {
    const template: Electron.MenuItemConstructorOptions[] = [
      {
        label: app.name,
        submenu: [
          { role: "about" },
          { type: "separator" },
          { role: "services" },
          { type: "separator" },
          { role: "hide" },
          { role: "hideOthers" },
          { role: "unhide" },
          { type: "separator" },
          { role: "quit" },
        ],
      },
      {
        label: "Edit",
        submenu: [
          { role: "undo" },
          { role: "redo" },
          { type: "separator" },
          { role: "cut" },
          { role: "copy" },
          { role: "paste" },
          { role: "selectAll" },
        ],
      },
      {
        label: "Window",
        submenu: [
          { role: "minimize" },
          { role: "zoom" },
          { role: "close" },
        ],
      },
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  }
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow();
    } else {
      void showMain();
    }
  });
}
app.on("before-quit", () => {
  quitting = true;
  appTray?.destroy();
  appTray = null;
  controller?.stop();
});
app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  store?.close();
});
app.on("window-all-closed", () => {
  if (
    process.platform !== "darwin" &&
    !controller?.state?.settings?.systemTray
  ) {
    app.quit();
  }
});
void boot().catch((error) => {
  console.error(
    "Interview Copilot startup failed:",
    error instanceof Error ? error.stack ?? error.message : "Unknown error",
  );
  dialog.showErrorBox(
    "Interview Copilot startup failed",
    "Local storage or desktop initialization failed. Check disk permissions and available space. Your existing database was preserved.",
  );
  app.quit();
});
