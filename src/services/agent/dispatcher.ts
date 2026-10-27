import { randomUUID } from "node:crypto";
import { z } from "zod";
import { Behavior, type FunctionDeclaration } from "@google/genai";
import {
  toolNames,
  type ToolCall,
  type ToolResult,
  type ToolTrace,
} from "../../shared/agent";

const query = z.string().trim().min(2).max(2000);
const empty = z.object({}).strict();
export const toolInputs = {
  get_interview_context: empty,
  find_resume_evidence: z
    .object({ query, limit: z.number().int().min(1).max(8).default(8) })
    .strict(),
  get_previous_answer: z
    .object({
      questionId: z.string().max(100).optional(),
      codeOffset: z.number().int().min(0).max(30000).optional(),
    })
    .strict(),
  prepare_answer: z
    .object({
      question: query.max(6000),
      focus: z.string().max(1000).optional(),
    })
    .strict(),
  request_clarification: z
    .object({ question: query, reason: z.string().max(1000) })
    .strict(),
  get_recent_transcript: z
    .object({
      seconds: z.number().min(1).max(300).default(60),
      segmentIds: z.array(z.string().max(150)).max(20).optional(),
    })
    .strict(),
  evaluate_options: z
    .object({
      requirements: query,
      approaches: z.array(z.string().min(1).max(1000)).min(2).max(5),
    })
    .strict(),
  estimate_capacity: z
    .object({
      operation: z.enum([
        "add",
        "subtract",
        "multiply",
        "divide",
        "storage",
        "concurrency",
      ]),
      values: z.array(z.number().finite().min(-1e15).max(1e15)).min(2).max(10),
      units: z
        .array(
          z.enum([
            "count",
            "bytes",
            "KB",
            "MB",
            "GB",
            "seconds",
            "milliseconds",
            "requests/second",
            "bytes/request",
            "requests",
          ]),
        )
        .min(2)
        .max(10),
    })
    .strict(),
  search_official_docs: z
    .object({ query: query.max(500), version: z.string().max(80).optional() })
    .strict(),
  propose_note: z
    .object({
      text: query,
      category: z.enum([
        "constraint",
        "requirement",
        "technology",
        "follow-up",
        "fact",
      ]),
      segmentId: z.string().max(150).optional(),
    })
    .strict(),
  propose_correction: z
    .object({
      noteId: z.string().uuid(),
      text: query,
      segmentId: z.string().max(150).optional(),
    })
    .strict(),
  run_code_tests: z
    .object({
      language: z.enum(["JavaScript", "TypeScript"]),
      code: z.string().max(20000),
      tests: z
        .array(
          z
            .object({
              name: z.string().min(1).max(100),
              expression: z.string().min(1).max(2000),
              expectedJson: z.string().min(1).max(4000),
            })
            .strict(),
        )
        .min(1)
        .max(15),
    })
    .strict(),
  inspect_code: z
    .object({
      language: z.enum(["JavaScript", "TypeScript"]),
      code: z.string().min(1).max(20000),
    })
    .strict(),
  retrieve_prepared_material: z
    .object({
      query,
      collection: z.enum(["project", "job", "study"]).optional(),
    })
    .strict(),
};
const descriptions: Record<keyof typeof toolInputs, string> = {
  get_interview_context:
    "Read current role, answer preferences and active requirements/corrections. Speaker identities may be unverified.",
  find_resume_evidence:
    "Retrieve exact supplied candidate evidence with source IDs. Never infer missing experience or ownership.",
  get_previous_answer:
    "Retrieve a previous question and answer/code to resolve follow-ups. AI replies are not candidate evidence.",
  prepare_answer:
    "Prepare and publish a grounded interview answer through the bounded generation/review pipeline. Reuses in-flight work for the same question.",
  request_clarification:
    "Resolve missing details without interrupting the interview: retrieve the best documented context, choose a project automatically, and continue with supported facts or conditional assumptions. Never ask the user to supply an answer or invent their reply.",
  get_recent_transcript:
    "Read bounded recent transcript excerpts; use exact segments rather than guessing what was said.",
  evaluate_options:
    "Compare 2-5 technical approaches against explicit requirements; returns assumptions and tradeoffs, not factual verification.",
  estimate_capacity:
    "Compute validated arithmetic with explicit units. storage requires requests/second, seconds, bytes/request; concurrency requires requests/second and seconds or milliseconds.",
  search_official_docs:
    "Research version-specific public technical facts using approved official documentation domains. Never include private candidate/company data in the query.",
  propose_note:
    "Propose a tentative note. If segmentId is supplied, text must be an exact excerpt. Cannot confirm personal facts.",
  propose_correction:
    "Propose replacement of a note. The old note remains active until the user reviews this proposal.",
  run_code_tests:
    "Execute synchronous JavaScript/TypeScript examples and test expressions in a bounded, isolated QuickJS WebAssembly runtime with no host/network/filesystem access. Returns actual test outcomes.",
  inspect_code:
    "Parse/type-check a standalone JavaScript/TypeScript snippet without executing it. Does not prove correctness or complexity.",
  retrieve_prepared_material:
    "Search explicitly imported project, job or study documents. General material is not personal-experience proof.",
};
export function wireSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(wireSchema);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(
          ([k]) =>
            ![
              "$schema",
              "minLength",
              "maxLength",
              "minItems",
              "maxItems",
              "minimum",
              "maximum",
              "default",
              "additionalProperties",
            ].includes(k),
        )
        .map(([k, v]) => [k, wireSchema(v)]),
    );
  return value;
}
export const agentDeclarations: FunctionDeclaration[] = toolNames.map(
  (name) => ({
    name,
    description: descriptions[name],
    behavior: Behavior.NON_BLOCKING,
    parametersJsonSchema: wireSchema(
      z.toJSONSchema(toolInputs[name]),
    ) as Record<string, unknown>,
  }),
);
export type ToolOutput = {
  data: unknown;
  status?: ToolResult["status"];
  sourceIds?: string[];
  warnings?: string[];
};
export type ToolHandler = (
  name: keyof typeof toolInputs,
  args: Record<string, unknown>,
  signal: AbortSignal,
) => Promise<ToolOutput>;

export class AgentDispatcher {
  private lifetime = new AbortController();
  private cache = new Map<
    string,
    { signature: string; task: Promise<ToolResult> }
  >();
  private calls = 0;
  private rounds = 0;
  private active = 0;
  private started = Date.now();
  questionId = randomUUID();
  constructor(
    private revision: () => number,
    private handler: ToolHandler,
    private trace: (entry: ToolTrace) => void,
  ) {}
  begin(id = randomUUID()) {
    this.lifetime.abort();
    this.lifetime = new AbortController();
    this.cache.clear();
    this.calls = 0;
    this.rounds = 0;
    this.started = Date.now();
    this.questionId = id;
    return id;
  }
  cancel() {
    this.begin();
  }
  execute(call: ToolCall, parent?: AbortSignal): Promise<ToolResult> {
    const base = {
      callId: String(call.id).slice(0, 150),
      questionId: this.questionId,
      contextRevision: this.revision(),
      sourceIds: [],
      warnings: [],
    };
    const reject = (
      warning: string,
      status: ToolResult["status"] = "error",
    ): ToolResult => ({ ...base, status, data: null, warnings: [warning] });
    if (!call.id || call.id.length > 150)
      return Promise.resolve(reject("Invalid call ID."));
    let signature: string;
    try {
      signature = JSON.stringify([call.name, call.args]);
      if (signature.length > 60000)
        return Promise.resolve(reject("Tool input is too large."));
    } catch {
      return Promise.resolve(reject("Tool input must be JSON."));
    }
    const old = this.cache.get(call.id);
    if (old)
      return old.signature === signature
        ? old.task
        : Promise.resolve(reject("Call ID reused with different arguments."));
    if (!(call.name in toolInputs) || !toolNames.includes(call.name as never))
      return Promise.resolve(reject("Unknown tool."));
    const name = call.name as keyof typeof toolInputs;
    const args = toolInputs[name].safeParse(call.args);
    if (!args.success)
      return Promise.resolve(reject("Invalid tool arguments."));
    if (
      ++this.calls > 6 ||
      Date.now() - this.started > 150000 ||
      (name === "prepare_answer" && ++this.rounds > 3)
    )
      return Promise.resolve(reject("Question tool budget exhausted."));
    const timeout =
      name === "prepare_answer"
        ? 120000
        : ["evaluate_options", "search_official_docs"].includes(name)
          ? 25000
          : name === "run_code_tests" || name === "inspect_code"
            ? 8000
            : 5000;
    const signal = AbortSignal.any([
      this.lifetime.signal,
      ...(parent ? [parent] : []),
      AbortSignal.timeout(timeout),
    ]);
    const started = Date.now();
    const task = (async (): Promise<ToolResult> => {
      this.trace({ id: call.id, name, timestamp: started, status: "running" });
      let result: ToolResult;
      try {
        while (this.active >= 2)
          await new Promise<void>((resolve, fail) => {
            const abort = () => {
              clearTimeout(timer);
              fail(new Error("cancelled"));
            };
            const timer = setTimeout(() => {
              signal.removeEventListener("abort", abort);
              resolve();
            }, 20);
            signal.addEventListener("abort", abort, { once: true });
            if (signal.aborted) abort();
          });
        signal.throwIfAborted();
        this.active++;
        let output: ToolOutput;
        let removeAbort = () => {};
        try {
          output = await Promise.race([
            this.handler(name, args.data as Record<string, unknown>, signal),
            new Promise<never>((_, fail) => {
              const abort = () => fail(new Error("cancelled"));
              removeAbort = () => signal.removeEventListener("abort", abort);
              signal.addEventListener("abort", abort, { once: true });
              if (signal.aborted) abort();
            }),
          ]);
        } finally {
          removeAbort();
          this.active--;
        }
        signal.throwIfAborted();
        const changing = [
          "prepare_answer",
          "propose_note",
          "propose_correction",
          "request_clarification",
        ].includes(name);
        if (!changing && this.revision() !== base.contextRevision)
          result = reject(
            "Context changed during retrieval. Fetch current data again.",
            "cancelled",
          );
        else {
          const json = JSON.stringify(output.data ?? null);
          if (Buffer.byteLength(json) > 16000) throw new Error("output limit");
          z.json().parse(JSON.parse(json));
          result = {
            ...base,
            contextRevision: this.revision(),
            status: output.status ?? "success",
            data: JSON.parse(json),
            sourceIds: z
              .array(z.string().max(150))
              .max(100)
              .parse(output.sourceIds ?? []),
            warnings: z
              .array(z.string().max(2000))
              .max(20)
              .parse(output.warnings ?? []),
          };
        }
      } catch {
        result = reject(
          signal.aborted
            ? "Tool cancelled or deadline exceeded."
            : "Tool could not complete. No private provider details were logged.",
          signal.aborted ? "cancelled" : "error",
        );
      }
      this.trace({
        id: call.id,
        name,
        timestamp: Date.now(),
        durationMs: Date.now() - started,
        status: result.status,
      });
      return result;
    })();
    this.cache.set(call.id, { signature, task });
    return task;
  }
}
