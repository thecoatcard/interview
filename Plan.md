# Interview Copilot — Improvement Plan

**Version:** 0.8.0 → Target 1.0.0  
**Date:** 2026-10-29

---

## 1. Strategic Goals

| Goal | Target | Rationale |
|------|--------|-----------|
| **Cross-platform parity** | macOS/Linux computer control + system audio | Windows-only computer/tools limits tutor utility |
| **Reliability hardening** | <1% Live API disconnect rate, graceful offline mode | Current reconnection logic works but UX degrades on flaky networks |
| **Performance** | <2s answer preview (fast), <8s thorough | Current fast-mode preview helps but thorough mode is slow |
| **Extensibility** | Plugin architecture for tools/models | Hardcoded tool registry limits community contributions |
| **Accessibility** | WCAG 2.1 AA | Glass morphism + custom titlebar need focus/contrast audit |
| **Distribution** | Auto-updater, signed binaries, Mac App Store / Microsoft Store | Manual NSIS install only currently |

---

## 2. Phase 1 — Foundation & Reliability (Weeks 1-4)

### 2.1 Live API Resilience
| Task | Effort | Owner |
|------|--------|-------|
| Implement **exponential backoff with jitter** + max 5 retries (currently 3) | S | Backend |
| Add **connection health telemetry** (latency, reconnect count, fallback triggers) to diagnostics | S | Backend |
| **Offline queue** for audio chunks during reconnection (ring buffer, 5s max) | M | Backend |
| **Predictive reconnection**: pre-warm fallback model connection on first gap | M | Backend |
| Unit tests for `GeminiLiveService` disconnect/reconnect scenarios | M | QA |

### 2.2 Audio Capture Robustness
| Task | Effort | Owner |
|------|--------|-------|
| **Device enumeration persistence**: remember selected source/mic across restarts | S | Frontend |
| **Auto-fallback**: system audio → microphone on permission denial / device loss | S | Backend |
| **Volume meter** in UI (RMS of captured chunks) for user confidence | S | Frontend |
| **macOS ScreenCaptureKit** implementation for system audio (macOS 12.3+) | L | Platform |
| **Linux PipeWire** loopback support | L | Platform |

### 2.3 Error Handling & UX
| Task | Effort | Owner |
|------|--------|-------|
| **Structured error codes** (enum) replacing string matching in `Controller.fail()` | M | Backend |
| **Toast notification system** (non-blocking, dismissible, actionable) replacing inline banners | M | Frontend |
| **Recovery suggestions** per error type (e.g., "Check microphone permission in System Settings") | S | Backend |
| **Crash reporter** (electron-crash-reporter → local crash logs + optional upload) | M | Infra |

---

## 3. Phase 2 — Cross-Platform Parity (Weeks 5-10)

### 3.1 Computer Control Abstraction
```
src/main/computer/
├── broker.ts           # unchanged (interface)
├── native-client.ts    # interface + factory
├── windows/
│   ├── client.ts       # PowerShell implementation
│   └── helper.ps1
├── macos/
│   ├── client.ts       # Swift/ObjC + Accessibility API
│   └── helper.swift    # AXUIElement automation
└── linux/
    ├── client.ts       # Node + xdotool/ydotool + at-spi2
    └── helper.sh
```

| Task | Effort | Owner |
|------|--------|-------|
| Define `ComputerBackend` interface (getWindows, select, screenshot, type, click, key, scroll, stop) | S | Platform |
| **Windows**: Refactor existing `NativeDesktop` → `WindowsBackend` | S | Platform |
| **macOS**: Implement `MacOSBackend` using `Accessibility` + `CGWindowListCopyWindowInfo` | L | Platform |
| **Linux**: Implement `LinuxBackend` using `xdotool` (X11) + `ydotool` (Wayland) + `at-spi2` for a11y tree | L | Platform |
| **Permission onboarding**: First-run guide for Accessibility (macOS) / uinput group (Linux) | M | Frontend |
| **Approval UI parity**: Consistent toast design across platforms | S | Frontend |

### 3.2 Screen Sharing & Tutor
| Task | Effort | Owner |
|------|--------|-------|
| **macOS**: `ScreenCaptureKit` for screen/window capture + system audio | L | Platform |
| **Linux**: `PipeWire` + `xdg-desktop-portal` for screen share | L | Platform |
| **Tutor frame pipeline**: Abstract capture → unified `capture()` in `TutorSession` deps | M | Backend |
| **Cross-platform computer tools**: Register declarations only when backend available | S | Backend |

---

## 4. Phase 3 — Performance & Quality (Weeks 11-16)

### 4.1 Answer Generation Optimization
| Task | Effort | Owner |
|------|--------|-------|
| **Parallel tool execution**: `Promise.allSettled` for independent tools (context, evidence, previous) | S | Backend |
| **Context caching**: Memoize `buildContext()` + `knowledge.context()` per question+revision | S | Backend |
| **Streaming answer preview** for thorough mode (currently fast-only) | M | Backend |
| **Speculative execution**: Pre-fetch resume evidence on transcript keywords before question confirmed | M | Backend |
| **Token budget enforcement**: Truncate context to fit model limits (currently unbounded) | S | Backend |

### 4.2 Code Verification Enhancements
| Task | Effort | Owner |
|------|--------|-------|
| **Language expansion**: Python (Pyodide WASM), Rust (wasm), Go (wasm) | L | Backend |
| **Persistent test cache**: Store passing tests per problem ID → skip re-run on retry | M | Backend |
| **Complexity analysis**: Static AST analysis (cyclomatic, cognitive) via `inspect_code` | M | Backend |
| **Benchmark suite**: LeetCode 100 problems → track pass rate, latency, token usage | M | QA |

### 4.3 UI Performance
| Task | Effort | Owner |
|------|--------|-------|
| **Virtualized lists**: `react-window` for `floatingHistory`, transcripts, chat messages | M | Frontend |
| **Memoization audit**: `React.memo`, `useMemo`, `useCallback` on heavy components | S | Frontend |
| **Bundle splitting**: Lazy-load Settings, History, AgentTools pages | S | Frontend |
| **CSS containment**: `contain: layout style` on card components | S | Frontend |

---

## 5. Phase 4 — Extensibility & Ecosystem (Weeks 17-24)

### 5.1 Plugin Architecture
```
src/
├── plugins/
│   ├── index.ts              # Plugin registry + loader
│   ├── manifest.ts           # PluginManifest schema (Zod)
│   ├── sandbox.ts            # VM2/QuickJS sandbox for user plugins
│   └── builtin/              # Current tools as plugins
├── services/agent/
│   └── plugin-tools.ts       # Dynamic tool registration
```

| Task | Effort | Owner |
|------|--------|-------|
| Define `PluginManifest` (name, version, tools[], permissions, ui[]) | S | Architecture |
| **Sandboxed execution**: QuickJS VM per plugin (no host access) | L | Backend |
| **Hot reload** in dev mode | M | Frontend |
| **Marketplace-ready**: Signed plugin packages, version constraints | L | Infra |
| **Example plugins**: GitHub PR reviewer, Jira ticket linker, StackOverflow search | M | Community |

### 5.2 Model Provider Abstraction
| Task | Effort | Owner |
|------|--------|-------|
| `ModelProvider` interface (Live, REST, Embeddings, TokenCount) | S | Architecture |
| **GeminiProvider** (current) | S | Backend |
| **OpenAIProvider** (GPT-4o Realtime + REST) | L | Backend |
| **AnthropicProvider** (Claude 3.5 + REST) | L | Backend |
| **LocalProvider** (Ollama / llama.cpp server) | M | Backend |
| **Model router**: Per-task model selection (coding → Claude, chat → GPT, live → Gemini) | M | Backend |

### 5.3 Data Portability
| Task | Effort | Owner |
|------|--------|-------|
| **Export/Import**: JSON + encrypted backup of profile, history, notes, materials | S | Backend |
| **Sync protocol** (optional): WebDAV / S3 / custom endpoint for multi-device | L | Backend |
| **Migration tool**: v0.x → v1.0 schema upgrades | S | Backend |

---

## 6. Phase 5 — Polish & Distribution (Weeks 25-32)

### 6.1 Accessibility (WCAG 2.1 AA)
| Task | Effort | Owner |
|------|--------|-------|
| **Focus management**: Visible focus rings, logical tab order, skip links | M | Frontend |
| **Color contrast**: Audit glass/reduced/solid modes; provide high-contrast variant | S | Design |
| **Screen reader**: ARIA labels, live regions for transcripts/answers, role=status for toasts | M | Frontend |
| **Keyboard shortcuts**: All actions reachable; customizable in Settings | S | Frontend |
| **Reduced motion**: Respect `prefers-reduced-motion` + setting (already partial) | S | Frontend |

### 6.2 Auto-Updater & Signing
| Task | Effort | Owner |
|------|--------|-------|
| **electron-updater**: GitHub Releases / S3 backend | M | Infra |
| **Code signing**: Windows (EV cert), macOS (Developer ID + Notarization), Linux (AppImage + gpg) | L | Infra |
| **Microsoft Store** package (MSIX) | M | Infra |
| **Mac App Store** variant (sandboxed, no computer control) | L | Infra |
| **Delta updates**: `electron-updater` differential downloads | M | Infra |

### 6.3 Telemetry (Opt-in, Local-First)
| Task | Effort | Owner |
|------|--------|-------|
| **Anonymous usage stats**: Session count, model usage, error rates, feature adoption | S | Backend |
| **Local dashboard**: Settings → "View Local Analytics" (no network) | S | Frontend |
| **Crash/Error aggregation**: Local SQLite → optional encrypted upload | M | Infra |

---

## 7. Technical Debt & Refactoring

| Area | Issue | Fix |
|------|-------|-----|
| **Controller.ts** | 1500+ lines, multiple responsibilities | Split: `SessionManager`, `AnswerPipeline`, `ToolCoordinator`, `MemoryManager` |
| **Type safety** | `any` in IPC handlers, `passthrough()` schemas | Strict Zod → TypeScript inference; `z.object().strict()` everywhere |
| **Test coverage** | ~60% unit, minimal integration | Target 85% unit, 50% integration; contract tests for IPC |
| **Dependency freshness** | Electron 45, React 19, TypeScript 6 — track upgrades quarterly | Renovate bot + monthly PR |
| **Bundle size** | pdfjs-dist ~50 MB unpacked | Lazy-load PDF worker; evaluate `@pdf-lib` for extraction only |
| **Worker duplication** | live-worker, code-worker, resume-worker similar bootstrap | Shared worker runtime + message protocol |

---

## 8. Risk Register

| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| Gemini Live API breaking changes | High | High | Version pinning, fallback models, integration test suite |
| macOS Accessibility API sandbox restrictions | Medium | High | Early spike; fallback to read-only screen capture |
| Linux Wayland fragmentation (xdotool vs ydotool) | High | Medium | Detect compositor; graceful degradation |
| QuickJS WASM performance for large code | Medium | Medium | Benchmark; add `inspect_code` fast path |
| Electron version upgrade breaking preload/contextBridge | Low | High | Lock Electron version; test on canary |
| pdfjs-dist WASM loading in asarUnpack | Medium | Medium | Verify packaging on all CI targets |

---

## 9. Success Metrics (v1.0.0)

| Metric | Target |
|--------|--------|
| **Live session stability** | >99% sessions without manual restart |
| **Answer latency (fast)** | P95 < 2.5s (preview < 1s) |
| **Answer latency (thorough)** | P95 < 10s |
| **Code verification pass rate** | >90% on LeetCode Easy/Medium |
| **Cross-platform feature parity** | 100% (Windows/macOS/Linux) |
| **Accessibility score** | axe-core 0 violations (AA) |
| **Bundle size (renderer)** | <5 MB gzipped |
| **Cold start time** | <3s (packaged) |
| **Crash-free sessions** | >99.5% |

---

## 10. Resource Allocation (Suggested)

| Role | Phase 1-2 | Phase 3-4 | Phase 5 |
|------|-----------|-----------|---------|
| **Backend/Platform (Node/Electron)** | 2 | 2 | 1 |
| **Frontend (React/TypeScript)** | 1 | 2 | 2 |
| **QA/Automation** | 1 | 1 | 1 |
| **DevOps/Infra** | 0.5 | 0.5 | 1 |
| **Design/Accessibility** | 0.25 | 0.5 | 1 |

---

## 11. Immediate Quick Wins (Week 1)

1. **Add device persistence** — Store `selectedSourceId`, `micId` in `LocalStore`; restore on boot
2. **Error code enum** — Replace string matching in `Controller.fail()` with typed `AppErrorCode`
3. **Toast system** — Port floating panel's toast logic to shared `useToasts()` hook
4. **Virtualize floatingHistory** — 5-line fix using `react-window` (already in deps via `@testing-library`)
5. **Bundle analyzer** — Add `vite-bundle-analyzer` to CI; track regression
6. **Renovate config** — Automated dependency PRs with auto-merge for patch/minor

---

## 12. Architecture Decision Records (ADRs) — To Be Written

| ADR | Title | Status |
|-----|-------|--------|
| 001 | Plugin sandbox: QuickJS vs VM2 vs isolated-vm | Pending |
| 002 | Model provider interface design | Pending |
| 003 | Cross-platform computer backend abstraction | Pending |
| 004 | Local-first sync protocol (CRDT vs operational transform) | Pending |
| 005 | Audio capture abstraction (MediaStream vs WebAudio) | Pending |

---

## 13. Appendix — Related Files for Each Epic

| Epic | Key Files to Touch |
|------|-------------------|
| Live API Resilience | `src/services/gemini/live-session.ts`, `src/services/gemini/fallback.ts`, `src/services/gemini/live-transport.ts` |
| Computer Control | `src/main/computer/broker.ts`, `src/main/computer/native-client.ts`, new `windows/`, `macos/`, `linux/` |
| Answer Pipeline | `src/main/controller.ts`, `src/services/interview/pipeline.ts`, `src/services/gemini/answers.ts` |
| Plugin System | New `src/plugins/`, `src/services/agent/plugin-tools.ts`, `src/services/agent/dispatcher.ts` |
| Accessibility | `src/renderer/styles/tokens.css`, `src/renderer/ui.tsx`, `src/renderer/components.tsx` |
| Auto-updater | `package.json` (build), `src/main/main.ts` (updater init), `electron-builder.yml` |

---

*This plan is a living document — update per sprint retrospective.*