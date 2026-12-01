import { useEffect, useLayoutEffect, useRef, useState, memo } from "react";
import {
  codeLanguages,
  type Answer,
  type FloatingTurn,
} from "../shared/contracts";
import { requestedProgrammingLanguage } from "../shared/code-language";
import { Code, RichText } from "./components";
import { Icon } from "./ui";
import { useReducedMotion } from "./hooks";
function CopyButton({
  text,
  code = false,
  onCopy,
}: {
  text: string;
  code?: boolean;
  onCopy: (text: string) => Promise<unknown>;
}) {
  const [status, setStatus] = useState("Copy");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button
      className="float-copy"
      aria-label={code ? "Copy code" : status}
      disabled={!text}
      onClick={async () => {
        clearTimeout(timer.current);
        let ok = false;
        try {
          await onCopy(text);
          ok = true;
        } catch {
          if (
            typeof navigator !== "undefined" &&
            navigator.clipboard?.writeText
          ) {
            try {
              await navigator.clipboard.writeText(text);
              ok = true;
            } catch {
              ok = false;
            }
          }
        }
        setStatus(ok ? "Copied" : "Copy failed");
        timer.current = setTimeout(() => setStatus("Copy"), 1600);
      }}
    >
      <Icon name={status === "Copied" ? "check" : "copy"} size={14} />
      <span>{status === "Copy" && code ? "Copy code" : status}</span>
    </button>
  );
}

const TurnCard = memo(function TurnCard({
  turn,
  pendingPreview,
  busy,
  defaultLanguage,
  onCopy,
  onLanguage,
  onRetry,
}: {
  turn: FloatingTurn;
  pendingPreview?: string;
  busy: boolean;
  defaultLanguage: string;
  onCopy: (text: string) => Promise<unknown>;
  onLanguage: (language: string, id?: string) => Promise<unknown>;
  onRetry?: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const answer = turn.answer;
  const body = answer?.answer || pendingPreview;
  const isStreaming = turn.status === "pending" && !!body;
  const code = answer?.code;
  const language =
    requestedProgrammingLanguage(answer?.language ?? "") ??
    answer?.language ??
    defaultLanguage;
  return (
    <article
      className={`float-turn ${isStreaming ? "streaming-active" : ""}`}
      data-turn-id={turn.id}
      data-status={turn.status}
      data-streaming={isStreaming ? "true" : undefined}
      aria-label={turn.question}
    >
      <header className="float-focus-question">
        <div className="float-question-content">
          <span className="float-label question-badge">
            {turn.source === "interview"
              ? "INTERVIEW QUESTION"
              : turn.source === "rewrite"
                ? "CODE REWRITE"
                : "QUESTION"}
          </span>
          <h2 className={expanded ? "expanded" : ""}>{turn.question}</h2>
          {turn.question.length > 110 && (
            <button
              className="question-expand"
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              <Icon name="chevron" size={12} />
              <span>{expanded ? "Show less" : "Full question"}</span>
            </button>
          )}
        </div>
        <div className="float-question-actions">
          <CopyButton
            text={
              body
                ? [turn.question, body, code, answer?.codeExplanation]
                    .filter(Boolean)
                    .join("\n\n")
                : ""
            }
            onCopy={onCopy}
          />
        </div>
      </header>
      <section
        className={`float-focus-answer ${isStreaming ? "streaming" : ""}`}
        data-ready={turn.status === "complete"}
        data-streaming={isStreaming ? "true" : undefined}
      >
        <div className="float-answer-header">
          <span className={`float-label ${isStreaming ? "streaming-label" : ""}`}>
            {isStreaming ? (
              <>
                <span className="stream-dot" />
                STREAMING ANSWER
                <span className="stream-waves" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </span>
              </>
            ) : pendingPreview && !answer ? (
              "ANSWER PREVIEW"
            ) : (
              "ANSWER"
            )}
          </span>
        </div>
        {body ? (
          <div className={`float-answer-body ${isStreaming ? "is-streaming" : ""}`}>
            <RichText text={body} />
            {isStreaming && (
              <span className="float-streaming-cursor" aria-hidden="true" />
            )}
          </div>
        ) : (
          <p
            className="float-pending"
            role={turn.status === "pending" ? "status" : undefined}
          >
            {turn.status === "pending" ? (
              <span className="float-pending-loading">
                <span className="activity-indicator" />
                Preparing your response…
              </span>
            ) : turn.status === "cancelled" ? (
              "Response cancelled. Your question is kept here."
            ) : (
              turn.error || "The response could not be prepared."
            )}
            {turn.status === "failed" &&
              onRetry &&
              (turn.source === "interview" || turn.source === "chat") && (
                <button
                  type="button"
                  className="float-retry"
                  onClick={() => onRetry(turn.id)}
                >
                  <Icon name="refresh" size={13} />
                  <span>Retry</span>
                </button>
              )}
          </p>
        )}
      </section>
      {code && (
        <section className="float-focus-code">
          <div className="float-code-heading">
            <span className="float-language-select">
              <select
                aria-label="Code language"
                disabled={busy}
                value={language}
                onChange={(e) =>
                  void onLanguage(
                    e.target.value,
                    turn.id === "current" ? undefined : turn.id,
                  )
                }
              >
                {[...new Set([...codeLanguages, language])].map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
              <Icon name="chevron" size={13} />
            </span>
            <span
              className={
                "float-code-status " + (answer?.codeVerification?.status ?? "")
              }
            >
              <span className="status-indicator-dot" />
              {
                {
                  pending: "Testing…",
                  passed: "Tests passed",
                  failed: "Tests failed",
                  unavailable: "Not tested",
                }[answer?.codeVerification?.status ?? "unavailable"]
              }
            </span>
            <div className="float-code-actions">
              <CopyButton text={code} code onCopy={onCopy} />
            </div>
          </div>
          <Code code={code} language={answer?.language} />
        </section>
      )}
      {code && answer?.codeExplanation && (
        <section className="float-code-walkthrough">
          <div className="float-walkthrough-header">
            <span className="float-label">CODE WALKTHROUGH</span>
          </div>
          <RichText text={answer.codeExplanation} />
        </section>
      )}
    </article>
  );
});
export function FloatingAnswer({
  question,
  answer,
  history,
  busy,
  preview = "",
  onCopy,
  onChat,
  onLanguage,
  onRetry,
  onCancel,
  onClear,
  defaultLanguage,
  chatBusy = false,
  active = false,
  onStartLive,
}: {
  question: string;
  answer: Answer | null;
  history?: FloatingTurn[];
  busy: boolean;
  preview?: string;
  onCopy: (text: string) => Promise<unknown>;
  onChat: (text: string) => Promise<boolean>;
  onLanguage: (language: string, id?: string) => Promise<unknown>;
  onRetry?: (id: string) => void;
  onCancel: () => void;
  onClear: () => Promise<unknown>;
  defaultLanguage: string;
  chatBusy?: boolean;
  active?: boolean;
  onStartLive?: () => void;
}) {
  const [message, setMessage] = useState("");
  const textarea = useRef<HTMLTextAreaElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();
  const turns: FloatingTurn[] = history?.length
    ? history
    : question
      ? [
          {
            id: "current",
            question,
            answer,
            source: "interview",
            status: busy ? "pending" : answer ? "complete" : "cancelled",
            createdAt: 0,
          },
        ]
      : [];
  const latest = turns.at(-1);
  // Scroll on new questions, completed responses, and streaming content updates.
  const streamLength =
    latest?.status === "pending" ? (preview?.length ?? 0) : 0;
  const answerLength = latest?.answer?.answer.length ?? 0;
  const arrival = latest
    ? `${latest.id}:${latest.status}:${answerLength}:${streamLength}`
    : "empty";
  useLayoutEffect(() => {
    const node = scroller.current;
    const target = node?.querySelector<HTMLElement>(".float-turn:last-child");
    if (node && target) {
      const isReduced =
        reducedMotion || document.documentElement.dataset.motion === "reduced";
      const targetTop = target.offsetTop - node.offsetTop;
      const targetBottom = targetTop + target.offsetHeight;
      const visibleBottom = node.scrollTop + node.clientHeight;
      const top =
        target.offsetHeight > node.clientHeight || targetBottom > visibleBottom
          ? Math.max(targetTop, node.scrollHeight - node.clientHeight)
          : targetTop;
      node.scrollTo({
        top,
        behavior: isReduced ? "instant" : "smooth",
      });
    }
  }, [arrival, reducedMotion]);
  useEffect(() => {
    if (textarea.current) {
      textarea.current.style.height = "auto";
      textarea.current.style.height =
        Math.min(88, textarea.current.scrollHeight) + "px";
    }
  }, [message]);
  return (
    <section
      className="float-focus float-conversation"
      aria-label="Question and answer"
    >
      <header className="float-history-heading">
        <div>
          <h1>Conversation</h1>
          <span>
            {turns.length
              ? turns.length + (turns.length === 1 ? " question" : " questions")
              : "Live answers & follow-ups"}
          </span>
        </div>
        <button
          type="button"
          className="float-clear"
          aria-label="Clear conversation"
          disabled={!turns.length}
          onClick={() => void onClear()}
        >
          <Icon name="clear" size={14} />
          <span>Clear</span>
        </button>
      </header>
      <div
        className="float-focus-content"
        ref={scroller}
        aria-label="Conversation history"
        role="log"
        aria-live="off"
      >
        <div className="float-history-list">
          {turns.length ? (
            turns.map((turn, i) => (
              <TurnCard
                key={turn.id}
                turn={turn}
                busy={busy}
                defaultLanguage={defaultLanguage}
                onCopy={onCopy}
                onLanguage={onLanguage}
                onRetry={onRetry}
                pendingPreview={
                  i === turns.length - 1 && turn.status === "pending"
                    ? preview
                    : undefined
                }
              />
            ))
          ) : (
            <div className="float-empty">
              <Icon name="Interview" size={28} />
              <h2>Ready when you are.</h2>
              <p>
                Live answers and follow-up chats stay here until you clear the
                conversation.
              </p>
              {!active && onStartLive && (
                <button
                  type="button"
                  className="primary"
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    marginTop: 8,
                    padding: "7px 15px",
                    borderRadius: 8,
                    fontSize: 12,
                    fontWeight: 600,
                  }}
                  onClick={onStartLive}
                >
                  <Icon name="play" size={13} />
                  <span>Start Live Session</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      <div className="float-state" role="status">
        {busy ? (
          <div className="float-state-pill">
            <span className="activity-indicator" />
            <span>{chatBusy ? "Preparing follow-up…" : "Preparing answer…"}</span>
          </div>
        ) : null}
      </div>
      <form
        className="float-chat"
        onSubmit={(e) => {
          e.preventDefault();
          if (!message.trim() || chatBusy) return;
          const sent = message.trim();
          setMessage("");
          void onChat(sent)
            .then((ok) => {
              if (!ok) setMessage((current) => current || sent);
            })
            .catch(() => setMessage((current) => current || sent));
        }}
      >
        <div className="float-input-wrapper">
          <textarea
            ref={textarea}
            aria-label="Chat follow-up"
            placeholder="Ask a follow-up… (Enter to send)"
            rows={1}
            maxLength={12000}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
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
        </div>
        <div className="float-chat-actions">
          {chatBusy ? (
            <button
              type="button"
              className="danger float-stop-btn"
              onClick={onCancel}
            >
              <Icon name="stop" size={14} />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="submit"
              className="primary float-send-btn"
              disabled={!message.trim()}
            >
              <Icon name="send" size={15} />
              <span>Send</span>
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
