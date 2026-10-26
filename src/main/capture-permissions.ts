import type { CaptureStatus } from "../shared/contracts";

// Start capture is the user action. Grant only the capture permissions needed by
// that active session and only to this app's main frame; never grant everything.
export function allowCapturePermission(input: {
  isAppMainFrame: boolean;
  capture: CaptureStatus;
  hasSession: boolean;
  permission: string;
  mediaTypes?: readonly string[];
  mediaType?: string;
}): boolean {
  if (
    !input.isAppMainFrame ||
    !input.hasSession ||
    !["STARTING", "CAPTURING"].includes(input.capture)
  )
    return false;
  if (input.permission === "display-capture") return true;
  if (input.permission !== "media") return false;
  return (
    input.mediaType !== "video" &&
    (!input.mediaTypes || input.mediaTypes.every((type) => type === "audio"))
  );
}
