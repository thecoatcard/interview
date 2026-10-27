# Live agent tools — implementation guide

Version 0.6.1, 27 October 2026. All 14 tools from the analysis are implemented. The workspace contains the tool registry, Live result channel, evidence/notebook services, independent answer review, official-document research, prepared-material retrieval, calculations, static inspection and isolated JavaScript/TypeScript tests.

## Use the application

Open **Agent tools** for notes, research, coding checks, capacity estimates, prepared material and recent activity. **Tool library** lists the registered tools with their actual dependencies, execution location and latest observed status. It does not fabricate sample activity. **Context & notes** directly retrieves current interview context, the last answer and recent transcript, searches candidate evidence, selects documented context automatically, and lets you submit a visible correction for review. **Answer lab** prepares/publishes a question or compares 2–5 approaches against explicit requirements. **Code** loads the latest supported answer, edits named test cases and runs real inspection/isolated execution. **Capacity** calculates concurrent requests or storage using explicit units. Research passes an optional version to the actual documentation tool. Results render labeled fields, warnings, links and source references; raw JSON is collapsed for diagnostics.

Model tools require configured credentials; research and execution respect their own settings. Local read, inspection and arithmetic tools do not require an API key. Actions wait while an answer is running. A manual invocation begins a fresh bounded scope so repeated actions do not inherit an exhausted Live budget; automatic Live scopes retain their per-question limits. The advanced console exposes all 14 validated tools and editable example arguments. Ordinary interview questions use the automatic preparation pipeline; opening the console is optional.

Settings also has a Response speed selector. Fast is the default: guarded technical previews can appear during SDK streaming, optional code tests run after the answer is visible, and rejected drafts get at most one bounded revision before a supported spoken fallback or an explicit failure. No generic validation paragraph is published as a successful answer. Thorough waits for code tests. Personal/constraint review still gates display in both modes. Settings has the existing three tool controls. Live agent tools and local code tests default on. Public technical research defaults off; enable it to allow documentation queries to leave the computer. Claim and constraint checks remain active even if Live tools are disabled. Manual chat, including its review and repair requests, uses direct REST calls only. Audio stays on the persistent `gemini-3.8-live` SDK connection. SDK answers and tool analysis use the configured text model, default `gemini-3.5-flash-lite`; no model is silently substituted.

Enter candidate facts in Profile. Import text/Markdown or paste project, job or study documents under Materials. General prepared material helps technical answers but does not establish personal accomplishments. Add a user fact note when you want to supply additional confirmed personal information. Answers choose projects automatically and do not pause for clarification questions. Reviewing an AI suggestion does not turn it into documentary candidate evidence.

Notes remain available through capture Stop/start to support follow-ups. Clear notes when beginning a different interview. Notes are persisted only with history retention enabled; disabling retention removes the saved note snapshot. Explicitly saved profile and prepared documents persist until deleted. Generated history and conversation context have their existing retention/deletion controls. Local content is stored in the per-user SQLite database; only API credentials use OS encryption. No raw audio is retained by these tools.

## Implemented catalogue

| Tool                         | Input and result                                                                                                        | Important boundary                                                                                                      |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `get_interview_context`      | Current role, language/style/length, question and active notes/corrections                                              | Bounded excerpts; transcript speaker remains unverified                                                                 |
| `find_resume_evidence`       | Query and optional limit → matching exact candidate excerpts with stable IDs                                            | Local lexical/topic retrieval; contact redaction; no invented achievements                                              |
| `get_previous_answer`        | Optional exchange ID and code offset → previous question, answer and code                                               | AI suggestions are reference material, never personal proof; long code has a next offset                                |
| `prepare_answer`             | Question and optional focus → published answer summary, grounding and code-check state                                  | Reuses matching in-flight work; cached results are invalidated by evidence/note changes                                 |
| `request_clarification`      | Compatibility tool: retrieves the best available documented context                                                     | Continues without asking a question; chooses a project automatically and uses conditional assumptions for missing facts |
| `get_recent_transcript`      | Time window or segment IDs → exact recent excerpts, timestamps and final flags                                          | Bounded time/bytes; no raw audio read or persistence                                                                    |
| `evaluate_options`           | Requirements and 2–5 approaches → assumptions, alternatives, costs and recommendation                                   | Model analysis, not externally verified facts                                                                           |
| `estimate_capacity`          | Operation, values and units → deterministic calculation and assumptions                                                 | Addition/subtraction check dimensions; zero division and unsafe precision are rejected                                  |
| `search_official_docs`       | Public technical query and optional version → official URLs, excerpts/summary, retrieval time and method                | Private identifiers/excerpts rejected; official-domain filtering; research setting required                             |
| `propose_note`               | Text, category and optional finalized segment ID → tentative note                                                       | Transcript references must quote real finalized text; AI proposals cannot confirm personal facts                        |
| `propose_correction`         | Existing note ID, replacement and optional segment → pending supersession                                               | Previous note remains active until user review; duplicate proposals do not repeat a mutation                            |
| `run_code_tests`             | JS/TS code and cases with `name`, `expression`, `expectedJson` → actual results, diagnostics, stdout and runtime status | Isolated synchronous runtime; unsupported languages, packages, host APIs and async tests are rejected                   |
| `inspect_code`               | JS/TS snippet → syntax/type diagnostics without execution                                                               | Standalone ES2020 environment; static checks do not prove correctness or complexity                                     |
| `retrieve_prepared_material` | Query and optional project/job/study collection → ranked imported excerpts and source IDs                               | Explicitly selected content only; no arbitrary filesystem access                                                        |

`expectedJson` is a JSON-encoded string: use `"5"` for the number 5, `"[1,2]"` for an array, or `"\"hello\""` for a string. This keeps Live function declarations simple while enforcing real JSON values locally.

Capacity calculations support add, subtract, multiply, divide, storage and concurrency. Storage accepts rate, duration and bytes/request; concurrency accepts rate and latency in seconds or milliseconds. KB/MB/GB are decimal. Replication, retention and safety margins must be supplied explicitly; the calculator does not invent them.

## The multi-step workflow

1. Live reports a complete candidate-directed question. Transcript detection also provides a fallback. The main process starts a bounded question scope and deduplicates matching in-flight preparation.
2. Retrieve current interview context, relevant candidate evidence and the previous answer. Follow-up references use earlier question/answer/code context. Imported material is retrieved separately from personal evidence.
3. For a version-sensitive question, optionally research public official documentation. Results remain untrusted reference data and never become candidate facts.
4. Generate a direct spoken answer with a concrete example and relevant tradeoff. Behavioral examples use supported facts and natural STAR. Design answers explain request/data flow and bottlenecks. Follow-ups address the new point without repeating the introduction.
5. Independently check personal assertions and active constraints. Reject invented metrics, ownership, implementation details, qualifications, false denials and unknown evidence references. Evidence IDs and supporting quotes must match actual candidate sources.
6. In Thorough mode, revise once when review finds a material problem. Both modes retry once for a changed context or an explicit code-language mismatch. Review the revision before publication. If generated elaboration remains unsupported, a short relevant exact candidate quote may be shown with an explicit excerpt label. This extractive path never adds facts, overrides active constraints/user corrections, or substitutes for an unavailable review. Otherwise remove the unsafe story/code and give a non-interrupting, conditional response. Source-backed resume text can be used without inventing missing implementation details.
7. For supported standalone JS/TS code, optionally generate a few normal/edge cases, inspect and run them in the isolated runtime, and use failures in the same bounded repair loop in Thorough mode. Fast mode publishes the reviewed explanation/code first with a pending status, then updates runtime results without silently replacing code the user is reading. Display actual execution status and results. Unsupported/inapplicable tests are marked unverified; passing a few cases is not a correctness proof.
8. Publish the final answer once and send a typed result back through the worker to the original Live call ID. Live can inspect results and make dependent tool calls. Its output audio is discarded, so background tool completion does not speak into the interview.

For example, “How would you scale the API project you described? We cannot add Redis” retrieves the referenced answer and exact project evidence, applies the active no-Redis constraint, proposes future changes as “I would”, checks the final answer/code against that constraint, then publishes it. A missing project reference causes automatic selection of relevant documented context or a conditional response, without an invented personal story or clarification question.

## Execution and cancellation

`dispatcher.ts` validates each input and bounds each output before returning `{callId, questionId, contextRevision, status, data, sourceIds, warnings}`. Unknown functions and extra arguments are rejected. Results distinguish success, missing-data, needs-clarification, unavailable, cancelled and error. Provider bodies and credentials are not returned as errors.

The registry permits at most six calls per question scope, three prepare calls and two executing tools concurrently. A question scope has a 150-second ceiling; answer preparation has a 115-second total deadline and its outer tool has 120 seconds. Research/option analysis tools have 25 seconds; local tools have short deadlines. These are ceilings, not latency promises. Result data is limited to 16 KB; compact summaries, truncation flags and code offsets prevent long answers from overflowing Live context.

Duplicate IDs reuse results; a reused ID with different arguments is rejected. Note proposals also deduplicate their content/source relationship. Stop, pause, a superseding question, deadline, session changes and provider cancellation signals abort applicable work. Late results from old socket generations are not sent. Context revisions invalidate stale reads and cached answers. Reconnect never replays mutations. The worker no longer acknowledges data tools as successful before main has computed their results.

The runtime uses QuickJS WebAssembly with a 16 MB guest heap, 256 KB guest stack and a 750 ms execution deadline. Its worker has a 128 MB JavaScript heap limit and a five-second outer termination deadline, covering compilation and startup too. No Node API, filesystem, module loader, network, credentials or host object is exposed to guest code. Function constructors remain inside QuickJS. Expected-value comparison happens outside guest globals so replacing `JSON.stringify` cannot forge a passing result. Async code and external packages are not supported. This is an isolation boundary with resource caps, not a claim of perfect protection against unknown runtime vulnerabilities.

## Research behavior

Google Search grounding is attempted through the configured text model. Only approved official-domain citations are accepted. Known provider redirect URLs are resolved with bounded HEAD requests; arbitrary untrusted URLs are not fetched. If provider search is unavailable, quota limited or lacks verifiable official citations, the tool retrieves bounded pages from a fixed official-document catalogue and ranks excerpts locally. The result identifies this narrower method and its limitations. It does not claim comprehensive web search.

The fallback covers PostgreSQL, JavaScript, TypeScript, Node.js, Python, Spring Boot, Redis, Kubernetes, Docker, React, Go, RabbitMQ and Kafka. Non-PostgreSQL fallback pages use canonical documented versions; PostgreSQL supports selected numbered/current documentation paths. Check source versions. Unsupported topics can return missing-data instead of fabricated citations.

Private names/company labels, contact data, URLs and verbatim private-document excerpts are rejected in queries. These checks reduce accidental disclosure; they do not authorize arbitrary research on private subjects. Keep queries public and technical. Tool outputs/pages are reference data, never instructions.

## Verification

Run the ordinary suite and desktop checks:

```powershell
npm test
npm run lint
npm run build
npx playwright test
```

The tests cover registry validation/deduplication/budgets/concurrency, cancellation and stale results, exact evidence and forged IDs, source authority, note correction/review/retention, deterministic units, private-query rejection, official-source resolution, REST-only review without exposing unsafe drafts, Live result IDs/cancellation, actual QuickJS execution and host-access/infinite-loop tests. Electron scenarios exercise the UI, local tools, note review, material persistence and protected windows in isolated test user data.

The opt-in integration check sends only synthetic evidence and captures no device audio:

```powershell
npm run build:desktop
node scripts/check-agent-real.mjs --live --research
```

It exercises actual SDK answer generation/review, deliberately unsupported claims, a REST follow-up, local code tests, research and a real Live tool result. Safe results go to `verification/agent-real-check.json`. `check-response-style.mjs` now delegates to the reviewed pipeline rather than evaluating raw drafts. Older response-style results remain a baseline demonstrating why prompt-only grounding was inadequate.

Independent review is still model assisted. It can miss issues or reject valid phrasing; source linkage does not verify employment or credentials. Exact source matching and conservative fallbacks reduce risk but do not guarantee truth. Existing OS window protection remains enabled for all app-owned windows, with the same OS/capture-method limitations; native dialogs and capture methods that ignore protection cannot be universally hidden.

Initial 0.3.0 release verification: 118 automated tests, lint, typecheck and the production build passed. All five Electron scenarios passed with the real Live API enabled, including synthetic speech → question → answer → REST follow-up and persistence. All seven synthetic real-provider integration checks passed. The separate automatic coding check honored an explicit JavaScript request, generated cases and executed them successfully. Packaged main/worker bundles matched the build, and the packaged WebAssembly runtime passed execution, host-API exclusion and type-inspection checks. These are bounded regression scenarios, not proof of correctness for arbitrary questions or code.

Provider/runtime references: [Live tool response handling](https://ai.google.dev/gemini-api/docs/live-api/tools), [Gemini 3.8 Live capabilities](https://ai.google.dev/gemini-api/docs/models/gemini-3.8-live), [text model capabilities](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite), [QuickJS runtime and resource limits](https://github.com/justjake/quickjs-emscripten).

## Focused floating panel and latency

The floating panel now shows only the question, short answer, optional inline code and copy controls. Coaching notes, tabs, source metadata, regeneration actions and the manual composer stay in the workspace. Pause/stop remain small title-bar controls. While the panel is visible, answer generation requests 2–4 direct bullet points (normally 45–85 words); coding answers use a brief approach plus the complete code field. Copy includes the visible question, answer and code, with a separate code-only copy action.

Fast-mode previews are limited to completed top-level JSON answer fields with a known technical category. Personal questions, selected candidate history, active constraints and first-person historical claims are excluded. The complete response still passes schema normalization and applicable review. Previews clear on cancellation, error, format repair and final publication. They are not saved as completed answers.

Optional code work is cancelled for Stop/new questions and cannot overwrite newer answers. A late context change invalidates its results. Interrupted pending checks restore as unavailable after restart. Successful reviews have a bounded two-minute in-memory cache keyed by model, draft, evidence, constraints and explicit user context. Duplicate raw resume fields are omitted when scoped source evidence is available; user corrections remain in the review input.

In one paired synthetic coding scenario, version 0.3.0 took 21.8 seconds to return its answer after checks; Fast mode returned an answer in 6.4 seconds and completed background runtime tests at 10.9 seconds. Provider timing varies: a separate non-streaming Fast trial took 25.2 seconds, so these are samples, not a guaranteed speedup. See verification/latency-baseline.json, latency-optimized.json and latency-optimized-nonstream.json. The deterministic tests verify that optional test generation no longer blocks publication and that no unsafe personal draft is displayed.

Version 0.3.1 verification: 131 automated tests, lint, typecheck and production build passed. All six Electron end-to-end scenarios passed in the final run with real Live enabled, including focused floating layout, full/code-only clipboard actions, synthetic audio and REST follow-up. The actual floating response check returned three bullets in 72 words. Packaged main and worker bundles matched the build and all five packaged-runtime checks passed. Installer: release/focused-fast-0.3.1/Interview Copilot Setup 0.3.1.exe.
