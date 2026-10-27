import { describe, it, expect, vi } from "vitest";
import { Controller } from "../src/main/controller";
import type { LocalStore } from "../src/main/storage";
import { answerSchema } from "../src/shared/contracts";
import { GroundingReviewer } from "../src/services/agent/grounding";
import type { JsonRequest } from "../src/services/agent/model";
import {
  compactAnswerContext,
  textThinking,
} from "../src/services/interview/latency";

const question = "Implement double in JavaScript.";
const codeAnswer = answerSchema.parse({
  question,
  category: "coding",
  answer: "The function multiplies the input by two.",
  code: "function double(x) { return x * 2; }",
  language: "JavaScript",
  keyPoints: [],
  edgeCases: [],
  clarifyingNotes: null,
  timeComplexity: "O(1)",
  spaceComplexity: "O(1)",
  status: "success",
});
const cases = {
  tests: [{ name: "double", expression: "double(2)", expectedJson: "4" }],
};
const outcome = {
  executed: true,
  runtime: "test-isolate",
  diagnostics: [],
  tests: [{ name: "double", passed: true, actual: "4" }],
};
function create() {
  const data = new Map<string, unknown>();
  const store = {
    get: <T>(key: string) => data.get(key) as T | undefined,
    set: (key: string, value: unknown) => data.set(key, value),
    remove: (key: string) => data.delete(key),
    saveSession: vi.fn(),
    history: () => [],
    deleteSession: vi.fn(),
  };
  return new Controller(
    store as unknown as LocalStore,
    () => "test-key",
    "encrypted",
    () => {},
  );
}
describe("first-answer latency and optional code work", () => {
  it("uses short bullet answers only while the floating panel is visible", async () => {
    const c = create();
    c.state.settings.codeExecutionEnabled = false;
    const generate = vi.spyOn(c.answers, "answer").mockResolvedValue({
      ...codeAnswer,
      code: null,
      language: null,
      answer: "A hash map uses key-value buckets.",
    });
    c.setFloatingVisible(true);
    await c.answer({ question: "Explain a hash map." });
    expect(generate.mock.calls[0][3]).toContain(
      "For non-coding answers, normally use 2-4 bullets",
    );
    expect(JSON.parse(generate.mock.calls[0][2]).answerLength).toBe("Short");
    c.setFloatingVisible(false);
    await c.answer({ question: "Explain a tree." });
    expect(generate.mock.calls[1][3]).not.toContain("Floating panel format");
    expect(JSON.parse(generate.mock.calls[1][2]).answerLength).toBe("Balanced");
    c.stop();
  });
  it("publishes a reviewed answer before code-case generation finishes, then updates verification", async () => {
    const c = create();
    vi.spyOn(c.answers, "answer").mockResolvedValue(codeAnswer);
    let finish!: (value: unknown) => void;
    const casesRequest = vi.spyOn(c.agentModel, "json").mockImplementation(
      (_m, _s, _i, schema) =>
        new Promise((resolve) => {
          finish = (value) => resolve(schema.parse(value));
        }),
    );
    vi.spyOn(c.codeTools, "run").mockResolvedValue(outcome);
    const answer = await c.answer({ question });
    expect(answer?.codeVerification?.status).toBe("pending");
    expect(c.state.answerBusy).toBe(false);
    expect(c.state.diagnostics.some((d) => d.event === "answer-ready")).toBe(
      true,
    );
    await vi.waitFor(() => expect(casesRequest).toHaveBeenCalledOnce());
    finish(cases);
    await vi.waitFor(() =>
      expect(c.state.answer?.codeVerification?.status).toBe("passed"),
    );
    expect(
      c.state.conversationContext.exchanges.at(-1)?.answer?.codeVerification
        ?.executed,
    ).toBe(true);
    c.stop();
  });
  it("keeps Thorough mode blocking until runtime verification completes", async () => {
    const c = create();
    c.state.settings.responseMode = "thorough";
    vi.spyOn(c.answers, "answer").mockResolvedValue(codeAnswer);
    let finish!: (value: unknown) => void;
    vi.spyOn(c.agentModel, "json").mockImplementation(
      (_m, _s, _i, schema) =>
        new Promise((resolve) => {
          finish = (value) => resolve(schema.parse(value));
        }),
    );
    vi.spyOn(c.codeTools, "run").mockResolvedValue(outcome);
    const task = c.answer({ question });
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    expect(c.state.answer).toBeNull();
    expect(c.state.answerBusy).toBe(true);
    finish(cases);
    expect((await task)?.codeVerification?.status).toBe("passed");
    c.stop();
  });
  it("cancels old checks and prevents late completion from overwriting a newer answer", async () => {
    const c = create();
    vi.spyOn(c.answers, "answer")
      .mockResolvedValueOnce(codeAnswer)
      .mockResolvedValueOnce({
        ...codeAnswer,
        question: "Explain a queue.",
        answer: "A queue is FIFO.",
        code: null,
        language: null,
      });
    vi.spyOn(c.agentModel, "json").mockResolvedValue(cases);
    let finish!: (value: unknown) => void;
    vi.spyOn(c.codeTools, "run").mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await c.answer({ question });
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    await c.answer({ question: "Explain a queue." });
    finish(outcome);
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(c.state.answer?.answer).toBe("A queue is FIFO.");
    expect(
      c.state.conversationContext.exchanges[0].answer?.codeVerification?.status,
    ).toBe("unavailable");
    c.stop();
  });
  it("invalidates background verification after a late context change", async () => {
    const c = create();
    vi.spyOn(c.answers, "answer").mockResolvedValue(codeAnswer);
    vi.spyOn(c.agentModel, "json").mockResolvedValue(cases);
    let finish!: (value: unknown) => void;
    vi.spyOn(c.codeTools, "run").mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await c.answer({ question });
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    c.knowledge.addNote({
      text: "Use integer arithmetic only",
      category: "constraint",
      reviewed: true,
      active: true,
      source: "user",
    });
    finish(outcome);
    await vi.waitFor(() =>
      expect(c.state.answer?.codeVerification?.status).toBe("unavailable"),
    );
    c.stop();
  });
  it("Fast mode makes one bounded repair and never publishes unsafe personal filler", async () => {
    const c = create();
    const generate = vi.spyOn(c.answers, "answer").mockResolvedValue({
      ...codeAnswer,
      question: "Tell me about leading a team.",
      answer: "I led 50 engineers.",
      code: null,
      language: null,
    });
    const review = vi.spyOn(c.reviewer, "check").mockResolvedValue({
      safe: false,
      personal: true,
      warnings: ["Unsupported leadership claim."],
      evidenceIds: [],
      clarification: "Which team did you lead?",
    });
    const answer = await c.answer({
      question: "Tell me about leading a team.",
    });
    expect(generate).toHaveBeenCalledTimes(2);
    expect(review).toHaveBeenCalledTimes(2);
    expect(answer).toBeUndefined();
    expect(c.state.error).toContain("could not be grounded");
    c.stop();
  });
  it("Fast chat repairs a rejected personal answer with a relevant conditional response", async () => {
    const c = create();
    const rest = vi
      .spyOn(c.service, "chat")
      .mockResolvedValueOnce("I led 50 engineers.")
      .mockResolvedValueOnce(
        JSON.stringify({
          safe: false,
          hasPersonalClaims: true,
          issues: ["Unsupported history."],
          evidence: [],
          clarification: "Which team did you lead?",
        }),
      )
      .mockResolvedValueOnce(
        "In a hypothetical team conflict, I would first hear each perspective and agree on a concrete next step.",
      )
      .mockResolvedValueOnce(
        JSON.stringify({
          safe: true,
          hasPersonalClaims: false,
          issues: [],
          evidence: [],
          clarification: null,
        }),
      );
    await c.chat({
      message: "Tell me about leading a team.",
      useContext: true,
    });
    expect(rest).toHaveBeenCalledTimes(4);
    expect(c.state.chat.at(-1)?.text).toContain("team conflict");
    expect(c.state.chat.at(-1)?.text).not.toContain("50");
    c.stop();
  });
});
describe("compact checks and bounded review cache", () => {
  it("reuses a successful check only when answer, evidence and constraints are unchanged", async () => {
    const json = vi.fn().mockResolvedValue({
      safe: true,
      hasPersonalClaims: true,
      issues: [],
      evidence: [{ id: "fact:1", quote: "I built Spring Boot APIs." }],
      clarification: null,
    }) as JsonRequest;
    const reviewer = new GroundingReviewer(json),
      signal = new AbortController().signal;
    const answer = {
      ...codeAnswer,
      question: "What have you built?",
      answer: "I built Spring Boot APIs.",
      keyPoints: [],
      code: null,
      language: null,
    };
    const context = {
      resumeEvidence: [
        { id: "fact:1", text: "I built Spring Boot APIs.", personal: true },
      ],
      interviewContext: [],
      resume: "duplicate resume",
    };
    expect(
      (
        await reviewer.check(
          "gemini-3.5-flash-lite",
          answer,
          JSON.stringify(context),
          signal,
        )
      ).safe,
    ).toBe(true);
    await reviewer.check(
      "gemini-3.5-flash-lite",
      answer,
      JSON.stringify(context),
      signal,
    );
    expect(json).toHaveBeenCalledOnce();
    expect(JSON.stringify(vi.mocked(json).mock.calls[0][2])).not.toContain(
      "duplicate resume",
    );
    await reviewer.check(
      "gemini-3.5-flash-lite",
      answer,
      JSON.stringify({
        ...context,
        interviewContext: [{ category: "constraint", text: "Java only" }],
      }),
      signal,
    );
    expect(json).toHaveBeenCalledTimes(2);
    reviewer.clearCache();
    await reviewer.check(
      "gemini-3.5-flash-lite",
      answer,
      JSON.stringify(context),
      signal,
    );
    expect(json).toHaveBeenCalledTimes(3);
  });
  it("drops duplicate raw source fields only when scoped evidence is present", () => {
    const base = {
      resume: "raw",
      projects: "raw project",
      achievements: "raw achievement",
      resumeEvidence: [{ id: "fact:1", text: "Exact proof" }],
      rememberedConversation: { code: "keep this" },
    };
    const compact = JSON.parse(compactAnswerContext(JSON.stringify(base)));
    expect(compact.resume).toBeUndefined();
    expect(compact.resumeEvidence).toEqual(base.resumeEvidence);
    expect(compact.rememberedConversation).toEqual(base.rememberedConversation);
    expect(
      JSON.parse(
        compactAnswerContext(
          JSON.stringify({ resume: "raw", resumeEvidence: [] }),
        ),
      ).resume,
    ).toBe("raw");
    expect(textThinking("gemini-3.8-live")).toEqual({});
  });
});
