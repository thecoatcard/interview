import { Icon, TabBar } from "./ui";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { RichBlock, isRichKind } from "./RichBlock";
import {
  lazy,
  Suspense,
  useState,
  memo,
  useId,
  Component,
  type ErrorInfo,
  type ReactNode,
} from "react";
import type { Answer } from "../shared/contracts";
import { supportedCodeLanguages } from "../shared/code-language";

export class ErrorBoundary extends Component<
  { children: ReactNode; fallbackTitle?: string; onReset?: () => void },
  { hasError: boolean; error: Error | null }
> {
  override state = { hasError: false, error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  override componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("ErrorBoundary caught:", error, errorInfo);
  }

  reset = () => {
    this.setState({ hasError: false, error: null });
    this.props.onReset?.();
  };

  override render() {
    if (this.state.hasError) {
      return (
        <section className="card error-boundary-fallback" role="alert">
          <div className="section-heading">
            <h3>{this.props.fallbackTitle ?? "View unavailable"}</h3>
          </div>
          <p className="error-message">
            {this.state.error?.message ||
              "An unexpected error occurred while rendering this section."}
          </p>
          <button type="button" className="primary" onClick={this.reset}>
            Reload section
          </button>
        </section>
      );
    }
    return this.props.children;
  }
}

export function answerToMarkdown(answer: Answer): string {
  const parts: string[] = [
    `# ${answer.question}`,
    `**Category**: ${answer.category} | **Status**: Verified`,
    `\n## Answer\n${answer.answer}`,
  ];
  if (answer.keyPoints && answer.keyPoints.length > 0) {
    parts.push(
      `\n## Key Talking Points\n` +
        answer.keyPoints.map((p) => `- ${p}`).join("\n"),
    );
  }
  if (answer.code) {
    parts.push(
      `\n## Implementation (${answer.language || "Code"})\n\`\`\`${(answer.language || "").toLowerCase()}\n${answer.code}\n\`\`\``,
    );
  }
  if (answer.codeExplanation) {
    parts.push(`\n## Code Walkthrough\n${answer.codeExplanation}`);
  }
  if (answer.timeComplexity || answer.spaceComplexity) {
    parts.push(
      `\n## Complexity\n- **Time**: ${answer.timeComplexity || "N/A"}\n- **Space**: ${answer.spaceComplexity || "N/A"}`,
    );
  }
  if (answer.edgeCases && answer.edgeCases.length > 0) {
    parts.push(
      `\n## Edge Cases\n` + answer.edgeCases.map((e) => `- ${e}`).join("\n"),
    );
  }
  if (answer.clarifyingNotes) {
    parts.push(`\n## Additional Notes\n${answer.clarifyingNotes}`);
  }
  return parts.join("\n\n");
}

const HighlightedCode = lazy(() => import("./HighlightedCode"));
export const Code = memo(function Code({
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
});

export const RichText = memo(function RichText({
  text,
  streaming,
}: {
  text: string;
  /** The answer is still arriving, so charts and diagrams show a placeholder until complete. */
  streaming?: boolean;
}) {
  return (
    <div className="markdown">
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={{
          table({ children }) {
            return (
              <div className="md-table">
                <table>{children}</table>
              </div>
            );
          },
          code({ children, className }) {
            const value = String(children).replace(/\n$/, "");
            const kind = /language-(\w+)/.exec(className ?? "")?.[1];
            if (isRichKind(kind))
              return <RichBlock kind={kind} code={value} streaming={streaming} />;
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
});

export function AnswerCard({
  answer,
  busy,
  preview = "",
  onAction,
  onCopy,
}: {
  answer: Answer | null;
  busy: boolean;
  preview?: string;
  onAction: (instruction: string) => void;
  onCopy: (text: string) => void;
}) {
  const tabsId = useId();
  const [tab, setTab] = useState("answer");
  const [language, setLanguage] = useState("TypeScript");

  if (busy)
    return (
      <section className="card answer-card" aria-live="polite">
        <div className="eyebrow">
          {preview
            ? "TECHNICAL PREVIEW · FINISHING YOUR ANSWER"
            : "PREPARING YOUR RESPONSE"}
        </div>
        {preview ? (
          <>
            <RichText text={preview} />
            <p className="muted">
              Code and supporting details are still being generated. This is a
              preview, not a completed answer.
            </p>
          </>
        ) : (
          <>
            <div className="skeleton" />
            <div className="skeleton short" />
            <p className="muted">
              Building an answer from the question and relevant context…
            </p>
          </>
        )}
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

  const keyPoints = answer.keyPoints ?? [];
  const edgeCases = answer.edgeCases ?? [];

  return (
    <section className="card answer-card">
      <div className="section-heading">
        <span className="eyebrow">RESPONSE</span>
        <span className="pill accent">{answer.category.replace("-", " ")}</span>
      </div>
      <h2 className="question">{answer.question}</h2>
      {answer.codeVerification && (
        <details className="notice">
          <summary>
            Code checks · {answer.codeVerification.status} ·{" "}
            {answer.codeVerification.executed ? "executed" : "not executed"}
          </summary>
          <p>{answer.codeVerification.runtime}</p>
          {answer.codeVerification.status === "pending" && (
            <p>
              Tests are running in the background. This code has not yet been
              verified by execution.
            </p>
          )}
          {(answer.codeVerification.tests ?? []).map((t, i) => (
            <p key={`${t.name}-${i}`}>
              {t.passed ? "Pass" : "Fail"} · {t.name}: {t.error ?? t.actual}
            </p>
          ))}
          {(answer.codeVerification.diagnostics ?? []).map((d, i) => (
            <p key={i}>{d}</p>
          ))}
          <p>Passing these cases does not prove correctness for every input.</p>
        </details>
      )}
      {answer.grounding && (
        <details className="answer-review-details">
          <summary>Answer details</summary>
          <p>{answer.grounding.status.replaceAll("-", " ")}</p>
          {(answer.grounding.warnings ?? []).map((w, i) => (
            <p key={`${w}-${i}`}>{w}</p>
          ))}
          {(answer.grounding.evidenceIds ?? []).length > 0 && (
            <details>
              <summary>Supporting evidence IDs</summary>
              {answer.grounding.evidenceIds.map((id, i) => (
                <p key={`${id}-${i}`}>{id}</p>
              ))}
              <p>
                Source links are an AI consistency aid, not independent
                verification of a candidate's history.
              </p>
            </details>
          )}
        </details>
      )}
      <TabBar
        id={tabsId}
        label="Answer views"
        items={[
          { id: "answer", label: "Answer" },
          ...(answer.code
            ? [{ id: "code", label: "Code · " + answer.language }]
            : []),
        ]}
        value={answer.code ? tab : "answer"}
        onChange={setTab}
      />
      <div
        id={tabsId + "-panel"}
        role="tabpanel"
        aria-labelledby={tabsId + "-tab-" + (answer.code ? tab : "answer")}
      >
        {tab === "code" && answer.code ? (
          <>
            <Code code={answer.code} language={answer.language} />
            <div className="row">
              <button onClick={() => onCopy(answer.code!)}>
                <Icon name="copy" size={15} />
                Copy code
              </button>
              <label>
                Language{" "}
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                >
                  {supportedCodeLanguages.map((x) => (
                    <option key={x} value={x}>
                      {x}
                    </option>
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
            {answer.codeExplanation && (
              <section className="coding-solution">
                <h3>Code walkthrough</h3>
                <RichText text={answer.codeExplanation} />
              </section>
            )}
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
            {edgeCases.length > 0 && (
              <>
                <h3>Edge cases</h3>
                <ul>
                  {edgeCases.map((p, i) => (
                    <li key={i}>{p}</li>
                  ))}
                </ul>
              </>
            )}
          </>
        ) : (
          <>
            <RichText text={answer.answer} />
            {answer.code && (
              <section className="coding-solution">
                <h3>Implementation</h3>
                <Code code={answer.code} language={answer.language} />
                <button onClick={() => onCopy(answer.code!)}>
                  <Icon name="copy" size={15} /> Copy code
                </button>
                {answer.codeExplanation && (
                  <>
                    <h3>Code walkthrough</h3>
                    <RichText text={answer.codeExplanation} />
                  </>
                )}
              </section>
            )}
            {keyPoints.length > 0 && (
              <div className="talking-points">
                <h3>Key talking points</h3>
                <ul>
                  {keyPoints.map((p, i) => (
                    <li key={i}>{p}</li>
                  ))}
                </ul>
              </div>
            )}
            {answer.clarifyingNotes && (
              <details className="answer-review-details">
                <summary>Additional notes</summary>
                <p>{answer.clarifyingNotes}</p>
              </details>
            )}
          </>
        )}
      </div>
      <div className="answer-actions">
        <button
          onClick={() =>
            onCopy(
              [
                answer.question,
                answer.answer,
                ...keyPoints,
                answer.code ?? "",
                answer.codeExplanation ?? "",
                answer.timeComplexity ?? "",
                answer.spaceComplexity ?? "",
                ...edgeCases,
              ]
                .filter(Boolean)
                .join("\n\n"),
            )
          }
        >
          <Icon name="copy" size={15} /> Copy answer
        </button>
        <button
          title="Copy formatted markdown to clipboard"
          onClick={() => onCopy(answerToMarkdown(answer))}
        >
          <Icon name="code" size={15} /> Copy Markdown
        </button>
        <button onClick={() => onAction("Regenerate a fresh accurate answer.")}>
          <Icon name="refresh" size={15} /> Regenerate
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
