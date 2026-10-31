import { Icon, TabBar } from "./ui";
import { toolCatalog, toolUnavailable } from "./tool-catalog";
import { ToolResultView } from "./ToolResultView";
import { useState, useId, useRef } from "react";
import type { AppState, Command } from "../shared/contracts";
import { toolNames, type ToolResult } from "../shared/agent";

type Send = <T = unknown>(command: Command) => Promise<T | undefined>;
export function Clarification({
  state,
  send,
}: {
  state: AppState;
  send: Send;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  if (!state.agent?.clarification) return null;
  return (
    <section className="card clarification" aria-label="Clarification needed">
      <h3>A detail is needed</h3>
      <p>{state.agent.clarification.question}</p>
      {state.agent.clarification.reason && (
        <details>
          <summary>Why this detail matters</summary>
          <p>{state.agent.clarification.reason}</p>
        </details>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          void send({ type: "clarify", value: text }).finally(() => {
            setBusy(false);
            setText("");
          });
        }}
      >
        <label>
          Your clarification
          <textarea
            value={text}
            maxLength={2000}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <button className="primary" disabled={busy || text.trim().length < 2}>
          Save clarification and continue
        </button>
      </form>
    </section>
  );
}
const examples: Record<string, unknown> = {
  get_interview_context: {},
  find_resume_evidence: { query: "API performance" },
  get_previous_answer: {},
  prepare_answer: { question: "When would you choose a message queue?" },
  request_clarification: {
    question: "Which project should I use?",
    reason: "Missing project reference.",
  },
  get_recent_transcript: { seconds: 60 },
  evaluate_options: {
    requirements: "Strong consistency for account balances",
    approaches: ["PostgreSQL", "Eventually consistent key-value store"],
  },
  estimate_capacity: {
    operation: "concurrency",
    values: [1000, 200],
    units: ["requests/second", "milliseconds"],
  },
  search_official_docs: {
    query: "PostgreSQL transaction isolation",
    version: "current",
  },
  propose_note: {
    text: "Discuss deployment strategy next",
    category: "follow-up",
  },
  propose_correction: { noteId: "replace-with-note-id", text: "Use Java 21" },
  run_code_tests: {
    language: "JavaScript",
    code: "function add(a,b) { return a+b; }",
    tests: [{ name: "adds", expression: "add(2,3)", expectedJson: "5" }],
  },
  inspect_code: {
    language: "TypeScript",
    code: "const value: number = 'wrong';",
  },
  retrieve_prepared_material: { query: "deployment" },
};
export function AgentPanel({ state, send }: { state: AppState; send: Send }) {
  const tabsId = useId();
  const [tab, setTab] = useState("Context & notes");
  const workspace = useRef<HTMLDivElement>(null);
  const selectTab = (value: string) => {
    setTab(value);
    workspace.current?.closest("main")?.scrollTo({ top: 0, behavior: "auto" });
  };
  const [text, setText] = useState("");
  const [category, setCategory] = useState("constraint");
  const [query, setQuery] = useState("");
  const [tool, setTool] = useState("find_resume_evidence");
  const [args, setArgs] = useState(
    JSON.stringify(examples.find_resume_evidence, null, 2),
  );
  const [output, setOutput] = useState<ToolResult>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [resultName, setResultName] = useState("");
  const [duration, setDuration] = useState<number>();
  const [correction, setCorrection] = useState<{ id: string; text: string }>();
  const [question, setQuestion] = useState("");
  const [requirements, setRequirements] = useState("");
  const [approaches, setApproaches] = useState("");
  const [version, setVersion] = useState("");
  const [capacityMode, setCapacityMode] = useState("concurrency");
  const [retention, setRetention] = useState("86400");
  const [payload, setPayload] = useState("1024");
  const [material, setMaterial] = useState({
    name: "",
    collection: "study",
    text: "",
  });
  const [code, setCode] = useState(
    state.answer?.code ?? "function add(a, b) { return a + b; }",
  );
  const [language, setLanguage] = useState(
    state.answer?.language === "TypeScript" ? "TypeScript" : "JavaScript",
  );
  const [tests, setTests] = useState(
    '[{"name":"adds","expression":"add(2,3)","expectedJson":"5"}]',
  );
  const [rate, setRate] = useState("1000");
  const [latency, setLatency] = useState("200");
  const agent = state.agent;
  const testRows: { name: string; expression: string; expectedJson: string }[] =
    (() => {
      try {
        const value: unknown = JSON.parse(tests);
        return Array.isArray(value) &&
          value.every(
            (t) =>
              t &&
              typeof t.name === "string" &&
              typeof t.expression === "string" &&
              typeof t.expectedJson === "string",
          )
          ? value
          : [];
      } catch {
        return [];
      }
    })();
  if (!agent) return null;
  const run = async (name: string, value: unknown) => {
    const unavailable = toolUnavailable(name, state);
    if (unavailable) {
      setError(unavailable);
      return;
    }
    if (busy) return;
    setBusy(true);
    setError("");
    setOutput(undefined);
    setResultName(name);
    setDuration(undefined);
    const started = performance.now();
    try {
      const response = await window.copilot.command<ToolResult>({
        type: "agentTool",
        value: { name, args: value },
      });
      if (response.ok) {
        setOutput(response.value);
        return response.value?.status === "success";
      } else setError(response.error);
    } catch {
      setError("The tool request could not complete.");
    } finally {
      setDuration(performance.now() - started);
      setBusy(false);
    }
    return false;
  };
  const jsonRun = (name: string, value: string) => {
    try {
      void run(name, JSON.parse(value));
    } catch {
      setError("Enter valid JSON arguments.");
    }
  };
  return (
    <>
      <section className="card agent-intro">
        <div className="section-heading">
          <h2>
            <Icon name="Agent tools" /> Agent workspace
          </h2>
          <span className="pill">
            {state.settings.agentEnabled ? agent.stage : "Disabled in Settings"}
          </span>
        </div>
        <p className="muted">
          Inspect the context behind an answer, compare approaches and verify
          code. Each action runs a real tool; results and execution times appear
          below.
        </p>
        <TabBar
          id={tabsId}
          label="Agent tools"
          items={[
            "Context & notes",
            "Tool library",
            "Answer lab",
            "Research",
            "Code",
            "Capacity",
            "Materials",
            "Activity",
          ].map((label) => ({ id: label, label }))}
          value={tab}
          onChange={selectTab}
        />
      </section>
      {error && (
        <p role="alert" className="error-banner">
          {error}
        </p>
      )}
      <div
        id={tabsId + "-panel"}
        role="tabpanel"
        aria-labelledby={tabsId + "-tab-" + tab}
        className="agent-workspace"
        ref={workspace}
        aria-busy={busy}
        key={tab}
      >
        {!state.settings.agentEnabled && (
          <p className="notice">
            Agent tools are disabled. Enable them in Settings → Answer behavior
            to run utilities.
          </p>
        )}
        {tab === "Tool library" && (
          <section className="tool-library" aria-label="Available tools">
            {toolCatalog.map((item) => {
              const reason = toolUnavailable(item.name, state);
              const trace = agent.trace?.findLast((t) => t.name === item.name);
              return (
                <article className="card tool-tile" key={item.name}>
                  <div className="section-heading">
                    <Icon name={item.tab === "Code" ? "code" : "Agent tools"} />
                    <span className="pill">
                      {item.mode === "model"
                        ? "Gemini"
                        : item.mode === "research"
                          ? "Public research"
                          : "Local"}
                    </span>
                  </div>
                  <h3>{item.title}</h3>
                  <p>{item.description}</p>
                  <small>
                    {reason ??
                      (trace
                        ? `Last run: ${trace.status}${trace.durationMs !== undefined ? ` · ${trace.durationMs} ms` : ""}`
                        : "Available · not run in this session")}
                  </small>
                  <button
                    type="button"
                    onClick={() => {
                      selectTab(item.tab);
                      setTool(item.name);
                      setArgs(JSON.stringify(examples[item.name], null, 2));
                      setOutput(undefined);
                      setError("");
                    }}
                  >
                    Open {item.title.toLowerCase()}{" "}
                    <Icon name="expand" size={14} />
                  </button>
                </article>
              );
            })}
          </section>
        )}
        {tab === "Answer lab" && (
          <section className="card form-card">
            <h3>Prepare and compare</h3>
            <p className="muted">
              These actions use the configured Gemini text model. Preparing an
              answer also publishes it to the interview and floating
              conversation.
            </p>
            <label>
              Interview question
              <textarea
                value={question}
                maxLength={6000}
                onChange={(e) => setQuestion(e.target.value)}
              />
            </label>
            <button
              className="primary"
              disabled={
                busy ||
                !!toolUnavailable("prepare_answer", state) ||
                question.trim().length < 2
              }
              onClick={() => void run("prepare_answer", { question })}
            >
              Prepare answer
            </button>
            {toolUnavailable("prepare_answer", state) && (
              <p className="muted">
                {toolUnavailable("prepare_answer", state)}
              </p>
            )}
            <hr />
            <h3>Compare technical options</h3>
            <label>
              Requirements
              <textarea
                value={requirements}
                maxLength={2000}
                onChange={(e) => setRequirements(e.target.value)}
              />
            </label>
            <label>
              Approaches (one per line, 2–5)
              <textarea
                value={approaches}
                onChange={(e) => setApproaches(e.target.value)}
              />
            </label>
            <button
              disabled={
                busy ||
                !!toolUnavailable("evaluate_options", state) ||
                requirements.trim().length < 2 ||
                approaches.split("\n").filter((v) => v.trim()).length < 2 ||
                approaches.split("\n").filter((v) => v.trim()).length > 5
              }
              onClick={() =>
                void run("evaluate_options", {
                  requirements,
                  approaches: approaches
                    .split("\n")
                    .map((v) => v.trim())
                    .filter(Boolean),
                })
              }
            >
              Compare approaches
            </button>
          </section>
        )}
        {tab === "Context & notes" && (
          <section className="card form-card">
            <div
              className="tool-quick-actions"
              aria-label="Read current context"
            >
              {[
                ["get_interview_context", "Read interview context"],
                ["get_previous_answer", "Read previous answer"],
                ["get_recent_transcript", "Read recent transcript"],
              ].map(([name, title]) => (
                <button
                  key={name}
                  disabled={busy || !!toolUnavailable(name, state)}
                  onClick={() =>
                    void run(
                      name,
                      name === "get_recent_transcript" ? { seconds: 60 } : {},
                    )
                  }
                >
                  {title}
                </button>
              ))}
            </div>
            <h3>Interview notes and corrections</h3>
            <p className="muted">
              Automatic excerpts have an unverified speaker. AI proposals never
              establish personal experience. Add a confirmed fact yourself to
              use it as candidate evidence.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void send({ type: "note", value: { text, category } }).then(
                  () => setText(""),
                );
              }}
            >
              <label>
                New note
                <textarea
                  value={text}
                  maxLength={2000}
                  onChange={(e) => setText(e.target.value)}
                />
              </label>
              <label>
                Category
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                >
                  {[
                    "constraint",
                    "correction",
                    "requirement",
                    "technology",
                    "follow-up",
                    "fact",
                  ].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <button disabled={text.trim().length < 2}>
                Add confirmed note
              </button>
              <button
                type="button"
                disabled={
                  busy ||
                  text.trim().length < 2 ||
                  !!toolUnavailable("propose_note", state)
                }
                onClick={() =>
                  void run("propose_note", {
                    text,
                    category:
                      category === "correction" ? "constraint" : category,
                  })
                }
              >
                Propose tentative note
              </button>
            </form>
            {(agent.notes ?? []).map((n) => (
              <article key={n.id} className="agent-note">
                <span className="pill">
                  {n.category} · {n.source} ·{" "}
                  {n.reviewed ? "reviewed" : "tentative"} ·{" "}
                  {n.active ? "active" : "pending / superseded"}
                </span>
                <p>{n.text}</p>
                <small>{n.id}</small>
                <div className="row">
                  {!n.reviewed && (
                    <button
                      onClick={() =>
                        void send({ type: "reviewNote", value: n.id })
                      }
                    >
                      Review and activate
                    </button>
                  )}
                  <button
                    onClick={() => {
                      setCorrection({ id: n.id, text: n.text });
                    }}
                  >
                    Propose correction
                  </button>
                  <button
                    onClick={() =>
                      void send({ type: "deleteNote", value: n.id })
                    }
                  >
                    Delete
                  </button>
                </div>
                {correction?.id === n.id && (
                  <div className="note-editor">
                    <label>
                      Replacement note
                      <textarea
                        value={correction.text}
                        maxLength={2000}
                        onChange={(e) =>
                          setCorrection({ ...correction, text: e.target.value })
                        }
                      />
                    </label>
                    <div className="row">
                      <button
                        className="primary"
                        disabled={
                          busy ||
                          correction.text.trim().length < 2 ||
                          correction.text.trim() === n.text ||
                          !!toolUnavailable("propose_correction", state)
                        }
                        onClick={() =>
                          void run("propose_correction", {
                            noteId: n.id,
                            text: correction.text,
                          }).then((success) => {
                            if (success) setCorrection(undefined);
                          })
                        }
                      >
                        Submit correction for review
                      </button>
                      <button onClick={() => setCorrection(undefined)}>
                        Cancel correction
                      </button>
                    </div>
                  </div>
                )}
              </article>
            ))}
            <button
              disabled={!agent.notes.length}
              onClick={() => void send({ type: "clearNotes" })}
            >
              Clear session notes
            </button>
            <hr />
            <label>
              Find candidate evidence
              <input value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
            <button
              disabled={
                busy ||
                !!toolUnavailable("find_resume_evidence", state) ||
                query.trim().length < 2
              }
              onClick={() => void run("find_resume_evidence", { query })}
            >
              Find exact evidence
            </button>
            <button
              disabled={
                busy ||
                query.trim().length < 2 ||
                !!toolUnavailable("request_clarification", state)
              }
              onClick={() =>
                void run("request_clarification", {
                  question: query,
                  reason: query,
                })
              }
            >
              Select documented context automatically
            </button>
          </section>
        )}
        {tab === "Research" && (
          <section className="card form-card">
            <h3>Official documentation</h3>
            <p>
              {state.settings.researchEnabled
                ? "Public technical search is enabled."
                : "Enable official-document research in Settings to search."}{" "}
              Personal identifiers and private excerpts are rejected.
            </p>
            <label>
              Technical question and version
              <input value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
            <button
              disabled={
                busy ||
                !!toolUnavailable("search_official_docs", state) ||
                query.trim().length < 2
              }
              onClick={() =>
                void run("search_official_docs", {
                  query,
                  ...(version.trim() ? { version: version.trim() } : {}),
                })
              }
            >
              Search official documentation
            </button>
            <label>
              Documentation version (optional)
              <input
                value={version}
                maxLength={80}
                onChange={(e) => setVersion(e.target.value)}
                placeholder="For example: 17"
              />
            </label>
          </section>
        )}
        {tab === "Code" && (
          <section className="card form-card">
            <h3>Check a coding answer</h3>
            <p>
              JavaScript and TypeScript, synchronous examples only. No host
              files, network, packages or credentials. Results reflect the
              supplied tests, not a correctness proof.
            </p>
            <button
              disabled={
                busy ||
                !state.answer?.code ||
                !/^(?:javascript|typescript|js|ts)$/i.test(
                  state.answer.language ?? "",
                )
              }
              onClick={() => {
                setCode(state.answer!.code!);
                setLanguage(
                  /^(typescript|ts)$/i.test(state.answer!.language ?? "")
                    ? "TypeScript"
                    : "JavaScript",
                );
                setTests("[]");
              }}
            >
              Load code from latest answer
            </button>
            <p className="muted">
              Supply tests for the loaded code. Without a supported latest
              answer, the editor starts with a small addition example.
            </p>
            <label>
              Language
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
              >
                <option>JavaScript</option>
                <option>TypeScript</option>
              </select>
            </label>
            <label>
              Code
              <textarea
                className="code-editor"
                value={code}
                maxLength={20000}
                onChange={(e) => setCode(e.target.value)}
              />
            </label>
            <fieldset className="test-builder">
              <legend>Test cases</legend>
              {testRows.map((test, index) => (
                <div className="test-case" key={index}>
                  {(["name", "expression", "expectedJson"] as const).map(
                    (field) => (
                      <label key={field}>
                        {field === "expectedJson"
                          ? "Expected JSON"
                          : field === "expression"
                            ? "Expression"
                            : "Test name"}{" "}
                        {index + 1}
                        <input
                          value={test[field]}
                          onChange={(e) =>
                            setTests(
                              JSON.stringify(
                                testRows.map((row, i) =>
                                  i === index
                                    ? { ...row, [field]: e.target.value }
                                    : row,
                                ),
                              ),
                            )
                          }
                        />
                      </label>
                    ),
                  )}
                  <button
                    className="danger"
                    aria-label={`Remove test ${index + 1}`}
                    onClick={() =>
                      setTests(
                        JSON.stringify(testRows.filter((_, i) => i !== index)),
                      )
                    }
                  >
                    <Icon name="clear" size={16} />
                  </button>
                </div>
              ))}
              <button
                disabled={testRows.length >= 15}
                onClick={() =>
                  setTests(
                    JSON.stringify([
                      ...testRows,
                      {
                        name: `Test ${testRows.length + 1}`,
                        expression: "",
                        expectedJson: "",
                      },
                    ]),
                  )
                }
              >
                Add test case
              </button>
            </fieldset>
            <details>
              <summary>Edit test cases as JSON</summary>
              <label>
                Test cases (JSON: name, expression, expectedJson)
                <textarea
                  className="code-editor"
                  value={tests}
                  onChange={(e) => setTests(e.target.value)}
                />
              </label>
            </details>
            <div className="row">
              <button
                disabled={
                  busy ||
                  !code.trim() ||
                  !!toolUnavailable("inspect_code", state)
                }
                onClick={() => void run("inspect_code", { code, language })}
              >
                Inspect without executing
              </button>
              <button
                disabled={
                  busy ||
                  !code.trim() ||
                  !testRows.length ||
                  testRows.some(
                    (test) =>
                      !test.name.trim() ||
                      !test.expression.trim() ||
                      !test.expectedJson.trim(),
                  ) ||
                  !!toolUnavailable("run_code_tests", state)
                }
                onClick={() => {
                  try {
                    void run("run_code_tests", {
                      code,
                      language,
                      tests: JSON.parse(tests),
                    });
                  } catch {
                    setError("Enter valid JSON test cases.");
                  }
                }}
              >
                Run isolated tests
              </button>
            </div>
            {toolUnavailable("run_code_tests", state) && (
              <p className="notice">
                {toolUnavailable("run_code_tests", state)}
              </p>
            )}
          </section>
        )}
        {tab === "Capacity" && (
          <section className="card form-card">
            <h3>Estimate concurrent requests</h3>
            <p>
              Uses request rate × latency. Decimal units; no inferred headroom.
            </p>
            <label htmlFor={tabsId + "-calculation"}>Calculation</label>
            <select
              id={tabsId + "-calculation"}
              value={capacityMode}
              onChange={(e) => setCapacityMode(e.target.value)}
            >
              <option value="concurrency">Concurrent requests</option>
              <option value="storage">Storage over time</option>
            </select>
            <label>
              Requests per second
              <input
                type="number"
                value={rate}
                onChange={(e) => setRate(e.target.value)}
              />
            </label>
            {capacityMode === "concurrency" ? (
              <label>
                Latency in milliseconds
                <input
                  type="number"
                  value={latency}
                  onChange={(e) => setLatency(e.target.value)}
                />
              </label>
            ) : (
              <>
                <label>
                  Retention in seconds
                  <input
                    type="number"
                    min="0"
                    value={retention}
                    onChange={(e) => setRetention(e.target.value)}
                  />
                </label>
                <label>
                  Bytes per request
                  <input
                    type="number"
                    min="0"
                    value={payload}
                    onChange={(e) => setPayload(e.target.value)}
                  />
                </label>
              </>
            )}
            <button
              disabled={
                busy ||
                !!toolUnavailable("estimate_capacity", state) ||
                [
                  rate,
                  ...(capacityMode === "concurrency"
                    ? [latency]
                    : [retention, payload]),
                ].some(
                  (v) =>
                    !v.trim() || !Number.isFinite(Number(v)) || Number(v) < 0,
                )
              }
              onClick={() =>
                void run("estimate_capacity", {
                  operation: capacityMode,
                  values:
                    capacityMode === "concurrency"
                      ? [Number(rate), Number(latency)]
                      : [Number(rate), Number(retention), Number(payload)],
                  units:
                    capacityMode === "concurrency"
                      ? ["requests/second", "milliseconds"]
                      : ["requests/second", "seconds", "bytes/request"],
                })
              }
            >
              Calculate
            </button>
          </section>
        )}
        {tab === "Materials" && (
          <section className="card form-card">
            <h3>Prepared material</h3>
            <p>
              Import text/Markdown or paste selected material. These documents
              stay on this computer and relevant excerpts go to the configured
              Gemini model. They are general context, not proof of personal
              accomplishments.
            </p>
            <button
              onClick={() => {
                void send<{ name: string; text: string }>({
                  type: "importMaterial",
                }).then((value) => {
                  if (value) setMaterial({ ...material, ...value });
                });
              }}
            >
              Choose text / Markdown file
            </button>
            <label>
              Document name
              <input
                value={material.name}
                maxLength={150}
                onChange={(e) =>
                  setMaterial({ ...material, name: e.target.value })
                }
              />
            </label>
            <label>
              Collection
              <select
                value={material.collection}
                onChange={(e) =>
                  setMaterial({ ...material, collection: e.target.value })
                }
              >
                {["project", "job", "study"].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <label>
              Text
              <textarea
                value={material.text}
                maxLength={30000}
                onChange={(e) =>
                  setMaterial({ ...material, text: e.target.value })
                }
              />
            </label>
            <button
              disabled={
                !material.name.trim() || material.text.trim().length < 10
              }
              onClick={() =>
                void send({ type: "saveMaterial", value: material }).then(() =>
                  setMaterial({ name: "", collection: "study", text: "" }),
                )
              }
            >
              Save selected material
            </button>
            {(agent.materials ?? []).map((m) => (
              <article key={m.id} className="agent-note">
                <strong>{m.name}</strong> · {m.collection}
                <p>{m.text.slice(0, 200)}</p>
                <button
                  onClick={() =>
                    void send({ type: "deleteMaterial", value: m.id })
                  }
                >
                  Delete document
                </button>
              </article>
            ))}
            <label>
              Search material
              <input value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
            <button
              disabled={
                busy ||
                !!toolUnavailable("retrieve_prepared_material", state) ||
                query.trim().length < 2
              }
              onClick={() => void run("retrieve_prepared_material", { query })}
            >
              Retrieve excerpts
            </button>
          </section>
        )}
        {tab === "Activity" && (
          <section className="card">
            <h3>Tool activity</h3>
            <p>
              Names, status and timing only; diagnostic logs exclude document
              text and credentials.
            </p>
            {!(agent.trace ?? []).length && (
              <p className="tool-empty">
                No tools have run in this session. Run a utility or capture a
                live question to see actual activity here.
              </p>
            )}
            {(agent.trace ?? [])
              .slice()
              .reverse()
              .map((t, i) => (
                <p key={t.id ?? `${t.name}-${t.timestamp}-${i}`} className="tool-activity" data-status={t.status}>
                  <Icon
                    name={t.status === "success" ? "check" : "Agent tools"}
                    size={16}
                  />{" "}
                  <strong>
                    {toolCatalog.find((item) => item.name === t.name)?.title ??
                      t.name}
                  </strong>{" "}
                  · {t.status}{" "}
                  {t.durationMs !== undefined ? `· ${t.durationMs} ms` : ""}
                  <time dateTime={new Date(t.timestamp).toISOString()}>
                    {new Date(t.timestamp).toLocaleTimeString()}
                  </time>
                </p>
              ))}
          </section>
        )}
        {busy && (
          <p className="tool-running" role="status">
            <Icon name="Agent tools" size={18} /> Running{" "}
            {toolCatalog.find((item) => item.name === resultName)?.title ??
              resultName}
            …
          </p>
        )}
        {output && (
          <ToolResultView
            result={output}
            name={resultName}
            duration={duration}
          />
        )}
        <details className="card">
          <summary>
            Advanced tool console · all {toolNames.length} tools
          </summary>
          <label>
            Tool
            <select
              value={tool}
              onChange={(e) => {
                setTool(e.target.value);
                setArgs(JSON.stringify(examples[e.target.value], null, 2));
              }}
            >
              {toolNames.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <label>
            Arguments (JSON)
            <textarea
              className="code-editor"
              value={args}
              onChange={(e) => setArgs(e.target.value)}
            />
          </label>
          {toolUnavailable(tool, state) && (
            <p className="notice">{toolUnavailable(tool, state)}</p>
          )}
          <button
            disabled={busy || !!toolUnavailable(tool, state)}
            onClick={() => jsonRun(tool, args)}
          >
            Run tool
          </button>
        </details>
      </div>
    </>
  );
}
