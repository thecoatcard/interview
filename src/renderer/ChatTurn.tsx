import { useEffect, useRef, useState } from "react";

/** When a reply started and ended, and whether interview context was attached to it. */
export type TurnTiming = { start: number; end?: number; context: boolean };

/**
 * Tracks the live reply in a chat. The chat state carries no per-step events, so a turn's
 * timing is recorded here: it starts when the model reply appears and ends when the chat stops being busy.
 * Replies loaded from an earlier session have no timing, so they show no work log.
 */
export function useTurnTimings(
  length: number,
  busy: boolean,
  lastIsModel: boolean,
  context: boolean,
): Record<number, TurnTiming> {
  const [timings, setTimings] = useState<Record<number, TurnTiming>>({});
  useEffect(() => {
    if (!length) {
      setTimings({});
      return;
    }
    const index = length - 1;
    setTimings((all) => {
      const current = all[index];
      if (busy && lastIsModel && !current)
        return { ...all, [index]: { start: Date.now(), context } };
      if (!busy && current && current.end === undefined)
        return { ...all, [index]: { ...current, end: Date.now() } };
      return all;
    });
  }, [busy, length, lastIsModel, context]);
  return timings;
}

const secs = (ms: number) => Math.max(0, Math.round(ms / 1000));
const fmtSecs = (s: number) => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`);

type Step = { id: string; label: string; status: "done" | "running" | "stopped" };

/** The steps this chat can honestly report: reading the question, using context, writing the answer. */
function stepsFor(timing: TurnTiming, hasText: boolean, running: boolean): Step[] {
  const steps: Step[] = [{ id: "read", label: "Read your question", status: "done" }];
  if (timing.context)
    steps.push({ id: "context", label: "Used remembered interview context", status: "done" });
  if (hasText || running)
    steps.push({
      id: "write",
      label: "Writing the answer",
      status: running ? "running" : "done",
    });
  else steps.push({ id: "write", label: "Writing the answer", status: "stopped" });
  return steps;
}

/** One-line work log above a reply: "Working on it · Writing the answer · 12s", then "Worked for 12s · 3 steps". */
export function ChatWorkLog({
  timing,
  hasText,
  running,
}: {
  timing: TurnTiming;
  hasText: boolean;
  running: boolean;
}) {
  const [now, setNow] = useState(() => Date.now());
  const [open, setOpen] = useState(running);
  const touched = useRef(false);
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  useEffect(() => {
    if (!running && !touched.current) setOpen(false);
  }, [running]);
  const steps = stepsFor(timing, hasText, running);
  const elapsed = secs((timing.end ?? now) - timing.start);
  const stopped = !running && !hasText;
  const activity = hasText ? "Writing the answer" : "Reading your question";
  const title = running
    ? `Working on it · ${activity} · ${fmtSecs(elapsed)}`
    : stopped
      ? `Stopped after ${fmtSecs(elapsed)}`
      : `Worked for ${fmtSecs(elapsed)} · ${steps.length} ${steps.length === 1 ? "step" : "steps"}`;
  return (
    <div className={`chat-worklog ${running ? "running" : "done"}`}>
      <button
        type="button"
        className="chat-worklog-head"
        aria-expanded={open}
        onClick={() => {
          touched.current = true;
          setOpen((o) => !o);
        }}
      >
        <span className="chat-worklog-chev" aria-hidden="true">
          ›
        </span>
        <span className={running ? "chat-worklog-title strong" : "chat-worklog-title"}>
          {title}
        </span>
        {running && <span className="chat-spinner" aria-hidden="true" />}
      </button>
      {open && (
        <ul className="chat-steps">
          {steps.map((step) => (
            <li key={step.id} data-status={step.status}>
              <span className="chat-step-mark" aria-hidden="true">
                {step.status === "done" ? "✓" : step.status === "stopped" ? "–" : ""}
              </span>
              {step.label}
            </li>
          ))}
        </ul>
      )}
      <span className="sr-only" role="status" aria-live="polite">
        {running ? "" : title}
      </span>
    </div>
  );
}

/** Shown until the first token arrives. */
export function TypingPlaceholder() {
  return (
    <div className="chat-typing" aria-label="AiMagic is replying" role="status">
      <span className="chat-dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <span className="chat-skeleton" aria-hidden="true">
        <i style={{ width: "92%" }} />
        <i style={{ width: "74%" }} />
        <i style={{ width: "56%" }} />
      </span>
    </div>
  );
}
