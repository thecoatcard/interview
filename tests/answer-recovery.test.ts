import { describe, expect, it, vi } from "vitest";
import {
  GeminiAnswerService,
  type Generate,
} from "../src/services/gemini/answers";
import {
  AnswerFormatError,
  normalizeAnswer,
} from "../src/services/gemini/answer-normalizer";
import type { GenerateContentResponse } from "@google/genai";
const question = "Explain a hash map.";
const good = {
  answer: "A hash map stores key-value pairs.",
  category: "technical",
  keyPoints: ["Average O(1) lookup"],
  code: null,
  language: null,
  timeComplexity: null,
  spaceComplexity: null,
  edgeCases: [],
  clarifyingNotes: null,
};
const response = (text: string, finishReason = "STOP") =>
  ({
    text,
    candidates: [{ finishReason, content: { parts: [{ text }] } }],
  }) as GenerateContentResponse;
const request = (
  generate: Generate,
  signal = new AbortController().signal,
  recover = () => {},
) =>
  new GeminiAnswerService(() => "test-key", generate, recover).answer(
    "gemini-3.5-flash-lite",
    question,
    "{}",
    "",
    signal,
  );
describe("answer normalization", () => {
  it("fills absent optional metadata without fabricating answer content or relying on echoed question/status", () => {
    const parsed = normalizeAnswer(
      JSON.stringify({ answer: good.answer }),
      question,
    );
    expect(parsed).toMatchObject({
      question,
      answer: good.answer,
      category: "technical",
      keyPoints: [],
      edgeCases: [],
      code: null,
      status: "success",
    });
  });
  it("accepts JSON fences, null arrays and canonical category aliases", () => {
    const parsed = normalizeAnswer(
      "```json\n" +
        JSON.stringify({
          ...good,
          category: "system_design",
          keyPoints: null,
          edgeCases: null,
        }) +
        "\n```",
      question,
    );
    expect(parsed.category).toBe("system-design");
    expect(parsed.keyPoints).toEqual([]);
  });
  it("rejects missing substantive answers, explicit error status and wrongly typed code", () => {
    for (const bad of [
      { keyPoints: [] },
      { ...good, status: "error" },
      { ...good, code: 42 },
    ])
      expect(() => normalizeAnswer(JSON.stringify(bad), question)).toThrow(
        AnswerFormatError,
      );
  });
});
describe("bounded automatic SDK answer recovery", () => {
  it("accepts complete validated content with unspecified default metadata", async () => {
    const output = response(JSON.stringify(good), "FINISH_REASON_UNSPECIFIED");
    output.promptFeedback = {
      blockReason: "BLOCKED_REASON_UNSPECIFIED" as never,
    };
    const generate = vi.fn<Generate>().mockResolvedValue(output);
    expect((await request(generate)).answer).toBe(good.answer);
    expect(generate).toHaveBeenCalledTimes(1);
  });
  it("does not retry prompts explicitly blocked by the provider", async () => {
    const output = response("");
    output.promptFeedback = { blockReason: "SAFETY" as never };
    const generate = vi.fn<Generate>().mockResolvedValue(output);
    await expect(request(generate)).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
    });
    expect(generate).toHaveBeenCalledTimes(1);
  });
  it("repairs malformed JSON once using the same question/context, without exposing raw responses to errors", async () => {
    const generate = vi
      .fn<Generate>()
      .mockResolvedValueOnce(response("{bad-json"))
      .mockResolvedValueOnce(response(JSON.stringify(good)));
    const recover = vi.fn();
    expect((await request(generate, undefined, recover)).answer).toBe(
      good.answer,
    );
    expect(generate).toHaveBeenCalledTimes(2);
    expect(recover).toHaveBeenCalledWith("answer-format-recovery");
    const second = generate.mock.calls[1][1];
    expect(second.model).toBe("gemini-3.5-flash-lite");
    expect(JSON.stringify(second.contents)).toContain(question);
    expect(second.config?.maxOutputTokens).toBe(16384);
    expect(second.config?.httpOptions?.retryOptions?.attempts).toBe(1);
  });
  it("normalizes missing nullable metadata on the first request without an extra API call", async () => {
    const generate = vi
      .fn<Generate>()
      .mockResolvedValue(
        response(
          JSON.stringify({ answer: good.answer, category: "technical" }),
        ),
      );
    expect((await request(generate)).code).toBeNull();
    expect(generate).toHaveBeenCalledTimes(1);
  });
  it("repairs schema mismatches and raises a controlled error if the repair is also invalid", async () => {
    const generate = vi
      .fn<Generate>()
      .mockResolvedValue(response(JSON.stringify({ ...good, answer: 12 })));
    await expect(request(generate)).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
      message: expect.stringContaining("automatic recovery"),
    });
    expect(generate).toHaveBeenCalledTimes(4);
    expect(generate.mock.calls[2][1].model).toBe("gemini-3.1-flash-lite");
  });
  it("regenerates truncated responses with a larger budget even if the text happens to parse", async () => {
    const generate = vi
      .fn<Generate>()
      .mockResolvedValueOnce(response(JSON.stringify(good), "MAX_TOKENS"))
      .mockResolvedValueOnce(response(JSON.stringify(good)));
    await request(generate);
    expect(generate.mock.calls[0][1].config?.maxOutputTokens).toBe(3072);
    expect(generate.mock.calls[1][1].config?.maxOutputTokens).toBe(16384);
  });
  it("does not repeatedly retry output that still exceeds the response limit", async () => {
    const generate = vi
      .fn<Generate>()
      .mockResolvedValue(response('{"answer":"unfinished', "MAX_TOKENS"));
    await expect(request(generate)).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
      message: expect.stringContaining("shorter answer"),
    });
    expect(generate).toHaveBeenCalledTimes(4);
  });
  it("does not repair or invent an answer for a blocked response", async () => {
    const generate = vi
      .fn<Generate>()
      .mockResolvedValue(response("", "SAFETY"));
    await expect(request(generate)).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
    });
    expect(generate).toHaveBeenCalledTimes(1);
  });
  it("tries the fallback once on authentication failures and never echoes provider secrets", async () => {
    const generate = vi
      .fn<Generate>()
      .mockRejectedValue({ status: 403, message: "private-provider-body" });
    await expect(request(generate)).rejects.toMatchObject({
      code: "PERMISSION",
      message: expect.not.stringContaining("private-provider-body"),
    });
    expect(generate).toHaveBeenCalledTimes(2);
  });
  it("honors cancellation before issuing the repair", async () => {
    const abort = new AbortController();
    const generate = vi.fn<Generate>().mockResolvedValue(response("invalid"));
    await expect(
      request(generate, abort.signal, () => abort.abort()),
    ).rejects.toBeDefined();
    expect(generate).toHaveBeenCalledTimes(1);
  });
  it("limits combined format repairs and transient HTTP retries to four requests", async () => {
    vi.useFakeTimers();
    try {
      const generate = vi
        .fn<Generate>()
        .mockResolvedValueOnce(response("invalid"))
        .mockRejectedValueOnce({ status: 503 })
        .mockRejectedValueOnce({ status: 503 })
        .mockResolvedValueOnce(response(JSON.stringify(good)));
      const pending = request(generate);
      await vi.runAllTimersAsync();
      expect((await pending).answer).toBe(good.answer);
      expect(generate).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });
});
