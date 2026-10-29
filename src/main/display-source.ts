export interface ScreenModuleLike {
  getPrimaryDisplay(): {
    id: number | string;
    bounds: { x: number; y: number; width: number; height: number };
  };
  getAllDisplays(): Array<{
    id: number | string;
    bounds: { x: number; y: number; width: number; height: number };
  }>;
}

export interface ScreenSourceLike {
  id: string;
  name: string;
  display_id?: string;
}

/**
 * Resolves the primary/main display source from a list of desktopCapturer screen sources.
 * In Windows multi-screen environments, WASAPI system audio loopback capture is hosted
 * on the primary desktop. Passing a secondary monitor to getDisplayMedia causes loopback
 * failure or silent audio. This helper ensures the primary display is always targeted.
 */
export function getPrimaryDisplaySource<T extends ScreenSourceLike>(
  sources: readonly T[],
  screenModule?: ScreenModuleLike,
): T | undefined {
  if (!sources || sources.length === 0) return undefined;
  if (sources.length === 1) return sources[0];

  if (!screenModule) return sources[0];

  try {
    const primary = screenModule.getPrimaryDisplay();
    const primaryIdStr = String(primary.id);

    // 1. Direct match on display_id matching primary display id
    const byDisplayId = sources.find(
      (s) => s.display_id && String(s.display_id) === primaryIdStr,
    );
    if (byDisplayId) return byDisplayId;

    // 2. Match if source id contains the primary display id (e.g. "screen:2528392482:0")
    const bySourceId = sources.find((s) => s.id.includes(primaryIdStr));
    if (bySourceId) return bySourceId;

    // 3. Match display whose origin is (0, 0) in virtual screen space (Windows standard for primary display)
    const all = screenModule.getAllDisplays();
    const originDisplay = all.find(
      (d) => d.bounds.x === 0 && d.bounds.y === 0,
    );
    if (originDisplay) {
      const originIdStr = String(originDisplay.id);
      const byOrigin = sources.find(
        (s) =>
          (s.display_id && String(s.display_id) === originIdStr) ||
          s.id.includes(originIdStr),
      );
      if (byOrigin) return byOrigin;
    }

    // 4. Match common primary screen names (case-insensitive)
    const byName = sources.find((s) => {
      const lower = s.name.toLowerCase();
      return (
        lower.includes("entire screen") ||
        lower.includes("primary") ||
        lower.includes("main") ||
        lower === "screen 1"
      );
    });
    if (byName) return byName;
  } catch (err) {
    console.warn("Could not determine primary display from screen API:", err);
  }

  // Fallback to first source
  return sources[0];
}

