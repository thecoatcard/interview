import { describe, expect, it } from "vitest";
import { allowCapturePermission } from "../src/main/capture-permissions";
const starting = {
  isAppMainFrame: true,
  capture: "STARTING" as const,
  hasSession: true,
};
describe("capture permissions without a redundant prompt", () => {
  it("allows the display-capture permission required by Windows loopback, including its video source", () => {
    expect(
      allowCapturePermission({
        ...starting,
        permission: "display-capture",
        mediaTypes: ["audio", "video"],
      }),
    ).toBe(true);
  });
  it("allows microphone requests and checks during explicit capture", () => {
    expect(
      allowCapturePermission({
        ...starting,
        permission: "media",
        mediaTypes: ["audio"],
      }),
    ).toBe(true);
    expect(
      allowCapturePermission({
        ...starting,
        capture: "CAPTURING",
        permission: "media",
        mediaType: "audio",
      }),
    ).toBe(true);
  });
  it("denies webcam access and unrelated permissions", () => {
    expect(
      allowCapturePermission({
        ...starting,
        permission: "media",
        mediaTypes: ["video"],
      }),
    ).toBe(false);
    expect(
      allowCapturePermission({
        ...starting,
        permission: "media",
        mediaType: "video",
      }),
    ).toBe(false);
    expect(
      allowCapturePermission({ ...starting, permission: "geolocation" }),
    ).toBe(false);
  });
  it("denies capture before Start, after Stop, and from other windows or frames", () => {
    for (const permission of ["media", "display-capture"]) {
      expect(
        allowCapturePermission({ ...starting, permission, capture: "STOPPED" }),
      ).toBe(false);
      expect(
        allowCapturePermission({ ...starting, permission, hasSession: false }),
      ).toBe(false);
      expect(
        allowCapturePermission({
          ...starting,
          permission,
          isAppMainFrame: false,
        }),
      ).toBe(false);
    }
  });
});
