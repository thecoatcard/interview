import { app } from "electron";
import { autoUpdater } from "electron-updater";
import type { UpdateStatus } from "../shared/contracts";
import { notesToText } from "./update-notes";

const FIRST_CHECK_MS = 30_000; // let startup finish before touching the network
const CHECK_EVERY_MS = 24 * 60 * 60 * 1000; // one small request a day

let status: UpdateStatus = { state: "idle", version: app.getVersion() };
let notify: (status: UpdateStatus) => void = () => undefined;

const set = (patch: Partial<UpdateStatus>): void => {
  status = { ...status, ...patch };
  notify(status);
};

/** Release facts from electron-updater's update info. */
const learn = (i: {
  version: string;
  releaseDate?: string;
  releaseNotes?: unknown;
  files?: { size?: number }[];
}): Partial<UpdateStatus> => ({
  latest: i.version,
  releaseDate: i.releaseDate,
  notes: notesToText(i.releaseNotes),
  size: i.files?.[0]?.size ? Number(i.files[0].size) : undefined,
});

export const getUpdateStatus = (): UpdateStatus => status;

const friendly = (e: Error): string =>
  /ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ERR_INTERNET|network|net::/i.test(
    e.message,
  )
    ? "Could not reach GitHub. Check your connection and try again."
    : /404|latest\.yml|No published versions/i.test(e.message)
      ? "No update information was found on the latest release."
      : "Could not check for updates. Try again later.";

/** Wires the updater to the latest GitHub release and schedules the daily check. Call once. */
export function startAutoUpdate(onChange: (status: UpdateStatus) => void): void {
  notify = onChange;
  if (!app.isPackaged || process.platform !== "win32") {
    // A dev run, or a platform without a signed update feed, is not an installed Windows build.
    set({
      state: "unavailable",
      message: "Updates work in the installed Windows app.",
    });
    return;
  }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = null;
  autoUpdater.on("checking-for-update", () =>
    set({ state: "checking", message: undefined }),
  );
  autoUpdater.on("update-available", (i) =>
    set({ state: "downloading", ...learn(i), checkedAt: Date.now(), percent: 0 }),
  );
  autoUpdater.on("download-progress", (p) =>
    set({
      state: "downloading",
      percent: Math.round(p.percent),
      transferred: p.transferred,
      total: p.total,
    }),
  );
  autoUpdater.on("update-not-available", (i) =>
    set({ state: "uptodate", ...learn(i), checkedAt: Date.now() }),
  );
  autoUpdater.on("update-downloaded", (i) =>
    set({ state: "ready", ...learn(i), percent: 100 }),
  );
  autoUpdater.on("error", (e) =>
    set({ state: "error", message: friendly(e), checkedAt: Date.now() }),
  );
  const check = () => void autoUpdater.checkForUpdates().catch(() => undefined);
  setTimeout(check, FIRST_CHECK_MS).unref();
  setInterval(check, CHECK_EVERY_MS).unref();
}

/** Settings action. Progress arrives through the status events. */
export async function checkForUpdatesNow(): Promise<UpdateStatus> {
  if (
    app.isPackaged &&
    process.platform === "win32" &&
    !["checking", "downloading", "ready"].includes(status.state)
  ) {
    try {
      await autoUpdater.checkForUpdates();
    } catch {
      // the 'error' event has already set the status
    }
  }
  return status;
}

export function installUpdateNow(): UpdateStatus {
  if (status.state === "ready") autoUpdater.quitAndInstall();
  return status;
}
