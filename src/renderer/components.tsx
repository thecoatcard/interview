import Markdown from "react-markdown";
import { lazy, Suspense, useState } from "react";
import type { Answer } from "../shared/contracts";
const HighlightedCode = lazy(() => import("./HighlightedCode"));
export function Code({
  code,
  language,
}: {
  code: string;
  language?: string | null;
}) {
  return (
    <Suspense
      fallback={
        <pre className="code">
          <code>{code}</code>
        </pre>
      }
    >
      <HighlightedCode code={code} language={language} />
    </Suspense>
  );
}
export function RichText({ text }: { text: string }) {
  return (
    <div className="markdown">
      <Markdown
        components={{
          code({ children, className }) {
            const value = String(children).replace(/\n$/, "");
            return className || value.includes("\n") ? (
              <Code
                code={value}
                language={className?.replace("language-", "")}
              />
            ) : (
              <code>{children}</code>
            );
          },
          pre({ children }) {
            return <>{children}</>;
          },
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}
export function AnswerCard({
  answer,
  busy,
  onAction,
  onCopy,
}: {
  answer: Answer | null;
  busy: boolean;
  onAction: (instruction: string) => void;
  onCopy: (text: string) => void;
}) {
  const [tab, setTab] = useState("answer");
  const [language, setLanguage] = useState("TypeScript");
  if (busy)
    return (
      <section className="card answer-card" aria-live="polite">
        <div className="eyebrow">PREPARING YOUR RESPONSE</div>
        <div className="skeleton" />
        <div className="skeleton short" />
        <p className="muted">
          Building an answer from the question and relevant context…
        </p>
      </section>
    );
  if (!answer)
    return (
      <section className="card answer-card empty">
        <div className="empty-icon">✦</div>
        <h2>Room to think. Words when you need them.</h2>
        <p>
          A detected question or a manual question will appear here with a
          suggested answer.
        </p>
        <span className="pill">No generated content yet</span>
      </section>
    );
  return (
    <section className="card answer-card">
      <div className="section-heading">
        <span className="eyebrow">SUGGESTED RESPONSE</span>
        <span className="pill accent">{answer.category.replace("-", " ")}</span>
      </div>
      <h2 className="question">{answer.question}</h2>
      <div className="tabs">
        <button
          className={tab === "answer" ? "selected" : ""}
          onClick={() => setTab("answer")}
        >
          Answer
        </button>
        {answer.code && (
          <button
            className={tab === "code" ? "selected" : ""}
            onClick={() => setTab("code")}
          >
            Code · {answer.language}
          </button>
        )}
      </div>
      {tab === "code" && answer.code ? (
        <>
          <Code code={answer.code} language={answer.language} />
          <div className="row">
            <button onClick={() => onCopy(answer.code!)}>Copy code</button>
            <label>
              Language{" "}
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
              >
                {[
                  "TypeScript",
                  "JavaScript",
                  "Python",
                  "Java",
                  "C++",
                  "SQL",
                  "Go",
                ].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <button
              onClick={() =>
                onAction(`Regenerate the solution in ${language}.`)
              }
            >
              Regenerate
            </button>
          </div>
          <div className="complexity">
            {answer.timeComplexity && (
              <span>
                Time <strong>{answer.timeComplexity}</strong>
              </span>
            )}
            {answer.spaceComplexity && (
              <span>
                Space <strong>{answer.spaceComplexity}</strong>
              </span>
            )}
          </div>
          {answer.edgeCases.length > 0 && (
            <>
              <h3>Edge cases</h3>
              <ul>
                {answer.edgeCases.map((p, i) => (
                  <li key={i}>{p}</li>
                ))}
              </ul>
            </>
          )}
        </>
      ) : (
        <>
          <RichText text={answer.answer} />
          {answer.keyPoints.length > 0 && (
            <div className="talking-points">
              <h3>Key talking points</h3>
              <ul>
                {answer.keyPoints.map((p, i) => (
                  <li key={i}>{p}</li>
                ))}
              </ul>
            </div>
          )}
          {answer.clarifyingNotes && (
            <p className="notice">{answer.clarifyingNotes}</p>
          )}
        </>
      )}
      <div className="answer-actions">
        <button
          onClick={() =>
            onCopy(
              [
                answer.question,
                answer.answer,
                ...answer.keyPoints,
                answer.code ?? "",
                answer.timeComplexity ?? "",
                answer.spaceComplexity ?? "",
                ...answer.edgeCases,
              ]
                .filter(Boolean)
                .join("\n\n"),
            )
          }
        >
          Copy answer
        </button>
        <button onClick={() => onAction("Regenerate a fresh accurate answer.")}>
          ↻ Regenerate
        </button>
        <button
          onClick={() =>
            onAction(
              "Make the explanation shorter and simpler, using natural spoken language.",
            )
          }
        >
          Simplify
        </button>
        {answer.code && (
          <button
            onClick={() =>
              onAction(
                "Optimize the solution. Explain tradeoffs and provide complexity.",
              )
            }
          >
            Optimize
          </button>
        )}
      </div>
    </section>
  );
}
