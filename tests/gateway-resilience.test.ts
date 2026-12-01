import { describe, expect, it, vi } from "vitest";
import {
  GatewayClient,
  GatewayError,
  parseRetryAfter,
  toGeminiError,
} from "../src/services/gateway/gateway-client";
import { Controller } from "../src/main/controller";
import type { LocalStore } from "../src/main/storage";

const json = (
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
const ok = () => json({ request_id: "r1", model_used: "text_fast", text: "hi" });
const asFetch = (fn: unknown) => fn as typeof fetch;

function client(fetchImpl: typeof fetch) {
  return new GatewayClient({
    gatewayUrl: "https://gateway.test",
    accessToken: "tok",
    installationId: "inst",
    fetch: fetchImpl,
    retryDelaysMs: [0, 0, 0],
  });
}
const request = {
  operation: "interview_answer",
  input: { text: "Q" },
};

describe("cold start retry", () => {
  it("retries 503, a network error and 502 with the same Idempotency-Key", async () => {
    const keys: string[] = [];
    let call = 0;
    const f = vi.fn(async (_url: unknown, init?: RequestInit) => {
      keys.push((init?.headers as Record<string, string>)["Idempotency-Key"]);
      call++;
      if (call === 1) return json({ error: "waking" }, 503);
      if (call === 2) throw new TypeError("fetch failed");
      if (call === 3) return json({}, 502);
      return ok();
    });
    const retries = vi.fn();
    const c = client(asFetch(f));
    c.onRetry = retries;
    const result = await c.generate(request);
    expect(result.text).toBe("hi");
    expect(f).toHaveBeenCalledTimes(4);
    expect(new Set(keys).size).toBe(1);
    expect(retries).toHaveBeenCalledTimes(3);
  });

  it("gives up after 3 retries with a retryable GATEWAY_UNAVAILABLE error", async () => {
    const f = vi.fn(async () => json({}, 503));
    const error = await client(asFetch(f)).generate(request).catch((e) => e);
    expect(f).toHaveBeenCalledTimes(4);
    expect(error).toBeInstanceOf(GatewayError);
    expect(error.code).toBe("GATEWAY_UNAVAILABLE");
    expect(error.retryable).toBe(true);
    expect(toGeminiError(error).message).toMatch(/waking up/i);
  });

  it("does not retry 4xx or an unknown outcome", async () => {
    const f400 = vi.fn(async () => json({ code: "INVALID_REQUEST" }, 400));
    await expect(client(asFetch(f400)).generate(request)).rejects.toMatchObject({
      status: 400,
    });
    expect(f400).toHaveBeenCalledTimes(1);
    const f504 = vi.fn(async () => json({ code: "OUTCOME_UNKNOWN" }, 504));
    await expect(client(asFetch(f504)).generate(request)).rejects.toMatchObject({
      outcomeUnknown: true,
    });
    expect(f504).toHaveBeenCalledTimes(1);
  });

  it("retries a stream request before the body starts", async () => {
    let call = 0;
    const f = vi.fn(async () => {
      if (++call === 1) return json({}, 503);
      return new Response(
        'event: delta\ndata: {"text":"ok"}\n\nevent: completed\ndata: {}\n\n',
        { headers: { "Content-Type": "text/event-stream" } },
      );
    });
    const result = await client(asFetch(f)).stream({
      ...request,
      operation: "interview_chat",
    });
    expect(result.text).toBe("ok");
    expect(call).toBe(2);
  });
});

describe("rate limit wait", () => {
  it("parses Retry-After seconds and shows the wait", async () => {
    expect(parseRetryAfter("12")).toBe(12000);
    expect(parseRetryAfter(null)).toBeUndefined();
    const f = vi.fn(async () =>
      json({ code: "RATE_LIMITED" }, 429, { "Retry-After": "30" }),
    );
    const error = await client(asFetch(f)).generate(request).catch((e) => e);
    expect(f).toHaveBeenCalledTimes(1);
    expect(error.retryAfterMs).toBe(30000);
    expect(toGeminiError(error).message).toContain("30 seconds");
  });
});

describe("warm-up and concurrency", () => {
  it("warmUp sends an unauthenticated GET /health and ignores failures", async () => {
    const f = vi.fn(async () => json({ ok: true }));
    const c = client(asFetch(f));
    expect(c.isWarm()).toBe(false);
    await expect(c.warmUp()).resolves.toBe(true);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://gateway.test/health");
    expect(init.method).toBe("GET");
    expect(init.headers).toBeUndefined();
    expect(c.isWarm()).toBe(true);
    const bad = client(
      asFetch(async () => {
        throw new TypeError("offline");
      }),
    );
    await expect(bad.warmUp()).resolves.toBe(false);
    expect(bad.isWarm()).toBe(false);
  });

  it("runs at most 2 generate calls at once", async () => {
    let active = 0;
    let peak = 0;
    const f = vi.fn(async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 10));
      active--;
      return ok();
    });
    const c = client(asFetch(f));
    await Promise.all([1, 2, 3, 4, 5].map(() => c.generate(request)));
    expect(f).toHaveBeenCalledTimes(5);
    expect(peak).toBe(2);
  });

  it("a queued call can be aborted before it starts", async () => {
    const f = vi.fn(() => new Promise<Response>(() => {}));
    const c = client(asFetch(f));
    void c.generate(request).catch(() => {});
    void c.generate(request).catch(() => {});
    const abort = new AbortController();
    const queued = c.generate(request, { signal: abort.signal });
    abort.abort(new Error("stop"));
    await expect(queued).rejects.toThrow("stop");
    expect(f).toHaveBeenCalledTimes(2);
  });
});

const base = {
  question: "Explain a hash map.",
  category: "technical" as const,
  answer: "A hash map stores keys.",
  keyPoints: [],
  code: null,
  language: null,
  timeComplexity: null,
  spaceComplexity: null,
  edgeCases: [],
  clarifyingNotes: null,
  status: "success" as const,
};
const safeReview = {
  safe: true,
  personal: false,
  evidenceIds: [],
  warnings: [],
  clarification: null,
};
const store = () =>
  ({
    get: () => undefined,
    set: vi.fn(),
    saveSession: vi.fn(),
  }) as unknown as LocalStore;

describe("controller answer latency and prepared answers", () => {
  it("shows the answer before the review finishes", async () => {
    const c = new Controller(store(), () => "k", "encrypted", vi.fn());
    c.state.settings.codeExecutionEnabled = false;
    vi.spyOn(c.answers, "answer").mockResolvedValue(base);
    let finishReview: (() => void) | undefined;
    vi.spyOn(c.reviewer, "check").mockImplementation(
      () =>
        new Promise((resolve) => {
          finishReview = () => resolve(safeReview);
        }),
    );
    const done = c.answer({ question: "Explain a hash map." });
    await vi.waitFor(() => expect(c.state.answer?.answer).toBe(base.answer));
    expect(c.state.answerBusy).toBe(true);
    expect(
      c.state.diagnostics.some((d) => d.event === "answer-first-display"),
    ).toBe(true);
    await vi.waitFor(() => expect(finishReview).toBeTypeOf("function"));
    finishReview!();
    await done;
    expect(c.state.answerBusy).toBe(false);
    expect(c.state.answer?.answer).toBe(base.answer);
  });

  it("takes the early answer back when the review fails", async () => {
    const c = new Controller(store(), () => "k", "encrypted", vi.fn());
    c.state.settings.codeExecutionEnabled = false;
    vi.spyOn(c.answers, "answer").mockResolvedValue(base);
    vi.spyOn(c.reviewer, "check").mockRejectedValue(new Error("offline"));
    await c.answer({ question: "Explain a hash map." });
    expect(c.state.answer).toBeNull();
    expect(c.state.error).toBeTruthy();
  });

  it("prepares answers only when enabled and after warm-up, for the top 3 intents", async () => {
    const gateway = client(asFetch(async () => json({ ok: true })));
    const c = new Controller(
      store(),
      () => "",
      "none",
      vi.fn(),
      fetch,
      undefined,
      undefined,
      gateway,
    );
    c.state.profile = { ...c.state.profile, summary: "Backend engineer" };
    const answer = vi.spyOn(c.answers, "answer").mockResolvedValue(base);
    vi.spyOn(c.reviewer, "check").mockResolvedValue(safeReview);
    await c.prepareAnswers();
    expect(answer).not.toHaveBeenCalled();
    c.state.settings.prepareAnswers = true;
    await c.prepareAnswers();
    expect(answer).not.toHaveBeenCalled();
    await gateway.warmUp();
    await c.prepareAnswers();
    expect(answer).toHaveBeenCalledTimes(3);
  });
});
