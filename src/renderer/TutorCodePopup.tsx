import { useEffect, useRef, useState } from "react";
import type { TutorState } from "../shared/tutor";
import { Code, RichText } from "./components";
import { Icon } from "./ui";

export function TutorCodePopup({ tutor }: { tutor?: TutorState }) {
  const code = tutor?.messages.findLast((message) => message.code);
  const [copied, setCopied] = useState(false);
  const viewport = useRef<HTMLElement>(null);
  useEffect(() => {
    viewport.current?.scrollTo({ top: 0, behavior: "instant" });
  }, [code?.id]);
  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape")
        void window.copilot.command({ type: "tutorCodePopup", value: false });
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, []);
  return (
    <div className="floating tutor-code-popup" data-page="tutor-code">
      <header className="titlebar">
        <div className="title-drag">
          <Icon name="AI Tutor" size={16} /> Tutor code ·{" "}
          {code?.language ?? "Code"}
        </div>
        <div className="window-actions">
          <button
            aria-label="Hide code popup"
            title="Hide (Esc)"
            onClick={() =>
              void window.copilot.command({
                type: "tutorCodePopup",
                value: false,
              })
            }
          >
            <Icon name="close" />
          </button>
        </div>
      </header>
      <div className="tutor-code-toolbar">
        <span className="pill">
          {tutor?.sharing ? "Screen sharing active" : "Tutor workspace"}
        </span>
        <button
          disabled={!code}
          onClick={async () => {
            const result = await window.copilot.command({
              type: "copy",
              value: code?.code ?? "",
            });
            if (result.ok) {
              setCopied(true);
              setTimeout(() => setCopied(false), 1600);
            }
          }}
        >
          <Icon name="copy" size={15} />
          {copied ? "Copied" : "Copy code"}
        </button>
        <button
          onClick={() => void window.copilot.command({ type: "workspace" })}
        >
          Open workspace
        </button>
      </div>
      <main className="tutor-code-body" ref={viewport}>
        {code ? (
          <>
            <Code code={code.code!} language={code.language} />
            {code.text && (
              <details>
                <summary>Explanation</summary>
                <RichText text={code.text} />
              </details>
            )}
          </>
        ) : (
          <p>The tutor's next code example will appear here.</p>
        )}
      </main>
      <footer className="tutor-code-footer">
        Hide this window at any time. The code remains in your tutor
        conversation.
      </footer>
    </div>
  );
}
