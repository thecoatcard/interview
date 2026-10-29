import { describe, expect, it, vi } from "vitest";
import { GeminiTextService, readSSE } from "../src/services/gemini/rest";
const stream = (text: string) =>
  new Response(
    "data: " +
      JSON.stringify({
        candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP" }],
      }) +
      "\n\n",
  );
const chat = (
  service: GeminiTextService,
  signal = new AbortController().signal,
) =>
  service.chat(
    "gemini-3.5-flash-lite",
    [{ role: "user", text: "Hello" }],
    "",
    signal,
    () => {},
  );
describe("REST is used for streamed manual chat (mocked HTTP)", () => {
  it("discards a failed partial response before publishing the fallback text", async () => {
    const encoder = new TextEncoder();
    const broken = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"candidates":[{"content":{"parts":[{"text":"Abandoned partial"}]}}]}\n\n',
          ),
        );
      },
      pull(controller) {
        controller.error(new Error("Connection dropped"));
      },
    });
    const http = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(broken))
      .mockResolvedValueOnce(stream("Complete fallback"));
    const delta = vi.fn();
    const service = new GeminiTextService(() => "synthetic", http);
    expect(
      await service.chat(
        "gemini-3.5-flash-lite",
        [{ role: "user", text: "Hello" }],
        "",
        new AbortController().signal,
        delta,
      ),
    ).toBe("Complete fallback");
    expect(delta).toHaveBeenCalledExactlyOnceWith("Complete fallback");
    expect(service.activeModel).toBe("gemini-3.1-flash-lite");
  });
  it("requests structured JSON through REST for internal review tasks", async () => {
    const http = vi
      .fn<typeof fetch>()
      .mockResolvedValue(stream('{"safe":true}'));
    const service = new GeminiTextService(() => "synthetic", http);
    await service.chat(
      "gemini-3.5-flash-lite",
      [{ role: "user", text: "Review the solution" }],
      "Return JSON",
      new AbortController().signal,
      () => {},
      {
        responseJsonSchema: {
          type: "object",
          properties: { safe: { type: "boolean" } },
          required: ["safe"],
        },
      },
    );
    const body = JSON.parse(http.mock.calls[0][1]!.body as string);
    expect(body.generationConfig.responseMimeType).toBe("application/json");
    expect(body.generationConfig.responseJsonSchema.required).toEqual(["safe"]);
  });
  it("uses the official streaming endpoint and keeps authentication out of the URL", async () => {
    const http = vi.fn<typeof fetch>().mockResolvedValue(stream("Hello"));
    expect(await chat(new GeminiTextService(() => "test-secret", http))).toBe(
      "Hello",
    );
    const [url, init] = http.mock.calls[0];
    expect(url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:streamGenerateContent?alt=sse",
    );
    expect(url).not.toContain("test-secret");
    expect(init?.headers).toMatchObject({ "x-goog-api-key": "test-secret" });
  });
  it("rejects a missing key without making a network call", async () => {
    const http = vi.fn<typeof fetch>();
    await expect(
      chat(new GeminiTextService(() => "", http)),
    ).rejects.toMatchObject({ code: "MISSING_KEY" });
    expect(http).not.toHaveBeenCalled();
  });
  it("tries the REST-compatible fallback once on authentication or unavailable models", async () => {
    for (const status of [400, 401, 403, 404]) {
      const http = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response("secret body", { status }));
      await expect(
        chat(new GeminiTextService(() => "key", http)),
      ).rejects.toBeDefined();
      expect(http).toHaveBeenCalledTimes(2);
      expect(http.mock.calls[1][0]).toContain("gemini-3.1-flash-lite:");
    }
  });
  it("retries transient HTTP failures with bounded backoff", async () => {
    vi.useFakeTimers();
    try {
      const http = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(new Response("", { status: 503 }))
        .mockResolvedValueOnce(stream("OK"));
      const task = chat(new GeminiTextService(() => "key", http));
      await vi.runAllTimersAsync();
      expect(await task).toBe("OK");
      expect(http).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
  it("handles SSE events split across UTF-8 byte and CRLF boundaries", async () => {
    const wire =
      'data: {"candidates":[{"content":{"parts":[{"text":"hé"}]}}]}\r\n\r\ndata: {"candidates":[{"content":{"parts":[{"text":"llo"}]},"finishReason":"STOP"}]}\n\n';
    const bytes = new TextEncoder().encode(wire);
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < bytes.length; i += 7)
          c.enqueue(bytes.slice(i, i + 7));
        c.close();
      },
    });
    const http = vi.fn<typeof fetch>().mockResolvedValue(new Response(body));
    expect(await chat(new GeminiTextService(() => "key", http))).toBe("héllo");
  });
  it("never interprets audio data as chat text", async () => {
    const http = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(
          'data: {"candidates":[{"content":{"parts":[{"inlineData":{"data":"AUDIO"}}]}}]}\n\n',
        ),
      );
    await expect(
      chat(new GeminiTextService(() => "key", http)),
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });
  it("cancels before dispatch", async () => {
    const http = vi.fn<typeof fetch>();
    const abort = new AbortController();
    abort.abort();
    await expect(
      chat(new GeminiTextService(() => "key", http), abort.signal),
    ).rejects.toBeDefined();
    expect(http).not.toHaveBeenCalled();
  });
  it("rejects malformed streaming events", async () => {
    const body = new Response("data: invalid-json\n\n").body!;
    await expect(
      (async () => {
        for await (const _ of readSSE(body, new AbortController().signal)) {
          /*consume*/
        }
      })(),
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });
});
