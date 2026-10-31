# Implementation Plan — Interview Copilot v1.0.0

Derived from `Plan.md` (v0.8.0 → 1.0.0).

## Completed (verified: typecheck + 287 tests + build + bundle check)

### Phase 1 — Foundation & Reliability
- Q1 Device source/mic persistence
- Q2 Structured error codes (`AppErrorCode`, `AppError`, `classifyError`)
- Q3 Toast system (`useToasts()` hook)
- P1.1 Exponential backoff with jitter + max 5 retries
- P1.2 Connection health telemetry in diagnostics
- P1.3 Offline audio queue (ring buffer, 5 s)
- P1.4 Predictive reconnection (pre-warm fallback)
- P3.4 Crash reporter (local logs + opt-in upload)

### Phase 2 — Cross-Platform Parity (in progress)
- P2A.1 ComputerBackend interface — DONE (`src/main/computer/backend.ts`)
- P2A.2 Windows backend refactor — DONE (`src/main/computer/windows/client.ts`)
- P2A.3 macOS backend — TODO
- P2A.4 Linux backend — TODO
- P2A.5 Permission onboarding — TODO
- P2B.1 macOS ScreenCaptureKit — TODO
- P2B.2 Linux PipeWire — TODO
- P2B.3 Tutor frame pipeline abstraction — TODO
- P2B.4 Register computer tools only when backend available — TODO

### Quick Wins
- Q4 Virtualized lists — DONE (dependency-free VirtualList; re-implement if needed)
- Q5 Bundle analyzer/size tracking — DONE (`scripts/check-bundle-size.mjs`, CI workflow, renovate.json)
- Q6 Renovate config — DONE (`renovate.json`)

### Security hardening
- `setContentProtection(true)` on every window/page

---

## Phase 3 — Performance & Quality (Weeks 11-16) — IN PROGRESS

### 4.1 Answer Generation Optimization
- P3A.1 Parallel tool execution — ALREADY DONE (`Promise.all()` at controller.ts:1101-1118)
- P3A.2 Context caching — ATTEMPTED, REVERTED (module-level cache caused cross-test contamination; correctness > marginal perf gain)
- P3A.3 Streaming answer preview for thorough mode — TODO
- P3A.4 Speculative execution — TODO
- P3A.5 Token budget enforcement — DONE (`MAX_CONTEXT_CHARS` at pipeline.ts:22, truncation in `buildContext()`)

### 4.2 Code Verification Enhancements
- P3B.1 Language expansion: Python/Rust/Go WASM — TODO (Large)
- P3B.2 Persistent test cache per problem ID — TODO
- P3B.3 Complexity analysis via `inspect_code` — TODO
- P3B.4 LeetCode 100 benchmark suite — TODO (QA)

### 4.3 UI Performance
- P3C.1 Virtualized lists — TODO
- P3C.2 Memoization audit — TODO
- P3C.3 Bundle splitting — TODO
- P3C.4 CSS containment — TODO

---

## Phase 4 — Extensibility & Ecosystem (Weeks 17-24)
- Plugin architecture, model provider abstraction, data portability — TODO

## Phase 5 — Polish & Distribution (Weeks 25-32)
- WCAG 2.1 AA, auto-updater, code signing, telemetry — TODO

---

## Technical Debt (ongoing)
- TD.1 Split Controller.ts (1500+ lines) — TODO
- TD.2 Strict Zod/TypeScript, eliminate `any` in IPC — TODO
- TD.3 Test coverage: 85% unit, 50% integration — TODO
- TD.4 Renovate + dependency freshness — DONE (Q6)
- TD.5 Bundle size optimization — DONE (Q5)
- TD.6 Shared worker runtime — TODO
