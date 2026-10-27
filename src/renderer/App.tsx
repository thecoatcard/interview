import { OverviewPage } from "./OverviewPage";
import { ProfileForm } from "./ProfilePage";
import { SettingsForm } from "./SettingsPage";
import { Icon } from "./ui";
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
import { AnswerCard, RichText } from "./components";
import { AgentPanel, Clarification } from "./AgentPanel";
import { FloatingAnswer } from "./FloatingAnswer";

export type Page =
  | "Overview"
  | "Interview"
  | "Manual chat"
  | "Profile"
  | "History"
  | "Settings"
  | "Agent tools";
const pages: [Page, string][] = [
  ["Overview", "◈"],
  ["Interview", "◉"],
  ["Manual chat", "▤"],
  ["Profile", "◇"],
  ["Agent tools", "✦"],
  ["History", "◷"],
  ["Settings", "⚙"],
];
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
  const [message, setMessage] = useState("");
  const [useContext, setUseContext] = useState(true);
  const [history, setHistory] = useState<SessionRecord[]>([]);
  const [search, setSearch] = useState("");
  const [chosenHistory, setChosenHistory] = useState<string>();
  const audio = useRef<AudioCapture | null>(null);
  const chatEnd = useRef<HTMLDivElement>(null);
  const chatViewport = useRef<HTMLDivElement>(null);
  const mainViewport = useRef<HTMLElement>(null);
  const pageScroll = useRef<Partial<Record<Page, number>>>({});
  const followChat = useRef(true);
  const [unreadChat, setUnreadChat] = useState(false);
  const reducedMotion = useReducedMotion();
  useAppearance(state?.settings.appearance);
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
  const flash = useCallback((text: string) => {
    setNotice(text);
    setTimeout(() => setNotice(""), 4500);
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
        if (s.capture === "STOPPED" || s.capture === "ERROR")
          audio.current?.stop();
        if (s.capture === "PAUSED" || s.capture === "CAPTURING")
          audio.current?.pause(s.capture === "PAUSED");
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
    });
    return () => {
      active = false;
      off();
      offAction();
      audio.current?.stop();
    };
  }, [isFloating]);
  useEffect(() => {
    if (isFloating || !state) return;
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
  }, [!!state, isFloating, send]);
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
  const refreshHistory = useCallback(() => {
    void send<SessionRecord[]>({ type: "history" }).then((rows) =>
      setHistory(rows ?? []),
    );
  }, [send]);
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
    if (source !== "microphone") {
      if (!selected) {
        setLocalError("Choose an available Windows loopback source.");
        return;
      }
      await send({ type: "selectSource", value: selected });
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
    );
    audio.current = capture;
    try {
      await capture.start(source, micId);
      if (stateRef.current?.sessionId === id)
        await send({ type: "captureStatus", value: "CAPTURING" });
      else capture.stop();
    } catch (error) {
      capture.stop();
      if (stateRef.current?.sessionId !== id) return;
      setLocalError(
        error instanceof Error
          ? error.message
          : "Audio capture permission was denied.",
      );
      await send({ type: "stop" });
    }
  };
  const submitQuestion = (event: FormEvent) => {
    event.preventDefault();
    setLocalError("");
    if (question.trim()) void send({ type: "answer", value: { question } });
  };
  const submitChat = (event?: FormEvent, retry?: string) => {
    event?.preventDefault();
    const text = retry ?? message;
    if (!text.trim() || state.chatBusy) return;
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
  const error = localError || state.error;
  const titlebar = (
    <header className="titlebar">
      <span className="title-drag">
        {isFloating ? (
          <>
            <span
              className={`status-dot ${active ? "recording" : ""}`}
              aria-label={`Capture ${state.capture.toLowerCase()}`}
              title={`Capture ${state.capture.toLowerCase()}`}
            />{" "}
            {state.capture === "CAPTURING"
              ? "Listening"
              : state.capture === "PAUSED"
                ? "Paused"
                : state.liveStatus === "RECONNECTING"
                  ? "Reconnecting"
                  : "Copilot"}
          </>
        ) : (
          "INTERVIEW COPILOT"
        )}
      </span>
      <div className="window-actions">
        {isFloating && active && (
          <>
            <button
              aria-label={
                state.capture === "PAUSED" ? "Resume capture" : "Pause capture"
              }
              onClick={() => void send({ type: "pause" })}
            >
              <Icon
                name={state.capture === "PAUSED" ? "play" : "pause"}
                size={15}
              />
            </button>
            <button
              aria-label="Stop capture"
              onClick={() => void send({ type: "stop" })}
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
            onClick={() => void send({ type: "workspace" })}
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
        <button
          aria-label="Close window"
          onClick={() => void send({ type: "window", value: "close" })}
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
          {notice}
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
      <div className="floating" data-page="floating">
        {titlebar}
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
          onCancel={() => {
            void send({ type: "cancelChat" });
          }}
          preview={state.answerPreview}
          onCopy={async (value) => {
            const result = await window.copilot.command({
              type: "copy",
              value,
            });
            if (!result.ok) throw new Error(result.error);
          }}
        />
      </div>
    );
  return (
    <div className="shell" data-page={page}>
      {titlebar}
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">◈</span>
          <div>
            Interview<span>copilot</span>
          </div>
        </div>
        <div className="nav-label">WORKSPACE</div>
        <nav>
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
                <i className="status-dot recording" />
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="provider-mark">✦</div>
          <strong>Gemini · Live + REST chat</strong>
          <span>
            {state.hasKey ? "Credentials configured" : "API key required"}
          </span>
          <button onClick={() => setPage("Settings")}>
            Manage connection ↗
          </button>
        </div>
      </aside>
      <main
        className="main-content"
        ref={mainViewport}
        onScroll={(e) => {
          pageScroll.current[page] = e.currentTarget.scrollTop;
        }}
      >
        {errors}
        <div className="page-heading">
          <div>
            <div className="eyebrow">YOUR INTERVIEW COMPANION</div>
            <h1>{page}</h1>
          </div>
          <button onClick={() => void send({ type: "float" })}>
            <Icon name="expand" size={16} /> Floating panel
          </button>
        </div>
        <Clarification state={state} send={send} />
        {page === "Agent tools" && <AgentPanel state={state} send={send} />}
        {page === "Overview" && (
          <OverviewPage
            name={state.profile.name}
            role={state.profile.role}
            hasKey={state.hasKey}
            textModel={state.settings.textModel}
            retainHistory={state.settings.retainHistory}
            sessions={history.length}
            onNavigate={setPage}
          />
        )}
        {page === "Interview" && (
          <>
            <section className="card session-toolbar">
              <div className="section-heading">
                <div className="row">
                  <span className={`status-dot ${active ? "recording" : ""}`} />
                  <strong>{state.capture.toLowerCase()}</strong>
                  <span className="pill">
                    Live · {state.liveStatus.toLowerCase()}
                  </span>
                </div>
                {active ? (
                  <div className="row">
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
                  </div>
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
              <p className="muted small">
                Clicking Start capture sends the selected audio and relevant
                interview context to Google Gemini. Capture stays off until you
                start it.
              </p>
              <p className="muted small">
                Audio streams continuously to {state.settings.liveModel} over a
                persistent WebSocket in 100 ms PCM chunks. Windows loopback
                includes all audible apps; per-app isolation is unavailable.
              </p>
            </section>
            <div className="interview-grid">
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
                  <label>
                    Manual question
                    <textarea
                      placeholder="Explain how a hash map handles collisions…"
                      value={question}
                      onChange={(e) => setQuestion(e.target.value)}
                      maxLength={6000}
                    />
                  </label>
                  <button className="primary" disabled={!question.trim()}>
                    Generate answer →
                  </button>
                </form>
              </section>
              <div>
                {answerCard}
                {state.answerBusy && (
                  <button onClick={() => void send({ type: "cancelAnswer" })}>
                    Cancel generation
                  </button>
                )}
                {state.answer && (
                  <button
                    className="followup"
                    onClick={() => {
                      setUseContext(true);
                      setPage("Manual chat");
                    }}
                  >
                    Explore this answer in chat →
                  </button>
                )}
              </div>
            </div>
          </>
        )}
        {page === "Manual chat" && (
          <section className="card chat-panel">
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
            <div className="section-heading">
              <div>
                <h2>Manual chat</h2>
                <span className="muted small">
                  {state.settings.textModel} · independent of audio capture
                </span>
              </div>
              <button onClick={() => void send({ type: "clearChat" })}>
                Clear conversation
              </button>
            </div>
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
                    <div className="message-label">
                      {m.role === "user" ? "YOU" : "✦ GEMINI"}
                    </div>
                    <RichText
                      text={
                        m.text ||
                        (state.chatBusy && i === state.chat.length - 1
                          ? "Thinking…"
                          : "No response received.")
                      }
                    />
                    {m.role === "model" && m.text && (
                      <button
                        className="text-button"
                        onClick={() => copy(m.text)}
                      >
                        <Icon name="copy" size={14} /> Copy response
                      </button>
                    )}
                  </div>
                ))
              ) : (
                <div className="empty chat-empty">
                  <span className="empty-icon">✦</span>
                  <h2>What would you like to understand?</h2>
                  <p>
                    Ask a technical question, work through a solution, or
                    practice a personal response.
                  </p>
                  <div className="suggestions">
                    {[
                      "Explain database indexing with an example.",
                      "Help me practice a system design interview.",
                      "How should I structure a behavioral answer?",
                    ].map((t) => (
                      <button key={t} onClick={() => setMessage(t)}>
                        {t} ↗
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
              <label className="check">
                <input
                  type="checkbox"
                  checked={useContext}
                  onChange={(e) => setUseContext(e.target.checked)}
                />
                Use remembered question and interview context
              </label>
              <form className="composer" onSubmit={submitChat}>
                <textarea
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
                {state.chatBusy ? (
                  <button
                    type="button"
                    onClick={() => void send({ type: "cancelChat" })}
                  >
                    Cancel
                  </button>
                ) : (
                  <button className="primary" disabled={!message.trim()}>
                    Send ↑
                  </button>
                )}
              </form>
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
          </section>
        )}
        <div hidden={page !== "Profile"} className="preserved-page">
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
              if (confirm("Delete your saved profile and resume text?"))
                void send({ type: "resetProfile" }).then(() =>
                  flash("Profile deleted"),
                );
            }}
          />
        </div>
        <div hidden={page !== "Settings"} className="preserved-page">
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
              if (value) flash(value);
            }}
          />
        </div>
        {page === "History" && (
          <>
            <div className="section-heading">
              <input
                className="search"
                aria-label="Search history"
                placeholder="Search questions and answers…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <button
                className="danger"
                onClick={() => {
                  if (confirm("Permanently delete all local session history?"))
                    void send({ type: "clearHistory" }).then(refreshHistory);
                }}
              >
                Clear all history
              </button>
            </div>
            {!state.settings.retainHistory && (
              <p className="notice">
                History retention is off. Existing sessions remain until you
                delete them. Enable retention in Settings to save future
                sessions.
              </p>
            )}
            <div className="history-grid">
              <div>
                {history
                  .filter((s) =>
                    JSON.stringify(s.answers)
                      .toLowerCase()
                      .includes(search.toLowerCase()),
                  )
                  .map((s) => (
                    <div
                      key={s.id}
                      className={`card history-entry ${chosenHistory === s.id ? "chosen" : ""}`}
                    >
                      <button
                        className="history-open"
                        onClick={() => setChosenHistory(s.id)}
                      >
                        <strong>{new Date(s.started).toLocaleString()}</strong>
                        <span>
                          {s.answers.length} answers ·{" "}
                          {s.ended ? "Ended" : "Interrupted"} session
                        </span>
                      </button>
                      <button
                        aria-label="Delete session"
                        onClick={() => {
                          if (confirm("Delete this session?"))
                            void send({
                              type: "deleteSession",
                              value: s.id,
                            }).then(refreshHistory);
                        }}
                      >
                        <Icon name="close" size={15} />
                      </button>
                    </div>
                  ))}
                {!history.length && (
                  <div className="card empty">
                    <h2>A fresh start</h2>
                    <p>
                      No sessions saved. Retention is optional and off by
                      default.
                    </p>
                  </div>
                )}
              </div>
              <div>
                {history
                  .find((s) => s.id === chosenHistory)
                  ?.answers.map((a, i) => (
                    <AnswerCard
                      key={i}
                      answer={a}
                      busy={false}
                      onCopy={copy}
                      onAction={(instruction) => {
                        setPage("Interview");
                        void send({
                          type: "answer",
                          value: { question: a.question, instruction },
                        });
                      }}
                    />
                  ))}
              </div>
            </div>
          </>
        )}
        <footer className="footer">
          <span>Built for practice and permitted assistance.</span>
          <span>Local-first storage · Google Gemini processing</span>
        </footer>
      </main>
    </div>
  );
}
