import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import type {
  AppState,
  Command,
  Profile,
  Settings,
  SessionRecord,
} from "../shared/contracts";
import { AudioCapture, type CaptureSource } from "../services/audio/capture";
import { AnswerCard, RichText } from "./components";

type Page =
  "Overview" | "Interview" | "Manual chat" | "Profile" | "History" | "Settings";
const pages: [Page, string][] = [
  ["Overview", "◈"],
  ["Interview", "◉"],
  ["Manual chat", "▤"],
  ["Profile", "◇"],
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
      stateRef.current = s;
      setState(s);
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
    chatEnd.current?.scrollIntoView({ behavior: "smooth" });
  }, [state?.chat.at(-1)?.text, page]);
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
    if (!text.trim()) return;
    setLocalError("");
    setMessage("");
    void send({ type: "chat", value: { message: text, useContext } });
  };
  const active = !["STOPPED", "ERROR"].includes(state.capture);
  const error = localError || state.error;
  const titlebar = (
    <header className="titlebar">
      <span className="title-drag">
        {isFloating
          ? "◈  Interview Copilot"
          : "INTERVIEW COPILOT  /  YOUR PRACTICE WORKSPACE"}
      </span>
      <div className="window-actions">
        {isFloating && (
          <button
            aria-label="Open workspace"
            onClick={() => void send({ type: "workspace" })}
          >
            ↗
          </button>
        )}
        {isFloating && (
          <button
            aria-label="Compact or expand"
            onClick={() => void send({ type: "window", value: "compact" })}
          >
            ↕
          </button>
        )}
        <button
          aria-label="Minimize window"
          onClick={() => void send({ type: "window", value: "minimize" })}
        >
          −
        </button>
        <button
          aria-label="Close window"
          onClick={() => void send({ type: "window", value: "close" })}
        >
          ×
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
              stateRef.current = { ...state, error: null };
              setState({ ...state, error: null });
            }}
          >
            ×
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
      onAction={regenerate}
      onCopy={copy}
    />
  );
  if (isFloating)
    return (
      <div className="floating">
        {titlebar}
        <div className="float-status">
          <span className={`status-dot ${active ? "recording" : ""}`} />
          {state.capture.toLowerCase()} · Live {state.liveStatus.toLowerCase()}
          <div className="spacer" />
          {active && (
            <>
              <button onClick={() => void send({ type: "pause" })}>
                {state.capture === "PAUSED" ? "Resume" : "Pause"}
              </button>
              <button
                className="danger"
                onClick={() => void send({ type: "stop" })}
              >
                Stop
              </button>
            </>
          )}
        </div>
        {errors}
        <div className="float-body">
          {answerCard}
          {state.answerBusy && (
            <button onClick={() => void send({ type: "cancelAnswer" })}>
              Cancel generation
            </button>
          )}
          <form className="composer" onSubmit={submitQuestion}>
            <input
              aria-label="Manual question"
              placeholder="Ask a question…"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
            />
            <button className="primary" disabled={!question.trim()}>
              Ask
            </button>
          </form>
        </div>
      </div>
    );
  return (
    <div className="shell">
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
          {pages.map(([p, icon]) => (
            <button
              key={p}
              className={page === p ? "active" : ""}
              onClick={() => setPage(p)}
            >
              <span aria-hidden="true">{icon}</span>
              {p}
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
      <main className="main-content">
        {errors}
        <div className="page-heading">
          <div>
            <div className="eyebrow">YOUR INTERVIEW COMPANION</div>
            <h1>
              {page === "Overview"
                ? "A little more prepared."
                : page === "Interview"
                  ? "Stay in the conversation."
                  : page === "Manual chat"
                    ? "Think it through."
                    : page === "Profile"
                      ? "Make it sound like you."
                      : page === "Settings"
                        ? "Your setup, your way."
                        : "Pick up where you left off."}
            </h1>
          </div>
          <button onClick={() => void send({ type: "float" })}>
            ↗ Floating panel
          </button>
        </div>
        {page === "Overview" && (
          <>
            <section className="hero">
              <div>
                <span className="pill accent">PRACTICE WITH INTENTION</span>
                <h2>
                  Your experience.
                  <br />A clearer answer.
                </h2>
                <p>
                  Turn interview questions into focused talking points,
                  thoughtful explanations, and code you can understand.
                </p>
                <div className="row">
                  <button
                    className="primary"
                    onClick={() => setPage("Interview")}
                  >
                    Open interview session →
                  </button>
                  <button onClick={() => setPage("Manual chat")}>
                    Ask Gemini
                  </button>
                </div>
              </div>
              <div className="hero-art" aria-hidden="true">
                <div className="orbit orbit-one" />
                <div className="orbit orbit-two" />
                <div className="orb">✦</div>
                <span className="orbit-label">CONTEXT → CLARITY</span>
              </div>
            </section>
            <div className="stats-grid">
              <button className="card stat" onClick={() => setPage("Profile")}>
                <span className="muted">Interview profile</span>
                <strong>{state.profile.role || "Set your target role"}</strong>
                <span>
                  {state.profile.name || "Personalize your next answer"} ↗
                </span>
              </button>
              <button className="card stat" onClick={() => setPage("Settings")}>
                <span className="muted">Gemini connection</span>
                <strong>
                  {state.hasKey ? "Key configured" : "Setup needed"}
                </strong>
                <span>{state.settings.textModel} ↗</span>
              </button>
              <button className="card stat" onClick={() => setPage("History")}>
                <span className="muted">Session history</span>
                <strong>
                  {state.settings.retainHistory
                    ? `${history.length} saved sessions`
                    : "Private by default"}
                </strong>
                <span>
                  {state.settings.retainHistory
                    ? "Review your practice"
                    : "Retention is switched off"}{" "}
                  ↗
                </span>
              </button>
            </div>
            <section className="card getting-started">
              <h2>Make your next practice count</h2>
              <div className="steps">
                <div>
                  <span>01</span>
                  <h3>Add your context</h3>
                  <p>
                    Bring your experience, skills, and the role into every
                    relevant answer.
                  </p>
                </div>
                <div>
                  <span>02</span>
                  <h3>Connect Gemini</h3>
                  <p>
                    Import a key securely. Test Live and chat connectivity in
                    Settings.
                  </p>
                </div>
                <div>
                  <span>03</span>
                  <h3>Start a conversation</h3>
                  <p>
                    Capture permitted audio or type a question. Keep the
                    floating panel nearby.
                  </p>
                </div>
              </div>
            </section>
          </>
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
            <div className="messages">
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
                        Copy response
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
                    if (e.key === "Enter" && !e.shiftKey) {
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
        {page === "Profile" && (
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
            onImport={async () => await send<string>({ type: "importResume" })}
            onDelete={() => {
              if (confirm("Delete your saved profile and resume text?"))
                void send({ type: "resetProfile" }).then(() =>
                  flash("Profile deleted"),
                );
            }}
          />
        )}
        {page === "Settings" && (
          <SettingsForm
            state={state}
            onSave={async (value) => {
              const result = await window.copilot.command({
                type: "settings",
                value,
              });
              if (result.ok) flash("Settings saved");
              else setLocalError(result.error);
            }}
            onCommand={async (command) => {
              const value = await send<string>(command);
              if (value) flash(value);
            }}
          />
        )}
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
                        ×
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

function ProfileForm({
  profile,
  onSave,
  onImport,
  onDelete,
}: {
  profile: Profile;
  onSave: (p: Profile) => Promise<void>;
  onImport: () => Promise<string | undefined>;
  onDelete: () => void;
}) {
  const [draft, setDraft] = useState(profile);
  const [saving, setSaving] = useState(false);
  useEffect(() => setDraft(profile), [profile]);
  const field = (
    key: keyof Profile,
    label: string,
    multiline = false,
    placeholder = "",
  ) => (
    <label key={key}>
      {label}
      {multiline ? (
        <textarea
          value={draft[key]}
          placeholder={placeholder}
          maxLength={30000}
          onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
        />
      ) : (
        <input
          value={draft[key]}
          placeholder={placeholder}
          maxLength={30000}
          onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
        />
      )}
    </label>
  );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setSaving(true);
        void onSave(draft).finally(() => setSaving(false));
      }}
    >
      <div className="card form-card">
        <div className="section-heading">
          <div>
            <h2>Your interview context</h2>
            <p className="muted">
              Saved on this device. Relevant excerpts are sent when generating
              answers.
            </p>
          </div>
          <button className="primary" disabled={saving}>
            {saving ? "Saving…" : "Save profile"}
          </button>
        </div>
        <div className="form-grid">
          {field("name", "Your name", false, "Preferred name")}
          {field("role", "Target role", false, "Senior Software Engineer")}
          {field("company", "Company")}
          {field("experience", "Experience level")}
          {field(
            "skills",
            "Technical skills",
            false,
            "Java, Spring Boot, distributed systems",
          )}
          {field("programmingLanguage", "Preferred programming language")}
          {field("language", "Answer language")}
          <label>
            Answer style
            <select
              value={draft.style}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  style: e.target.value as Profile["style"],
                })
              }
            >
              {["Conversational", "Structured", "Detailed"].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label>
            Answer length
            <select
              value={draft.length}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  length: e.target.value as Profile["length"],
                })
              }
            >
              {["Short", "Balanced", "Detailed"].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
        </div>
      </div>
      <div className="card form-card">
        <div className="section-heading">
          <h2>Experience and role</h2>
          <button
            type="button"
            onClick={() =>
              void onImport().then((text) => {
                if (text != null) setDraft((d) => ({ ...d, resume: text }));
              })
            }
          >
            Import resume text
          </button>
        </div>
        <div className="form-grid long-fields">
          {field("resume", "Resume (text / Markdown)", true)}
          {field("jobDescription", "Job description", true)}
          {field("projects", "Important projects", true)}
          {field("achievements", "Professional achievements", true)}
          {field("instructions", "Custom instructions", true)}
          {field("notes", "Relevant notes", true)}
        </div>
        <p className="muted small">
          Use accurate experience. The assistant is instructed to flag missing
          personal details.
        </p>
        <button className="danger" type="button" onClick={onDelete}>
          Delete saved profile
        </button>
      </div>
    </form>
  );
}
function SettingsForm({
  state,
  onSave,
  onCommand,
}: {
  state: AppState;
  onSave: (s: Settings) => Promise<void>;
  onCommand: (c: Command) => Promise<void>;
}) {
  const [draft, setDraft] = useState(state.settings);
  const [busy, setBusy] = useState(false);
  const run = (command: Command) => {
    setBusy(true);
    void onCommand(command).finally(() => setBusy(false));
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        void onSave(draft).finally(() => setBusy(false));
      }}
    >
      <div className="card form-card">
        <div className="section-heading">
          <div>
            <h2>Gemini Live and REST chat</h2>
            <p className="muted">
              {state.hasKey
                ? `API key configured · ${state.keySource}`
                : "API key required"}
            </p>
          </div>
          <button className="primary" disabled={busy}>
            {busy ? "Working…" : "Save settings"}
          </button>
        </div>
        <p>
          Import a text file containing your key or{" "}
          <code>GEMINI_API_KEY=value</code>. The main process encrypts it with
          OS storage; the UI never receives the key.
        </p>
        <div className="row">
          <button
            type="button"
            disabled={busy}
            onClick={() => run({ type: "importKey" })}
          >
            Import API key
          </button>
          <button
            type="button"
            disabled={busy || !state.hasKey}
            onClick={() => run({ type: "health" })}
          >
            Test REST chat
          </button>
          <button
            type="button"
            disabled={busy || !state.hasKey}
            onClick={() => run({ type: "liveHealth" })}
          >
            Test Live connection
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => run({ type: "removeKey" })}
          >
            Remove saved key
          </button>
        </div>
        <div className="form-grid">
          <label>
            Text model
            <input
              value={draft.textModel}
              onChange={(e) =>
                setDraft({ ...draft, textModel: e.target.value })
              }
            />
          </label>
          <label>
            Live audio model
            <input
              value={draft.liveModel}
              onChange={(e) =>
                setDraft({ ...draft, liveModel: e.target.value })
              }
            />
          </label>
        </div>
        <p className="notice">
          Manual chat uses REST. Audio uses the official Google SDK and a
          persistent gemini-3.8-live WebSocket; automatic answers use the SDK
          with the text model. Output audio is discarded, never decoded as text.
          No model is silently substituted.
        </p>
        <p className="muted small">
          Connectivity testing sends a small request to the saved text model and
          may incur API charges. Save model changes first.
        </p>
      </div>
      <div className="card form-card">
        <h2>Capture and privacy</h2>
        <p className="notice">
          {state.platform === "win32" || state.platform === "darwin"
            ? "Screen capture protection is enabled automatically for all app windows, including the floating panel."
            : "Screen capture protection is unavailable on this platform."}{" "}
          Protection depends on the OS and capture method; check your sharing
          preview. OS dialogs and capture tools that ignore OS protection can
          remain visible.
        </p>
        <div className="form-grid">
          <label>
            Question finalization debounce (milliseconds)
            <input
              type="number"
              min={300}
              max={2000}
              step={100}
              value={draft.questionDebounceMs}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  questionDebounceMs: Number(e.target.value),
                })
              }
            />
          </label>
          <label>
            Floating panel opacity
            <input
              type="range"
              min={0.4}
              max={1}
              step={0.05}
              value={draft.opacity}
              onChange={(e) =>
                setDraft({ ...draft, opacity: Number(e.target.value) })
              }
            />
          </label>
        </div>
        <label className="check">
          <input
            type="checkbox"
            checked={draft.retainHistory}
            onChange={(e) =>
              setDraft({ ...draft, retainHistory: e.target.checked })
            }
          />
          Save question context and interview history locally across restarts
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={draft.alwaysOnTop}
            onChange={(e) =>
              setDraft({ ...draft, alwaysOnTop: e.target.checked })
            }
          />
          Keep the floating panel above other windows
        </label>
        <p className="muted small">
          Raw audio is never written to disk. Profile and transcripts are local
          plaintext SQLite data; only the API key is encrypted. Streamed audio,
          selected profile excerpts, and messages are processed by Google Gemini
          under its API terms. Delete saved history and profiles from their
          respective screens.
        </p>
      </div>
      <div className="card form-card">
        <h2>Keyboard shortcuts</h2>
        <p className="muted">
          Use Electron accelerator syntax. Leave a shortcut empty to disable it.
          Registration failures are reported.
        </p>
        <div className="form-grid">
          {(
            Object.keys(draft.shortcuts) as (keyof Settings["shortcuts"])[]
          ).map((k) => (
            <label key={k}>
              {
                {
                  toggle: "Show / hide floating panel",
                  pause: "Pause / resume capture",
                  chat: "Open manual chat",
                  copy: "Copy latest answer",
                }[k]
              }
              <input
                value={draft.shortcuts[k]}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    shortcuts: { ...draft.shortcuts, [k]: e.target.value },
                  })
                }
              />
            </label>
          ))}
        </div>
      </div>
      <div className="card form-card">
        <h2>Diagnostics</h2>
        <p className="muted">
          Timings only. No secrets, audio, or transcript content.
        </p>
        <div className="diagnostics">
          {state.diagnostics.length ? (
            state.diagnostics.map((d, i) => (
              <div key={i}>
                <time>{new Date(d.timestamp).toLocaleTimeString()}</time>
                <span>{d.event}</span>
                <strong>
                  {d.durationMs != null ? `${d.durationMs} ms` : "—"}
                </strong>
              </div>
            ))
          ) : (
            <p>No events recorded in this run.</p>
          )}
        </div>
      </div>
    </form>
  );
}
