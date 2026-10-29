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
} from "electron";
import { join, basename } from "node:path";
import { readFileSync, statSync } from "node:fs";
import { config as loadEnv } from "dotenv";
import { z } from "zod";
import { LocalStore } from "./storage";
import { Controller } from "./controller";
import { applyAppearance } from "./appearance";
import { readResume } from "../services/interview/resume-file";
import { allowCapturePermission } from "./capture-permissions";
import { getPrimaryDisplaySource } from "./display-source";
import { createSdkConnector } from "../services/gemini/live-transport";
import { GeminiTextService } from "../services/gemini/rest";
import { TutorSession } from "../services/tutor/session";
import { TutorFallbackPlanner } from "../services/tutor/planner";
import { ComputerBroker, computerDeclarations } from "./computer/broker";
import { NativeDesktop } from "./computer/native-client";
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
let tutorCodeWindow: BrowserWindow | null = null;
let popupCodeId = "";
let popupOpening = false;
let popupWanted = false;
let computer: ComputerBroker;
let controller: Controller;
let tutor: TutorSession;
let store: LocalStore;
let savedKey = "";
let sourceId = "";
let quitting = false;
let appTray: Tray | null = null;
const windows = () =>
  [mainWindow, floating, tutorCodeWindow].filter(
    (w): w is BrowserWindow => !!w && !w.isDestroyed(),
  );
const sentHistory = new WeakMap<BrowserWindow, AppState["floatingHistory"]>();
const broadcast = (state: AppState) =>
  windows().forEach((w) => {
    // A growing conversation is sent only when it changes, not on each diagnostic/audio event.
    w.webContents.send(
      "copilot:state",
      sentHistory.get(w) === state.floatingHistory
        ? { ...state, floatingHistory: undefined }
        : state,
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
function secureStorage() {
  return (
    safeStorage.isEncryptionAvailable() &&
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
    ...restoreBounds(
      key,
      isFloat ? { width: 520, height: 680 } : { width: 1240, height: 860 },
    ),
    minWidth: isFloat ? 380 : 800,
    minHeight: isFloat ? 320 : 600,
    frame: false,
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
  else mainWindow = w;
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
      tutor?.stop();
      computer?.dispose();
      tutorCodeWindow?.destroy();
    }
  });
  w.webContents.on("render-process-gone", () => {
    if (!isFloat) {
      controller.stop();
      tutor?.stop();
      computer?.stop();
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
async function showTutorCode() {
  popupWanted = true;
  if (popupOpening) return;
  popupOpening = true;
  try {
    if (!tutorCodeWindow || tutorCodeWindow.isDestroyed()) {
      const window = new BrowserWindow({
        width: 720,
        height: 680,
        minWidth: 400,
        minHeight: 300,
        frame: false,
        show: false,
        alwaysOnTop: true,
        title: "Tutor code",
        backgroundColor: "#101216",
        webPreferences: {
          preload: join(__dirname, "../preload/index.cjs"),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          webSecurity: true,
        },
      });
      tutorCodeWindow = window;
      applyAppearance(window, controller.state.settings, true);
      window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      window.webContents.on("will-navigate", (event) => event.preventDefault());
      window.on("close", (event) => {
        if (!quitting && mainWindow && !mainWindow.isDestroyed()) {
          event.preventDefault();
          window.hide();
        }
      });
      window.on("closed", () => {
        tutorCodeWindow = null;
      });
      if (dev) await window.loadURL("http://127.0.0.1:5173/#tutor-code");
      else
        await window.loadFile(join(__dirname, "../renderer/index.html"), {
          hash: "tutor-code",
        });
    }
    if (popupWanted && !tutorCodeWindow.isDestroyed())
      tutorCodeWindow.showInactive();
  } finally {
    popupOpening = false;
  }
}
async function showFloat() {
  if (!floating) await createWindow(true);
  floating?.show();
  floating?.focus();
}
const TRAY_ICON_DATA =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAQklEQVR4nGNgGNSgYsv//yBMkWayDEHXTJIhuDQTZQghzXgNIVYzTkMoNoBiL1AlEAkZQpRmXIaQpBndELI00w0AALMlCdhOuQj1AAAAAElFTkSuQmCC";

function getTrayIcon() {
  return nativeImage.createFromDataURL(TRAY_ICON_DATA);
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
        appTray = new Tray(getTrayIcon());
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
  try {
    if (!globalShortcut.register("Control+Alt+Escape", () => computer?.stop()))
      failures.push("Control+Alt+Escape");
  } catch {
    failures.push("Control+Alt+Escape");
  }
  const callbacks = {
    toggle: () => {
      if (floating?.isVisible()) floating.hide();
      else void showFloat();
    },
    pause: () => controller.pause(),
    chat: () => {
      void showMain().then(() => action("chat"));
    },
    copy: () => {
      if (controller.state.answer)
        clipboard.writeText(
          [
            controller.state.answer.answer,
            controller.state.answer.code,
            controller.state.answer.codeExplanation,
          ]
            .filter(Boolean)
            .join("\n\n"),
        );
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
    case "computerWindows":
      return computer.refresh();
    case "computerSelect":
      await computer.select(z.string().regex(/^\d+$/).parse(command.value));
      tutor.computerStatus();
      return;
    case "computerEnable":
      computer.enable(z.boolean().parse(command.value));
      tutor.computerStatus();
      return;
    case "computerStop":
      computer.stop();
      tutor.computerStatus();
      return;
    case "computerApproval": {
      const value = z
        .object({ id: z.string().uuid(), approved: z.boolean() })
        .strict()
        .parse(command.value);
      computer.approve(value.id, value.approved);
      return;
    }
    case "tutorStart": {
      if (controller.state.sessionId)
        throw new Error("Tutor requires stopping interview capture first.");
      const value = z
        .object({ goal: z.string().max(2000) })
        .strict()
        .parse(command.value);
      await tutor.start(value.goal);
      return tutor.state.status === "CONNECTED";
    }
    case "tutorStop":
      tutor.stop();
      return;
    case "tutorText":
      tutor.text(z.string().trim().min(1).max(10000).parse(command.value));
      return;
    case "tutorAudio":
      return tutor.audio(
        z
          .string()
          .min(1)
          .max(50000)
          .regex(/^[A-Za-z0-9+/]*={0,2}$/)
          .parse(command.value),
      );
    case "tutorMic":
      tutor.microphone(z.boolean().parse(command.value));
      return;
    case "tutorSources":
      return (
        await desktopCapturer.getSources({
          types: ["screen", "window"],
          thumbnailSize: { width: 0, height: 0 },
        })
      )
        .filter(
          (s) =>
            !windows().some(
              (w) =>
                s.id === `window:${w.getMediaSourceId().split(":")[1]}:0` ||
                s.id === w.getMediaSourceId(),
            ),
        )
        .map((s) => ({ id: s.id, name: s.name }));
    case "tutorShare": {
      if (command.value === null) {
        tutor.stopSharing();
        computer.enable(false);
        tutor.computerStatus();
        return;
      }
      const sourceId = z.string().min(1).max(200).parse(command.value);
      await tutor.share(sourceId);
      try {
        await computer.autoSelect(tutor.state.sourceName);
        computer.enable(true);
      } catch {
        computer.enable(true);
      }
      tutor.computerStatus();
      return;
    }
    case "tutorFolder": {
      const choice = await dialog.showOpenDialog({
        title:
          "Choose the folder where the tutor may create/read notes and code files",
        properties: ["openDirectory", "createDirectory"],
      });
      if (!choice.canceled && choice.filePaths[0])
        await tutor.folder(choice.filePaths[0]);
      return tutor.state.folder;
    }
    case "tutorSave": {
      const value = z
        .object({ path: z.string().max(240), content: z.string().max(100000) })
        .strict()
        .parse(command.value);
      return tutor.save(value.path, value.content);
    }
    case "tutorClear":
      tutor.clear();
      popupWanted = false;
      tutorCodeWindow?.hide();
      popupCodeId = "";
      return;
    case "tutorCodePopup":
      if (z.boolean().parse(command.value)) await showTutorCode();
      else {
        popupWanted = false;
        tutorCodeWindow?.hide();
      }
      return;
    case "start":
      if (
        tutor.state.status === "CONNECTED" ||
        tutor.state.status === "CONNECTING"
      )
        throw new Error(
          "Tutor must be stopped before starting interview capture.",
        );
      return controller.command(command);
    case "importKey": {
      if (!secureStorage())
        throw new Error(
          "Operating system secure key storage is unavailable. Set GEMINI_API_KEY in the environment instead.",
        );
      const choice = await dialog.showOpenDialog({
        title: "Import Gemini API key from a local text file",
        properties: ["openFile"],
        filters: [
          { name: "Key text or environment file", extensions: ["txt", "env"] },
        ],
      });
      if (choice.canceled) return;
      const path = choice.filePaths[0];
      if (statSync(path).size > 16384)
        throw new Error("Key file must be under 16 KB.");
      const content = readFileSync(path, "utf8").trim();
      const key = (
        content.match(/^\s*GEMINI_API_KEY\s*=\s*["']?([^\s"']+)/m)?.[1] ??
        content
      ).trim();
      if (!/^[A-Za-z0-9_\-]{20,200}$/.test(key))
        throw new Error(
          "Key file must contain a Gemini API key or GEMINI_API_KEY=value.",
        );
      store.set(
        "encryptedKey",
        safeStorage.encryptString(key).toString("base64"),
      );
      savedKey = key;
      controller.state.hasKey = true;
      controller.state.keySource = process.env.GEMINI_API_KEY
        ? "environment"
        : "encrypted";
      controller.state.error = null;
      controller.emit();
      return "Key saved using OS encryption. The source file can now be deleted.";
    }
    case "removeKey":
      store.remove("encryptedKey");
      savedKey = "";
      controller.state.hasKey = !!process.env.GEMINI_API_KEY;
      controller.state.keySource = process.env.GEMINI_API_KEY
        ? "environment"
        : "none";
      controller.emit();
      return process.env.GEMINI_API_KEY
        ? "Saved key removed. The environment key is still active; remove it and restart to disconnect."
        : "Saved API key removed.";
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
      clipboard.writeText(z.string().max(100000).parse(command.value));
      return;
    case "window": {
      const window = BrowserWindow.fromWebContents(sender);
      if (!window) return;
      switch (z.enum(["minimize", "close", "compact"]).parse(command.value)) {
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
        ["start", "audio", "captureStatus", "selectSource"].includes(
          command.type,
        )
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
  const encrypted = store.get<string>("encryptedKey");
  try {
    if (encrypted && secureStorage())
      savedKey = safeStorage.decryptString(Buffer.from(encrypted, "base64"));
  } catch {
    savedKey = "";
  }
  const sanitizeKey = (raw?: string): string => {
    if (!raw) return "";
    return raw.trim().replace(/^["']|["']$/g, "").replace(/[\r\n\t]/g, "").trim();
  };
  const electronFetch: typeof fetch = async (input, init) => {
    try {
      if (typeof net !== "undefined" && typeof net.fetch === "function") {
        return (await net.fetch(input as any, init as any)) as any;
      }
    } catch (err) {
      console.warn("net.fetch failed, falling back to global fetch:", err);
    }
    return fetch(input, init);
  };
  controller = new Controller(
    store,
    () => sanitizeKey(process.env.GEMINI_API_KEY || savedKey),
    process.env.GEMINI_API_KEY
      ? "environment"
      : savedKey
        ? "encrypted"
        : "none",
    broadcast,
    electronFetch,
    createSdkConnector(
      app.isPackaged
        ? join(
            process.resourcesPath,
            "app.asar.unpacked/dist/main/live-worker.cjs",
          )
        : join(__dirname, "live-worker.cjs"),
    ),
    app.isPackaged
      ? join(
          process.resourcesPath,
          "app.asar.unpacked/dist/main/code-worker.cjs",
        )
      : join(__dirname, "code-worker.cjs"),
  );
  computer = new ComputerBroker(
    new NativeDesktop(
      app.isPackaged
        ? join(
            process.resourcesPath,
            "app.asar.unpacked/dist/main/windows-helper.ps1",
          )
        : join(__dirname, "windows-helper.ps1"),
    ),
    (state) => {
      if (tutor) {
        tutor.state.computer = { ...state };
        controller.state.tutor = tutor.state;
        controller.emit();
      }
    },
    (data) => tutor?.computerFrame(data),
    async (id) => {
      const sources = await desktopCapturer.getSources({
        types: ["screen", "window"],
        thumbnailSize: { width: 1280, height: 720 },
      });
      const source =
        sources.find((source) => source.id.split(":")[1] === id) ??
        sources.find((s) => s.id.startsWith("screen:")) ??
        sources[0];
      if (!source || source.thumbnail.isEmpty())
        throw new Error("Computer target screenshot is unavailable.");
      return source.thumbnail.toJPEG(65).toString("base64");
    },
  );
  tutor = new TutorSession({
    computer: {
      declarations: computerDeclarations,
      execute: (name, args, signal) => computer.execute(name, args, signal),
      stop: () => computer.stop(),
      context: () => ({
        enabled: computer.state.enabled,
        target: computer.state.windowName,
      }),
    },
    connector: createSdkConnector(
      app.isPackaged
        ? join(
            process.resourcesPath,
            "app.asar.unpacked/dist/main/live-worker.cjs",
          )
        : join(__dirname, "live-worker.cjs"),
    ),
    key: () => sanitizeKey(process.env.GEMINI_API_KEY || savedKey),
    model: () => controller.state.settings.liveModel,
    textModel: () => controller.state.settings.textModel,
    planner: new TutorFallbackPlanner(
      new GeminiTextService(
        () => sanitizeKey(process.env.GEMINI_API_KEY || savedKey),
        electronFetch,
      ),
    ),
    publish: (state) => {
      controller.state.tutor = state;
      controller.emit();
      const message = state.messages.findLast((message) => message.code);
      if (message && message.id !== popupCodeId) {
        popupCodeId = message.id;
        if (state.sharing) void showTutorCode().catch(() => {});
      }
    },
    audio: (audio) => {
      if (mainWindow && !mainWindow.isDestroyed())
        mainWindow.webContents.send("copilot:tutor-audio", audio);
    },
    capture: async (id) => {
      let sources = await desktopCapturer.getSources({
        types: ["screen", "window"],
        thumbnailSize: { width: 1280, height: 720 },
      });
      let source =
        sources.find((s) => s.id === id) ??
        (id.startsWith("screen:")
          ? sources.find((s) => s.id.startsWith("screen:"))
          : undefined);
      if (!source || source.thumbnail.isEmpty()) {
        sources = await desktopCapturer.getSources({
          types: ["screen", "window"],
          thumbnailSize: { width: 960, height: 540 },
        });
        source =
          sources.find((s) => s.id === id) ??
          (id.startsWith("screen:")
            ? sources.find((s) => s.id.startsWith("screen:"))
            : undefined);
      }
      if (
        !source ||
        source.thumbnail.isEmpty() ||
        windows().some((w) => w.getMediaSourceId() === id)
      )
        throw new Error("Tutor screen is unavailable.");
      return {
        data: source.thumbnail.toJPEG(65).toString("base64"),
        name: source.name,
      };
    },
    code: (mode, input, signal) => {
      if (!controller.state.settings.codeExecutionEnabled && mode === "tests")
        throw new Error("Tutor code execution is disabled in Settings.");
      return controller.codeTools.run(mode, input, signal);
    },
  });
  controller.state.tutor = tutor.state;
  tutor.state.computer = { ...computer.state };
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
          capture: tutor.state.microphone
            ? "STARTING"
            : controller.state.capture,
          hasSession: tutor.state.microphone || !!controller.state.sessionId,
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
        capture: tutor.state.microphone ? "STARTING" : controller.state.capture,
        hasSession: tutor.state.microphone || !!controller.state.sessionId,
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
    return controller.state;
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
        "Computer",
        "Desktop:",
        "Choose a computer",
        "This action",
        "Open and select",
        "Operating system",
        "Key file",
        "Audio source",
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
        "Tutor",
        "Choose a tutor",
        "Use a relative",
        "Invalid tutor",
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
  app.on("activate", () => {
    void showMain();
  });
}
app.on("before-quit", () => {
  quitting = true;
  appTray?.destroy();
  appTray = null;
  controller?.stop();
  tutor?.stop();
  computer?.dispose();
  tutorCodeWindow?.destroy();
});
app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  store?.close();
});
app.on("window-all-closed", () => {
  if (!controller?.state?.settings?.systemTray) {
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
