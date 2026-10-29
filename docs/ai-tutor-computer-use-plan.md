# AI Tutor computer-use feasibility and implementation plan

Assessment date: 27 October 2026. Target: the existing Windows Electron/React/TypeScript application. The user's supplied diagram is the proposed interaction loop, not evidence that desktop-control tools are already implemented.

## Implementation update — 0.8.0

The first working set is implemented in `src/main/computer/broker.ts`, `native-client.ts`, and the bundled fixed `windows-helper.ps1`. The broker is connected to Gemini Live function calling, native IPC, the AI Tutor controls and the emergency stop shortcut. This uses custom application functions with the configured Live model; it does not enable Google's dedicated Computer Use planner or change REST chat.

The following 24 functions now execute host handlers: `get_screen_state`, `take_screenshot`, `get_dom_snapshot`, `locate_ui_element`, `list_windows`, `focus_window`, `click`, `click_element`, `type_text`, `fill_element`, `select_option`, `hotkey`, `scroll`, `open_url`, `go_back`, `go_forward`, `reload_page`, `get_page_title`, `get_page_url`, `wait_for_element`, `verify_action`, `get_action_status`, `get_action_log`, `stop_agent`. Browser-only functions return an explicit error when a native application is selected. Native select options require observing and clicking the actual option. Browser click supports a single semantic left click; native click supports left/right and one/two clicks. Unsupported combinations are rejected, not silently treated as successful.

Desktop operations require a user-selected HWND/PID and ordinary Windows access. UI Automation supplies fresh target IDs and bounds; legacy Edit controls have bounded native text reads and Unicode input fallback. Screenshots are source-scoped. The managed browser uses isolated-world fixed DOM operations, its own profile, no application preload, denied web permissions/downloads, HTTP(S) navigation and fresh post-action observations. Browser screenshot capture has a DevTools capture fallback. Failed image capture is explicitly reported as semantic-only state. A successful input event is reported as executed; verification is true only when the supplied expected text appears in fresh state. This is a text postcondition check, not a general correctness proof.

Computer control is off by default. Target changes, Stop, disconnect and stopped sharing cancel control; host approvals expire, and canceled Live tool calls abort their underlying operation. Reused function-call IDs with changed arguments do not execute again. The model cannot approve its own action. Consequential target labels and commit/paste keys require approval; protected fields are rejected. Labels and availability are checked again before acting. These checks reduce accidental actions but are not a guarantee that every website's business semantics can be inferred from its labels.

New tutor code automatically opens a capture-protected popup during sharing. It uses `showInactive`, supports Copy and Hide/Escape, keeps the original code in the conversation and can be reopened manually. Repeated screen frames do not reopen an example the user hid.

The remainder of this document records the broader design and the **pre-0.8 baseline**. Its capability map describes future possibilities beyond this initial implementation. OCR, low-level held input, dragging, launching arbitrary apps, tab management, clipboard inspection, destructive file operations and dialog automation remain unimplemented.

## Decision

Computer-use compatibility is feasible. Keep Gemini Live as the voice/conversation layer and put a deterministic execution broker between model function calls and the computer. Use Windows UI Automation for semantic desktop targets, Win32 input for interactions that need real mouse/keyboard events, a managed browser adapter for web workflows, and direct scoped file operations for notes. Prefer a direct tool over GUI interaction when both accomplish the task.

The pre-0.8 tutor had selected-source screen frames, microphone input, spoken output, displayed text/code, folder-scoped file creation/reading/listing and isolated JS/TS inspection/tests. The implementation update above identifies the computer-control functions now available; broader capabilities below remain proposed unless listed there.

## What the repository already provides

| Component | Existing foundation | Extension needed |
| --- | --- | --- |
| `src/services/tutor/session.ts` | Live function declarations, tool queue, tool results, cancellation, conversation and activity | Adapter registry, typed action lifecycle, grounded target IDs and policy checks |
| `src/main/main.ts` | Trusted renderer IPC, desktop capture, native folder selection, protected windows | Window/display inventory, permission scope and native-helper lifecycle |
| `src/services/tutor/files.ts` | Relative-path checks, linked-path rejection, bounded reads, exclusive creation | Metadata, scoped copies/renames, optional editing with backup and approval |
| `src/services/gemini/live-transport.ts` and `live-worker.ts` | Separate SDK worker, audio/video and text with an attached current image | Structured observation/action feedback and optional planner adapter |
| `src/renderer/TutorPage.tsx` | User-controlled sharing/microphone, learning conversation and activity | Observe/control modes, target highlighting, task progress and approval cards |

The application currently uses seven tutor tools: `show_content`, `show_code`, `write_file`, `read_file`, `list_files`, `inspect_code`, `run_code_tests`. Showing a proposed tool in a menu must not mark it usable: expose it to the model only when its adapter and permission scope are available.

## Model/API choices

**Recommended first route:** Gemini Live requests our custom functions; the broker executes them and returns real outcomes. Live supports application-handled function calling, so a separate computer-use model is not required just to add actions. Model declarations alone do not implement OS control. [Google Live tool use](https://ai.google.dev/gemini-api/docs/live-api/tools)

**Optional second route:** use a dedicated screenshot/action planner for more demanding GUI grounding, while Live remains the voice layer. Google's Computer Use documentation lists `gemini-3.1-flash-lite` and other supported models and requires a client execution environment. Its published supported-model list does not establish built-in Computer Use support for `gemini-3.8-live`; do not assume the tools can simply be enabled on that Live session. Test model/key access and SDK protocol compatibility before offering the optional planner. The installed SDK has computer-use types, which is a starting point rather than integration proof. [Google Computer Use](https://ai.google.dev/gemini-api/docs/computer-use.md)

Do not silently switch the user's configured model. Keep ordinary chat REST-only. A dedicated planner, if introduced, should have a separate visible setting and use its own supported endpoint. Do not assume non-blocking function behavior works identically across Live models; cancellation and the Stop button must work independently of a pending model turn.

## Refined version of the supplied loop

```mermaid
flowchart TD
  U[User speech or typed task] --> L[Gemini Live]
  O[Fresh screen plus UIA or DOM state] --> L
  L --> R[Structured action request]
  R --> B[Host broker: schema, scope, target, freshness]
  B --> P{Action permitted?}
  P -->|Routine and authorized| Q[Serialized action queue]
  P -->|Sensitive commit| A[Concrete user approval card]
  A -->|Approved and still valid| Q
  A -->|Denied| D[Return denied outcome]
  P -->|Blocked or stale| D
  Q --> E[Native, browser or file adapter]
  E --> V[Verify expected postcondition]
  V --> O
  V --> T[Actual result and action log]
  T --> L
  D --> L
  S[Native Stop button or global shortcut] --> C[Cancel queued work and release held input]
  C --> Q
```

The missing step in a simple screenshot/click loop is **verification**. Successfully inserting a mouse event does not establish that the intended button was activated or that the task completed. The next observation and a concrete postcondition establish the outcome.

## Capability map for all ten requested groups

| Group and requested functions | Practical implementation | Feasibility / present status |
| --- | --- | --- |
| **1. Screen observation:** `get_screen_size`, `take_screenshot`, `get_screen_state`, `locate_ui_element`, `get_active_window`, `get_active_app` | Electron capture/display metadata plus native foreground-window inventory. Merge screenshot metadata with a bounded UIA tree. Return target IDs, labels, roles, bounds and available actions. | High. Selected-source frames exist; semantic state and exact tool wrappers are new work. |
| **2. Mouse:** `click`, `double_click`, `right_click`, `mouse_move`, `mouse_down`, `mouse_up`, `drag_and_drop`, `scroll` | UIA Invoke/Selection/Scroll patterns where suitable; Win32 `SendInput` for actual pointer actions. Convert screenshot coordinates using source bounds and display scaling. | High for ordinary desktop apps; not implemented. Keep down/up primitives internal initially and expose bounded composite actions. |
| **3. Keyboard:** `type_text`, `press_key`, `key_down`, `key_up`, `hotkey`, `select_all`, `copy`, `paste` | UIA value/text patterns or Unicode `SendInput`. Explicit target focus checks; modifier release in `finally`. Clipboard-assisted paste only under a clipboard capability. | High. Existing Copy buttons are not general keyboard automation. Raw held keys need a watchdog. |
| **4. Windows/apps:** `list_windows`, `focus_window`, `minimize_window`, `maximize_window`, `restore_window`, `close_window`, `launch_app`, `switch_app` | Native HWND/PID inventory, foreground-window state, window placement and approved application IDs. Launch with fixed executable arguments, not model-written shell commands. | High within allowed apps and ordinary integrity level. Unsaved documents and elevated windows require special handling. |
| **5. Browser:** `open_url`, `go_back`, `go_forward`, `reload_page`, `new_tab`, `close_tab`, `switch_tab`, `get_page_title`, `get_page_url`, `get_dom_snapshot`, `find_element`, `click_element`, `fill_element`, `select_option`, `wait_for_element` | Managed Chromium/Edge profile through a production browser adapter. Use Playwright locators/ARIA snapshots or typed CDP operations. Scope every action to a tab/frame. | High in a managed browser. Attaching to arbitrary existing user browsers is a separate opt-in feature. Playwright currently exists as a development test dependency, not an application runtime adapter. |
| **6. Recognition/verification:** `find_text_on_screen`, `ocr_screen`, `find_image_on_screen`, `get_element_bounds`, `get_element_text`, `is_element_visible`, `is_element_enabled`, `verify_action`, `compare_screenshots` | UIA/DOM data first, OCR/image matching when semantic data is unavailable. Attach confidence, source and frame ID. Compare expected state, not only pixel differences. | Mixed. Semantic checks are strong where providers exist; canvas/remote-desktop/OCR cases need measured fallback quality. No new recognition tools are implemented yet. |
| **7. Files/dialogs:** `list_files`, `get_file_info`, `open_file`, `copy_file`, `move_file`, `rename_file`, `delete_file`, `select_file_dialog`, `upload_file`, `wait_for_download`, `get_download_status` | Extend the current folder service for direct file operations. Browser file chooser/download APIs for managed tabs; UIA for native dialogs. Track downloads with IDs and final paths. | Partial: scoped text reads/new writes and listing exist. Transfer, deletion, uploads, OS opening and picker automation are new work. Treat private-data upload as a distinct operation. |
| **8. Clipboard/system:** `read_clipboard`, `write_clipboard`, `get_os_info`, `get_display_info`, `get_datetime`, `get_running_apps`, `check_permissions` | Electron OS/display/clipboard APIs plus scoped native process inventory. Read clipboard only when needed for the user's task. | Straightforward wrappers, but most are not exposed to the tutor. System metadata access must not imply broader desktop permission. |
| **9. Recovery/tasks:** `wait`, `wait_until_stable`, `wait_for_navigation`, `get_action_status`, `retry_action`, `cancel_action`, `reset_input_state`, `report_error`, `finish_task` | Host-owned task state machine; bounded condition waits; cancellation signals; input-state recovery. Retry only when safe to repeat. | Essential new broker work. Existing tutor cancellation/activity is a foundation, not a complete task engine. |
| **10. Policy:** `request_confirmation`, `check_action_permission`, `validate_target`, `request_sensitive_action_approval`, `stop_agent`, `get_task_status`, `get_action_log` | Deterministic policy engine and host UI approvals. Model may request approval but cannot grant it. Global emergency stop bypasses model/tool queues. | Feasible and required before desktop actuation. Current folder restrictions and Stop tutor cover only the existing narrow tool set. |

## Recommended adapters

### Windows desktop helper

Add a small signed helper process exposing a typed JSON-RPC protocol over inherited stdin/stdout or a current-user-restricted named pipe. Run it without elevation. A C# helper is a practical first implementation because the development machine has a .NET SDK and Windows UIA is accessible from Windows desktop code. Package its required runtime; do not assume customers have the developer's SDK. A native C++ helper is an alternative if distribution size becomes a deciding constraint.

Use UIA for control identity and supported interaction patterns. It provides a semantic route to many desktop controls; custom-drawn controls may expose less information. [Microsoft UI Automation](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-uiautomationoverview)

Use `SendInput` for real keyboard/mouse injection where appropriate. Its events target the input stream, and Windows restricts injection into higher-integrity applications. Do not treat a zero/partial result as success or offer an automatic UAC bypass. [Microsoft SendInput](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-sendinput)

Electron's `webContents.sendInputEvent` sends events to its page and needs that BrowserWindow focused. It is not an OS-wide automation adapter. [Electron input API](https://github.com/electron/electron/blob/main/docs/api/web-contents.md#contentssendinputeventinputevent)

### Browser adapter

Start with a tutor-managed browser and a separate profile. This makes tabs, file transfers and DOM inspection predictable. An existing Chromium connection via CDP is possible, but Playwright documents lower fidelity than its own protocol connection. Keep a clear distinction between an app-owned browser and attaching to a personal browser. [Playwright browser connections](https://playwright.dev/docs/api/class-browsertype#browser-type-connect-over-cdp)

Chrome's remote-debugging behavior requires special care: from Chrome 136 its normal default profile is not a supported target for the remote-debugging switches. Use a non-default profile rather than instructing users to expose their daily profile. [Chrome remote-debugging changes](https://developer.chrome.com/blog/remote-debugging-port)

For app-owned Electron browser content, a CDP adapter can operate through `webContents.debugger` without publishing a general debugging endpoint. This trades Playwright convenience for more adapter work. Choose one first implementation rather than maintaining both immediately. Expose typed navigation/locator actions; do not give the model unrestricted `executeJavaScript` or arbitrary CDP commands.

### OCR adapter

The current installer is NSIS. Windows `Windows.Media.Ocr` is documented as supported for desktop applications with package identity, so it cannot be assumed to work just because this is a Windows app. Either add an appropriate packaging/identity strategy or select a separately bundled OCR engine and test its language/size/performance requirements. Prefer UIA/DOM text before adding OCR overhead. [Windows OCR requirements](https://learn.microsoft.com/en-us/uwp/api/windows.media.ocr?view=winrt-26100)

## Grounded action contract

Each observation should return:

```json
{
  "frameId": "frame-42",
  "capturedAt": "ISO timestamp",
  "scopeId": "authorized-window-scope",
  "windowId": "opaque-runtime-handle",
  "imageSize": {"width": 1280, "height": 720},
  "captureBoundsPhysicalPx": {"x": 0, "y": 0, "width": 1920, "height": 1080},
  "targets": [
    {"id": "target-17", "role": "button", "name": "Run", "enabled": true, "visible": true}
  ]
}
```

An action references `frameId` and an opaque `targetId`, plus intent and a bounded timeout. Prefer target IDs to arbitrary guessed coordinates. The host resolves the actual HWND/PID, UIA element or browser locator and checks it again immediately before execution. Coordinate fallbacks carry an explicit coordinate space and source image ID.

Record screenshot dimensions, physical desktop/window bounds, monitor identity and DPI. Do not equate a 1280px thumbnail with 1280 desktop pixels or mix Electron DIPs with UIA physical bounds. Handle negative monitor origins and 100/150/200% mixed display scaling. Google's normalized computer-use coordinates, when used, need their own explicit conversion as well. [Electron screen coordinates](https://www.electronjs.org/docs/latest/api/screen)

Return `running`, `verified`, `failed`, `cancelled`, `blocked` or `awaiting_approval`, not a generic success acknowledgement. Include before/after frame references, the observed postcondition, a controlled error if needed, and duration. An approval token is issued by the host after real user interaction; it is not a model-supplied authorization field.

## Permission experience

Use three visible modes: **Observe**, **Guide**, and **Control selected targets**. Screen sharing does not automatically grant keyboard/mouse control. The user can grant a session scope for selected windows, a managed browser and a working folder once; routine actions within that scope should not ask again on every click.

Prepare sensitive operations completely before a final confirmation: show recipient/destination, file or data involved, target app/site, and the exact commit action. Bind approval to that preview and invalidate it if the target or payload changes. Honor any provider-required confirmation and the application's own policy; never let the model approve its own request. Do not use policy override settings to turn a provider-required confirmation into an automatic approval. [Google Computer Use safety decisions](https://ai.google.dev/gemini-api/docs/computer-use.md)

Examples needing specific treatment include sending messages, posting publicly, purchasing, account/security changes, uploading private documents, deleting or replacing files, and closing an unsaved document. A clearly authorized routine note creation in the chosen folder should remain frictionless. Clipboard reading is an independent capability. Password fields and secret values should not enter screen-state text or logs.

The native Stop control and a global shortcut must cancel queued actions, stop observation/control, release injected keys/buttons and stay available during network/model stalls. Keep the tutor/approval UI outside the agent's control targets. Pause on a target change, lost scope, unexpected modal, or user takeover rather than continuing blind input.

## Execution and recovery rules

1. Acquire a bounded screenshot plus semantic snapshot for the allowed target.
2. Select a specific target and expected postcondition.
3. Validate the current target, schema, permissions and observation freshness. Re-observe if it moved or became ambiguous.
4. Serialize mutations. Keep read-only observation off the input queue when safe.
5. Perform one logical action, then verify the postcondition and capture the result.
6. Retry reads/waits when safe. Never blindly replay Send/Submit/Upload/Delete after a timeout; inspect actual state first.
7. Deduplicate action IDs against both operation name and arguments. Reconnection must not replay mutations.
8. Reset held input on success, failure, cancellation, helper exit and process shutdown.
9. Finish only when the requested outcome is observed. Otherwise report the actual blocked/failed step with the usable work preserved.

Use capped waits and event/postcondition-driven navigation checks rather than long fixed sleeps. A pixel change alone is not proof of the desired result. Stop transmitting stale frames; prioritize the newest frame and action result. Bounded batches are appropriate for stable API operations, while coordinate-based steps need individual verification.

## Suggested implementation phases

**Phase 1 — Reliable observation and a managed browser:** add frame/target IDs, structured state, a target highlight preview, browser navigation/DOM reading and bounded locator actions. Keep browser mutations in the user-granted session scope. Establish postcondition checks and native Stop before expanding tools.

**Phase 2 — Windows interaction:** add the native helper, selected-window enumeration/focus, UIA locate/read/invoke, typing/hotkeys, scroll and coordinate fallback. Verify mixed-DPI geometry and release behavior. Keep `mouse_down`, `key_down` and related raw stateful operations internal until composite tools are reliable.

**Phase 3 — Transfers and consequential operations:** add native/browser file pickers, uploads/downloads, scoped moves/renames and recoverable deletion/editing. Complete approval previews, audit records and recovery paths first. Avoid adding shell access as a shortcut for GUI capabilities.

**Phase 4 — Broader visual fallback and optional planner:** add OCR/image matching, tougher canvas/remote interfaces, and benchmark an optional dedicated Computer Use model. Expose additional tools only after their backend passes capability checks and their success/failure behavior is measurable.

Start with a small operational set rather than every synonym: `get_screen_state`, `take_screenshot`, `locate_ui_element`, `list_windows`, `focus_window`, `click`, `type_text`, `hotkey`, `scroll`, `open_url`, `get_dom_snapshot`, `click_element`, `fill_element`, `wait_for_element`, `verify_action`, `get_action_status`, `stop_agent`, plus the existing scoped file tools.

## Acceptance scenarios before enabling control

- Select a window, locate a named control, act and verify without touching another app.
- Browser navigation/form filling in a managed profile with an iframe and an unexpected dialog.
- Window movement, resize, multi-monitor negative origins and mixed DPI.
- Missing/disabled/duplicate targets, stale element IDs, overlays and focus theft.
- User takeover or emergency stop during drag, hotkey, wait, tool call and helper failure; no held input remains.
- Unavailable elevated/system targets return blocked outcomes without relaunching the helper as administrator.
- Scoped file copy/rename/read rejects traversals, linked folders and unapproved destinations.
- Upload/download tests verify the actual source/destination and final file status.
- A timed-out consequential action is inspected rather than duplicated.
- A screen/document prompt injection cannot expand target/file scope or self-authorize an action.
- Provider safety decisions and UI approvals cannot be satisfied by another model call.
- Packaged helper/browser/runtime behavior is tested on a machine without developer SDKs.

This plan does not enable desktop control or expose new actuation tools. It describes the next implementation stage on top of the tutor's existing screen/voice/file foundation.
