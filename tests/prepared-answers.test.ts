import { describe, expect, it, vi } from "vitest";
import { Controller } from "../src/main/controller";
import type { LocalStore } from "../src/main/storage";
import {
  PreparedAnswers,
  preparedIntent,
} from "../src/services/interview/prepared-answers";

const base = {
  question: "Tell me about yourself.",
  category: "behavioral" as const,
  answer: "I am a backend engineer.",
  keyPoints: [],
  code: null,
  language: null,
  timeComplexity: null,
  spaceComplexity: null,
  edgeCases: [],
  clarifyingNotes: null,
  status: "success" as const,
};

describe("prepared question matching", () => {
  it.each([
    ["Tell me about yourself.", "introduction"],
    ["So, can you please tell me about yourself?", "introduction"],
    ["Walk me through your background", "introduction"],
    ["What are your greatest strengths?", "strengths"],
    ["What's your biggest weakness?", "weaknesses"],
    ["Why should we hire you?", "why-hire"],
    ["Where do you see yourself in 5 years?", "five-years"],
  ])("matches %s", (question, intent) =>
    expect(preparedIntent(question)).toBe(intent),
  );
  it.each([
    "Tell me about yourself and your Kafka project.",
    "Tell me about the time you led a team.",
    "What are your strengths in Java concurrency?",
    "Why should we hire you over the other candidate with Go experience?",
    "Explain a hash map.",
    "",
  ])("does not match %s", (question) =>
    expect(preparedIntent(question)).toBeUndefined(),
  );
});

describe("prepared answer store", () => {
  it("serves a fresh copy only for the revision and style it was built for", () => {
    const store = new PreparedAnswers();
    store.set("introduction", true, 3, base);
    const hit = store.get("so tell me about yourself", true, 3)!;
    expect(hit.answer).toBe(base.answer);
    expect(hit.question).toBe("so tell me about yourself");
    hit.answer = "mutated";
    expect(store.get("Tell me about yourself", true, 3)!.answer).toBe(
      base.answer,
    );
    expect(store.get("Tell me about yourself", false, 3)).toBeUndefined();
    expect(store.get("Tell me about yourself", true, 4)).toBeUndefined();
    store.clear();
    expect(store.get("Tell me about yourself", true, 3)).toBeUndefined();
  });
});

describe("controller uses prepared answers", () => {
  it("answers a prepared question without calling the model, and falls back after context changes", async () => {
    const c = new Controller(
      { get: () => undefined, set: vi.fn(), saveSession: vi.fn() } as unknown as LocalStore,
      () => "test-key",
      "encrypted",
      vi.fn(),
    );
    c.state.settings.codeExecutionEnabled = false;
    const generate = vi
      .spyOn(c.answers, "answer")
      .mockResolvedValue({ ...base, answer: "generated live" });
    const revision = c.knowledge.state.revision;
    (c as unknown as { preparedAnswers: PreparedAnswers }).preparedAnswers.set(
      "introduction",
      false,
      revision,
      base,
    );
    const served = await c.answer({ question: "Tell me about yourself." });
    expect(served?.answer).toBe("I am a backend engineer.");
    expect(generate).not.toHaveBeenCalled();
    // A regenerate instruction always bypasses the prepared answer.
    await c.answer({
      question: "Tell me about yourself.",
      instruction: "Make it shorter.",
    });
    expect(generate).toHaveBeenCalledOnce();
    // Any knowledge change invalidates it.
    c.knowledge.touch();
    generate.mockClear();
    vi.spyOn(c.reviewer, "check").mockRejectedValue(new Error("offline"));
    await c.answer({ question: "Tell me about yourself!" }).catch(() => {});
    expect(generate).toHaveBeenCalled();
  });
});
