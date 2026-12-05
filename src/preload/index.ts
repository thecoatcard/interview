import { contextBridge, ipcRenderer } from "electron";
import type {
  Bridge,
  AppState,
  Command,
  UpdateStatus,
} from "../shared/contracts";
const api: Bridge = {
  state: () => ipcRenderer.invoke("copilot:state"),
  command: <T>(command: Command) =>
    ipcRenderer.invoke("copilot:command", command) as ReturnType<
      Bridge["command"]
    > as Promise<import("../shared/contracts").Result<T>>,
  onState: (cb) => {
    const listener = (_: unknown, state: AppState) => {
      try {
        cb(state);
      } catch (err) {
        console.error("Error in onState listener:", err);
      }
    };
    ipcRenderer.on("copilot:state", listener);
    return () => ipcRenderer.removeListener("copilot:state", listener);
  },
  onAction: (cb) => {
    const listener = (_: unknown, action: string) => {
      try {
        cb(action);
      } catch (err) {
        console.error("Error in onAction listener:", err);
      }
    };
    ipcRenderer.on("copilot:action", listener);
    return () => ipcRenderer.removeListener("copilot:action", listener);
  },
  dictate: () => ipcRenderer.invoke("dictation:start"),
  cancelDictation: () => ipcRenderer.invoke("dictation:cancel"),
  gateway: {
    accountUsage: () => ipcRenderer.invoke("gateway:account-usage"),
    requestOtp: (input) => ipcRenderer.invoke("gateway:request-otp", input),
    verifyOtp: (input) => ipcRenderer.invoke("gateway:verify-otp", input),
    logout: () => ipcRenderer.invoke("gateway:logout"),
    sessionStatus: () => ipcRenderer.invoke("gateway:session-status"),
    usageSummary: (input) => ipcRenderer.invoke("gateway:usage-summary", input),
    usageEvents: (input) => ipcRenderer.invoke("gateway:usage-events", input),
  },
  updates: {
    status: () => ipcRenderer.invoke("update:status"),
    check: () => ipcRenderer.invoke("update:check"),
    install: () => ipcRenderer.invoke("update:install"),
    openReleases: () => ipcRenderer.invoke("update:open-releases"),
    onStatus: (cb) => {
      const listener = (_: unknown, status: UpdateStatus) => cb(status);
      ipcRenderer.on("update:status", listener);
      return () => ipcRenderer.removeListener("update:status", listener);
    },
  },
};
contextBridge.exposeInMainWorld("copilot", api);
