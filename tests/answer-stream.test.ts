import { expect, it, vi } from "vitest";
import { GeminiAnswerService } from "../src/services/gemini/answers";
import { GatewayError, type GatewayClient } from "../src/services/gateway/gateway-client";

const json = JSON.stringify({
  category: "technical",
  answer: "Fallback answer.",
  keyPoints: [],
  code: null,
  language: null,
  codeExplanation: "",
  edgeCases: [],
  timeComplexity: null,
  spaceComplexity: null,
  clarifyingNotes: null,
  responseRole: "technical",
});
const service = (gateway: Partial<GatewayClient>, recovery = vi.fn()) =>
  new GeminiAnswerService(() => "", undefined, recovery, undefined, () => {}, gateway as GatewayClient);
const ask = (s: GeminiAnswerService, signal = new AbortController().signal, preview = vi.fn()) =>
  s.answer("m", "What is a mutex?", "{}", "", signal, "fast", preview);

it("streams the answer through interview_chat and previews words as they arrive", async () => {
  const stream = vi.fn(async (_req, opts) => {
    opts.onDelta("A mutex ");
    opts.onDelta("locks a resource.");
    return { request_id: "r", model_used: "m", text: "A mutex locks a resource.", usage: null };
  });
  const preview = vi.fn();
  const answer = await ask(service({ stream } as never), undefined, preview);
  expect(stream.mock.calls[0][0].operation).toBe("interview_chat");
  expect(preview).toHaveBeenCalledWith("A mutex ");
  expect(answer.answer).toBe("A mutex locks a resource.");
});

it("falls back to the structured request when the stream fails", async () => {
  const stream = vi.fn().mockRejectedValue(new GatewayError("GATEWAY_UNAVAILABLE", "busy"));
  const generate = vi.fn().mockResolvedValue({ request_id: "r", model_used: "m", text: json, usage: null });
  const recovery = vi.fn();
  const answer = await ask(service({ stream, generate } as never, recovery));
  expect(generate).toHaveBeenCalledTimes(1);
  expect(recovery).toHaveBeenCalledWith("answer-stream-fallback");
  expect(answer.answer).toBe("Fallback answer.");
});

it("does not fall back when the user cancelled", async () => {
  const controller = new AbortController();
  const stream = vi.fn(async () => {
    controller.abort();
    throw new GatewayError("OUTCOME_UNKNOWN", "cancelled");
  });
  const generate = vi.fn();
  await expect(ask(service({ stream, generate } as never), controller.signal)).rejects.toBeTruthy();
  expect(generate).not.toHaveBeenCalled();
});

it("races a second request when the first shows nothing, and the first word wins", async () => {
  vi.useFakeTimers();
  try {
    let call = 0;
    const aborted: boolean[] = [];
    const stream = vi.fn((_req, opts) => {
      const mine = call++;
      if (mine === 0)
        // The busy first request never produces a word and ends only when cancelled.
        return new Promise((_resolve, reject) => {
          opts.signal.addEventListener("abort", () => {
            aborted.push(true);
            reject(new GatewayError("OUTCOME_UNKNOWN", "cancelled"));
          });
        });
      opts.onDelta("Fast answer.");
      return Promise.resolve({ request_id: "r", model_used: "m", text: "Fast answer.", usage: null });
    });
    const recovery = vi.fn();
    const pending = ask(service({ stream } as never, recovery));
    await vi.advanceTimersByTimeAsync(2100);
    const answer = await pending;
    expect(answer.answer).toBe("Fast answer.");
    expect(stream).toHaveBeenCalledTimes(2);
    expect(aborted).toEqual([true]);
    expect(recovery).toHaveBeenCalledWith("answer-stream-hedge");
  } finally {
    vi.useRealTimers();
  }
});

it("does not start a second request when the first answers quickly", async () => {
  const stream = vi.fn(async (_req, opts) => {
    opts.onDelta("Quick.");
    return { request_id: "r", model_used: "m", text: "Quick.", usage: null };
  });
  await ask(service({ stream } as never));
  expect(stream).toHaveBeenCalledTimes(1);
});
