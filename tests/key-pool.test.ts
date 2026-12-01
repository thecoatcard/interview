import { describe, expect, it, vi } from "vitest";
import { GeminiAnswerService } from "../src/services/gemini/answers";
import {
  KeyPool,
  RATE_LIMIT_COOLDOWN_MS,
  REJECTED_COOLDOWN_MS,
  classifyKeyFailure,
  configuredKeys,
  keySource,
  parseKeys,
  reportKeyFailure,
} from "../src/services/gemini/key-pool";

describe("reading GEMINI_API_KEYS", () => {
  it("accepts commas, spaces, newlines and quotes, and drops empties and duplicates", () => {
    expect(parseKeys('k1, "k2"\n k3;;k1  ,')).toEqual(["k1", "k2", "k3"]);
    expect(parseKeys("")).toEqual([]);
    expect(parseKeys(undefined)).toEqual([]);
  });
  it("uses GEMINI_API_KEYS, and the legacy single key only when it is unset", () => {
    expect(configuredKeys({ GEMINI_API_KEYS: "a,b", GEMINI_API_KEY: "old" })).toEqual(["a", "b"]);
    expect(configuredKeys({ GEMINI_API_KEY: "old" })).toEqual(["old"]);
    // Explicitly empty means "no keys", not "fall back to the old variable".
    expect(configuredKeys({ GEMINI_API_KEYS: "", GEMINI_API_KEY: "old" })).toEqual([]);
    expect(configuredKeys({})).toEqual([]);
  });
});

describe("key pool rotation and cooldown", () => {
  const make = (keys: string[]) => {
    let time = 1_000_000;
    const pool = new KeyPool(() => keys, () => time);
    return { pool, advance: (ms: number) => (time += ms) };
  };

  it("rotates round-robin so every key carries load", () => {
    const { pool } = make(["a", "b", "c"]);
    expect([1, 2, 3, 4, 5, 6].map(() => pool.next())).toEqual(["a", "b", "c", "a", "b", "c"]);
  });

  it("returns no key when none are configured", () => {
    expect(make([]).pool.next()).toBe("");
  });

  it("skips a rate-limited key until its cooldown ends", () => {
    const { pool, advance } = make(["a", "b", "c"]);
    pool.penalize("b", { status: 429, message: "RESOURCE_EXHAUSTED" });
    expect(pool.healthy).toBe(2);
    expect([1, 2, 3, 4].map(() => pool.next())).toEqual(["a", "c", "a", "c"]);
    advance(RATE_LIMIT_COOLDOWN_MS + 1);
    expect(pool.healthy).toBe(3);
    expect(new Set([1, 2, 3].map(() => pool.next()))).toEqual(new Set(["a", "b", "c"]));
  });

  it("benches a rejected key for much longer than a rate-limited one", () => {
    const { pool, advance } = make(["a", "b"]);
    pool.penalize("a", { status: 403, message: "PERMISSION_DENIED" });
    advance(RATE_LIMIT_COOLDOWN_MS + 1);
    expect(pool.healthy).toBe(1);
    advance(REJECTED_COOLDOWN_MS);
    expect(pool.healthy).toBe(2);
  });

  it("never runs dry: with every key cooling down it returns the one that recovers first", () => {
    const { pool, advance } = make(["a", "b"]);
    pool.penalize("a", { status: 429 });
    advance(5_000);
    pool.penalize("b", { status: 429 });
    expect(pool.healthy).toBe(0);
    expect(pool.next()).toBe("a");
    expect(pool.next()).toBe("a");
  });

  it("ignores failures that say nothing about the key", () => {
    const { pool } = make(["a", "b"]);
    for (const error of [
      { status: 500, message: "internal" },
      { status: 503, message: "high demand" },
      { status: 400, message: "schema invalid" },
      new Error("socket hang up"),
      undefined,
    ])
      pool.penalize("a", error);
    expect(pool.healthy).toBe(2);
  });

  it("picks up keys added later without losing cooldowns", () => {
    const keys = ["a"];
    const time = 0;
    const pool = new KeyPool(() => keys, () => time);
    pool.penalize("a", { status: 429 });
    keys.push("b");
    expect([pool.next(), pool.next()]).toEqual(["b", "b"]);
  });
});

describe("classifying failures", () => {
  it.each([
    [{ status: 429 }, "rate-limit"],
    [{ message: '{"error":{"status":"RESOURCE_EXHAUSTED"}}' }, "rate-limit"],
    [{ status: 401 }, "rejected"],
    [{ status: 403 }, "rejected"],
    [{ status: 400, message: "API key not valid. Please pass a valid API key." }, "rejected"],
    [{ message: "API_KEY_INVALID" }, "rejected"],
    [{ status: 404 }, undefined],
    [{ status: 500 }, undefined],
  ])("%j -> %s", (error, expected) => expect(classifyKeyFailure(error)).toBe(expected));
});

describe("key source", () => {
  it("is a plain function services can call, and reports failures back to the pool", () => {
    const pool = new KeyPool(() => ["a", "b"]);
    const source = keySource(pool);
    expect(source()).toBe("a");
    reportKeyFailure(source, "b", { status: 429 });
    expect([source(), source()]).toEqual(["a", "a"]);
  });
  it("is harmless for a provider without a pool", () => {
    expect(() => reportKeyFailure(() => "k", "k", { status: 429 })).not.toThrow();
  });
});

describe("answer service with several keys", () => {
  const reply = (text: string) =>
    ({
      candidates: [
        {
          finishReason: "STOP",
          content: {
            parts: [
              {
                text: JSON.stringify({
                  category: "technical",
                  answer: text,
                  keyPoints: [],
                  edgeCases: [],
                  code: null,
                  language: null,
                  timeComplexity: null,
                  spaceComplexity: null,
                  clarifyingNotes: null,
                }),
              },
            ],
          },
        },
      ],
    }) as never;
  const ask = (service: GeminiAnswerService) =>
    service.answer(
      "gemini-3.5-flash-lite",
      "Explain a queue.",
      "{}",
      "",
      new AbortController().signal,
      "thorough",
    );

  it("retries a rate-limited request on the next key at once and benches the first", async () => {
    const pool = new KeyPool(() => ["a", "b", "c"]);
    const used: string[] = [];
    const generate = vi.fn(async (key: string) => {
      used.push(key);
      if (key === "a")
        throw Object.assign(new Error("RESOURCE_EXHAUSTED"), { status: 429 });
      return reply("A queue is FIFO.");
    });
    const started = Date.now();
    const answer = await ask(new GeminiAnswerService(keySource(pool), generate));
    expect(answer.answer).toBe("A queue is FIFO.");
    expect(used).toHaveLength(2);
    expect(used[0]).toBe("a");
    expect(used[1]).not.toBe("a");
    expect(pool.healthy).toBe(2);
    // Switching keys needs no backoff wait (the normal first retry waits 500 ms).
    expect(Date.now() - started).toBeLessThan(400);
    // The benched key is skipped by later requests.
    await ask(new GeminiAnswerService(keySource(pool), generate));
    expect(used.slice(2)).not.toContain("a");
  });

  it("backs off when a second key fails too, instead of burning through every key", async () => {
    const pool = new KeyPool(() => ["a", "b", "c", "d"]);
    const used: string[] = [];
    const generate = vi.fn(async (key: string) => {
      used.push(key);
      if (used.length < 3)
        throw Object.assign(new Error("RESOURCE_EXHAUSTED"), { status: 429 });
      return reply("A queue is FIFO.");
    });
    const started = Date.now();
    const answer = await ask(new GeminiAnswerService(keySource(pool), generate));
    expect(answer.answer).toBe("A queue is FIFO.");
    expect(used).toHaveLength(3);
    // First switch is instant; the second one waits (1 s backoff), so the shared limit can clear.
    expect(Date.now() - started).toBeGreaterThanOrEqual(900);
  });

  it("benches a rejected key and still answers from the others", async () => {
    const pool = new KeyPool(() => ["bad", "good"]);
    const used: string[] = [];
    const generate = vi.fn(async (key: string) => {
      used.push(key);
      if (key === "bad")
        throw Object.assign(new Error("API key not valid"), { status: 400 });
      return reply("ok");
    });
    // The rejected key is benched, and the fallback attempt for this same request uses the good one.
    const answer = await ask(new GeminiAnswerService(keySource(pool), generate));
    expect(answer.answer).toBe("ok");
    expect(used).toEqual(["bad", "good"]);
    expect(pool.healthy).toBe(1);
    // Later requests never touch the bad key.
    await ask(new GeminiAnswerService(keySource(pool), generate));
    expect(used).toEqual(["bad", "good", "good"]);
  });
});
