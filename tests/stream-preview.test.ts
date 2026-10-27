import { describe, expect, it, vi } from "vitest";
import {
  completedJsonString,
  safeTechnicalPreview,
} from "../src/services/interview/latency";
import {
  GeminiAnswerService,
  type StreamGenerate,
} from "../src/services/gemini/answers";
import { Controller } from "../src/main/controller";
import type { LocalStore } from "../src/main/storage";
import type { GenerateContentResponse } from "@google/genai";
const text = "The function multiplies the input by two and returns the result.";
const first =
  JSON.stringify({ category: "coding", answer: text }).slice(0, -1) +
  ',"code":';
const last =
  '"function double(x) { return x * 2; }","language":"JavaScript","keyPoints":[],"edgeCases":[],"clarifyingNotes":null,"timeComplexity":"O(1)","spaceComplexity":"O(1)"}';
const chunk = (value: string, finishReason?: string) =>
  ({
    candidates: [{ content: { parts: [{ text: value }] }, finishReason }],
  }) as GenerateContentResponse;
describe("guarded technical streaming", () => {
  it("parses complete top-level fields without accepting escaped or nested lookalikes", () => {
    expect(
      completedJsonString(
        '{"nested":{"answer":"fake"},"answer":"actual"',
        "answer",
      ),
    ).toBe("actual");
    const prefix = JSON.stringify({
      other: 'a quoted "answer":"fake" string',
      answer: 'real "quoted" text',
    }).slice(0, -1);
    expect(completedJsonString(prefix, "answer")).toBe('real "quoted" text');
    expect(
      completedJsonString('{"answer":"incomplete\\', "answer"),
    ).toBeUndefined();
    expect(
      completedJsonString('[{"answer":"wrong root"}]', "answer"),
    ).toBeUndefined();
  });
  it("blocks personal history, candidate evidence and active constraints from early display", () => {
    expect(
      safeTechnicalPreview(
        "Explain a queue.",
        "{}",
        "I would use a queue for background work and retry delivery.",
      ),
    ).toBe(true);
    expect(
      safeTechnicalPreview(
        "Explain a queue.",
        "{}",
        "I recently led a queue migration with fifty engineers.",
      ),
    ).toBe(false);
    expect(
      safeTechnicalPreview("Tell me about your experience.", "{}", text),
    ).toBe(false);
    expect(
      safeTechnicalPreview(
        "Explain a queue.",
        JSON.stringify({ resumeEvidence: [{ source: "user:resume" }] }),
        text,
      ),
    ).toBe(false);
    expect(
      safeTechnicalPreview(
        "Explain a queue.",
        JSON.stringify({ interviewContext: [{ category: "constraint" }] }),
        text,
      ),
    ).toBe(false);
  });
  it("displays the completed technical field while code is still streaming, then validates the full answer", async () => {
    let release!: () => void;
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    const stream: StreamGenerate = async () =>
      (async function* () {
        yield chunk(first);
        await wait;
        yield chunk(last, "STOP");
      })();
    const service = new GeminiAnswerService(
      () => "test-key",
      undefined,
      () => {},
      stream,
    );
    const data = new Map<string, unknown>();
    const store = {
      get: (key: string) => data.get(key),
      set: (key: string, value: unknown) => data.set(key, value),
      remove: (key: string) => data.delete(key),
      saveSession: vi.fn(),
      history: () => [],
      deleteSession: vi.fn(),
    };
    const c = new Controller(
      store as unknown as LocalStore,
      () => "test-key",
      "encrypted",
      () => {},
    );
    c.state.settings.codeExecutionEnabled = false;
    vi.spyOn(c.answers, "answer").mockImplementation(
      service.answer.bind(service),
    );
    const task = c.answer({ question: "Implement double in JavaScript." });
    await vi.waitFor(() => expect(c.state.answerPreview).toBe(text));
    expect(c.state.answer).toBeNull();
    expect(c.state.answerBusy).toBe(true);
    release();
    expect((await task)?.code).toContain("return x * 2");
    expect(c.state.answerPreview).toBe("");
    c.stop();
  });
  it("clears a preview before automatic repair when the final JSON is malformed", async () => {
    let calls = 0;
    const stream: StreamGenerate = async () =>
      (async function* () {
        calls++;
        yield chunk(first);
        yield chunk(calls === 1 ? "bad-json" : last, "STOP");
      })();
    const preview = vi.fn();
    const service = new GeminiAnswerService(
      () => "test-key",
      undefined,
      () => {},
      stream,
    );
    const answer = await service.answer(
      "gemini-3.5-flash-lite",
      "Implement double.",
      "{}",
      "",
      new AbortController().signal,
      "fast",
      preview,
    );
    expect(answer.code).toContain("double");
    expect(calls).toBe(2);
    expect(preview.mock.calls.map((args) => args[0])).toContain("");
  });
});
