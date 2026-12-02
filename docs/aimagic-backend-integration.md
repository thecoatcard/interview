# AiMagicBackend Integration Audit

Audited against the AiMagicBackend auth, inference, usage, capability, and Live route contracts on 2 December 2026.

## Feature inventory

| App flow | Backend API | State |
|---|---|---|
| Email sign-in | `POST /auth/login`, `POST /auth/verify` | Integrated |
| Device session | `POST /auth/v2/installations/session` | Integrated |
| Token rotation | `POST /auth/v2/installations/refresh` | Integrated, automatic before expiry and after HTTP 401 |
| Sign-out | `POST /auth/v2/installations/logout` | Integrated, local credentials are cleared even if the server is unavailable |
| Readiness warm-up | `GET /health` | Integrated, best effort |
| Text answers and chat | `POST /v1/ai/generate`, `POST /v1/ai/stream` | Integrated for `interview_answer`, `interview_chat`, and `interview_agent` |
| Request reconciliation | `GET /v1/ai/requests/:requestId` | Reads state after an ambiguous response with an ID. No second inference call |
| Live interview | `POST /v1/ai/live/sessions`, WebSocket `/v1/ai/live/connect`, `DELETE /v1/ai/live/sessions/:id` | Integrated |
| Availability | `GET /v1/ai/status` | Settings verifies HTTP availability for the signed-in product |
| Capability discovery | `GET /v1/ai/models` | Settings checks the enabled `interview_chat` operation before sending a probe |
| Usage summary | `GET /v1/ai/usage` | Integrated in the Usage page |
| Usage events | `GET /v1/ai/usage/events` | Integrated in the Usage page |

Profile, notes, history, and settings storage remains local. Requested AI resume processing uses the gateway. The gateway client does not read or send a provider key. Existing direct-provider service classes and their tests remain available for explicitly constructed BYOK/local use.

## Contract checks and limits

- Installation HTTP calls carry the bearer token in the Authorization header. Live reauthentication sends the refreshed token on the established socket.
- Refresh tokens are sent only to installation refresh and logout routes.
- Sessions are saved only through Electron safe storage. Sign-in stops when secure storage is unavailable.
- Gateway URLs require HTTPS, except loopback HTTP for local development and tests.
- Generate and Live creation requests use idempotency keys.
- The client limits concurrent inference calls to two.
- Automatic retries are limited to safe idempotent calls and `502`, `503`, or `504` responses. Unknown outcomes are not replayed.
- `Retry-After` is honored for rate-limit messages.
- SSE input is bounded to 2 MB and malformed events fail closed.
- Live session limits returned by the backend are retained by the transport.
- Capability discovery uses aliases only. Raw provider model identifiers are not expected or exposed.
- Auth and gateway error bodies are converted to controlled user messages.

## Execution paths and scope

The Electron main process owns installation credentials, network calls, microphone and screen permissions, and SQLite writes. The isolated renderer calls validated preload IPC. Manual chat streams text, while answer generation, resume parsing and agent operations request structured output. Floating controls share the controller and apply capture protection to the floating window on Windows and macOS. The Usage page reads both summary and event data. Local profile, materials and history have no independent backend routes.

The inventory covers 15 HTTP method/path combinations and one WebSocket channel. Review followed the renderer, controller, session manager, gateway client and Live connector into the corresponding backend route definitions. Local regression coverage includes persistence, capture permissions, answer generation, agent tools, audio processing, and windows.

## Bug tracker

| ID | Severity | Module and trigger | Root cause and correction | Verification |
|---|---|---|---|---|
| INT-01 | Medium | Settings connection check and models response | Client typed the discovery payload as a model list and the check skipped discovery. Read product availability and enabled operations before the text probe. | Gateway contract tests and signed-in Settings E2E |
| INT-02 | High | Generate or stream replay returns request state only | Text parsing expected an original answer. Read the scoped outcome once and surface the state without replay. | Generate and stream replay regressions |
| INT-03 | High | Gateway stream disconnects after a delta | EOF counted as a complete answer. Require a terminal event, cancel the reader and reconcile known IDs. | Partial stream regression |
| INT-04 | Medium | Live session issued, then handshake fails or caller stops | Transport closed its socket without releasing the issued session over HTTP. Use authenticated best-effort DELETE with an independent timeout. | Normal close protocol regression, terminal-path source review |
| INT-05 | Medium | Open Overview, Interview, Profile, Settings or Agent tools in solid mode | White on light blue primary buttons and blue selected-tab text fell below the contrast threshold. Updated foreground/background pairs. | Seven-view automated accessibility check |
| INT-06 | Medium | Copy an answer from the floating panel | IPC returned before asynchronous Electron clipboard write completed. Await the write and handle shortcut rejection. | Floating copy and copy-code E2E with process-local clipboard |
| INT-07 | Medium | Open Usage with a request whose provider usage was missing | Undefined token counts formatted as zero. Show Unavailable for absent counters and preserve measured zeros. | Signed-in Usage E2E with a missing usage event |
| INT-08 | Medium | Desktop tests start under a fresh profile | Tests assumed the previous key-based startup and outdated UI names. Exercise OTP via loopback, isolate temporary profiles and preserve separate opt-in provider tests. | Fresh sign-in, restart, agent tools and negative chat E2Es |
| INT-09 | High | Dependency inventory | Runtime ws and development dependencies had published advisories. Refreshed the lock and constrained vulnerable tar and minimatch major ranges to patched releases. | Full npm audit and dependency tree, Windows unpacked packaging |
| INT-10 | High | Multi-turn chat with prior code, a public problem statement and a compiler diagnostic | The controller appended reference data to the system instruction, causing a real gateway 400. Send the references as a user-history record and keep the policy field bounded. The retry compiled the corrected Java solution. | Context and coding tests, real LeetCode driver E2E |
| INT-11 | Medium | Close and immediately reopen a floating conversation | The E2E selected the old closing window. Wait for that specific window to close and obtain the new window from Electron. | Floating resume E2E |
| INT-12 | Medium | Ask for a documented project when the resume describes its owner in the third person | A rejected model claim restored the previous answer even when a short, verified project excerpt was available. Match the profile owner and question against the saved resume, then quote the matching sentence and adjacent measured result. Omit unrelated skills and generated claims. | Owner/other-candidate regression and real four-turn floating conversation |
| INT-13 | Low | Start a hosted Live session | The provider model setting differed from the gateway alias, producing a false fallback notice. Hosted Settings displays the server-selected alias as read-only and the controller limits fallback notices to local connectors. | Settings E2E, real capture |

## Verification and release assessment

| Check | Result |
|---|---|
| Vitest, four workers | 393 passed in 40 files |
| TypeScript, Vite and Electron main/preload build | Passed |
| ESLint | Passed |
| Electron Playwright | All 6 default checks and all 8 opt-in real-service scenarios passed across runs. The last combined run passed 12/14. Both remaining scenarios and the updated Settings check passed in the final focused run (3/3). |
| Automated accessibility | No violations for the seven tested views in solid mode. See [recorded checks](../verification/design-accessibility-check.json). |
| Dependency audit | Zero published findings across installed production and development dependencies on 2 December 2026 |
| Windows packaging | Unsigned unpacked x64 app opened the Sign in screen with a new, isolated profile |
| Shared real Gemini smoke | An isolated installation sent `interview_answer` through the real backend and Gemini, with observed usage and durable SUCCEEDED state. |

Unit tests use mock transports. Default E2Es use a loopback gateway, synthetic input, and temporary user data. They verify successful chat connectivity and quota failure. Ambiguous-response tests prove that the client reads status without replaying inference. Status captures metadata only.

Opt-in E2Es used Electron, the actual Fastify gateway, isolated MongoDB and Redis, captured local OTP delivery, and Gemini. The eight scenarios exercised Java solution repair and compilation, spoken introductions and technical answers, resume extraction and persistence, two-sum chat and spoken Live coding, floating code rewrites and source-backed resume follow-ups, synthetic capture lifecycle, Chromium test microphone permission, and a prerecorded hash-map question through Live transcription and answer generation. Fresh sign-ins used unique test recipients. The harness consumed the captured OTPs and deleted its temporary profiles. No external email or physical microphone input was used.

In the combined run, one Live coding request encountered repeated HTTP 503 responses before the gateway could dispatch text generation. The isolated service had two available credentials. A prior ambiguous attempt held one during its 70-second safety window, while the active Live session held the other. The focused rerun passed when both were available. Runtime capacity planning should account for simultaneous Live and text work and temporary reservations after ambiguous outcomes.

The Windows unpacked application opened under a clean profile. Live E2Es used the Electron development executable with production bundles. Physical microphones and system loopback hardware, packaged video input, signed installer upgrade, macOS packaging and production load remain release checks. Local integration is verified within those limits.
