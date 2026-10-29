import { describe, expect, it } from "vitest";
import { getPrimaryDisplaySource } from "../src/main/display-source";

describe("getPrimaryDisplaySource for multi-screen loopback audio", () => {
  it("returns undefined when sources array is empty", () => {
    expect(getPrimaryDisplaySource([])).toBeUndefined();
  });

  it("returns the only source when single screen is present", () => {
    const single = { id: "screen:0:0", name: "Screen 1", display_id: "1" };
    expect(getPrimaryDisplaySource([single])).toEqual(single);
  });

  it("selects the primary display matching display_id when multiple screens are connected", () => {
    const secondary = {
      id: "screen:1:0",
      name: "Screen 2",
      display_id: "2528392482",
    };
    const primary = {
      id: "screen:0:0",
      name: "Screen 1",
      display_id: "2528392481",
    };
    const mockScreen = {
      getPrimaryDisplay: () => ({
        id: 2528392481,
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      }),
      getAllDisplays: () => [
        {
          id: 2528392482,
          bounds: { x: 1920, y: 0, width: 2560, height: 1440 },
        },
        {
          id: 2528392481,
          bounds: { x: 0, y: 0, width: 1920, height: 1080 },
        },
      ],
    };

    // Even if the secondary screen is listed first in desktopCapturer:
    const sources = [secondary, primary];
    const result = getPrimaryDisplaySource(sources, mockScreen);
    expect(result).toEqual(primary);
  });

  it("matches primary display when display id is embedded in source id", () => {
    const secondary = { id: "screen:9999:0", name: "External HDMI" };
    const primary = { id: "screen:1001:0", name: "Internal Panel" };
    const mockScreen = {
      getPrimaryDisplay: () => ({
        id: 1001,
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      }),
      getAllDisplays: () => [
        { id: 9999, bounds: { x: -1920, y: 0, width: 1920, height: 1080 } },
        { id: 1001, bounds: { x: 0, y: 0, width: 1920, height: 1080 } },
      ],
    };

    expect(getPrimaryDisplaySource([secondary, primary], mockScreen)).toEqual(
      primary,
    );
  });

  it("matches display with (0,0) origin bounds when display_id matches", () => {
    const screenA = {
      id: "screen:0:0",
      name: "Monitor A",
      display_id: "disp-a",
    };
    const screenB = {
      id: "screen:1:0",
      name: "Monitor B",
      display_id: "disp-b",
    };
    const mockScreen = {
      getPrimaryDisplay: () => ({
        id: "disp-b",
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      }),
      getAllDisplays: () => [
        { id: "disp-a", bounds: { x: 1920, y: 0, width: 1920, height: 1080 } },
        { id: "disp-b", bounds: { x: 0, y: 0, width: 1920, height: 1080 } },
      ],
    };

    expect(getPrimaryDisplaySource([screenA, screenB], mockScreen)).toEqual(
      screenB,
    );
  });

  it("falls back to screen named Main or Primary if display_id matching is unavailable", () => {
    const external = { id: "screen:ext", name: "Dell S2721" };
    const primary = { id: "screen:main", name: "Main display" };
    const mockScreen = {
      getPrimaryDisplay: () => ({
        id: "unknown",
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      }),
      getAllDisplays: () => [],
    };

    expect(getPrimaryDisplaySource([external, primary], mockScreen)).toEqual(
      primary,
    );
  });
});

