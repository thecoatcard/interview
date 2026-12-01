import { describe, expect, it, vi } from "vitest";
import {
  withLiveFallback,
  withTextFallback,
} from "../src/services/gemini/fallback";
import {
  LIVE_FALLBACK_MODEL,
  TEXT_FALLBACK_MODEL,
} from "../src/shared/model-fallback";
import type {
  LiveConnector,
  LiveConnection,
} from "../src/services/gemini/live-transport";
import { GeminiError } from "../src/services/gemini/errors";
const wire = (): LiveConnection => ({
  sendText: vi.fn(),
  sendAudio: vi.fn().mockResolvedValue(true),
  endAudio: vi.fn(),
  close: vi.fn(),
  sendToolResponse: vi.fn(),
});
describe("model fallback", () => {
  it("selects extended thinking with asynchronous tools and clears a different model's resumption token", async () => {
    const config = {
      tools: [
        {
          functionDeclarations: [
            {
              name: "show_code",
              description: "Code",
              parametersJsonSchema: {
                type: "object",
                properties: { code: { type: "string" } },
                required: ["code"],
              },
            },
          ],
        },
      ],
      sessionResumption: { handle: "primary-handle" },
    };
    const connect = vi
      .fn<LiveConnector>()
      .mockRejectedValueOnce(new Error("Primary unavailable"))
      .mockResolvedValueOnce(wire());
    const model = vi.fn();
    const result = await withLiveFallback(connect)(
      "gemini-3.8-live",
      "synthetic",
      config,
      { message: () => {}, closed: () => {}, model },
      new AbortController().signal,
    );
    expect(result.model).toBe(LIVE_FALLBACK_MODEL);
    expect(connect.mock.calls[1][2]).toMatchObject({
      thinkingConfig: { thinkingLevel: "MEDIUM" },
      sessionResumption: {},
      tools: [{ functionDeclarations: [{ behavior: "NON_BLOCKING" }] }],
    });
    expect(config.sessionResumption.handle).toBe("primary-handle");
    expect(connect.mock.calls[1][2].tools?.[0]).toMatchObject({
      functionDeclarations: [
        {
          parameters: {
            type: "OBJECT",
            properties: { code: { type: "STRING" } },
          },
        },
      ],
    });
    expect(model).toHaveBeenLastCalledWith(LIVE_FALLBACK_MODEL);
  });
  it("never falls back after user cancellation or loops when the fallback itself fails", async () => {
    const abort = new AbortController();
    const operation = vi.fn(async () => {
      abort.abort();
      throw new Error("Cancelled");
    });
    await expect(
      withTextFallback("primary", abort.signal, operation),
    ).rejects.toBeDefined();
    expect(operation).toHaveBeenCalledOnce();
    const fail = vi
      .fn<LiveConnector>()
      .mockRejectedValue(new Error("Unavailable"));
    await expect(
      withLiveFallback(fail)(
        "primary",
        "synthetic",
        {},
        { message: () => {}, closed: () => {} },
        new AbortController().signal,
      ),
    ).rejects.toThrow("Unavailable");
    expect(fail).toHaveBeenCalledTimes(2);
  });
  it("uses a REST model for text recovery and preserves explicit provider blocks", async () => {
    const op = vi.fn(async (model: string) => {
      if (model === "primary") throw new Error("Transport failed");
      return "Recovered";
    });
    const notice = vi.fn();
    expect(
      await withTextFallback(
        "primary",
        new AbortController().signal,
        op,
        notice,
      ),
    ).toBe("Recovered");
    expect(op.mock.calls[1][0]).toBe(TEXT_FALLBACK_MODEL);
    expect(notice).toHaveBeenCalledWith("primary", TEXT_FALLBACK_MODEL);
    const blocked = vi
      .fn()
      .mockRejectedValue(
        new GeminiError("INVALID_RESPONSE", "Provider blocked", false, false),
      );
    await expect(
      withTextFallback("primary", new AbortController().signal, blocked),
    ).rejects.toThrow("Provider blocked");
    expect(blocked).toHaveBeenCalledOnce();
  });
});

describe("hedged text fallback", () => {
  const wait = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, ms);
      signal.addEventListener("abort", () => {
        clearTimeout(t);
        reject(signal.reason);
      });
    });
  it("lets the fallback win when the primary is slow, and aborts the primary", async () => {
    let primarySignal!: AbortSignal;
    const op = vi.fn(async (model: string, scoped: AbortSignal, a) => {
      if (model === "primary") {
        primarySignal = scoped;
        await wait(5000, scoped);
        return "slow";
      }
      await wait(20, scoped);
      expect(a.claim()).toBe(true);
      return "fast";
    });
    const notice = vi.fn();
    await expect(
      withTextFallback("primary", new AbortController().signal, op, notice, 30),
    ).resolves.toBe("fast");
    expect(primarySignal.aborted).toBe(true);
    expect(notice).toHaveBeenCalledWith("primary", TEXT_FALLBACK_MODEL);
  });
  it("does not start the fallback when the primary answers within the hedge delay", async () => {
    const op = vi.fn(async () => "primary-answer");
    await expect(
      withTextFallback("primary", new AbortController().signal, op, () => {}, 200),
    ).resolves.toBe("primary-answer");
    expect(op).toHaveBeenCalledOnce();
  });
  it("does not announce a fallback when the primary wins the race", async () => {
    const op = vi.fn(async (model: string, scoped: AbortSignal) => {
      if (model === "primary") {
        await wait(60, scoped);
        return "primary-answer";
      }
      await wait(5000, scoped);
      return "late";
    });
    const notice = vi.fn();
    await expect(
      withTextFallback("primary", new AbortController().signal, op, notice, 20),
    ).resolves.toBe("primary-answer");
    expect(op).toHaveBeenCalledTimes(2);
    expect(notice).not.toHaveBeenCalled();
  });
  it("keeps the primary when it already owns visible output", async () => {
    const op = vi.fn(async (model: string, scoped: AbortSignal, a) => {
      expect(model).toBe("primary");
      expect(a.claim()).toBe(true);
      await wait(80, scoped);
      return "streamed";
    });
    await expect(
      withTextFallback("primary", new AbortController().signal, op, () => {}, 20),
    ).resolves.toBe("streamed");
    expect(op).toHaveBeenCalledOnce();
  });
  it("survives a primary failure while racing and surfaces the hedge result", async () => {
    const op = vi.fn(async (model: string, scoped: AbortSignal) => {
      if (model === "primary") {
        await wait(60, scoped);
        throw new Error("primary down");
      }
      await wait(120, scoped);
      return "hedge-ok";
    });
    await expect(
      withTextFallback("primary", new AbortController().signal, op, () => {}, 20),
    ).resolves.toBe("hedge-ok");
  });
  it("blocks the loser from claiming output", async () => {
    const claims: boolean[] = [];
    const op = vi.fn(async (model: string, scoped: AbortSignal, a) => {
      await wait(model === "primary" ? 80 : 10, scoped).catch(() => {});
      claims.push(a.claim());
      return model;
    });
    await withTextFallback("primary", new AbortController().signal, op, () => {}, 20);
    expect(claims[0]).toBe(true);
  });
});
