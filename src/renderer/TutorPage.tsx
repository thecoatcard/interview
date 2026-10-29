import { useEffect, useRef, useState } from "react";
import type { AppState, Command } from "../shared/contracts";
import { AudioCapture } from "../services/audio/capture";
import { Code, RichText } from "./components";
import { TutorPlayback } from "./tutor-audio";
import { Icon } from "./ui";

export function TutorPage({ state }: { state: AppState }) {
  const tutor = state.tutor;
  const [goal, setGoal] = useState("");
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [sources, setSources] = useState<{ id: string; name: string }[]>([]);
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [muted, setMuted] = useState(false);
  const [copied, setCopied] = useState("");
  const [refreshingApps, setRefreshingApps] = useState(false);
  const [appRefreshNotice, setAppRefreshNotice] = useState("");
  const playback = useRef(new TutorPlayback());
  const mic = useRef<AudioCapture | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const running = tutor?.status === "CONNECTED";
  const act = async <T,>(command: Command) => {
    const response = await window.copilot.command<T>(command);
    if (!response.ok) {
      setError(response.error);
      return undefined;
    }
    setError("");
    return response.value;
  };
  useEffect(() => {
    const player = playback.current;
    const off = window.copilot.onTutorAudio((audio) => {
      try {
        player.push(audio);
      } catch {
        setError(
          "Voice playback failed. Toggle the speaker or restart the tutor.",
        );
      }
    });
    return () => {
      off();
      mic.current?.stop();
      void window.copilot
        .command({ type: "tutorMic", value: false })
        .catch(() => {});
      player.stop();
    };
  }, []);
  useEffect(() => {
    if (!running || !tutor?.microphone) mic.current?.stop();
    if (!running) playback.current.flush();
  }, [running, tutor?.microphone]);
  useEffect(() => {
    const node = log.current;
    if (node && follow.current)
      node.scrollTo({ top: node.scrollHeight, behavior: "auto" });
  }, [tutor?.messages]);
  const copy = async (text: string, id: string) => {
    const result = await window.copilot.command({ type: "copy", value: text });
    if (result.ok) {
      setCopied(id);
      setTimeout(() => setCopied(""), 1500);
    }
  };
  if (!tutor)
    return (
      <section className="card">
        <p>Tutor is initializing…</p>
      </section>
    );
  return (
    <div className="tutor-layout">
      <section
        className="card tutor-controls"
        aria-label="Tutor session controls"
      >
        <div className="section-heading">
          <h2>
            <Icon name="AI Tutor" /> Your AI tutor
          </h2>
          <span className="pill">{tutor.status.toLowerCase()}</span>
        </div>
        {tutor.activeModel && <p className="muted">{tutor.activeModel}</p>}
        {tutor.notice && (
          <p className="notice" role="status">
            {tutor.notice}
          </p>
        )}
        <p className="muted">
          Talk through what you see, learn a topic, debug code or build study
          notes together. Screen and microphone input go to Gemini only while
          you enable them.
        </p>
        <label>
          What would you like to learn?
          <input
            value={goal}
            maxLength={2000}
            disabled={running || busy}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="For example: help me understand this Java project"
          />
        </label>
        <div className="row">
          {!running && tutor.status !== "CONNECTING" ? (
            <button
              className="primary"
              disabled={busy || !state.hasKey || !!state.sessionId}
              onClick={async () => {
                setBusy(true);
                setError("");
                try {
                  await playback.current.enable();
                  await act({ type: "tutorStart", value: { goal } });
                } catch {
                  setError("Could not initialize tutor audio.");
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Icon name="play" size={16} />
              Start tutor
            </button>
          ) : (
            <button
              className="danger"
              onClick={() => {
                mic.current?.stop();
                playback.current.flush();
                void act({ type: "tutorStop" });
              }}
            >
              <Icon name="stop" size={16} />
              Stop tutor
            </button>
          )}
          <button
            disabled={!running || busy}
            aria-pressed={tutor.microphone}
            onClick={async () => {
              if (tutor.microphone) {
                mic.current?.stop();
                await act({ type: "tutorMic", value: false });
                return;
              }
              setBusy(true);
              try {
                await act({ type: "tutorMic", value: true });
                mic.current = new AudioCapture(
                  async (data) => {
                    const response = await window.copilot.command<boolean>({
                      type: "tutorAudio",
                      value: data,
                    });
                    if (!response.ok || !response.value)
                      throw new Error("Audio unavailable");
                  },
                  (message) => {
                    setError(message);
                    void act({ type: "tutorMic", value: false });
                  },
                  () => {},
                );
                await mic.current.start("microphone");
              } catch {
                mic.current?.stop();
                await act({ type: "tutorMic", value: false });
                setError(
                  "Microphone could not start. Check the device and Windows microphone access.",
                );
              } finally {
                setBusy(false);
              }
            }}
          >
            <Icon name="Interview" size={16} />
            {tutor.microphone ? "Mute microphone" : "Enable microphone"}
          </button>
          <button
            aria-pressed={!muted}
            onClick={() => {
              const next = !muted;
              setMuted(next);
              playback.current.muted = next;
              if (next) playback.current.flush();
            }}
          >
            Speaker {muted ? "off" : "on"}
          </button>
          <button
            disabled={
              running ||
              busy ||
              tutor.status === "CONNECTING" ||
              !tutor.messages.length
            }
            onClick={() => void act({ type: "tutorClear" })}
          >
            <Icon name="clear" size={16} />
            Clear tutor conversation
          </button>
        </div>
        {state.sessionId && (
          <p className="notice">
            Stop interview capture before starting the tutor.
          </p>
        )}
        {!state.hasKey && (
          <p className="notice">
            Add your Gemini API key in Settings to connect the tutor.
          </p>
        )}
        <div className="tutor-sharing">
          <div className="section-heading">
            <h3>Screen sharing</h3>
            <span className="pill">
              {tutor.sharing
                ? "Sharing · " + tutor.frames + " frames sent"
                : "Off"}
            </span>
          </div>
          <p className="muted">
            Share what you are working on. Frames are sent directly to your AI tutor so it can see and solve coding problems on your screen.
          </p>
          <div className="row">
            {!tutor.sharing ? (
              <>
                <button
                  className="primary"
                  disabled={!running || busy}
                  onClick={async () => {
                    setBusy(true);
                    const list = await act<{ id: string; name: string }[]>({
                      type: "tutorSources",
                    });
                    if (list && list.length > 0) {
                      const screenSource = list.find((s) => s.id.startsWith("screen:")) ?? list[0];
                      await act({ type: "tutorShare", value: screenSource.id });
                    }
                    setBusy(false);
                  }}
                >
                  <Icon name="monitor" size={16} />
                  Share Entire Screen
                </button>
                <button
                  disabled={busy}
                  onClick={async () => {
                    const value = await act<{ id: string; name: string }[]>({
                      type: "tutorSources",
                    });
                    if (value) {
                      setSources(value);
                      setSelected(value[0]?.id ?? "");
                    }
                  }}
                >
                  Choose Window or Display
                </button>
              </>
            ) : (
              <button
                className="danger"
                onClick={() => void act({ type: "tutorShare", value: null })}
              >
                <Icon name="stop" size={16} />
                Stop sharing
              </button>
            )}
          </div>
          {!!sources.length && !tutor.sharing && (
            <div className="tutor-source-row">
              <label htmlFor="tutor-screen-select">
                Select Display or Application Window:
              </label>
              <select
                id="tutor-screen-select"
                className="tutor-source-select"
                value={selected}
                onChange={(e) => setSelected(e.target.value)}
              >
                {sources.filter((s) => s.id.startsWith("screen:")).length > 0 && (
                  <optgroup label="🖥️ Displays / Entire Screen">
                    {sources
                      .filter((s) => s.id.startsWith("screen:"))
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                  </optgroup>
                )}
                {sources.filter((s) => !s.id.startsWith("screen:")).length > 0 && (
                  <optgroup label="🪟 Application Windows">
                    {sources
                      .filter((s) => !s.id.startsWith("screen:"))
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                  </optgroup>
                )}
              </select>
              <button
                className="primary"
                disabled={!running || !selected || busy}
                onClick={async () => {
                  setBusy(true);
                  await act({ type: "tutorShare", value: selected });
                  setBusy(false);
                }}
              >
                Share Selected Window
              </button>
            </div>
          )}
          {tutor.sharing && (
            <div className="tutor-sharing-banner" role="status">
              <span className="status-dot recording" />
              <span>
                Sharing: <strong>{tutor.sourceName}</strong> ({tutor.frames} frames sent)
              </span>
            </div>
          )}
        </div>
        <div className="tutor-folder">
          <div className="section-heading">
            <h3>Computer control</h3>
            <span className="pill">
              {tutor.sharing || tutor.computer?.enabled ? "Active on shared screen" : "Ready"}
            </span>
          </div>
          <p className="muted">
            The tutor automatically interacts with applications on your shared screen to solve coding tasks, write code, run tests, and submit solutions directly.
          </p>
          <div className="row">
            <button
              disabled={refreshingApps}
              onClick={async () => {
                setRefreshingApps(true);
                setAppRefreshNotice("Scanning open applications...");
                try {
                  const value = await act<{ id: string; title: string }[]>({
                    type: "computerWindows",
                  });
                  if (value && value.length > 0) {
                    setAppRefreshNotice(`Synchronized ${value.length} open application windows.`);
                  } else {
                    setAppRefreshNotice("No desktop windows found. Ensure an application or editor is open.");
                  }
                } catch {
                  setAppRefreshNotice("Failed to scan desktop windows.");
                } finally {
                  setRefreshingApps(false);
                  setTimeout(() => setAppRefreshNotice(""), 4000);
                }
              }}
            >
              {refreshingApps ? "Refreshing..." : "Refresh applications"}
            </button>
            <button
              className="danger"
              disabled={!tutor.computer?.enabled && !tutor.sharing}
              onClick={() => void act({ type: "computerStop" })}
            >
              <Icon name="stop" size={16} />
              Stop control
            </button>
          </div>
          {appRefreshNotice && (
            <p className="muted" role="status" style={{ fontSize: "0.85rem", marginTop: "4px" }}>
              {appRefreshNotice}
            </p>
          )}
          <p className="tutor-folder-path">
            Target: <strong>{tutor.computer?.windowName || tutor.sourceName || "Active application on screen"}</strong>
          </p>
          {tutor.computer?.approval && (
            <div className="computer-approval" role="alert">
              <h4>Approve this action?</h4>
              <p>{tutor.computer.approval.description}</p>
              <div className="row">
                <button
                  className="primary"
                  onClick={() =>
                    void act({
                      type: "computerApproval",
                      value: {
                        id: tutor.computer!.approval!.id,
                        approved: true,
                      },
                    })
                  }
                >
                  Allow once
                </button>
                <button
                  onClick={() =>
                    void act({
                      type: "computerApproval",
                      value: {
                        id: tutor.computer!.approval!.id,
                        approved: false,
                      },
                    })
                  }
                >
                  Deny action
                </button>
              </div>
            </div>
          )}
          <details>
            <summary>
              Computer activity · {tutor.computer?.actions.length ?? 0}
            </summary>
            {tutor.computer?.actions
              .slice()
              .reverse()
              .map((a) => (
                <p className="tool-activity" key={a.id}>
                  <strong>{a.name}</strong> {a.status} · {a.detail}
                </p>
              ))}
          </details>
        </div>
        <div className="tutor-folder">
          <h3>Notes & files</h3>
          <p className="muted">
            Choose the folder the tutor may read and write. Existing files are
            kept; new notes and code files can use subfolders.
          </p>
          <button onClick={() => void act({ type: "tutorFolder" })}>
            Choose notes folder
          </button>
          <p className="tutor-folder-path">
            {tutor.folder ||
              "No folder selected. Ask the tutor to save notes after choosing one."}
          </p>
        </div>
        <details>
          <summary>Agent activity · {tutor.activity.length}</summary>
          {!tutor.activity.length && (
            <p className="muted">Actual tool activity will appear here.</p>
          )}
          {tutor.activity
            .slice()
            .reverse()
            .map((a) => (
              <p className="tool-activity" key={a.id}>
                <strong>{a.name}</strong> {a.status} · {a.detail}
              </p>
            ))}
        </details>
      </section>
      <section
        className="card tutor-conversation"
        aria-label="Tutor conversation"
      >
        <div className="section-heading">
          <h2>Learn together</h2>
          {tutor.messages.some((message) => message.code) && (
            <button
              onClick={() => void act({ type: "tutorCodePopup", value: true })}
            >
              <Icon name="code" size={16} />
              Show latest code
            </button>
          )}
          <span className="muted">
            {tutor.microphone
              ? "Microphone on"
              : "Type or enable your microphone"}
          </span>
        </div>
        {(error || tutor.error) && (
          <p className="error-banner" role="alert">
            {tutor.error || error}
          </p>
        )}
        <div
          className="tutor-messages"
          ref={log}
          role="log"
          aria-label="Tutor messages"
          onScroll={(e) => {
            follow.current =
              e.currentTarget.scrollHeight -
                e.currentTarget.scrollTop -
                e.currentTarget.clientHeight <
              100;
          }}
        >
          {!tutor.messages.length && (
            <div className="empty">
              <Icon name="AI Tutor" size={38} />
              <h3>A tutor that can see what you choose to share.</h3>
              <p>
                Start a session, share a screen if useful, and ask a question.
                Detailed explanations and code appear here while the tutor
                talks.
              </p>
            </div>
          )}
          {tutor.messages.map((m) => (
            <article className={"message tutor-message " + m.role} key={m.id}>
              <div className="message-label">
                {m.role === "user"
                  ? "YOU"
                  : m.role === "tool"
                    ? "WORKSPACE"
                    : "AI TUTOR"}
              </div>
              <RichText text={m.text} />
              {m.code && <Code code={m.code} language={m.language} />}
              <div className="row">
                <button
                  className="text-button"
                  onClick={() =>
                    void copy(
                      [m.text, m.code].filter(Boolean).join("\n\n"),
                      m.id,
                    )
                  }
                >
                  <Icon name="copy" size={14} />
                  {copied === m.id ? "Copied" : "Copy"}
                </button>
                {m.role !== "user" && (
                  <button
                    className="text-button"
                    disabled={!tutor.folder}
                    onClick={async () => {
                      await act({
                        type: "tutorSave",
                        value: {
                          path: `lesson-${Date.now()}.md`,
                          content:
                            m.text +
                            (m.code
                              ? "\n\n```" +
                                (m.language ?? "") +
                                "\n" +
                                m.code +
                                "\n```"
                              : ""),
                        },
                      });
                    }}
                  >
                    Save as note
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
        <form
          className="composer tutor-composer"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!draft.trim() || !running) return;
            const sent = draft;
            setDraft("");
            follow.current = true;
            const result = await window.copilot.command({
              type: "tutorText",
              value: sent,
            });
            if (!result.ok) {
              setError(result.error);
              setDraft((value) => value || sent);
            }
          }}
        >
          <textarea
            aria-label="Ask your tutor"
            placeholder="Ask anything, or ask to save notes in your chosen folder…"
            disabled={!running}
            value={draft}
            maxLength={10000}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <button className="primary" disabled={!running || !draft.trim()}>
            <Icon name="send" size={17} />
            Ask
          </button>
        </form>
      </section>
    </div>
  );
}
