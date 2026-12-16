import { OverviewPage } from "./OverviewPage";
import { ProfileForm } from "./ProfilePage";
import { SettingsForm } from "./SettingsPage";
import { HistoryPage } from "./HistoryPage";
import { Icon } from "./ui";
import {
  responseModeInstruction,
  type ResponseDepth,
} from "../services/interview/model-prompts";
import { useAppearance, useReducedMotion } from "./hooks";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import type {
  AppState,
  Command,
  Profile,
  SessionRecord,
} from "../shared/contracts";
import { AudioCapture, type CaptureSource } from "../services/audio/capture";
import { AnswerCard, RichText, ErrorBoundary } from "./components";
import { AgentPanel, Clarification } from "./AgentPanel";
import { FloatingAnswer } from "./FloatingAnswer";
import { ChatWorkLog, TypingPlaceholder, useTurnTimings } from "./ChatTurn";
import { UsagePanel } from "./GatewayPanel";
import { LoginScreen } from "./LoginScreen";

export type Page =
  | "Overview"
  | "Interview"
  | "Manual chat"
  | "Profile"
  | "Agent tools"
  | "History"
  | "Usage"
  | "Settings";
const pages: [Page, string][] = [
  ["Overview", "◈"],
  ["Interview", "◉"],
  ["Manual chat", "▤"],
  ["Profile", "◇"],
  ["Agent tools", "✦"],
  ["History", "◷"],
  ["Usage", "◔"],
  ["Settings", "⚙"],
];

function formatCaptureError(error: unknown): string {
  const name =
    error instanceof Error
      ? error.name
      : (error as { name?: string } | null)?.name;
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "Microphone permission was denied. Allow access in system settings and try again.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "No microphone was found. Connect a microphone and try again.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "Microphone is busy or unavailable. Close other apps using it and try again.";
  }
  if (name === "OverconstrainedError") {
    return "Selected microphone is unavailable. Switch to System default and try again.";
  }
  return error instanceof Error && error.message
    ? error.message
    : "Audio capture permission was denied.";
}
export function App() {
  const isFloating = location.hash === "#floating";
  const [state, setState] = useState<AppState>();
  const stateRef = useRef<AppState | undefined>(undefined);
  const [page, setPage] = useState<Page>("Overview");
  const [notice, setNotice] = useState("");
  const [localError, setLocalError] = useState("");
  const [source, setSource] = useState<CaptureSource>("system");
  const [sources, setSources] = useState<{ id: string; name: string }[]>([]);
  const [selected, setSelected] = useState("");
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
  const [micId, setMicId] = useState("");
  const [question, setQuestion] = useState("");
  const [responseDepth, setResponseDepth] = useState<ResponseDepth>("balanced");
  const [message, setMessage] = useState("");
  const [dictating, setDictating] = useState(false);
  const [voiceError, setVoiceError] = useState("");
  const dictationRequest = useRef<symbol | null>(null);
  const chatInput = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (page !== "Manual chat") return;
    return () => {
      if (dictationRequest.current) {
        dictationRequest.current = null;
        void window.copilot.cancelDictation();
      }
      setDictating(false);
      setVoiceError("");
    };
  }, [page]);
  async function toggleDictation() {
    if (dictationRequest.current) {
      dictationRequest.current = null;
      setDictating(false);
      await window.copilot.cancelDictation();
      return;
    }
    const request = Symbol();
    dictationRequest.current = request;
    setVoiceError("");
    setDictating(true);
    try {
      const result = await window.copilot.dictate();
      if (dictationRequest.current !== request) return;
      if (result.ok) {
        setMessage((draft) => (draft + (draft && !/\s$/.test(draft) ? " " : "") + result.value).slice(0, 12000));
        chatInput.current?.focus();
      } else setVoiceError(result.error);
    } catch {
      if (dictationRequest.current === request) setVoiceError("Voice typing is unavailable. Try again.");
    } finally {
      if (dictationRequest.current === request) {
        dictationRequest.current = null;
        setDictating(false);
      }
    }
  }
  const [useContext, setUseContext] = useState(true);
  const historyScope = state?.gatewaySession?.loggedIn
    ? JSON.stringify([state.gatewaySession.gatewayUrl, state.gatewaySession.email, state.gatewaySession.installationId])
    : null;
  const [historyResult, setHistory] = useState<{ scope: string | null; rows: SessionRecord[]; nextCursor?: string | null }>();
  const [historyPageLoading, setHistoryPageLoading] = useState(false);
  const [historyPageError, setHistoryPageError] = useState(false);
  const history = historyResult && historyResult.scope === historyScope ? historyResult.rows : [];
  const [chosenHistory, setChosenHistory] = useState<string>();
  const audio = useRef<AudioCapture | null>(null);
  const startRef = useRef<(() => Promise<void>) | null>(null);
  const [audioLevel, setAudioLevel] = useState(0);
  const chatEnd = useRef<HTMLDivElement>(null);
  const chatViewport = useRef<HTMLDivElement>(null);
  const mainViewport = useRef<HTMLElement>(null);
  const pageScroll = useRef<Partial<Record<Page, number>>>({});
  const followChat = useRef(true);
  const [unreadChat, setUnreadChat] = useState(false);
  const [navigationOpen, setNavigationOpen] = useState(true);
  const [interviewView, setInterviewView] = useState<"split" | "interview" | "chat">("split");
  const [floatingClosing, setFloatingClosing] = useState(false);
  const reducedMotion = useReducedMotion();
  useAppearance(state?.settings.appearance);
  const turnTimings = useTurnTimings(
    state?.chat.length ?? 0,
    !!state?.chatBusy,
    state?.chat.at(-1)?.role === "model",
    useContext && (state?.conversationContext.exchanges.length ?? 0) > 0,
  );

  useLayoutEffect(() => {
    mainViewport.current?.scrollTo({
      top: pageScroll.current[page] ?? 0,
      behavior: "instant",
    });
  }, [page]);
  const send = useCallback(
    async <T,>(command: Command): Promise<T | undefined> => {
      const result = await window.copilot.command<T>(command);
      if (!result.ok) {
        setLocalError(result.error);
        return undefined;
      }
      return result.value;
    },
    [],
  );

  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const expandTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    return () => {
      clearTimeout(closeTimer.current);
      clearTimeout(expandTimer.current);
      clearTimeout(flashTimer.current);
    };
  }, []);

  const handleClose = useCallback(() => {
    if (isFloating) {
      setFloatingClosing(true);
      clearTimeout(closeTimer.current);
      closeTimer.current = setTimeout(
        () => void send({ type: "window", value: "close" }),
        220,
      );
    } else {
      void send({ type: "window", value: "close" });
    }
  }, [isFloating, send]);

  const handleExpand = useCallback(() => {
    if (isFloating) {
      setFloatingClosing(true);
      clearTimeout(expandTimer.current);
      expandTimer.current = setTimeout(
        () => void send({ type: "workspace" }),
        220,
      );
    }
  }, [isFloating, send]);
  const flash = useCallback((text: string) => {
    setNotice(text);
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setNotice(""), 8000);
  }, []);
  useEffect(() => {
    if (!window.copilot) return;
    let active = true;
    let received = false;
    const update = (s: AppState) => {
      if (!active) return;
      const next =
        s.floatingHistory === undefined && stateRef.current
          ? { ...s, floatingHistory: stateRef.current.floatingHistory }
          : s;
      stateRef.current = next;
      setState(next);
      if (!isFloating) {
        if (s.capture === "STOPPED" || s.capture === "ERROR") {
          audio.current?.stop();
          setAudioLevel(0);
        }
        if (s.capture === "PAUSED" || s.capture === "CAPTURING") {
          audio.current?.pause(s.capture === "PAUSED");
          if (s.capture === "PAUSED") setAudioLevel(0);
        }
      }
    };
    const off = window.copilot.onState((s) => {
      received = true;
      update(s);
    });
    void window.copilot
      .state()
      .then((s) => {
        if (!received) update(s);
      })
      .catch(() =>
        setLocalError(
          "Could not connect to the desktop service. Restart the application.",
        ),
      );
    const offAction = window.copilot.onAction((action) => {
      if (action === "chat") setPage("Manual chat");
      if (action === "start" && !isFloating) void startRef.current?.();
    });
    return () => {
      active = false;
      off();
      offAction();
      audio.current?.stop();
    };
  }, [isFloating]);
  useEffect(() => {
    if (!state) return;
    void send<{ id: string; name: string }[]>({ type: "sources" }).then(
      (list) => {
        setSources(list ?? []);
        setSelected(list?.[0]?.id ?? "");
      },
    );
    if (state.platform !== "win32") setSource("microphone");
    const devices = () => {
      void navigator.mediaDevices
        .enumerateDevices()
        .then((d) => setMicrophones(d.filter((x) => x.kind === "audioinput")));
    };
    devices();
    navigator.mediaDevices.addEventListener("devicechange", devices);
    return () =>
      navigator.mediaDevices.removeEventListener("devicechange", devices);
    // Source/device inventory is initialized once, after the bridge state is available.
  }, [!!state, send]);
  useEffect(() => {
    if (page !== "Manual chat") return;
    if (followChat.current)
      chatViewport.current?.scrollTo({
        top: chatViewport.current.scrollHeight,
        behavior:
          reducedMotion || state?.settings.appearance.reduceMotion
            ? "instant"
            : "smooth",
      });
    else setUnreadChat(true);
  }, [
    state?.chat.at(-1)?.text,
    page,
    reducedMotion,
    state?.settings.appearance.reduceMotion,
  ]);
  const historyGeneration = useRef(0);
  const activeHistoryScope = useRef(historyScope);
  activeHistoryScope.current = historyScope;
  const requestHistoryPage = useCallback(async (cursor?: string) => {
    const generation = ++historyGeneration.current;
    setHistoryPageLoading(true);
    setHistoryPageError(false);
    const result = historyScope
      ? await send<{ rows: SessionRecord[]; nextCursor: string | null }>({ type: "historyPage", value: { cursor } })
      : undefined;
    if (historyGeneration.current !== generation || activeHistoryScope.current !== historyScope) return;
    if (result) {
      setHistory((previous) => ({
        scope: historyScope, nextCursor: result.nextCursor,
        rows: cursor && previous?.scope === historyScope ? [...previous.rows, ...result.rows] : result.rows,
      }));
    } else if (!cursor) {
      const rows = await send<SessionRecord[]>({ type: "history" });
      if (historyGeneration.current !== generation || activeHistoryScope.current !== historyScope) return;
      setHistory({ scope: historyScope, rows: rows ?? [] });
    } else {
      setHistoryPageError(true);
    }
    setHistoryPageLoading(false);
  }, [send, historyScope]);
  const refreshHistory = useCallback(() => { void requestHistoryPage(); }, [requestHistoryPage]);
  useEffect(() => {
    setChosenHistory(undefined);
  }, [historyScope]);
  useEffect(() => {
    if (page === "History" || page === "Overview") refreshHistory();
  }, [page, refreshHistory]);
  if (!window.copilot)
    return (
      <main className="standalone">
        <h1>Interview Copilot</h1>
        <p>
          Open this app through Electron with <code>npm run dev</code> or{" "}
          <code>npm start</code>. The secure desktop bridge is required.
        </p>
      </main>
    );
  if (!state)
    return (
      <main className="standalone">
        <div className="eyebrow">INTERVIEW COPILOT</div>
        <h1>Opening your workspace…</h1>
        {localError && <p role="alert">{localError}</p>}
      </main>
    );
  // Sign-in gate: nothing AI related renders until the main process reports a session.
  if (state.gatewaySession && !state.gatewaySession.loggedIn)
    return isFloating ? (
      <main className="standalone">
        <p>Sign in from the main window to use AI features.</p>
      </main>
    ) : (
      <LoginScreen session={state.gatewaySession} />
    );
  const copy = (text: string) => {
    void send({ type: "copy", value: text }).then(() =>
      flash("Copied to clipboard"),
    );
  };
  const regenerate = (instruction: string) => {
    if (state.question)
      void send({
        type: "answer",
        value: { question: state.question, instruction },
      });
  };
  const start = async () => {
    setLocalError("");
    let effectiveSource = source;
    if (effectiveSource !== "microphone") {
      let targetSource = selected;
      if (!targetSource) {
        const list = await send<{ id: string; name: string }[]>({ type: "sources" });
        if (list && list.length > 0) {
          targetSource = list[0].id;
          setSelected(targetSource);
          setSources(list);
        }
      }
      if (targetSource) {
        await send({ type: "selectSource", value: targetSource });
      } else if (state.platform !== "win32") {
        effectiveSource = "microphone";
        setSource("microphone");
      }
    }
    const id = await send<string>({ type: "start" });
    if (!id) return;
    const capture = new AudioCapture(
      async (data, sequence) => {
        const result = await window.copilot.command<{ accepted: boolean }>({
          type: "audio",
          value: { data, sequence, sessionId: id },
        });
        if (!result.ok) {
          setLocalError(result.error);
          throw new Error("Live streaming failed");
        }
        if (
          !result.value.accepted &&
          stateRef.current?.liveStatus === "RECONNECTING"
        )
          flash("Live is reconnecting. Audio during this gap is dropped.");
      },
      (error) => {
        if (stateRef.current?.sessionId !== id) return;
        setLocalError(error);
        void send({ type: "stop" });
      },
      () =>
        flash(
          "Live transport is busy. An audio chunk was dropped to keep latency bounded.",
        ),
      {
        onLevel: (level) => {
          if (stateRef.current?.sessionId === id) setAudioLevel(level);
        },
        onSilenceChange: (silent, reason) => {
          if (stateRef.current?.sessionId !== id) return;
          void send({
            type: "audioWarning",
            value: silent
              ? (reason ?? "No microphone audio detected.")
              : null,
          });
        },
      },
    );
    audio.current = capture;
    try {
      await capture.start(effectiveSource, micId);
      if (stateRef.current?.sessionId === id)
        await send({ type: "captureStatus", value: "CAPTURING" });
      else capture.stop();
    } catch (error) {
      capture.stop();
      setAudioLevel(0);
      if (stateRef.current?.sessionId !== id) return;
      setLocalError(formatCaptureError(error));
      await send({ type: "stop" });
    }
  };
  startRef.current = start;
  const submitQuestion = (event: FormEvent) => {
    event.preventDefault();
    setLocalError("");
    if (question.trim()) {
      const instruction = responseModeInstruction(responseDepth);
      void send({
        type: "answer",
        value: { question, instruction: instruction || undefined },
      });
    }
  };
  const submitChat = (event?: FormEvent, retry?: string) => {
    event?.preventDefault();
    const text = retry ?? message;
    if (!text.trim() || state.chatBusy || dictationRequest.current) return;
    setLocalError("");
    if (!retry) setMessage("");
    void window.copilot
      .command({ type: "chat", value: { message: text, useContext } })
      .then(async (result) => {
        const latest = await window.copilot.state();
        if (!result.ok || latest.error) {
          if (!result.ok) setLocalError(result.error);
          if (!retry) setMessage((current) => current || text);
        }
      })
      .catch(() => {
        if (!retry) setMessage((current) => current || text);
        setLocalError(
          "Could not reach the desktop service. Retry your message.",
        );
      });
  };
  const active = !["STOPPED", "ERROR"].includes(state.capture);
  const capturePhase:
    | "idle"
    | "starting"
    | "recording"
    | "paused"
    | "silent"
    | "error" =
    state.capture === "ERROR" || state.liveStatus === "ERROR"
      ? "error"
      : state.capture === "PAUSED"
        ? "paused"
        : state.capture === "STARTING" ||
            (state.capture === "CAPTURING" &&
              (state.liveStatus === "CONNECTING" ||
                state.liveStatus === "RECONNECTING"))
          ? "starting"
          : state.capture === "CAPTURING"
            ? state.audioWarning
              ? "silent"
              : "recording"
            : "idle";
  const phaseClass = capturePhase === "idle" ? "" : capturePhase;
  const floatingStatusLabel =
    capturePhase === "recording"
      ? "Listening"
      : capturePhase === "silent"
        ? "No mic audio"
        : capturePhase === "paused"
          ? "Paused"
          : capturePhase === "starting"
            ? state.liveStatus === "RECONNECTING"
              ? "Reconnecting…"
              : "Starting…"
            : capturePhase === "error"
              ? "Error"
              : "Copilot";
  const toolbarStatusLabel =
    capturePhase === "recording"
      ? "Listening"
      : capturePhase === "silent"
        ? "No mic audio"
        : capturePhase === "paused"
          ? "Paused"
          : capturePhase === "starting"
            ? state.liveStatus === "RECONNECTING"
              ? "Reconnecting…"
              : "Starting…"
            : capturePhase === "error"
              ? "Error"
              : "Stopped";
  const error = localError || state.error;
  const titlebar = (
    <header className="titlebar">
      {!isFloating && (
        <button
          type="button"
          className={`hamburger-btn ${navigationOpen ? "is-open" : "is-collapsed"}`}
          aria-label={navigationOpen ? "Collapse sidebar" : "Expand sidebar"}
          aria-expanded={navigationOpen}
          title={navigationOpen ? "Collapse sidebar" : "Expand sidebar"}
          onClick={() => setNavigationOpen((prev) => !prev)}
        >
          <span className="hamburger-box">
            <span className="hamburger-line line-1" />
            <span className="hamburger-line line-2" />
            <span className="hamburger-line line-3" />
          </span>
        </button>
      )}
      <span className="title-drag">
        {isFloating ? (
          <span className={`float-status-pill ${phaseClass}`}>
            <span
              className={`status-dot ${phaseClass}`}
              aria-label={`Capture ${floatingStatusLabel.toLowerCase()}`}
              title={`Capture ${floatingStatusLabel.toLowerCase()}`}
            />{" "}
            <span>{floatingStatusLabel}</span>
          </span>
        ) : (
          <><img src={new URL("../../assets/interview-copilot.svg", import.meta.url).href} width="20" height="20" alt="" /> INTERVIEW COPILOT</>
        )}
      </span>
      {!isFloating && (
        <button className="connection-chip" onClick={() => setPage("Settings")}>
          <i className={state.hasKey ? "connected" : ""} aria-hidden="true" />
          {state.hasKey ? "Account connected" : "Sign in to AiMagic"}
          <span>Manage connection ↗</span>
        </button>
      )}
      <div className="window-actions">
        {isFloating && !active && (
          <button
            className="primary float-start-btn"
            aria-label="Start live interview session"
            title="Start live session"
            disabled={!state.hasKey}
            onClick={() => void send({ type: "start" })}
          >
            <Icon name="play" size={13} />
            <span>Start live</span>
          </button>
        )}
        {isFloating && active && (
          <>
            <button
              aria-label={
                state.capture === "PAUSED" ? "Resume capture" : "Pause capture"
              }
              title={state.capture === "PAUSED" ? "Resume capture" : "Pause capture"}
              onClick={() => void send({ type: "pause" })}
            >
              <Icon
                name={state.capture === "PAUSED" ? "play" : "pause"}
                size={15}
              />
            </button>
            <button
              aria-label="Stop capture"
              title="Stop capture"
              className="danger"
              onClick={() => {
                audio.current?.stop();
                void send({ type: "stop" });
              }}
            >
              <Icon name="stop" size={15} />
            </button>
          </>
        )}
        {isFloating && !active && state.answerBusy && (
          <button
            aria-label="Cancel answer"
            onClick={() => void send({ type: "cancelAnswer" })}
          >
            <Icon name="stop" size={15} />
          </button>
        )}
        {isFloating && (
          <button
            aria-label="Open workspace"
            onClick={handleExpand}
          >
            <Icon name="expand" size={16} />
          </button>
        )}
        {!isFloating && (
          <button
            aria-label="Minimize window"
            onClick={() => void send({ type: "window", value: "minimize" })}
          >
            <Icon name="minimize" size={16} />
          </button>
        )}
        {!isFloating && (
          <button
            aria-label="Maximize or restore window"
            title={state.windowMaximized ? "Restore down" : "Maximize"}
            onClick={() => void send({ type: "window", value: "toggleMaximize" })}
          >
            <Icon name={state.windowMaximized ? "restore" : "maximize"} size={16} />
          </button>
        )}
        <button
          aria-label="Close window"
          onClick={handleClose}
        >
          <Icon name="close" size={17} />
        </button>
      </div>
    </header>
  );
  const errors = (
    <>
      {error && (
        <div role="alert" className="error-banner">
          {error}
          <button
            aria-label="Dismiss error"
            onClick={() => {
              setLocalError("");
              void send({ type: "dismissError" });
              stateRef.current = { ...state, error: null };
              setState({ ...state, error: null });
            }}
          >
            <Icon name="close" size={15} />
          </button>
        </div>
      )}
      {notice && (
        <div role="status" className="toast">
          <span>{notice}</span>
          <button
            aria-label="Dismiss notification"
            onClick={() => setNotice("")}
          >
            <Icon name="close" size={13} />
          </button>
        </div>
      )}
    </>
  );
  const answerCard = (
    <AnswerCard
      answer={state.answer}
      busy={state.answerBusy}
      preview={state.answerPreview}
      onAction={regenerate}
      onCopy={copy}
    />
  );
  if (isFloating)
    return (
      <div className={`floating ${floatingClosing ? "closing" : ""}`} data-page="floating">
        {titlebar}
        {state.modelNotice && (
          <p
            className="muted"
            role="status"
            style={{ margin: "6px 14px", fontSize: 11 }}
          >
            {state.modelNotice}
          </p>
        )}
        {state.audioWarning && (
          <p className="audio-warning-banner" role="status">
            {state.audioWarning}
          </p>
        )}
        {error && (
          <div role="alert" className="error-banner">
            {error}
            <button
              aria-label="Dismiss error"
              onClick={() => {
                setLocalError("");
                void send({ type: "dismissError" });
              }}
            >
              <Icon name="close" size={15} />
            </button>
          </div>
        )}
        <ErrorBoundary fallbackTitle="Floating conversation unavailable">
          <FloatingAnswer
            question={state.floatingReply?.question ?? state.question}
            answer={state.floatingReply ?? state.answer}
            history={state.floatingHistory}
            busy={state.answerBusy || state.chatBusy}
            chatBusy={state.floatingChatBusy}
            onClear={async () => {
              setLocalError("");
              await send({ type: "clearFloatingHistory" });
            }}
            defaultLanguage={state.settings.defaultCodeLanguage}
            onChat={async (message) => {
              setLocalError("");
              const result = await window.copilot.command({
                type: "chat",
                value: { message, useContext: true, floating: true },
              });
              if (!result.ok) {
                setLocalError(result.error);
                return false;
              }
              const latest = await window.copilot.state();
              return !latest.error;
            }}
            onLanguage={async (value, entryId) => {
              setLocalError("");
              await send({ type: "codeLanguage", value, entryId });
            }}
            onRetry={(id) => {
              setLocalError("");
              void send({ type: "retryTurn", value: id });
            }}
            onCancel={() => {
              void send({ type: "cancelChat" });
            }}
            preview={state.answerPreview}
            active={active}
            onStartLive={state.hasKey ? () => void start() : undefined}
            onCopy={async (value) => {
              const result = await window.copilot.command({
                type: "copy",
                value,
              });
              if (!result.ok) throw new Error(result.error);
            }}
          />
        </ErrorBoundary>
      </div>
    );
  return (
    <div className="shell" data-page={page}>
      {!state.settings.appearance?.hideWorkspaceTitlebar && titlebar}
      {(navigationOpen || state.settings.appearance?.hideWorkspaceTitlebar) && (
        <nav className="workspace-tabs" aria-label="Main navigation">
          {pages.map(([p]) => (
            <button
              key={p}
              className={page === p ? "active" : ""}
              aria-current={page === p ? "page" : undefined}
              title={p}
              aria-label={p}
              onClick={() => setPage(p)}
            >
              <Icon name={p} />
              <span className="nav-text">{p}</span>
              {p === "Interview" && active && (
                <i className={`status-dot ${phaseClass}`} />
              )}
            </button>
          ))}
        </nav>
      )}
      <main
        id="main-content"
        className="main-content"
        ref={mainViewport}
        onScroll={(e) => {
          pageScroll.current[page] = e.currentTarget.scrollTop;
        }}
      >
        {errors}
        {state.modelNotice && (
          <p className="notice" role="status">
            {state.modelNotice}
          </p>
        )}
        <div className="page-heading">
          <div>
            <h1>{page}</h1>
          </div>
          <button onClick={() => void send({ type: "float" })}>
            <Icon name="expand" size={16} /> Floating panel
          </button>
        </div>
        <Clarification state={state} send={send} />
        {page === "Agent tools" && (
          <ErrorBoundary fallbackTitle="Agent tools unavailable">
            <AgentPanel state={state} send={send} />
          </ErrorBoundary>
        )}
        {page === "Overview" && (
          <ErrorBoundary fallbackTitle="Overview unavailable">
            <OverviewPage
              name={state.profile.name}
              role={state.profile.role}
              hasKey={state.hasKey}
              retainHistory={state.settings.retainHistory}
              sessions={history.length}
              onNavigate={setPage}
            />
          </ErrorBoundary>
        )}
        {page === "Interview" && (
          <>
            <section className="card session-toolbar">
              <div className="section-heading">
                <div className="row" style={{ alignItems: "center" }}>
                  <span className={`status-dot ${phaseClass}`} />
                  <strong>{toolbarStatusLabel}</strong>
                  {capturePhase === "recording" && (
                    <span
                      className={`audio-meter ${audioLevel > 0.05 ? "voiced" : "idle"}`}
                      aria-hidden="true"
                      style={
                        {
                          "--audio-level": String(audioLevel),
                        } as React.CSSProperties
                      }
                    >
                      <span className="audio-meter-bar" />
                      <span className="audio-meter-bar" />
                      <span className="audio-meter-bar" />
                      <span className="audio-meter-bar" />
                    </span>
                  )}
                  <span className="pill">
                    Live · {state.liveStatus.toLowerCase()}
                  </span>
                </div>
                <div className="interview-view-selector" role="tablist" aria-label="Layout view">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={interviewView === "split"}
                    className={`view-mode-pill ${interviewView === "split" ? "active" : ""}`}
                    onClick={() => setInterviewView("split")}
                    title="Split view: Transcripts on left, Answer & Chat on right"
                  >
                    <Icon name="split" size={13} />
                    <span>Split view</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={interviewView === "interview"}
                    className={`view-mode-pill ${interviewView === "interview" ? "active" : ""}`}
                    onClick={() => setInterviewView("interview")}
                    title="Interview only: Focus on speech and transcripts"
                  >
                    <Icon name="Interview" size={13} />
                    <span>Interview</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={interviewView === "chat"}
                    className={`view-mode-pill ${interviewView === "chat" ? "active" : ""}`}
                    onClick={() => setInterviewView("chat")}
                    title="Chat only: Focus on AI answer and follow-ups"
                  >
                    <Icon name="Manual chat" size={13} />
                    <span>Chat & Answer</span>
                  </button>
                </div>
                <div className="row">
                  {active ? (
                    <>
                      <button
                        disabled={state.capture === "STARTING"}
                        onClick={() => void send({ type: "pause" })}
                      >
                        {state.capture === "PAUSED" ? "Resume" : "Pause"}
                      </button>
                      <button
                        className="danger"
                        onClick={() => {
                          audio.current?.stop();
                          void send({ type: "stop" });
                        }}
                      >
                        ■ Stop capture
                      </button>
                    </>
                  ) : (
                    <button
                      className="primary"
                      disabled={!state.hasKey}
                      onClick={() => void start()}
                    >
                      ● Start capture
                    </button>
                  )}
                </div>
              </div>
              {state.audioWarning && (
                <p className="audio-warning-banner" role="status">
                  {state.audioWarning}
                </p>
              )}
              <div className="form-row">
                <label>
                  Capture input
                  <select
                    value={source}
                    disabled={active}
                    onChange={(e) => setSource(e.target.value as CaptureSource)}
                  >
                    <option
                      value="system"
                      disabled={state.platform !== "win32"}
                    >
                      Windows system audio
                    </option>
                    <option value="microphone">Microphone only</option>
                    <option value="both" disabled={state.platform !== "win32"}>
                      System audio + microphone
                    </option>
                  </select>
                </label>
                {source !== "microphone" && (
                  <label>
                    Loopback source
                    <select
                      disabled={active}
                      value={selected}
                      onChange={(e) => setSelected(e.target.value)}
                    >
                      {sources.length ? (
                        sources.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} · all system audio
                          </option>
                        ))
                      ) : (
                        <option value="">No available screen source</option>
                      )}
                    </select>
                  </label>
                )}
                {source !== "system" && (
                  <label>
                    Microphone
                    <select
                      disabled={active}
                      value={micId}
                      onChange={(e) => setMicId(e.target.value)}
                    >
                      <option value="">System default</option>
                      {microphones.map((m, i) => (
                        <option key={m.deviceId || i} value={m.deviceId}>
                          {m.label || `Microphone ${i + 1}`}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              <details className="audio-details-toggle">
                <summary className="muted small">Capture & audio stream info</summary>
                <p className="muted small" style={{ marginTop: 6 }}>
                  Clicking Start capture sends the selected audio and relevant
                  interview context through AiMagic to Google Gemini. Capture stays off until you
                  start it. Audio streams continuously over a
                  persistent WebSocket in 100 ms PCM chunks. Windows loopback
                  includes all audible apps; per-app isolation is unavailable.
                </p>
              </details>
            </section>
            <div className={`interview-grid view-${interviewView}`}>
              {(interviewView === "split" || interviewView === "interview") && (
                <section className="card transcript-panel">
                  <div className="section-heading">
                    <h2>Conversation</h2>
                    <span className="pill">
                      {state.questionState.replaceAll("_", " ").toLowerCase()}
                    </span>
                  </div>
                  {state.liveOutputText && (
                    <details className="muted small">
                      <summary>Live output transcription (audio muted)</summary>
                      <p>{state.liveOutputText}</p>
                    </details>
                  )}
                  <div className="transcripts" aria-live="polite">
                    {state.transcripts.length ? (
                      state.transcripts.map((s) => (
                        <div className="segment" key={s.id}>
                          <time>
                            {new Date(s.timestamp).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                              second: "2-digit",
                            })}
                          </time>
                          <p>{s.text}</p>
                        </div>
                      ))
                    ) : (
                      <div className="empty">
                        <span className="empty-icon">◉</span>
                        <h3>Listening starts with you</h3>
                        <p>
                          Start capture to transcribe permitted audio. You can
                          also type a question below.
                        </p>
                      </div>
                    )}
                  </div>
                  <form className="question-form" onSubmit={submitQuestion}>
                    <div className="section-heading" style={{ marginBottom: 6 }}>
                      <label htmlFor="manual-question-input">Manual question</label>
                      <span className="muted small">{question.length} / 6000</span>
                    </div>
                    <textarea
                      id="manual-question-input"
                      placeholder="Explain how a hash map handles collisions…"
                      value={question}
                      onChange={(e) => setQuestion(e.target.value)}
                      maxLength={6000}
                    />
                    <div
                      className="form-row"
                      style={{
                        alignItems: "center",
                        justifyContent: "space-between",
                        marginTop: 8,
                      }}
                    >
                      <div className="row" style={{ gap: 6, alignItems: "center" }}>
                        <span className="muted small">Mode:</span>
                        {(
                          [
                            "balanced",
                            "quick",
                            "detailed",
                            "code-focus",
                            "mock",
                          ] as const
                        ).map((mode) => (
                          <button
                            key={mode}
                            type="button"
                            className={`pill-btn ${responseDepth === mode ? "active accent" : ""}`}
                            onClick={() => setResponseDepth(mode)}
                            style={{
                              fontSize: 11,
                              padding: "3px 8px",
                              borderRadius: 6,
                              background:
                                responseDepth === mode ? "var(--accent)" : "var(--surface-input)",
                              color:
                                responseDepth === mode ? "#ffffff" : "#b5c0cf",
                              border: "1px solid",
                              borderColor:
                                responseDepth === mode ? "var(--accent-light)" : "var(--border-strong)",
                              cursor: "pointer",
                            }}
                          >
                            {mode === "code-focus"
                              ? "Code"
                              : mode.charAt(0).toUpperCase() + mode.slice(1)}
                          </button>
                        ))}
                      </div>
                      <button
                        className="primary"
                        disabled={!question.trim() || state.answerBusy}
                      >
                        {state.answerBusy ? "Generating…" : "Generate answer →"}
                      </button>
                    </div>
                  </form>
                </section>
              )}
              {(interviewView === "split" || interviewView === "chat") && (
                <div className="interview-response-column">
                  {answerCard}
                  {state.answerBusy && (
                    <button onClick={() => void send({ type: "cancelAnswer" })}>
                      Cancel generation
                    </button>
                  )}
                  {state.answer && (
                    <div className="interview-followup-container">
                      <div className="section-heading" style={{ margin: "14px 0 8px" }}>
                        <h3>Quick Follow-up</h3>
                        <button
                          className="followup"
                          onClick={() => {
                            setUseContext(true);
                            setPage("Manual chat");
                          }}
                        >
                          Explore this answer in chat →
                        </button>
                      </div>
                      <form
                        className="interview-quick-chat"
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!message.trim() || state.chatBusy) return;
                          submitChat();
                        }}
                      >
                        <div className="quick-chat-row">
                          <input
                            type="text"
                            placeholder="Ask a quick follow-up about this solution…"
                            value={message}
                            onChange={(e) => setMessage(e.target.value)}
                            disabled={state.chatBusy}
                          />
                          <button
                            type="submit"
                            className="primary"
                            disabled={!message.trim() || state.chatBusy}
                          >
                            {state.chatBusy ? "…" : "Ask →"}
                          </button>
                        </div>
                      </form>
                      {state.chat.length > 0 && (
                        <div className="interview-recent-chat">
                          {state.chat.slice(-2).map((m, i) => (
                            <div key={i} className={`mini-message ${m.role}`}>
                              <span className="mini-role">{m.role === "user" ? "You" : "✦ Gemini"}</span>
                              <RichText text={m.text || "Thinking…"} />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </>
        )}
        {page === "Manual chat" && (
          <section className="manual-workspace">
            <div className="chat-panel manual-thread">
            {state.conversationContext.exchanges.length > 0 && (
              <div className="remembered-context" role="note">
                <div className="section-heading">
                  <div>
                    <span className="eyebrow">REMEMBERED QUESTION</span>
                    <p>
                      {state.conversationContext.exchanges.at(-1)?.question}
                    </p>
                  </div>
                  <button
                    onClick={() =>
                      void send({ type: "clearContext" }).then(() =>
                        flash(
                          "Remembered question and follow-up context cleared",
                        ),
                      )
                    }
                  >
                    Clear remembered context
                  </button>
                </div>
                <span className="muted small">
                  {useContext
                    ? "Used for this chat and interview follow-ups."
                    : "Not attached to this chat."}{" "}
                  {state.settings.retainHistory
                    ? "Saved locally across restarts."
                    : "Memory only. Enable history retention to keep it after a restart."}
                </span>
              </div>
            )}
            <div
              className="messages"
              ref={chatViewport}
              onScroll={(e) => {
                const node = e.currentTarget;
                followChat.current =
                  node.scrollHeight - node.scrollTop - node.clientHeight < 80;
                if (followChat.current) setUnreadChat(false);
              }}
            >
              {state.chat.length ? (
                state.chat.map((m, i) => (
                  <div key={i} className={`message ${m.role}`}>
                    {m.role === "model" && (
                      <div className="message-label turn-head">AiMagic</div>
                    )}
                    {m.role === "model" && turnTimings[i] && (
                      <ChatWorkLog
                        timing={turnTimings[i]}
                        hasText={!!m.text}
                        running={state.chatBusy && i === state.chat.length - 1}
                      />
                    )}
                    {m.text ? (
                      <RichText
                        text={m.text}
                        streaming={
                          m.role === "model" &&
                          state.chatBusy &&
                          i === state.chat.length - 1
                        }
                      />
                    ) : m.role === "model" && state.chatBusy && i === state.chat.length - 1 ? (
                      <TypingPlaceholder />
                    ) : (
                      <RichText text="No response received." />
                    )}
                    {m.role === "model" && m.text && (
                      <div className="row turn-actions">
                        <button
                          className="text-button"
                          onClick={() => copy(m.text)}
                        >
                          <Icon name="copy" size={14} /> Copy response
                        </button>
                        {state.chat[i - 1]?.role === "user" && (
                          <button
                            className="text-button"
                            onClick={() => {
                              const q = state.chat[i - 1]?.text;
                              if (q) {
                                setPage("Interview");
                                void send({
                                  type: "answer",
                                  value: { question: q },
                                });
                              }
                            }}
                          >
                            Convert to structured answer →
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))
              ) : (
                <div className="empty chat-empty">
                  <h2>What would you like to practice?</h2>
                  <div className="suggestions">
                    {[
                      ["code", "Technical question", "Explain database indexing with an example."],
                      ["split", "System design", "Help me practice a system design interview."],
                      ["Profile", "Behavioral interview", "How should I structure a behavioral answer?"],
                    ].map(([icon, label, prompt]) => (
                      <button key={label} onClick={() => setMessage(prompt)}>
                        <Icon name={icon} size={18} />
                        <span><strong>{label}</strong><small>{prompt}</small></span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div ref={chatEnd} />
            </div>
            {unreadChat && (
              <button
                className="new-message"
                onClick={() => {
                  followChat.current = true;
                  setUnreadChat(false);
                  chatViewport.current?.scrollTo({
                    top: chatViewport.current.scrollHeight,
                    behavior: "instant",
                  });
                }}
              >
                New message ↓
              </button>
            )}
            <div className="chat-footer">
              <form className="composer" onSubmit={submitChat}>
                <textarea
                  ref={chatInput}
                  rows={2}
                  aria-label="Chat message"
                  placeholder="Ask a question or dig a little deeper…"
                  value={message}
                  maxLength={12000}
                  onChange={(e) => setMessage(e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      e.key === "Enter" &&
                      !e.shiftKey &&
                      !e.nativeEvent.isComposing
                    ) {
                      e.preventDefault();
                      submitChat();
                    }
                  }}
                />
                <div className="composer-capsule">
                  <label>
                    <input
                      type="checkbox"
                      aria-label="Use remembered question and interview context"
                      checked={useContext}
                      onChange={(e) => setUseContext(e.target.checked)}
                    />
                    Interview context
                  </label>
                  <button
                    type="button"
                    aria-label="Clear conversation"
                    title="Clear conversation"
                    onClick={() => void send({ type: "clearChat" })}
                  >
                    <Icon name="trash" size={15} />
                  </button>
                </div>
                <div className="composer-actions">
                  {state.platform === "win32" && (
                    <button type="button" className="dictation-button"
                      aria-label={dictating ? "Cancel voice typing" : "Start voice typing"}
                      aria-pressed={dictating}
                      title={dictating ? "Cancel voice typing" : "Dictate a phrase using your microphone"}
                      onClick={() => void toggleDictation()}>
                      <Icon name={dictating ? "stop" : "mic"} size={16} />
                    </button>
                  )}
                {state.chatBusy ? (
                  <button
                    type="button"
                    onClick={() => void send({ type: "cancelChat" })}
                  >
                    Cancel
                  </button>
                ) : (
                  <button className="primary" disabled={!message.trim() || dictating}>
                    Send ↑
                  </button>
                )}
                </div>
              </form>
              {dictating && <p role="status">Listening… Pause after your phrase to add it to the draft.</p>}
              {voiceError && <p role="alert">{voiceError}</p>}
              {!state.chatBusy &&
                error &&
                state.chat.some((m) => m.role === "user") && (
                  <button
                    onClick={() =>
                      submitChat(
                        undefined,
                        state.chat.filter((m) => m.role === "user").at(-1)
                          ?.text,
                      )
                    }
                  >
                    Retry last message
                  </button>
                )}
              <p className="muted small">
                {useContext
                  ? "Remembered question and interview context are attached."
                  : "Interview context is off."}{" "}
                Shift + Enter for a new line.{" "}
                {state.settings.retainHistory
                  ? "Recent contextual follow-ups are saved locally."
                  : "Chat and question context stay in memory only."}
              </p>
            </div>
            </div>
          </section>
        )}
        <div hidden={page !== "Profile"} className="preserved-page">
          <ErrorBoundary fallbackTitle="Profile unavailable">
            <ProfileForm
            profile={state.profile}
            onSave={async (value) => {
              const result = await window.copilot.command({
                type: "profile",
                value,
              });
              if (result.ok) flash("Profile saved locally");
              else setLocalError(result.error);
            }}
            onImport={async () => {
              const profile = await send<Profile>({ type: "importResume" });
              if (profile?.resumeExtractedAt)
                flash("Profile filled from resume. Job description unchanged.");
              return profile;
            }}
            onExtract={async (value) =>
              await send<Profile>({ type: "extractResume", value })
            }
            resumeBusy={state.resumeBusy}
            resumeError={state.resumeError}
            onDelete={() => {
              void send({ type: "resetProfile" }).then(() =>
                flash("Profile deleted"),
              );
            }}
          />
          </ErrorBoundary>
        </div>
        <div hidden={page !== "Settings"} className="preserved-page">
          <ErrorBoundary fallbackTitle="Settings unavailable">
            <SettingsForm
            state={state}
            onSave={async (value) => {
              const result = await window.copilot.command({
                type: "settings",
                value,
              });
              if (result.ok) flash("Settings saved");
              else setLocalError(result.error);
              return result.ok;
            }}
            onAppearance={async (value) => {
              const result = await window.copilot.command({
                type: "appearance",
                value,
              });
              if (result.ok) flash("Appearance applied");
              else setLocalError(result.error);
              return result.ok;
            }}
            onCommand={async (command) => {
              const value = await send<string>(command);
              if (value) {
                flash(value);
                return true;
              }
              return false;
            }}
          />
          </ErrorBoundary>
        </div>
        {page === "Usage" && state.gatewaySession && (
          <ErrorBoundary fallbackTitle="Usage unavailable">
            <UsagePanel key={JSON.stringify([state.gatewaySession.gatewayUrl, state.gatewaySession.email, state.gatewaySession.installationId])} session={state.gatewaySession} />
          </ErrorBoundary>
        )}
        {page === "History" && (
          <ErrorBoundary key={historyScope ?? "logged-out"} fallbackTitle="History unavailable">
          <p className="muted">History shows sessions saved to your current account. Older sessions without an account remain on this device but are not shown here.</p>
          {historyPageError && <p role="alert">Could not load older sessions.</p>}
          {historyResult?.scope === historyScope && historyResult?.nextCursor && (
            <button type="button" disabled={historyPageLoading} onClick={() => void requestHistoryPage(historyResult.nextCursor ?? undefined)}>
              {historyPageLoading ? "Loading history" : "Load older sessions"}
            </button>
          )}
            <HistoryPage
            history={history}
            chosenHistory={chosenHistory}
            onSelectSession={setChosenHistory}
            onRefreshHistory={refreshHistory}
            retainHistory={state.settings.retainHistory}
            send={send}
            onCopy={copy}
            onPracticeAgain={(question, instruction) => {
              setPage("Interview");
              void send({
                type: "answer",
                value: { question, instruction },
              });
            }}
            onAskGemini={(question) => {
              setPage("Manual chat");
              void send({
                type: "chat",
                value: {
                  message: `Let's discuss this interview question:\n${question}`,
                },
              });
            }}
            onNavigateSettings={() => setPage("Settings")}
          />
          </ErrorBoundary>
        )}
        <footer className="footer">
          <span>Built for practice and permitted assistance.</span>
          <span>Local-first storage · Google Gemini processing</span>
        </footer>
      </main>
    </div>
  );
}
