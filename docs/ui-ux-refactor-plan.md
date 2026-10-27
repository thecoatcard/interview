# Interview Copilot: glass UI and layout refactor plan

Date: 27 October 2026. Baseline: v0.4.0. Implementation: v0.5.0 introduces the shared design system, responsive glass/solid surfaces, categorized settings, form-draft preservation, accessible controls and reduced motion. Later user direction supersedes the single-answer floating wireframe below: the floating window now keeps a continuous scrollable conversation with automatic arrival scrolling and explicit Clear. See README for current behavior and verification reports for tested coverage; cross-platform material behavior and third-party sharing software still require environment-specific validation.

## 1. Product direction

Build a calm, polished desktop workspace that makes the next useful action obvious. The floating panel is a reading and follow-up surface: question, direct answer, optional code, copy, and chat. The full workspace handles preparation, capture, deeper conversation and configuration.

Recommended visual direction: dark charcoal glass, a restrained mint accent carried forward from the existing brand, clear typography and subtle depth. Glass is strongest on the floating shell, navigation and transient surfaces. Text, inputs and code have a denser backing for predictable readability.

Success means a user can find an answer, copy code, ask a follow-up and understand capture state with minimal scanning. Visual effects must not delay publishing an answer, restart audio, change grounding rules or add provider requests.

## 2. Audit of the actual implementation

Reviewed `src/renderer/App.tsx`, `FloatingAnswer.tsx`, `components.tsx`, `AgentPanel.tsx`, the stylesheet and Electron window configuration. Visually inspected existing dashboard, Settings and compact floating-panel acceptance screenshots. Screenshots are useful baseline evidence; they are not a completed usability or accessibility study. Performance issues below are engineering risks until profiled.

| Finding                                       | Evidence and effect                                                                                                                                                                                                | Priority | Planned change                                                                                                  |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- | --------------------------------------------------------------------------------------------------------------- |
| Styling lacks a shared vocabulary             | `styles.css` is over 1,100 lines with repeated literal colors, global element rules and appended floating/agent rules. Change impact is hard to predict.                                                           | P0       | Semantic tokens, scoped components and explicit layout primitives.                                              |
| Checkbox layout is inconsistent               | Settings agent/research/code labels lack `.check`, so global column labels and full-width input styling separate controls from their descriptions. Visible in the Settings screenshot.                             | P0       | A shared `SwitchRow`/`CheckboxRow` with aligned label, description and control; explicit native-control sizing. |
| The smallest floating size is under-specified | Electron allows 380×320; header, long question and composer compete with the answer. The question can consume up to 150px before the answer.                                                                       | P0       | Dedicated short-height rules, collapsible question, one answer scroller and a bounded composer.                 |
| Glass is not implemented at window level      | Both windows use an opaque background. `setOpacity` affects the entire window, including text; it does not provide selective frosted material.                                                                     | P0       | Separate surface translucency from legacy window opacity; test native material with a solid fallback.           |
| Workspace organization competes with the task | Large overview artwork and slogan headings consume space; the Interview screen and configuration have different density needs.                                                                                     | P1       | Task-oriented headings, a smaller readiness overview, and distinct reading/form layouts.                        |
| Settings needs progressive disclosure         | Credentials, models, response behavior, capture, privacy, appearance, shortcuts and diagnostics share a long scroll.                                                                                               | P1       | Category navigation, concise setting rows, contextual help and a persistent save area.                          |
| State feedback is uneven                      | Generic busy placeholders replace content; copy uses one local label for multiple controls; errors and notices have different lifetimes.                                                                           | P1       | A documented state system with local action feedback and stable content areas.                                  |
| Chat scrolling can take control away          | `scrollIntoView({ behavior: "smooth" })` runs when the last message changes, without checking whether the user is reading earlier content.                                                                         | P1       | Follow the bottom only when already near it; otherwise offer a new-message control.                             |
| Drafts and focus need explicit ownership      | Page forms are conditionally mounted. Floating submission clears the input before generation succeeds. A page change or request failure can disrupt unfinished work.                                               | P1       | Preserve drafts across navigation, restore failed submissions safely, and keep focus stable.                    |
| Motion is only partially specified            | Existing hover transitions and skeleton shimmer have no shared timing system. The reduced-motion rule disables animations but does not explicitly disable transitions; JS smooth scrolling needs its own handling. | P1       | Motion tokens, event-specific transitions and CSS/JS reduced-motion support.                                    |
| Rendering work can grow with live state       | App receives whole-state broadcasts and owns capture, navigation, forms and pages. Unrelated diagnostics/transcript updates may cause avoidable work.                                                              | P1       | Profile first, then introduce stable slices and independently subscribed screen regions.                        |
| Icons and controls lack consistency           | Unicode icons, small metadata and several ad hoc action styles create different visual rhythms.                                                                                                                    | P2       | A small bundled SVG icon set, consistent sizing, focus treatment and tooltips.                                  |

P0 establishes correct layout and material behavior. P1 delivers the core experience. P2 completes polish after those are stable.

## 3. Design system specification

Initial values are design candidates, not certified contrast results. Validate final foreground/background pairs, including composited glass over multiple backgrounds.

| Token group           | Initial specification                                                                                                                                            |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Canvas                | `#0B1018`, with two static, low-contrast ambient gradients in the workspace                                                                                      |
| Glass surface         | Charcoal tint, approximately 82–92% surface opacity; subtle white inner edge                                                                                     |
| Reading/input surface | Approximately 94–98% tinted opacity, or solid where required                                                                                                     |
| Text                  | Primary `#F2F5FA`; secondary `#B5C0CF`; subdued `#90A0B5`                                                                                                        |
| Accent                | Mint `#BFEF8A` for primary actions and selection; dark text on filled buttons                                                                                    |
| Status                | Separate success, warning, error and information colors, always accompanied by words/icons                                                                       |
| Borders               | 1px low-contrast surface border; stronger interactive and focus tokens                                                                                           |
| Depth                 | Three levels: base, raised panel, popover. Soft outer shadow plus restrained inner highlight                                                                     |
| Radius                | 8px small controls; 12px fields/code; 16px cards; 20px floating shell                                                                                            |
| Spacing               | 4, 8, 12, 16, 20, 24, 32 and 40px                                                                                                                                |
| Typography            | Existing system stack with locally available fonts; no required network font. Body 14–15px, answer 15–16px, code 12–13px, question 16–18px, page heading 24–28px |
| Reading width         | Prose approximately 60–75 characters; code can scroll horizontally                                                                                               |
| Controls              | 36–40px common height; floating icon hit areas at least 32×32px; larger where space permits                                                                      |

Use semantic names such as `--surface-reading`, `--text-secondary`, `--border-focus` and `--motion-enter`. Page components should not choose arbitrary RGBA values or timings.

Support three appearance modes: **Glass**, **Reduced effects**, and **Solid**. Solid remains visually complete. Follow OS reduced-motion and high-contrast settings; an app setting may reduce effects further, but must not override an OS request for less motion.

## 4. Floating-panel layout

Keep the existing default 520×680 and supported minimum 380×320 during the first iteration. Treat dimensions as CSS layout targets and verify Electron device-independent dimensions against 100%, 125%, 150% and 200% display scaling.

```text
╭──────────────────────────────────────────────────╮
│ ● Listening          drag region     Pause  ↗  × │
├──────────────────────────────────────────────────┤
│ Question                                    Copy │
│ How do hash maps handle collisions?              │
├──────────────────────────────────────────────────┤
│ • Direct answer and practical explanation.       │
│ • Relevant example and tradeoff.                 │
│                                                  │
│ JavaScript ▾        Not tested          Copy code│
│ ┌──────────────────────────────────────────────┐ │
│ │ Complete, selectable code                    │ │
│ └──────────────────────────────────────────────┘ │
│                  answer scroll region            │
├──────────────────────────────────────────────────┤
│ Ask a follow-up…                         Send    │
╰──────────────────────────────────────────────────╯
```

This is a layout wireframe, not a pixel mockup. Controls appear only when relevant: language and code status require code; Pause/Stop reflect capture state. Keep status text short and accessible, with details in a tooltip or workspace.

### Layout rules

- Four grid rows: titlebar, question, `minmax(0, 1fr)` answer region, composer. Error/help rows are bounded so they cannot consume the whole answer area.
- Titlebar approximately 38–40px. Dedicated drag regions exclude all interactive elements. Preserve OS resizing and keyboard operation.
- At normal height, show at most three question lines initially with an accessible expand action; copy always includes the full question. Below 420px height, use two lines and tighter padding.
- Only the answer region scrolls vertically in the default layout. The code viewport may scroll horizontally without causing whole-window horizontal overflow. Avoid a separately scrolling code box until very long code requires an explicit expand mode.
- Composer starts as one compact line, grows to at most three lines and scrolls internally thereafter. It stays visible at the bottom. Enter sends, Shift+Enter adds a line; IME composition remains respected.
- At widths below 440px, allow the code toolbar to wrap deliberately. Keep language and copy usable; test status may move to a second line.
- At 380×320, keep titlebar, compact question and composer visible with a usable answer viewport. Test text scaling separately; allow page-level fallback scrolling if large accessibility text makes the fixed-row layout impossible.
- Preserve the current text selection and reader scroll position during updates. A newly detected question must not steal keyboard focus. If someone is reading older content, present a clear new-question affordance before jumping their viewport.
- Keep the previous completed response available while a follow-up is prepared, labeled as previous if displayed. Never show unreviewed personal drafts. Cancellation returns to the last completed response.
- Give Copy answer and Copy code independent success/error feedback without changing button width. Preserve all code blocks when an answer contains more than one.
- On language conversion, retain the selected request and show `Converting to Python…`; publish the new code when ready, reset execution status and expose recovery on failure.

### State specification

| State                             | Required presentation                                                                              |
| --------------------------------- | -------------------------------------------------------------------------------------------------- |
| Idle                              | Small neutral status and one sentence explaining where the first question will appear              |
| Listening / paused / reconnecting | Text plus distinct icon/color; no continuous distracting pulse                                     |
| Preparing answer                  | Immediate local status, bounded skeleton only in empty areas; current safe preview rules preserved |
| Reviewing personal content        | `Checking resume details…` only when that stage is actually known                                  |
| Background code checks            | Answer stays usable; code status changes from Testing to result                                    |
| Clarification required            | One focused clarification with input ready; no invented personal example                           |
| Chat sending                      | Stop replaces Send; typing can continue without losing the next draft                              |
| Error                             | Short inline message with an applicable Retry/Settings action; preserve content and draft          |
| Resume extraction in progress     | Non-blocking workspace feedback; the float continues to use the currently valid context            |

## 5. Glass implementation and native-window decisions

There are two distinct effects: CSS glass over the app's own background, and a native backdrop sampling the desktop. A CSS `backdrop-filter` inside an opaque BrowserWindow cannot by itself create desktop blur.

1. Build the tokenized CSS material and a solid fallback first. Use one large glass layer per floating shell, not nested blur on every child. Code and input areas use denser fills.
2. Prototype native **acrylic for the floating window** and **mica for the workspace** on supported Windows versions. Electron documents `setBackgroundMaterial` support on Windows 11 22H2 and later. Test the exact Electron 45 window/background configuration, resizing, shadows and protection combination before enabling it by default. [Electron BrowserWindow documentation](https://www.electronjs.org/docs/latest/api/browser-window#winsetbackgroundmaterialmaterial-windows).
3. Use CSS material/solid fallback on unsupported systems or where native composition is unreliable. Evaluate macOS vibrancy independently if that platform enters the release matrix; it is not a prerequisite for the Windows redesign.
4. Keep text fully opaque. The existing floating opacity slider is a whole-window setting; do not silently reinterpret its saved value. Introduce a versioned appearance preference for **surface strength**, retain the old control as a clearly labeled legacy option during migration, and recommend full text opacity for readability.
5. Keep content protection enabled before every app window is shown. Native material is released only after the protection flag, resizing, focus and supported sharing-preview checks pass. Glass must not be implemented by capturing the screen or taking desktop screenshots.
6. Keep context isolation, sandboxing, local assets, navigation restrictions and the existing credential boundary. Styling changes do not require provider calls or new external services.

## 6. Full workspace redesign

### Application shell

Use a stable viewport grid with a slim titlebar, a 208–224px navigation rail and a flexible main area. At approximately 1000px width, reduce the rail to a labeled tooltip/icon variant while preserving keyboard labels and a clear active page. Breakpoints should follow usable content width, including scaling, rather than desktop marketing categories.

Introduce one page header pattern: plain task title, one-sentence helper text when useful, one primary action. Keep the Floating panel action consistently reachable. Use a shared connection indicator rather than duplicating provider/model explanations throughout the application.

### Screen-by-screen specification

| Screen      | New layout and interaction                                                                                                                                                                                                                                                                                                                                                                     |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Overview    | Compact readiness summary for profile, connection and capture; a clear Start/Open interview action; resume import when missing; recent session when available. Reduce decorative artwork and duplicated onboarding copy after setup.                                                                                                                                                           |
| Interview   | Session toolbar stays visible. On wide screens, answer gets roughly two thirds of content width and transcript/context the remainder. At narrow widths, answer leads and transcript becomes an expandable section. Input source, pause and stop remain visible and unambiguous.                                                                                                                |
| Manual chat | Bounded conversation viewport and pinned composer; context chip with inspect/clear controls. Follow-bottom only near the bottom. Show a new-message button while reading history. Keep failure recovery beside the failed turn.                                                                                                                                                                |
| Profile     | Separate sections for identity/target role, resume, extracted facts and answer preferences. Upload status, retry and saved timestamp sit beside the resume. Categorize facts and reveal exact source text on expansion. Preserve pending edits during import/navigation; clearly distinguish saved facts from an unsaved edited resume.                                                        |
| Agent tools | Keep all six tools. Introduce consistent tab semantics and uniform input/result sections. Most activity stays collapsed; result details expand on demand. Execution/grounding labels distinguish actual checks from model output.                                                                                                                                                              |
| History     | Search above a master/detail layout; turn into a navigable list/detail view at smaller widths. Preserve selected session and scroll. Place destructive actions away from primary navigation with clear scope.                                                                                                                                                                                  |
| Settings    | Categories: Connection, Answer behavior, Appearance, Capture & privacy, Shortcuts, Advanced. Use aligned rows and short helper text. Show unsaved changes and a persistent Save/Discard area. Model/capture changes keep current session restrictions; appearance-only changes should apply during capture through a separately validated preference command. Diagnostics move under Advanced. |

Avoid introducing a new navigation framework, external font service or general animation dependency for this refactor unless a measured requirement justifies it.

## 7. Motion design

Motion communicates a state change and keeps spatial continuity. Reading and copying stay available immediately; animation completion is never a prerequisite for publishing an answer.

| Interaction                    | Proposed timing       | Treatment                                                                                       |
| ------------------------------ | --------------------- | ----------------------------------------------------------------------------------------------- |
| Hover, focus and press         | 90–120ms              | Small color/border change; press displacement at most 1px                                       |
| Page content entry             | 160–200ms             | Fade and up to 6px vertical movement; keep shell stationary                                     |
| Floating content replacement   | 120–160ms             | One short fade on completed-response identity change; no per-token entrance                     |
| Tooltip / popover              | 100–140ms             | Fade with tiny displacement; no bouncy scaling                                                  |
| Inline success / copy feedback | 100–140ms             | Icon/text swap within fixed dimensions                                                          |
| Section expansion              | 160–200ms             | Prefer immediate layout plus child fade; bounded height animation only if profiling supports it |
| Skeleton                       | Optional gentle cycle | Only while waiting and visible; disabled for reduced motion                                     |

Use an ease-out curve such as `cubic-bezier(.2,.8,.2,1)` for entry. Favor transform and opacity; avoid animating blur radius, full-window shadows, or large gradients. Restrict `will-change` to measured, short-lived needs. [web.dev animation guidance](https://web.dev/articles/animations-guide).

Reduced motion disables spatial transitions, animated scrolling and shimmer. Use immediate state changes and static status text. Both CSS and programmatic scrolling must honor the preference. [MDN reduced-motion reference](https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-reduced-motion).

## 8. Accessibility and interaction quality

- Target WCAG AA text contrast: 4.5:1 for ordinary text, 3:1 for qualifying large text. Validate against actual composited glass, bright/dark desktop content and the Solid mode. Keep focus indicators and meaningful controls visibly distinct. [W3C contrast guidance](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html).
- Use native inputs/selects where suitable; switches retain proper names, checked state and keyboard interaction. Tab lists implement keyboard behavior and selected-panel associations.
- Keyboard-only paths cover setup, import, capture, chat, copy, conversion, settings and recovery. Focus does not move on streamed text, transcript updates or status broadcasts.
- Announce meaningful status changes in a small polite live region. Avoid repeatedly announcing the entire answer for every partial update; reserve alerts for actionable errors.
- Hover-only controls also appear on keyboard focus. Tooltips supplement labels rather than replacing them. Avoid color-only recording/error indicators.
- Test text scaling, long words, multilingual prose, long code, forced colors, OS reduced motion and IME entry. Keep an accessible way to inspect a collapsed question.

## 9. Component and state refactor

Proposed renderer structure:

```text
renderer/
  app/          AppShell, WindowChrome, Navigation, PageHeader
  ui/           Button, IconButton, Field, Select, SwitchRow,
                Surface, StatusBadge, Tabs, Tooltip, InlineNotice
  features/
    floating/   FloatingShell, QuestionHeader, AnswerBody,
                CodePanel, FollowUpComposer
    interview/  SessionToolbar, TranscriptPanel, InterviewPage
    chat/       ChatPage, MessageList, ContextChip
    profile/    ProfilePage, ResumeImport, ResumeFacts
    settings/   SettingsPage, categories, SaveBar
    history/    HistoryPage, SessionList, SessionDetail
    agent/      AgentPage and existing tool views
  hooks/        reduced motion, anchored scroll, draft persistence
  state/        bridge subscription and stable view-state selectors
  styles/       tokens.css, base.css, layout.css, component styles
```

Preserve the preload/main process contract while first extracting pages. Then profile subscriptions: introduce stable selected snapshots or an equivalent small store so diagnostics do not redraw a focused composer or highlighted code unnecessarily. If using `useSyncExternalStore`, cache snapshots and use equality checks correctly. Memoization is driven by traces, not added to every component.

Keep navigation, open details and drafts local to UI state. Shared capture/answer facts remain controller-owned. Appearance settings are schema-validated, persisted locally and migrated without changing model, language or history preferences. Provider text is still rendered through the existing safe Markdown/code pipeline.

## 10. Delivery sequence and review gates

| Phase                          | Deliverables                                                                                                                                  | Completion gate                                                                                       |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 0 — Baseline                   | Screenshots and performance traces for all pages and floating states; layout fixtures for long text/code, errors and extraction; keyboard map | Baseline recorded at normal and high display scaling; observations separated from measured issues     |
| 1 — Foundations                | Tokens, scoped base styles, aligned fields/switches, shared actions/status, CSS layering                                                      | Existing workflows and accessibility names preserved; form/control regressions fixed                  |
| 2 — Floating panel             | Responsive grid, glass/solid surfaces, bounded composer, local feedback, anchored reading, all generation states                              | 380×320, 400×560 and 520×680 usable; copy/chat/language conversion and protection checks pass         |
| 3 — Workspace layouts          | Extracted pages; task-focused Overview; Interview and Chat layouts; Profile/facts; Settings categories; History and Agent consistency         | Every current action remains reachable; draft, focus and scroll persistence verified                  |
| 4 — Native material and motion | Tested Windows material adapter, fallbacks, appearance migration, motion and reduced-motion handling                                          | Native/solid modes pass focus, resize, protection and performance checks; no effects-related failures |
| 5 — Release validation         | Visual comparisons, accessibility checks, performance comparison, real Gemini smoke tests and packaged-app verification                       | Acceptance matrix passes; new installer and verification report produced                              |

Build the floating design first after shared foundations because it is the most frequently glanced-at surface and the tightest layout constraint. Apply that vocabulary to the workspace once its material and type treatment hold up.

## 11. Acceptance and performance matrix

These are release targets to measure, not claims about present performance.

- All current automated tests and seven Electron acceptance scenarios remain green; retain real REST chat, Live capture and synthetic resume extraction checks.
- Add focused interaction tests for reduced motion, keyboard navigation, failed-submit draft restoration, independent copy feedback, reading during new messages, dirty-form navigation and appearance updates during capture. Do not add tests that merely restate CSS values.
- Screenshot all seven pages and floating idle, preparing, ready, code, conversion, clarification and error states. Use stable synthetic fixtures for visual comparison; live API outputs are unsuitable as pixel baselines.
- Verify floating sizes 380×320, 400×560, 520×680 and an expanded size. Verify workspace at 800×600, 1024×768, 1240×860 and a large display, at representative display scales and text zoom levels.
- No whole-window horizontal overflow. Long code remains selectable and scrollable; composer and stop controls stay reachable. Hidden/trimmed questions can always be expanded and copied in full.
- In representative local traces, target visible input/action feedback within 100ms and smooth scrolling/dragging near the display refresh rate. Compare dropped frames and long tasks against the baseline. Do not claim a universal 60fps result from one machine.
- No artificial reveal delay and no extra API round trips from decoration. Compare generation timings separately from rendering so provider variance is not attributed to CSS. Code highlighting remains lazy and code content appears before the highlighter finishes.
- Measure Glass versus Solid with answer generation and audio capture active. If composition repeatedly harms typing or scrolling, reduce blur/material complexity or use the Solid fallback.
- No new recurring animation workload while idle/hidden. Keep existing audio/worker behavior independent of visual visibility; do not casually change background throttling during an active session.
- Validate the actual packaged application: native backdrop, first-paint behavior, window bounds, display scaling, resize edges, drag/no-drag controls, content protection, local assets and offline startup. Test supported sharing previews where available; the native flag alone does not certify every capture application.

## 12. Recommended first implementation batch

Start with tokens, shared form controls, the floating grid and Glass/Solid CSS surfaces. Deliver a working floating panel with deterministic screenshots before changing native backdrop configuration or the entire workspace. Then extract pages and apply the same hierarchy throughout. This produces a reviewable improvement at each stage and keeps capture, grounding and latency behavior testable throughout the refactor.
