import type { ToolResult } from "../shared/agent";
import { toolCatalog } from "./tool-catalog";
import { Icon } from "./ui";

function label(value: string) {
  return value.replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " ");
}
function Value({ value, depth = 0 }: { value: unknown; depth?: number }) {
  if (value === null || value === undefined)
    return <span className="muted">No data</span>;
  if (typeof value === "boolean")
    return (
      <span className={value ? "tool-pass" : "tool-fail"}>
        {value ? "Yes" : "No"}
      </span>
    );
  if (typeof value !== "object") {
    const text = String(value);
    if (/^https:\/\/[^\s]+$/.test(text))
      return (
        <a href={text} target="_blank" rel="noreferrer">
          {text}
        </a>
      );
    return <span className="tool-value">{text}</span>;
  }
  if (depth > 5) return <pre>{JSON.stringify(value, null, 2)}</pre>;
  if (Array.isArray(value))
    return value.length ? (
      <ul className="tool-items">
        {value.map((item, i) => (
          <li key={i}>
            <Value value={item} depth={depth + 1} />
          </li>
        ))}
      </ul>
    ) : (
      <span className="muted">None returned</span>
    );
  return (
    <dl className="tool-fields">
      {Object.entries(value).map(([key, item]) => (
        <div key={key}>
          <dt>{label(key)}</dt>
          <dd>
            <Value value={item} depth={depth + 1} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function ToolResultView({
  result,
  name,
  duration,
}: {
  result: ToolResult;
  name: string;
  duration?: number;
}) {
  return (
    <section
      className="card tool-output"
      aria-label="Tool result"
      aria-live="polite"
    >
      <div className="section-heading">
        <h3>
          <Icon
            name={result.status === "success" ? "check" : "Agent tools"}
            size={18}
          />{" "}
          {toolCatalog.find((t) => t.name === name)?.title ?? name}
        </h3>
        <span className="pill" data-status={result.status}>
          {result.status}
          {duration !== undefined ? ` · ${(duration / 1000).toFixed(2)}s` : ""}
        </span>
      </div>
      {result.status === "missing-data" && (
        <p className="notice">
          No matching context was found. Add relevant profile information,
          capture a conversation or save prepared material, then try again.
        </p>
      )}
      {result.warnings.map((w) => (
        <p className="notice" key={w}>
          {w}
        </p>
      ))}
      {result.data !== null && (
        <div className="tool-readable">
          <Value value={result.data} />
        </div>
      )}
      {!!result.sourceIds.length && (
        <details>
          <summary>Source references · {result.sourceIds.length}</summary>
          <ul>
            {result.sourceIds.map((id) => (
              <li key={id}>
                <code>{id}</code>
              </li>
            ))}
          </ul>
        </details>
      )}
      <details className="tool-raw">
        <summary>Inspect raw result</summary>
        <pre className="tool-result">
          {JSON.stringify(result.data, null, 2)}
        </pre>
      </details>
    </section>
  );
}
