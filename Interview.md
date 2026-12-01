# Interview Copilot — Architecture & Documentation

**Version:** 0.8.0  
**Last Updated:** 2026-10-29

---

## 1. Executive Summary

**Interview Copilot** is a **local-first, cross-platform desktop application** built with **Electron + React + TypeScript** that serves as an AI-powered interview practice companion. It leverages **Google Gemini's Live API (WebSocket streaming)** and **REST APIs** to provide:

- **Real-time audio capture & transcription** (Windows system loopback + microphone)
- **Live interview question detection** → automatic grounded answer generation
- **Floating "stealth" panel** for unobtrusive assistance during live interviews
- **Manual chat & structured answer modes** for practice/preparation
- **AI Tutor mode** with screen-sharing, computer control (Windows), and code execution
- **Agentic tool use** (resume evidence retrieval, official docs search, code testing, note-taking)
- **Local SQLite storage** (via sql.js/WASM) for profiles, history, and session records

**Key Design Principles:**
- **Local-first privacy**: API keys encrypted via OS secure storage (DPAPI/Keychain/libsecret); no telemetry
- **Bounded generation**: Two-pass answer pipeline (generate → review/revise) with evidence grounding
- **Graceful degradation**: Model fallbacks (Live extended-thinking → flash-lite), offline-capable UI
- **Security hardened**: Context isolation, sandboxed renderers, CSP, no nodeIntegration in renderer

---

## 2. High-Level Architecture

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                              ELECTRON MAIN PROCESS                          │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐   │
│  │  Controller  │  │GeminiLiveSvc │  │GeminiAnswerSvc│ │  TutorSession │  │
│  │  (orchestrator)│ │ (WebSocket)  │  │   (REST)     │  │  (Live+Tools) │  │
│  └──────┬───────┘  └──────┬───────┘  └──────┬───────┘  └──────┬───────┘   │
│         │                 │                 │                 │            │
│  ┌──────▼─────────────────▼─────────────────▼─────────────────▼───────┐   │
│  │                    SERVICE LAYER (src/services)                     │   │
│  │  ┌─────────┐ ┌─────────┐ ┌─────────┐ ┌─────────┐ ┌─────────┐      │   │
│  │  │ agent/  │ │ gemini/ │ │interview│ │ resume/ │ │ tutor/  │      │   │
│  │  └─────────┘ └─────────┘ └─────────┘ └─────────┘ └─────────┘      │   │
│  └────────────────────────────────────────────────────────────────────┘   │
│         │                 │                 │                 │            │
│  ┌──────▼─────────────────▼─────────────────▼─────────────────▼───────┐   │
│  │                      INFRASTRUCTURE                                 │   │
│  │  ┌─────────┐ ┌─────────┐ ┌─────────┐ ┌─────────┐ ┌─────────┐      │   │
│  │  │storage  │ │computer │ │ audio   │ │secure-key│ │ preload │      │   │
│  │  │(sql.js) │ │(Win/PS) │ │capture  │ │(DPAPI)  │ │(bridge) │      │   │
│  │  └─────────┘ └─────────┘ └─────────┘ └─────────┘ └─────────┘      │   │
│  └────────────────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │ IPC (contextBridge)
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                         RENDERER PROCESS (React 19)                         │
│  ┌─────────────────────────────────────────────────────────────────────┐   │
│  │  App.tsx — Pages: Overview | Interview | Manual Chat | Profile    │   │
│  │           History | Settings | Agent Tools | Floating Panel       │   │
│  └─────────────────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────────────────┘
```

**Process Model:**
- **Main** (`src/main/main.ts`): Window lifecycle, audio capture coordination, Gemini Live/REST services, Controller, ComputerBroker (Windows automation), TutorSession, secure storage, system tray, global shortcuts.
- **Preload** (`src/preload/index.ts`): Secure `contextBridge` exposing typed `window.copilot` API (state, command, onState, onAction, onTutorAudio).
- **Renderer** (`src/renderer/`): React SPA with hash-based routing (`#floating`, `#tutor-code`, default). Three windows: **Main**, **Floating** (always-on-top, content-protected), **Tutor Code Popup**.

---

## 3. Core Modules — Main Process

### 3.1 `Controller` (`src/main/controller.ts`) — Central Orchestrator

**Responsibilities:**
- Owns **`AppState`** (single source of truth) and publishes via `broadcast()` to all windows
- Manages **interview session lifecycle**: `start()` → `live.start()` → `transcript()` → `detectQuestion()` → `answer()` → `review()` → `emit()`
- **Two-pass answer pipeline**:
  1. **Generate** — `GeminiAnswerService.answer()` with context + tools (agent)
  2. **Review** — `GroundingReviewer.check()` validates claims, constraints, code contracts, language compliance
  3. **Revise (optional)** — If unsafe or context changed, retry once with repair instructions
- **Agent tool dispatch** (`AgentDispatcher`): `get_interview_context`, `find_resume_evidence`, `get_previous_answer`, `prepare_answer`, `request_clarification`, `get_recent_transcript`, `evaluate_options`, `estimate_capacity`, `search_official_docs`, `propose_note`, `propose_correction`, `run_code_tests`, `inspect_code`, `retrieve_prepared_material`
- **Background code verification** for JS/TS (QuickJS WASM) — non-blocking, updates answer post-hoc
- **Conversation memory** (`ConversationMemory`) — last 3 exchanges + 6 follow-ups, persisted if `retainHistory`
- **Session recording** (`SessionRecord`) — transcripts, answers, title auto-generated from first question

**Key State Fields:**
```typescript
capture: "STOPPED" | "STARTING" | "CAPTURING" | "PAUSED" | "ERROR"
liveStatus: "DISCONNECTED" | "CONNECTING" | "CONNECTED" | "RECONNECTING" | "ERROR"
questionState: "IDLE" | "TRANSCRIBING" | "POSSIBLE_QUESTION" | "QUESTION_CONFIRMED" | "GENERATING_ANSWER" | "ANSWER_READY" | "ERROR"
floatingHistory: FloatingTurn[]  // unified interview+chat+rewrite history for floating panel
```

### 3.2 `GeminiLiveService` (`src/services/gemini/live-session.ts`)

- **WebSocket connection** to Gemini Live API via `LiveConnector` (spawned worker process)
- **Session resumption** via handles for seamless reconnection
- **Audio streaming**: 100 ms PCM chunks → Live API; server VAD (600 ms silence, 200 ms prefix)
- **Transcription**: Interim + final input transcription → `TranscriptNormalizer` → debounced segments
- **Tool calling**: Non-blocking `report_question` + agent tools; early responses queued during reconnection
- **Fallback**: On persistent failure, switches to `gemini-3.8-live-extended-thinking` (configured in `model-fallback.ts`)
- **Events**: `status`, `transcript`, `question`, `output`, `audio`, `error`, `gap`, `tool`

### 3.3 `GeminiAnswerService` (`src/services/gemini/answers.ts`)

- **REST-based structured answer generation** using `GeminiTextService`
- **Streaming preview** (fast mode): Technical preview tokens → `answerPreview` state for immediate floating panel feedback
- **Policies injected**: `interviewResponsePolicy`, `floatingAnswerPolicy`, `codingTaskPolicy`, `chatFormatPolicy`, `codeTestPlanningPolicy`, `optionsEvaluationPolicy`, `humanSpokenRealismPolicy`
- **Model fallback**: `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` on quota/errors

### 3.4 `AgentDispatcher` + Tools (`src/services/agent/`)

| Tool | Purpose | Budget |
|------|---------|--------|
| `get_interview_context` | Current profile, active notes, question | — |
| `find_resume_evidence` | Exact candidate-supplied facts (no inference) | — |
| `get_previous_answer` | Retrieve prior Q/A for follow-ups | — |
| `prepare_answer` | **Recursive**: triggers Controller's answer pipeline | 120s, max 3 rounds |
| `request_clarification` | Auto-resolve missing context (no user interruption) | — |
| `get_recent_transcript` | Bounded recent speech segments | — |
| `evaluate_options` | Compare 2-5 approaches against requirements | 25s |
| `estimate_capacity` | Validated arithmetic with units | — |
| `search_official_docs` | Version-specific public tech facts (opt-in) | 25s |
| `propose_note` / `propose_correction` | Tentative notes from transcript/evidence | — |
| `run_code_tests` / `inspect_code` | QuickJS WASM execution/type-check | 8s |
| `retrieve_prepared_material` | Search imported project/job/study docs | — |

**Safety**: Tool budget (6 calls / 150s / 3 answer rounds), context revision checks, output size limits (16 KB JSON), Zod validation on all inputs/outputs.

### 3.5 `GroundingReviewer` (`src/services/agent/grounding.ts`)

- **Post-generation audit** of every answer:
  - Personal claim verification (must cite resume evidence)
  - Code contract compliance (LeetCode signatures, compiler contracts)
  - Language adherence (explicit request vs. model output)
  - Required code presence
  - Background test results (if available)
- **Output**: `ReviewResult { safe, personal, evidenceIds, warnings[], clarification }`
- **Clarification flow**: If `needs-clarification`, sets `knowledge.state.clarification` → UI shows `Clarification` component → user replies via `clarify` command → re-review

### 3.6 `ComputerBroker` + `NativeDesktop` (`src/main/computer/`)

- **Windows-only** (PowerShell `windows-helper.ps1`): Window enumeration, foreground activation, screenshot capture, text typing, element click, key press, scroll
- **Approval gate**: Each computer action requires user approval via floating toast (configurable auto-approve)
- **Tutor integration**: Provides `get_screen_state`, `locate_ui_element`, `type_text`, `fill_element`, `click_element`, `press_key`, `scroll_element`, `wait_for_element`, `stop_agent`
- **Frame pipeline**: Periodic screenshots (configurable interval) → base64 JPEG → tutor Live API as video frames

### 3.7 `TutorSession` (`src/services/tutor/session.ts`)

- **Separate Live connection** from interview (independent session)
- **Tools**: `show_content`, `show_code`, `write_file`, `read_file`, `list_files`, `inspect_code`, `run_code_tests` + computer tools (when enabled)
- **Screen sharing**: `desktopCapturer` → primary display → loopback audio + video frames
- **Working folder**: User-selected directory for file operations (sandboxed to that folder)
- **Planner** (`TutorFallbackPlanner`): Falls back to REST-based planning if Live tools unavailable

### 3.8 Storage (`src/main/storage.ts`)

- **sql.js (WASM)** → SQLite database in userData (`copilot.db`)
- **Tables**: `kv` (key-value), `sessions` (SessionRecord), `notes` (agent notes), `materials` (imported docs)
- **API**: `get/set/remove`, `saveSession`, `getSessions`, `deleteSession`, `updateSession`
- **WASM loading**: Packaged via `extraResources` + `asarUnpack`

### 3.9 Secure Key Storage (`src/main/secure-key.ts`)

- **Encryption**: `safeStorage.encryptString/decryptString` (DPAPI on Windows, Keychain on macOS, libsecret on Linux)
- **Fallback**: If unavailable, requires `GEMINI_API_KEYS` env var
- **Integrity**: SHA-256 hash stored alongside encrypted key; verified on boot
- **Import/Export**: File import (txt/env) → encrypt → store; removal clears local only (env var persists)

### 3.10 Audio Capture (`src/services/audio/capture.ts`)

- **Windows**: `getDisplayMedia` with `audio: "loopback"` (WASAPI) → system audio + optional microphone
- **macOS/Linux**: Microphone only (no system loopback API)
- **Format**: 16-bit PCM @ 16 kHz mono → base64 chunks → Live API
- **Backpressure**: Dropped chunk notification if transport busy

---

## 4. Renderer Architecture

### 4.1 Pages & Routing

| Hash | Page | Purpose |
|------|------|---------|
| (none) | Overview | Dashboard: profile summary, quick actions, recent sessions |
| — | Interview | Live capture controls, transcripts, answer generation, quick follow-up chat |
| — | Manual Chat | Independent Gemini chat with context toggle |
| — | Profile | Resume import (PDF/DOCX/TXT/MD), AI extraction, manual editing |
| — | History | Session browser, replay, practice again, ask Gemini |
| — | Settings | All `Settings` fields + Appearance + Shortcuts + API key mgmt |
| — | Agent Tools | Live tool trace, note review, knowledge base inspection |
| `#floating` | **FloatingAnswer** | Compact always-on-top panel: history, current answer, chat, start/stop |
| `#tutor-code` | **TutorCodePopup** | Code display from tutor `show_code` tool |

### 4.2 Key Components

- **`FloatingAnswer`** (`src/renderer/FloatingAnswer.tsx`): Virtualized history, streaming preview, chat input, language switch per entry, compact/expand toggle
- **`AnswerCard`** (`src/renderer/components.tsx`): Rich markdown + syntax-highlighted code (highlight.js), copy actions, regeneration buttons
- **`AgentPanel`** (`src/renderer/AgentPanel.tsx`): Real-time tool trace, note proposals, evidence viewer, knowledge revision log
- **`Clarification`** (`src/renderer/AgentPanel.tsx`): Inline banner when reviewer requests clarification
- **`TutorCodePopup`** (`src/renderer/TutorCodePopup.tsx`): Detached code window with copy/save

### 4.3 State Synchronization

- `window.copilot.onState(cb)` → `AppState` updates broadcast from main
- `stateRef` + `setState` pattern avoids stale closures
- `floatingHistory` sent separately (WeakMap deduplication) to reduce IPC payload
- Audio capture controlled by Interview page only; Floating panel reflects state

### 4.4 Styling System

- **CSS Custom Properties** (`src/renderer/styles/tokens.css`): Colors, spacing, radii, shadows, glass morphism
- **Modes**: `glass` (backdrop-filter), `reduced` (opacity), `solid` (opaque)
- **Motion**: `prefers-reduced-motion` + `settings.reduceMotion` → disables transitions
- **Scoped**: `styles.css` imports `base.css`, `workspace.css`, `floating.css`, `motion.css`

---

## 5. Data Flow — Interview Session

```
User clicks "Start capture"
       │
       ▼
Controller.start() ──────► GeminiLiveService.start(model, key, sessionId, events)
       │                         │
       │                         ├─► LiveConnector (worker) ──► Gemini Live WebSocket
       │                         │
       │                         └─► Events: status, transcript, question, output, audio, tool, gap
       │
       ▼
AudioCapture.start(source, micId) ──► getDisplayMedia / getUserMedia
       │
       ├─► PCM chunks ──► GeminiLiveService.sendAudio() ──► Live WebSocket
       │
       ▼
Live API returns:
  • interimInputTranscription → TranscriptNormalizer → debounced Segment → Controller.transcript()
  • inputTranscription (final)  → same
  • modelTurn (audio + text)    → output text → Controller.state.liveOutputText
  • toolCall.report_question    → Controller.detectQuestion() → Controller.answer()
       │
       ▼
Controller.answer(question):
  1. beginQuestion() → AgentDispatcher.begin()
  2. Agent tools (parallel): get_interview_context, find_resume_evidence, get_previous_answer
  3. Optional: search_official_docs (if "latest"/"version" keywords + researchEnabled)
  4. Generate: GeminiAnswerService.answer(textModel, question, context, instruction)
     • fast mode → streaming preview tokens → answerPreview
  5. Review: GroundingReviewer.check(textModel, answer, context)
     • personal claims, code contracts, language, required code, test results
  6. If !safe || contextChanged → retry once with repair prompt
  7. Finalize: reviewer.finish() → Answer with grounding + codeVerification
  8. Background code tests (JS/TS, fast mode) → updates answer.codeVerification
  9. memory.complete() → floatingHistory.push() → broadcast()
```

---

## 6. Security & Privacy

| Layer | Mechanism |
|-------|-----------|
| **API Key** | OS secure storage (DPAPI/Keychain/libsecret) + SHA-256 integrity hash; env var fallback |
| **Electron** | `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`, CSP via `webPreferences` |
| **IPC** | `contextBridge` with typed `Bridge` interface; sender validation (`trusted()` checks frame URL + WebContents) |
| **Content Protection** | Floating window: `setContentProtection(true)` (Win/macOS) prevents screen capture |
| **Computer Control** | Per-action approval toasts; PowerShell helper signed/controlled; no remote code execution |
| **Code Execution** | QuickJS WASM — no host FS/network/process access; 8s timeout, 15 test limit |
| **Data Retention** | Opt-in `retainHistory`; local SQLite only; no cloud sync |
| **Audio** | Never logged; streamed directly to Live API; dropped on backpressure |

---

## 7. Configuration & Settings

**`Settings` schema** (`src/shared/contracts.ts`):

```typescript
{
  appearance: { mode: "glass"|"reduced"|"solid", surfaceStrength: 0.82-1, reduceMotion: bool },
  defaultCodeLanguage: "TypeScript",
  textModel: "gemini-3.5-flash-lite",
  liveModel: "gemini-3.8-live",
  retainHistory: false,
  agentEnabled: true,
  researchEnabled: false,
  codeExecutionEnabled: true,
  responseMode: "fast" | "thorough",
  alwaysOnTop: true,
  opacity: 0.4-1,
  questionDebounceMs: 300-2000,
  systemTray: false,
  humanizeSpeech: true,
  shortcuts: { toggle, pause, chat, copy }
}
```

**Profile** (`Profile` schema): Name, role, company, experience, summary, education, certifications, skills, resume, resumeFacts[], jobDescription, projects, achievements, instructions, notes, language, programmingLanguage, style, length.

---

## 8. Build & Distribution

| Script | Purpose |
|--------|---------|
| `npm run dev` | Vite dev server + Electron with `--dev` flag (HMR) |
| `npm run build` | TypeScript check → Vite build → `scripts/build.mjs` (esbuild main/preload) |
| `npm run package:win` | NSIS installer in `release/` |
| `npm run test` | Vitest (unit/integration) |
| `npm run test:e2e` | Playwright (full app) |

**Build Output (`dist/`):**
- `main/main.cjs` — bundled main process (esbuild, external: electron, node modules)
- `preload/index.cjs` — bundled preload
- `renderer/` — Vite React build (hash routing)
- Workers: `live-worker.cjs`, `code-worker.cjs`, `resume-worker.cjs` (asarUnpack)

**Electron Builder Config** (`package.json` → `build`):
- `asarUnpack`: Native modules, PowerShell helper, WASM binaries, pdfjs-dist, quickjs
- `extraResources`: `sql-wasm.wasm`
- NSIS: User-writable install dir, optional desktop shortcut

---

## 9. Testing Strategy

| Suite | Location | Focus |
|-------|----------|-------|
| Unit | `tests/*.test.ts` | Contracts, pipeline, latency, tools, resume, coding tasks |
| Component | `tests/*.test.tsx` | React components (AgentPanel, FloatingAnswer, UI) |
| E2E | `tests/e2e/*.spec.ts` | Full app flows (capture, tutor, computer) |
| Fixtures | `tests/fixtures/` | Audio samples, synthetic questions |

**Verification Artifacts** (`verification/`): JSON records of release checks (latency baselines, agent behavior, fallback protocols, packaged app validation).

---

## 10. Extensibility Points

1. **New Agent Tools**: Add to `toolInputs` + `descriptions` + `agentDeclarations` + handler in `Controller.executeTool()`
2. **New Gemini Models**: Update `modelId` regex + `GeminiConfig` defaults + `model-fallback.ts`
3. **Additional Platforms**: Implement `ComputerBroker` backend (macOS: Accessibility API; Linux: xdotool/ydotool)
4. **Custom Policies**: Extend `model-prompts.ts` + inject via `Controller.answer()` context
5. **Storage Backends**: `LocalStore` interface → swap SQLite for IndexedDB/OPFS in renderer-only variant

---

## 11. Known Limitations

| Area | Limitation |
|------|------------|
| **Platform** | Computer control & system audio loopback: Windows only |
| **Audio** | No per-app isolation on Windows (all system audio captured) |
| **Live API** | Session resumption handles expire ~30 min; fallback model may have different capabilities |
| **Code Execution** | QuickJS ES2023 only; no Node APIs, no DOM, no native modules |
| **PDF Parsing** | `pdfjs-dist` in main (asarUnpack) — large bundle (~50 MB) |
| **History** | Max 3 exchanges + 6 follow-ups in memory; full sessions in SQLite if enabled |
| **Tutor** | Computer tools require screen share + approval; no persistent agent memory across restarts |

---

## 12. File Map (Key Entry Points)

```
src/
├── main/
│   ├── main.ts              # App bootstrap, windows, IPC, services wiring
│   ├── controller.ts        # Core orchestration (1400+ lines)
│   ├── storage.ts           # sql.js wrapper
│   ├── secure-key.ts        # OS encryption
│   ├── capture-permissions.ts
│   ├── display-source.ts    # Primary display detection (Win)
│   ├── appearance.ts        # Window theme application
│   └── computer/
│       ├── broker.ts        # ComputerBroker + declarations
│       ├── native-client.ts # NativeDesktop (PowerShell)
│       └── windows-helper.ps1
├── preload/
│   └── index.ts             # contextBridge → window.copilot
├── renderer/
│   ├── App.tsx              # Root + all pages
│   ├── FloatingAnswer.tsx   # Floating panel UI
│   ├── AgentPanel.tsx       # Tool trace + knowledge UI
│   ├── components.tsx       # AnswerCard, RichText, etc.
│   ├── hooks.ts             # useAppearance, useReducedMotion
│   ├── styles/              # Token-based CSS
│   └── tutor-audio.ts       # Tutor audio playback
├── services/
│   ├── agent/               # Dispatcher, tools, model, knowledge, grounding, capacity
│   ├── gemini/              # Live, REST, answers, errors, fallback, transcript-normalizer
│   ├── interview/           # Pipeline, prompts, resume, coding-task, latency, response-policy
│   ├── tutor/               # Session, files, planner
│   ├── resume/              # PDF/DOCX/TXT extraction (worker)
│   └── audio/               # Capture, WAV helpers
├── shared/
│   ├── contracts.ts         # All Zod schemas + TypeScript types
│   ├── agent.ts             # Tool types
│   ├── tutor.ts             # TutorState, TutorAudio
│   ├── model-fallback.ts    # Fallback model IDs
│   ├── request-intent.ts    # Coding/question classifiers
│   └── code-language.ts     # Language detection
└── scripts/
    └── build.mjs            # esbuild for main/preload/workers
```

---

## 13. Glossary

| Term | Meaning |
|------|---------|
| **Live API** | Gemini WebSocket streaming (audio + text + tools) |
| **REST API** | Gemini generateContent (structured, non-streaming) |
| **Floating Panel** | Always-on-top, content-protected compact window (`#floating`) |
| **Grounding** | Evidence-backed claim verification (resume facts, transcripts, notes) |
| **Code Verification** | QuickJS WASM execution of generated code + test cases |
| **Agent** | Tool-using LLM loop (max 6 calls, 150s, 3 answer rounds) |
| **Tutor** | Separate Live session with screen share + computer control |
| **SessionResumption** | Live API handle for reconnection without full restart |
| **TranscriptNormalizer** | Debounces interim transcriptions into final `Segment`s |
| **ConversationMemory** | Rolling window of last 3 Q/A + 6 follow-ups (persisted optionally) |

---

*Generated from source analysis — Interview Copilot v0.8.0*