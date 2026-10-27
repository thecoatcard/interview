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
import { createSdkConnector } from "../services/gemini/live-transport";
import { type AppState, type Command, type Result } from "../shared/contracts";

loadEnv({ quiet: true });
const dev = process.argv.includes("--dev") && !app.isPackaged;
// Apply before any window can be shown, including future auxiliary windows.
app.on("browser-window-created", (_event, window) => {
  if (process.platform === "win32" || process.platform === "darwin")
    window.setContentProtection(true);
});
let mainWindow: BrowserWindow | null = null;
let floating: BrowserWindow | null = null;
let controller: Controller;
let store: LocalStore;
let savedKey = "";
let sourceId = "";
let quitting = false;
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
  }
  w.setOpacity(isFloat ? controller.state.settings.opacity : 1);
  applyAppearance(w, controller.state.settings, isFloat);
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  w.webContents.on("will-navigate", (e) => e.preventDefault());
  w.webContents.on("will-attach-webview", (e) => e.preventDefault());
  w.on("close", (e) => {
    if (!isFloat && !quitting && controller.state.sessionId) {
      e.preventDefault();
      w.hide();
      void showFloat();
      return;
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
    } else mainWindow = null;
  });
  w.webContents.on("render-process-gone", () => {
    if (!isFloat) controller.stop();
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
  mainWindow?.show();
  mainWindow?.focus();
}
async function showFloat() {
  if (!floating) await createWindow(true);
  floating?.show();
  floating?.focus();
}
function shortcuts() {
  globalShortcut.unregisterAll();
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
  const failures: string[] = [];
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
    case "sources":
      return process.platform === "win32"
        ? (
            await desktopCapturer.getSources({
              types: ["screen"],
              thumbnailSize: { width: 0, height: 0 },
            })
          ).map((s) => ({ id: s.id, name: s.name }))
        : [];
    case "selectSource": {
      const id = z.string().max(200).parse(command.value);
      const sources = await desktopCapturer.getSources({
        types: ["screen"],
        thumbnailSize: { width: 0, height: 0 },
      });
      if (!sources.some((s) => s.id === id))
        throw new Error(
          "Audio source is no longer available. Refresh the source list.",
        );
      sourceId = id;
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
          window.minimize();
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
          applyAppearance(w, controller.state.settings, w === floating),
        );
      }
      if (command.type === "settings") {
        floating?.setAlwaysOnTop(controller.state.settings.alwaysOnTop);
        floating?.setOpacity(controller.state.settings.opacity);
        shortcuts();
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
  controller = new Controller(
    store,
    () => process.env.GEMINI_API_KEY || savedKey,
    process.env.GEMINI_API_KEY
      ? "environment"
      : savedKey
        ? "encrypted"
        : "none",
    broadcast,
    undefined,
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
  session.defaultSession.setPermissionRequestHandler(
    (contents, permission, callback, details) =>
      callback(
        allowCapturePermission({
          isAppMainFrame:
            contents === mainWindow?.webContents &&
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
          contents === mainWindow?.webContents &&
          details.isMainFrame &&
          trusted(contents.id, details.requestingUrl ?? contents.getURL()),
        capture: controller.state.capture,
        hasSession: !!controller.state.sessionId,
        permission,
        mediaType: details.mediaType,
      }),
  );
  session.defaultSession.setDisplayMediaRequestHandler(
    async (request, callback) => {
      if (
        process.platform !== "win32" ||
        request.frame !== mainWindow?.webContents.mainFrame ||
        controller.state.capture !== "STARTING"
      ) {
        callback({});
        return;
      }
      try {
        const sources = await desktopCapturer.getSources({
          types: ["screen"],
          thumbnailSize: { width: 0, height: 0 },
        });
        const selected = sources.find((s) => s.id === sourceId);
        if (!selected || controller.state.capture !== "STARTING") callback({});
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
  nativeTheme.on("updated", () =>
    windows().forEach((w) =>
      applyAppearance(w, controller.state.settings, w === floating),
    ),
  );
  shortcuts();
  app.on("activate", () => {
    void showMain();
  });
}
app.on("before-quit", () => {
  quitting = true;
  controller?.stop();
});
app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  store?.close();
});
app.on("window-all-closed", () => app.quit());
void boot().catch(() => {
  dialog.showErrorBox(
    "Interview Copilot startup failed",
    "Local storage or desktop initialization failed. Check disk permissions and available space. Your existing database was preserved.",
  );
  app.quit();
});
