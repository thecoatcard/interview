# Pre-release audit: Interview and AI Tutor

Audit date: 2026-10-28  
Scope: repository source review of the interview capture/answer pipeline and the AI Tutor Live/audio/screen/tool pipeline. The user's reported Tutor message is **“Gemini Live disconnected. Reconnecting when safe.”**

## Release decision

**Do not ship the first user build until the provider integration gate below passes on the packaged application.** The latest checked-in release record says provider fallback was not verified: an extended-thinking Live session connected and produced audio but did not complete tool calls; later Live checks failed with `NETWORK`, and the REST fallback timed out. Unit tests validate routing with mocks, not provider compatibility. See [verification/0.8.0-release-check.json](../verification/0.8.0-release-check.json).

The reported Tutor error was consistent with an unclassified Live WebSocket close. The code now surfaces setup versus post-setup phase, close code, and both primary/fallback errors without exposing raw provider text. Interview Live working proves one configuration/path works for that run; it does not prove the Tutor's tool configuration, tool responses, audio, and screen path work. A real-provider check is still needed to identify whether the user's original failure came from access, transient network, or Tutor-specific configuration.

## Confirmed findings

| Priority | Finding and evidence | Required disposition |
|---|---|---|
| **P0 release blocker** | **Real provider path is not verified.** The 0.8.0 record sets `providerFallbackEndToEndVerified` to `false` and records missing tool completion and network failures. Tutor depends on Live for typed/audio interaction and its tools. | Run and record packaged-app smoke checks with a real supported key/model: Tutor starts, typed prompt receives text and audio, tool call and tool response complete, microphone round trip works, screen frame is understood, reconnect/fallback is observable, and Stop works during each operation. Test the configured model and fallback separately. |
| **P1 — implementation added; provider check open** | **Tutor session resumption.** Tutor now stores resumption updates and reconnects with the latest handle; fallback does not receive a model-specific handle. This follows the existing Interview Live approach. Google's current [Live session management guide](https://ai.google.dev/gemini-api/docs/live-api/session-management) says a connection lasts around 10 minutes and recommends session resumption. | Verify `goAway`, network close, stale handle, failed resume, and fallback against the real provider in the packaged app. |
| **P1 — implementation added; provider check open** | **Disconnect diagnostics.** [live-transport.ts](../src/services/gemini/live-transport.ts) now reports setup versus post-setup phase and a close code without exposing raw provider reason text. [fallback.ts](../src/services/gemini/fallback.ts) reports primary and fallback failures together. This should make the reported Tutor failure actionable when reproduced. | Confirm the UI displays these errors for primary/fallback setup failures and active-session closes; no real provider diagnostic was available during this code change. |
| **P1 — mitigation added; edge-case check open** | **Recovery and side-effect replay.** Recovery preserves completed call results, marks pending call IDs with an “outcome unknown; do not repeat” result, and no longer sends an automatic continuation turn. | Verify disconnect immediately before/after each side effect. A new model-generated call ID cannot prove a previous external side effect did not happen, so the tutor must ask the user to verify before retrying an uncertain operation. |
| **P1 — implementation added; UX constraint remains** | **Computer tool availability.** Computer declarations are included only when control and a target were enabled at connection setup. Changing the capability in-session instructs the user to restart the Tutor; the host broker continues to enforce current authorization. | Verify disabled-at-start, enable/disable during a session, target changes, and fallback recovery. |
| **P2 — implementation added** | **Microphone UI/host synchronization.** [TutorPage.tsx](../src/renderer/TutorPage.tsx) now stops capture and sends `tutorMic: false` when the view unmounts. | Check navigation, window hide/restore, permission revocation, and app shutdown in the packaged app. |
| **P2 — implementation added** | **Tutor error priority.** A current Tutor connection error now takes precedence over a stale renderer-local error, and retry clears the old local error before initialization. | Verify playback initialization and provider failures are independently understandable in the UI. |

## Pipeline edge cases to close before release

### Interview capture and answer pipeline

- **Audio/capture lifecycle:** test denied permission, missing device, device removal, app suspend/resume, stop during permission prompt, stop during an in-flight chunk, and starting again after an error. Ensure all tracks, worklets, timers, and Live workers are released and the UI status returns to `STOPPED`.
- **Question detection:** test partial/final transcript updates, punctuation-free questions, multi-sentence prompts, interviewer examples, candidate speech, multiple speakers, repeated questions within and beyond the dedupe window, and overlapping questions while an answer is being prepared. Speaker labels are often absent and are deliberately treated as unverified; verify this never creates unsupported candidate-history claims.
- **Answer cancellation and freshness:** test a new question, correction, note/profile edit, pause, stop, and session switch while retrieval, research, generation, review, code execution, and fallback are each pending. No stale answer or preview should publish after its scope changes.
- **Model/tool failure:** verify authentication, permission, quota, unavailable model, malformed/blocked output, timeout, network interruption, and fallback failure yield a useful state and do not publish partial or unreviewed answers as complete.
- **Resume/context boundaries:** test empty, scanned, malformed, very large, unsupported, and partially readable resumes; context retention off/on; deleted history; and conflicting profile/transcript facts. Confirm retention settings actually govern all persisted conversation content.
- **Coding:** test requested language conflicts, incomplete/truncated JSON, compiler contract mismatch, edge-case failures, unsupported runtime languages, and cancellation during generated tests. UI must distinguish “not run,” “unavailable,” “failed,” and “passed.”

### AI Tutor

- **Connect/recovery:** test primary success; primary rejection with fallback success; primary and fallback failure; auth/quota/permission errors; close during handshake; close after setup; `goAway`; network loss during audio, text, screen capture, and tool execution; repeated close events; and Stop during recovery. Recovery must not leave the status stuck at `CONNECTING`.
- **Audio:** test playback interruption, browser audio-context suspension, invalid output MIME/rate, output backlog, microphone denial/revocation/device removal, and navigation away/back. A reconnect must not silently reactivate capture or playback.
- **Screen sharing:** test source disappearance, minimized/closed window, rapid source changes, capture completing after Stop, reconnect during capture, and screen capture permission failure. Frames must stop promptly and old frames must never be described as current.
- **Tools and side effects:** test duplicate IDs, reused IDs with changed arguments, cancellation before/during/after execution, disconnection around file writes, unsupported schemas, tool budget exhaustion, and computer-control toggling during an active call. Verify every success response reflects a completed action and every denial/error reaches the model and user accurately.
- **Files and code execution:** test traversal, symlink and junction paths, races when directories are replaced, overwrite attempts, invalid encodings, large files, unsupported extensions, concurrent writes, and QuickJS timeout/memory limits. Recheck path containment at the actual file operation to reduce filesystem race exposure.
- **Long sessions:** test the documented Live connection reset boundary and audio/video session duration in the packaged app; context compression does not itself prove reconnect continuity.

## Existing scope and packaging risks

- Tutor computer use is a large first-release surface. The app does not implement all aspirational features in [ai-tutor-computer-use-plan.md](ai-tutor-computer-use-plan.md): arbitrary app launch, OCR, drag and drop, arbitrary tab management, destructive file operations, and dialog automation are listed as absent. Release copy must not imply those capabilities.
- The latest verification record calls the Windows installer unsigned. Decide whether that is acceptable for the intended distribution channel and test the actual SmartScreen/install/update path.
- Native input requires foreground access and ordinary process integrity; elevated/protected windows and focus changes can block actions. These limits need an accurate user-facing explanation and should be covered in packaged Windows checks.
- The latest verification run reports five of six desktop scenarios passed together, with the native-control scenario passing only in an isolated rerun. Rerun the full packaged scenario set reliably before release and retain per-scenario artifacts.
- Provider behavior, quota, region, model entitlement, and model/tool compatibility remain external dependencies. Unit and mocked connector tests cannot close this risk.

## Checks performed for this audit

- Static source review of Tutor, Live transport/worker, Interview Live, answer pipeline, IPC/UI lifecycle, and current release verification records, followed by code-level recovery and lifecycle fixes.
- `npm run typecheck` passed after the implementation changes on 2026-10-28.
- `npm run lint` passed after the implementation changes on 2026-10-28.
- No automated tests or real-provider calls were run as part of this audit. Existing verification artifacts are historical evidence and are not a fresh test run.
