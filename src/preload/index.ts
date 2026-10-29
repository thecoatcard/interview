import { contextBridge, ipcRenderer } from "electron";
import type { Bridge, AppState, Command } from "../shared/contracts";
const api: Bridge = {
  onTutorAudio: (cb) => {
    const listener = (
      _: unknown,
      audio: import("../shared/tutor").TutorAudio,
    ) => cb(audio);
    ipcRenderer.on("copilot:tutor-audio", listener);
    return () => ipcRenderer.removeListener("copilot:tutor-audio", listener);
  },
  state: () => ipcRenderer.invoke("copilot:state"),
  command: <T>(command: Command) =>
    ipcRenderer.invoke("copilot:command", command) as ReturnType<
      Bridge["command"]
    > as Promise<import("../shared/contracts").Result<T>>,
  onState: (cb) => {
    const listener = (_: unknown, state: AppState) => cb(state);
    ipcRenderer.on("copilot:state", listener);
    return () => ipcRenderer.removeListener("copilot:state", listener);
  },
  onAction: (cb) => {
    const listener = (_: unknown, action: string) => cb(action);
    ipcRenderer.on("copilot:action", listener);
    return () => ipcRenderer.removeListener("copilot:action", listener);
  },
};
contextBridge.exposeInMainWorld("copilot", api);
