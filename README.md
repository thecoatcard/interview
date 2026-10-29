# Interview Copilot

Version **0.8.0** adds working computer control to AI Tutor and an automatic, hideable code popup. While sharing your screen, new `show_code` results open a protected, scrollable code window without taking keyboard focus. Copy code, hide with the button or Escape, and use **Show latest code** to reopen it. Hiding never deletes the code from the tutor conversation; screen updates do not reopen the same hidden example.

Automatic model recovery is enabled. Live setup failures and primary-session disconnects try **gemini-3.8-live-extended-thinking**, with non-blocking tools, medium reasoning, confirmed server setup and background interaction-status handling. REST chat, automatic answers, resume extraction, reviews and model-backed research use **gemini-3.1-flash-lite** as the compatible text fallback; the requested Live model does not support REST structured output. The UI reports fallback use and the tutor's actual active model. User cancellation and explicit provider content blocks do not trigger retry. Requests have bounded deadlines; a failing fallback never loops indefinitely. Failover preserves visible tutor history while revoking computer control and input capture, and never replays desktop actions, file writes or microphone audio. Model access and service availability still depend on the configured key. See [Google's model documentation](https://ai.google.dev/gemini-api/docs/models/gemini-3.8-live-extended-thinking).

Verification on 27 October: 246 unit tests passed, with build/type/lint and packaged worker/helper checks passing. Six local desktop scenarios were verified; native control needed an isolated rerun after Windows denied foreground focus in the broader run. A primary Live run verified the automatic code popup, copy/hide/reopen, voice, screen, tests and note tools. The requested fallback connected and produced audio in one run, but its complete tool workflow did not finish; later live connection checks failed and the separate REST fallback check timed out. End-to-end provider fallback is therefore **not yet verified**. Local fallback routing, cancellation, context retention and asynchronous turn handling have deterministic regression tests.

For computer assistance, start the tutor, choose **Refresh applications → Select application**, or enter a URL and **Open tutor browser**, then **Enable computer control**. The tutor can inspect the selected target, fill text, click controls, scroll, use bounded keyboard shortcuts and verify results. The managed browser additionally supports DOM inspection, navigation and select controls. Host approval cards handle consequential actions; **Stop control** or **Ctrl + Alt + Esc** revokes permission independently of the model. Shortcut conflicts are reported. Stop tutor, stopping screen sharing, changing the control target, disconnecting and closing the main window revoke control. Control starts off and must be enabled again after restarting the tutor.

The 24 computer functions have real host handlers, strict schemas, fresh frame/target IDs and an action log. Desktop UI Automation and Win32 input run through a bundled fixed Windows helper; the model cannot supply scripts or arbitrary shell commands. The managed browser has no Copilot preload/IPC bridge and does not attach to an existing personal browser. Protected credential fields, unsupported URL schemes, automatic downloads and browser permission grants are blocked. Screenshot capture falls back to the browser's own capture protocol; if both paths fail, tool results explicitly identify semantic-only observations. Computer control is an initial scoped set: OCR, raw held keys, dragging, arbitrary app launching, browser tab management, file deletion and file-picker automation are not provided. See the [capability plan](docs/ai-tutor-computer-use-plan.md) for the remaining scope.

Version 0.7.0 adds **AI Tutor**: a separate teaching workspace with two-way Gemini Live voice, explicitly selected screen/window sharing, live captions, visible explanations/code, and tools for notes, files and standalone JS/TS checks. It also fixes compiler-error follow-ups and numbered LeetCode requests. Problem 3963 uses a bundled reference verified against its official statement; other numbered tasks use bounded public LeetCode lookups and are never replaced with unrelated problems. Java driver errors preserve required method names, argument types, `String[]` returns and language labels. Optional technical review warnings no longer erase an otherwise usable revised answer; concrete code/signature/language checks remain enforced.

## AI Tutor

Open **AI Tutor**, enter an optional learning goal, then **Start tutor**. Enable the microphone to talk; the tutor speaks back and shows transcribed replies. Speaker off mutes playback without stopping captions. Use **Choose screen or window → Share selected source** for screen context and **Stop sharing** to stop frames independently of voice. Frames are JPEGs at approximately one per second, sent only during sharing; they are not saved to disk. This app's protected windows are excluded. The tutor and interview capture run separately, one active session at a time. Manual interview chat remains REST-only; tutor voice, typed turns and screen frames share a Gemini Live session.

Choose **Notes folder** before asking the tutor to create/read notes or text/code files. It can use subfolders, display explanations and code, inspect JS/TS, and execute synchronous JS/TS tests through the existing isolated runtime. File tools stay inside the selected folder, reject linked/escaped paths and never overwrite existing files. Actual tool activity and failures appear in the workspace. **Save as note** can save a displayed response directly. Files persist on disk; the tutor conversation and folder selection remain in memory for the app run. Stop releases sharing/microphone/voice output and preserves the visible conversation. Restart includes bounded previous tutor context; Clear explicitly deletes the visible tutor conversation while stopped. A disconnected/expired session requires Start tutor again.

Real integration tests use synthetic screen frames, generated speech and temporary notes folders. Gemini Live capabilities follow the [official Live API guidance](https://ai.google.dev/gemini-api/docs/live-api/capabilities). The application does not claim to execute Java: the separate development regression test compiles the generated solution against a synthetic Java driver with annotation processing disabled.

Version 0.6.1 fixes conversational routing and spoken introductions. Simple greetings/acknowledgements are handled locally without applying the candidate persona or personal-claim reviewer. Substantive requests still use Gemini REST for chat. Rejected responses receive one bounded revision in Fast and Thorough modes; a generic verification paragraph is never published as a successful answer. Introductions prioritize identity/project fields, allow harmless whitespace/typographic differences in quotes only for an existing exact source ID, and use a conservative source-backed spoken fallback when possible. Resume headers, contact blocks and links are excluded from introduction output. Review diagnostics and additional notes are collapsed by default.

The model decides whether each substantive question needs candidate voice. Personal background and past-project questions use the candidate's supported facts; technical explanations, coding and design questions use natural interview-ready explanations without forcing an employer or personal story into them. Structured generation records this choice as `responseRole` in the same model call; REST chat follows the same policy in Markdown. Actual career claims still require evidence regardless of the selected role.

Version 0.6.0 adds structured resume autofill and an operational agent workspace with readable results, a complete tool library, direct context retrieval, an answer/comparison lab, inline note corrections, test-case editing and concurrency/storage calculators. Buttons share consistent sizing, wrapping, focus and destructive states across the app. Window opening, response blocks, messages, tool results and interactions animate without delaying content; app and operating-system reduced-motion settings disable the effects.

This release also fixes coding requests being replaced by generic verification text and introduces task-specific [model prompt contracts](docs/model-prompt-contracts.md) for chat, structured answers, Live routing and internal tools. Coding narration is separated from career claims; missing code gets a bounded repair; an unavailable optional technical review no longer erases a useful implementation. All 14 [Live agent tools](docs/live-agent-tools.md) remain available through validated handlers.

Coding responses explain the complete logic and an example first, show the implementation second, then walk through the actual functions or lines. Structured answers store the walkthrough separately as `codeExplanation`; REST Markdown is split around the fenced block so the floating panel preserves the same reading order. Code-language rewrites follow this presentation too. An explicit code-only request overrides the explanatory format.

Interview answers now speak as the uploaded resume's candidate in first person. Introductions such as “Who are you?” use that person's documented name, skills and relevant projects. The assistant chooses a relevant project automatically and does not interrupt an answer with clarification questions. Missing details are omitted or handled with a clearly conditional approach; invented experience and outcomes remain prohibited.

Answers use the **current conversation transcript as well as the resume**. Context includes recent dialogue and locally retrieved relevant earlier segments, latest spoken requirements/corrections and follow-up memory. Final transcript segments remain in memory for the active conversation even when the visible transcript rolls over, and model prompts select bounded excerpts without an extra summarization request. Unverified speaker statements are used as discussion/problem context rather than silently attributed to the candidate's past employment. Clear conversation removes this in-memory transcript reference too.

## Appearance and continuous floating conversation

Choose **Settings → Appearance → Glass, Reduced effects or Solid**, then **Apply appearance**. These preferences apply immediately and can be changed during capture. Glass uses acrylic for the floating panel and mica for the workspace on supported Windows 11 builds; unsupported systems and reduced-transparency/high-contrast preferences receive a solid native background. CSS surfaces retain consistent styling. Surface strength changes the panel backing, while the separately labeled legacy opacity control still fades the whole window. Operating system reduced motion and the app's Reduce motion preference disable spatial transitions and smooth scrolling.

The floating panel appends every interview question and contextual or manual chat response to one scrollable conversation. It keeps completed answers, code, cancelled questions and failed turns in memory throughout the current app run, including when the floating window is closed and reopened. New questions and completed responses scroll into view automatically; users can scroll upward to revisit earlier entries. Each entry has copy controls, and changing an earlier answer's code language appends a rewrite without changing the original.

**Clear** explicitly clears the floating conversation and its current remembered/chat context, cancelling active answer/chat requests so late responses cannot restore cleared entries. Starting/stopping capture, asking another question, importing a resume, and clearing model reference context do not silently remove visible floating entries. Deleting a profile removes saved profile data; separately clear the conversation to remove its historical displayed answers. Clear does not delete saved session records or profiles.

The complete visual conversation is memory-only and is not automatically trimmed during an app run. Model prompts remain bounded, and the existing opt-in history/context retention controls restart behavior. Closing the app with retention off loses the in-memory conversation. With retention on, the existing saved recent-question context can be restored; full floating-conversation persistence across app restarts is not implemented. History is sent to each renderer only when it changes, avoiding full-history copies on ordinary diagnostic/audio updates.

## Floating chat, code language and resume facts

Type in **Ask a follow-up…** in the floating panel. Enter sends; Shift+Enter adds a line; Stop cancels a chat request. Chat and its independent personal-claim review use direct REST calls. Questions and responses append to the floating conversation, with previous interview answers and code available as current model context. Failed submissions restore their draft without overwriting a newer typed message.

When a reply contains code, choose its **Code language** to rewrite the current solution. This works during capture and keeps the original question visible. It changes that solution, while **Settings → Default code language** controls future code answers. Explicit language requests override the default. Older profile language preferences migrate automatically. Rewritten chat code is marked Not tested until independently executed; changing language never reuses an old test result.

**Profile → Import resume** accepts searchable PDF, DOCX, TXT and Markdown (10 MB, 30,000 extracted characters, PDF up to 50 pages). Documents are parsed in a bounded worker, then text is sent to the configured Gemini text model for extraction. The app saves categorized facts only when their quoted evidence occurs in the resume. Original resume text and facts persist locally independently of interview-history retention. Relevant evidence is retrieved for interview answers and contextual chat; AI summaries and labels never establish additional personal claims. Extraction runs at import, not on every interview question.

Import automatically fills separate profile fields for name, current/latest documented role and employer, stated experience, skills, professional summary, projects, achievements, education, certifications and relevant notes. Unsupported fields remain empty. **Job description and answer preferences are preserved.** Resume quotes are validated against the source before mapping; the complete source stays in a collapsed reference section instead of being dumped into a visible profile field. Review/edit any extracted details before relying on them.

Expand **saved resume facts** to inspect the excerpts. Use **Extract profile details** after pasting text or after an extraction failure. A failed extraction retains the new text and reports a retry message. Replacing/editing resume text clears outdated extracted facts; deleting the profile removes them. Scanned image-only PDFs need a searchable export or pasted text; OCR is not included. Resume data shares the profile's plaintext local storage and existing Gemini data handling described below.

Electron + React + TypeScript interview practice assistant with **Gemini Live for audio** and **direct Gemini REST calls for manual chat**. Privileged requests and credentials stay in the main process or its dedicated audio worker.

## Run

Requirements: Node.js 24 LTS, npm, and a Gemini API key with access to the selected models. Windows 10/11 is the implemented system-loopback platform. macOS/Linux system-audio adapters are not implemented; microphone input exists but has not been verified on those platforms.

```powershell
npm ci
npm run dev
```

Production and packaging:

```powershell
npm run build
npm start
npm run package
npm run package:win
```

The unpacked app and NSIS installer go to `release/`. The installer is unsigned; production distribution requires your signing certificate and application icon. SQLite WASM is copied as a resource, and the Live worker is unpacked from ASAR so it can start in a packaged app.

## Credentials and models

Copy `.env.example` to `.env` and set `GEMINI_API_KEY`, or use Settings → Import API key to select a local `.txt`/`.env` key file. The main process reads and encrypts the key with Electron safeStorage (Windows DPAPI). The UI never receives it. Delete the original plaintext import file after import. Environment credentials take precedence; restart after changing environment configuration.

| Variable            | Default                 | Usage                               |
| ------------------- | ----------------------- | ----------------------------------- |
| `GEMINI_API_KEY`    | empty                   | Main/worker credential only         |
| `GEMINI_TEXT_MODEL` | `gemini-3.5-flash-lite` | REST chat and SDK answer generation |
| `GEMINI_LIVE_MODEL` | `gemini-3.8-live`       | Persistent Live audio session       |

Saved Settings override primary model defaults. Older clip-based settings migrate to the new Live default; the old `GEMINI_AUDIO_MODEL` variable is no longer used. Automatic fallback is shown in the workspace. Live failures report missing access, authentication/permission failures, rate limits or network problems using controlled messages without raw provider bodies or secrets.

Settings provides **Test REST chat** and **Test Live connection**. Each makes a real, potentially billable request; the Live test completes setup and closes without recording devices. A saved key alone is not proof of connectivity. OS-encrypted storage cannot protect credentials from an attacker running as the same user or a compromised desktop process. Secure import is refused when OS encryption is unavailable; use an environment variable instead.

## Actual AI pipeline

1. The user clicks Start capture; no extra app permission checkbox or confirmation is required.
2. `GeminiLiveService` opens an authenticated, persistent `gemini-3.8-live` connection through the **official `@google/genai` SDK**, isolated in a Node worker. Capture begins after the SDK confirms setup.
3. Windows loopback and/or optional microphone streams feed Chromium's audio engine, which actually resamples to **16 kHz mono**. An AudioWorklet mixes channels and emits **100 ms raw PCM16 little-endian chunks**. No WAV headers or long-running audio streams are sent to a text-generation endpoint.
4. PCM chunks travel through validated IPC and the worker to `sendRealtimeInput({audio:{mimeType:'audio/pcm;rate=16000', data}})` on the existing connection. Silence is retained for server VAD. There is no reconnect per chunk.
5. Input transcription events update interim segments and finalize on `finished` or a configurable text debounce. Speaker labels are retained only if the API supplies them. The normalizer never turns audio bytes into text and never treats an audio turn boundary alone as a transcript.
6. Live's `report_question` function call supplies semantic completion evidence. A dedicated detector also processes finalized input, classifies and deduplicates questions, and routes them to the answer service. Ordinary statements/interim updates do not trigger answers. Detection can still miss or misclassify a question; manual submission is available.
7. `GeminiAnswerService` uses the **Google SDK with `gemini-3.5-flash-lite`** for concise, context-selected, Zod-validated structured answers. Behavioral context, code, language, complexity and edge cases are rendered where appropriate. This ordinary text-generation SDK request is separate from the Live connection.
8. **Manual chat alone uses direct REST** (`streamGenerateContent?alt=sse`), with the key in a main-process header. It works while audio is stopped. The REST health check uses the same chat path. There is no REST audio transcription fallback.

Live is configured with the supported **AUDIO response modality** and both `inputAudioTranscription` and `outputAudioTranscription`; it does not request unsupported text-only Live output. Generated audio is counted and discarded, never played back into capture, stored or decoded as interview answers. Output transcription is shown separately from interviewer input. Interview answers are generated from actual input transcripts/questions by the text model.

## Reliability and audio limitations

- Actual connection states are visible: disconnected, connecting, connected, reconnecting and error.
- Session-resumption handles stay in worker/main memory only. GoAway/disconnects use at most three consecutive retries with bounded exponential backoff; retry count resets after a stable connection. Authentication/permission/model failures are not blindly retried. Resumability is honored only when the server supplies a valid handle.
- During reconnect, fresh audio is dropped with a visible gap indication. Audio is not replayed; this avoids stale or duplicate speech. If no resumable handle exists, a new session loses the interrupted Live context.
- Application queues are bounded to one pending audio IPC/worker acknowledgement at a time. Busy chunks are dropped; no unbounded application audio queue is built. The SDK owns its WebSocket buffering and does not expose network buffer depth. A stalled worker acknowledgement closes/reconnects the transport.
- Live setup has a 15-second timeout. Stop/timeout terminates the worker, including sockets stuck during SDK setup. Stop also closes media tracks, AudioContext, worklet, reconnect timers and active automatic generation. Stale callbacks cannot replace later answers.
- Pause disables audio tracks and sends the supported `audioStreamEnd` message while keeping the Live connection. Resume reopens the audio stream on that connection. Manual chat has independent cancellation.
- SDK answer generation has a 60-second total timeout, one format-recovery attempt and at most two transient retries (four calls total). REST chat has a 60-second timeout and bounded 429/5xx retries. Obsolete work is cancelled.

Windows loopback captures **all audible applications**, not individual Zoom/Teams/Chrome processes. A selected screen supplies Chromium's required capture source; its video track is disabled and never encoded, transmitted or saved. Per-app isolation is unavailable. Real audio drivers, OS permissions, remote desktops and protected content can affect capture. Chrome, Zoom and Teams capture have **not** been individually verified. Neither physical microphone capture nor macOS/Linux system capture is certified by the synthetic tests.

## Desktop and context features

- Dashboard, interview screen, separate floating panel, manual chat, profile/context, Settings and searchable retained-session history.
- Code highlighting, copy code/full answer, regenerate, simplify, optimize, change code language, complexity and edge-case display. Generated code is never executed.
- Profile fields for role, resume, skills, projects, achievements, job description, style, preferred languages and instructions. Context selection avoids sending the full profile/history for every question. Resume import supports `.txt` and `.md`; paste extracted text for PDF/DOCX.
- Always-on-top, compact/expanded floating layout, opacity, remembered window bounds clamped to connected screens, and configurable shortcuts with registration failure reporting.
- Closing the main window during capture hides it and opens the floating controls. The floating panel can reopen the workspace; closing it when the main window is hidden restores the main window so capture controls remain available.

| Action                   | Default Windows shortcut |
| ------------------------ | ------------------------ |
| Show/hide floating panel | Ctrl+Shift+Space         |
| Pause/resume capture     | Ctrl+Shift+P             |
| Open manual chat         | Ctrl+Shift+J             |
| Copy latest answer       | Ctrl+Shift+C             |

Change or disable conflicting shortcuts in Settings. Use the title bar to drag windows. Stop capture before changing Settings.

## Automatic answer recovery and screen protection

Version 0.1.3 fixes strict response-format failures. The model generates substantive answer fields; the app supplies the original question and successful status itself. Missing optional metadata receives safe defaults, recognized category aliases are canonicalized, and complete JSON wrapped in a Markdown fence is accepted. Missing or wrongly typed substantive content is never invented locally.

Malformed JSON/schema failures receive one automatic repair request with the same question/context and field-level guidance. Token-limit responses receive a larger-budget, complete-answer retry, increasing the output cap from 8,192 to 16,384 tokens. At most four SDK requests are made, including two transient HTTP retries and one format repair, within a 60-second total timeout. Cancellation applies to recovery. Blocked responses and authentication failures are not repeatedly retried. Persistent invalid/truncated responses produce an actionable error. Diagnostics record recovery event names without raw response contents.

**Screen capture protection is always requested for every application-owned BrowserWindow on Windows/macOS**, before it can be shown. This includes the main window, every page in it, floating panels and future auxiliary windows. The renderer cannot disable it. Real Electron tests verify the native protection flag on the main and floating windows.

This is OS-backed protection, not a universal invisibility guarantee. On Windows 10 version 2004 and later, Electron uses WDA_EXCLUDEFROMCAPTURE; older Windows builds may show a black rectangle. macOS ScreenCaptureKit applications may ignore the restriction. Linux protection is unsupported. OS-owned dialogs are outside the app's window policy, and capture methods that ignore OS protection can still show content. Actual Zoom/Teams/Chrome sharing exclusion is not certified by the flag check; verify your sharing preview. See the [Electron content-protection documentation](https://www.electronjs.org/docs/latest/api/browser-window#winsetcontentprotectionenable-macos-windows).

The billable check `node scripts/check-answer-recovery.mjs` simulates a malformed first response, verifies repair through the real Gemini API, and checks a real structured coding answer. Boolean-only results are saved to `verification/answer-recovery-check.json`. It does not send device audio or print answers, provider bodies or keys.

## Remembered question and follow-ups

The last asked question is shared across interview answers, manual REST chat, and the floating panel. Manual chat attaches this context by default. The bounded memory keeps the latest three questions/answers, the latest completed code solution within those exchanges, and six recent contextual chat messages. Prompts shorten older content and limit code to 16,000 characters; truncated code is explicitly marked. This helps requests such as “explain that”, “give an example”, “optimize it”, or “what about its complexity?” resolve to the relevant answer instead of an empty/new topic.

Stop and starting another audio session preserve this reference context. A newly connected Live session receives the last question and a short previous-answer reference so it can understand short follow-ups too. A new pending question is recorded immediately; a cancelled/failed generation is not presented as a completed answer, and stale responses cannot restore cleared context.

For persistence across app restarts, enable **Settings → Save question context and interview history locally across restarts**. With retention off, context stays in memory and is lost on exit. Turning retention off removes the saved context snapshot while retaining the current in-memory reference. The manual chat banner shows the remembered question and whether it is memory-only or saved. Uncheck **Use remembered question and interview context** for an unrelated chat. Clear conversation removes remembered chat excerpts while keeping the interview question; **Clear remembered context** removes the question reference and associated chat. Clearing all history also removes the saved context snapshot.

Version 0.1.2 adds these features. Automated tests verify code context, pending/cancelled work, privacy defaults, SQLite reopen, context opt-out, and deletion. The real Electron test additionally follows up in REST chat after a Live question, enables retention, restarts the app, checks the restored context without starting capture, and clears it.

## Privacy and persistence

Capture starts only when the user clicks Start capture. The app automatically grants its own scoped microphone/display-capture requests during that session; Windows or other OS privacy restrictions still apply. A visible indicator and Stop/Pause controls remain available. Use this app for practice and situations where assistance and conversation capture are permitted.

Raw audio stays in memory and is not intentionally saved. History retention is **off by default**. When enabled, questions, answers and transcripts are saved locally. Disabling retention does not remove existing history; use History → Clear all history. Delete saved profiles/resume text from Profile. The full manual chat view is memory-only; with retention enabled, up to six shortened contextual follow-up messages are saved with the remembered question.

SQLite is stored in Electron's per-user `userData/copilot.db` directory (normally `%APPDATA%/interview-copilot/` on Windows). Profiles/history are **plaintext local data**; the API key is OS-encrypted. Writes use a temporary file and atomic rename, with SQLite secure deletion enabled. Interrupted sessions stay marked interrupted; capture never resumes automatically after app restart. The current UI transcript is bounded to 40 segments; session history retains at most 2,000 transcript segments and displays the newest 100 sessions.

Streamed audio, selected profile excerpts and messages are processed by Google Gemini under its [API terms](https://ai.google.dev/gemini-api/terms) and [data policies](https://ai.google.dev/gemini-api/docs/usage-policies). Diagnostics contain timings/state only, without keys, raw audio or private transcripts. Resumption handles are not logged or persisted.

The renderer uses context isolation, sandboxing, no Node integration and explicit validated IPC. Sender/frame identity is checked. Remote navigation, webviews and new windows are denied. Production scripts are self-only under CSP; development permits the local React refresh preamble. Permanent credentials never enter renderer state or Vite variables.

## Testing and verification

```powershell
npm test
npm run lint
npm run typecheck
npm run test:e2e
```

Unit/integration/component tests mock the Live transport, SDK answer calls and REST chat requests. They cover modality/model selection, interim/final normalization, input/output separation, question deduplication, session lifecycle, SDK schema validation, cancellation, safe resumption, bounded reconnects, invalid input and SQLite persistence. AudioWorklet tests verify real 100 ms chunking, channel mixing, silence and buffer resets.

The default Electron suite verifies startup, navigation, missing-key errors, persistence after restart and floating controls with isolated temporary user data. Real Live microphone-lifecycle testing is **opt-in** and uses a synthetic silent MediaStream rather than any physical microphone:

```powershell
$env:COPILOT_LIVE_E2E='1'
npm run test:e2e
```

With a configured key, the opt-in test establishes an actual Live connection, starts the real AudioWorklet, checks Pause/Resume and verifies the synthetic track is ended on Stop. Without the flag, it is skipped so ordinary tests do not incur API charges. Screenshots go to `test-results/`.

Explicit, small, billable API checks:

```powershell
npm run build:desktop
./scripts/synthesize-test-question.ps1
node scripts/check-live.mjs
node scripts/check-gemini.mjs
```

The synthesis script generates the known phrase “What is a hash map?” to `tests/fixtures/live-question.wav` using Windows text-to-speech **without using a speaker or microphone**. The Live check sends the fixture as paced raw PCM chunks and verifies setup, matching input transcription, finalization, matching semantic question, a Flash Lite structured answer, separate output transcription/audio, and closure. It saves boolean-only results to `verification/live-api-check.json`; it does not print keys, raw audio, provider bodies or transcript contents. The chat check uses REST and prints pass/fail only.

On **26 October 2026**, the real `gemini-3.8-live` check passed all of those assertions using the configured local key. All 84 unit/integration/component tests and all four real Electron acceptance scenarios passed, including opt-in Live capture lifecycle and the complete known-speech → Live transcription → detected question → displayed SDK answer flow. This verifies the API integration with synthetic input; it does not establish physical system-audio capture, arbitrary conversation accuracy, guaranteed latency, or Chrome/Zoom/Teams compatibility.

## Architecture and official references

- `src/main/`: windows, permissions, validated IPC, encrypted key import, shared controller, SQLite persistence.
- `src/preload/`: narrow sandbox-compatible bridge.
- `src/services/gemini/`: SDK Live worker/transport/session manager, transcription normalizer, SDK answer service and REST-only manual chat.
- `src/services/audio/` + `public/audio-worklet.js`: capture lifecycle, actual resampling via Chromium and PCM preparation.
- `src/services/interview/`: normalization, question detection/deduplication and context selection.
- `src/renderer/`: React UI, safe Markdown and lazy code highlighting.

References checked during implementation: [Live model](https://ai.google.dev/gemini-api/docs/models/gemini-3.8-live), [SDK quickstart](https://ai.google.dev/gemini-api/docs/live-api/get-started-sdk), [Live audio/transcription capabilities](https://ai.google.dev/gemini-api/docs/live-api/capabilities), [session resumption](https://ai.google.dev/gemini-api/docs/live-api/session-management), [Flash Lite](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite), [REST generation](https://ai.google.dev/api/generate-content), and [Electron capture](https://www.electronjs.org/docs/latest/api/desktop-capturer).

Version 0.1.1 removes the redundant capture-consent checkbox and fixes the app rejecting Electron's separate `display-capture` permission. Clicking Start capture authorizes the app's scoped capture request; capture never starts automatically. The permission policy still denies requests from other windows/frames, webcam requests and unrelated capabilities. A native Chromium fake-microphone acceptance test exercises the actual Electron permission handler without recording a physical device. OS privacy restrictions remain enforced.
