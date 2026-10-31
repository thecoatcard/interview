import { nativeTheme, type BrowserWindow } from "electron";
import { release } from "node:os";
import type { Settings } from "../shared/contracts";

export function applyAppearance(
  window: BrowserWindow,
  settings: Settings,
  floating: boolean,
) {
  if (!window || window.isDestroyed()) return;
  const build = parseInt(release().split(".")[2] ?? "0", 10);
  const nativeGlass =
    process.platform === "win32" &&
    build >= 22621 &&
    settings.appearance.mode === "glass" &&
    !nativeTheme.prefersReducedTransparency &&
    !nativeTheme.shouldUseHighContrastColors;
  try {
    if (process.platform === "win32")
      window.setBackgroundMaterial(
        nativeGlass ? (floating ? "acrylic" : "mica") : "none",
      );
    window.setBackgroundColor(nativeGlass ? "#00000000" : "#0b1018");
  } catch {
    try {
      if (!window.isDestroyed()) window.setBackgroundColor("#0b1018");
    } catch {
      // Ignore background color error on closing window
    }
  }
}
