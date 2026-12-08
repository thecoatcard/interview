import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  GatewayClient,
  GatewayError,
  type GatewayWebSocketConstructor,
  type GatewayWebSocketLike,
} from "../src/services/gateway/gateway-client";
import {
  buildGatewayWsUrl,
  createGatewayLiveConnector,
} from "../src/services/gateway/gateway-live-transport";
import { GeminiTextService } from "../src/services/gemini/rest";
import { GeminiAnswerService } from "../src/services/gemini/answers";
import { AgentModel } from "../src/services/agent/model";
import {
  GeminiLiveService,
  type LiveEvents,
} from "../src/services/gemini/live-session";
import { profileSchema } from "../src/shared/contracts";

function sseResponse(events: Array<{ event: string; data: unknown }>): Response {
  const encoder = new TextEncoder();
  const payload = events
    .map((e) => `event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`)
    .join("");
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(payload));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

class MockGatewayWebSocket implements GatewayWebSocketLike {
  static instances: MockGatewayWebSocket[] = [];
  readyState = 0; // CONNECTING
  binaryType?: string;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null = null;
  sent: Array<string | Uint8Array | ArrayBuffer> = [];
  closedWith?: { code?: number; reason?: string };

  constructor(
    readonly url: string,
    readonly protocols?: string | string[],
  ) {
    MockGatewayWebSocket.instances.push(this);
  }

  send(data: string | Uint8Array | ArrayBuffer) {
    this.sent.push(data);
  }

  close(code?: number, reason?: string) {
    this.readyState = 3; // CLOSED
    this.closedWith = { code, reason };
  }

  triggerOpen() {
    this.readyState = 1; // OPEN
    this.onopen?.({});
  }

  triggerJson(frame: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }

  triggerBinary(bytes: Uint8Array) {
    this.onmessage?.({ data: bytes });
  }

  triggerClose(code = 1000, reason = "") {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }
}

describe("AiMagicBackend Gateway HTTP client & service integration", () => {
  it.each(["generate replay", "stream replay", "truncated stream"])("resolves %s through one installation-scoped status lookup", async (scenario) => {
    const id = "20436646-cb7c-41c8-bd74-38e1cb964d65";
    const calls: string[] = [];
    const gateway = new GatewayClient({
      gatewayUrl: "https://gateway.aimagic.test", accessToken: "test-token", installationId: "test",
      fetch: async (input, init) => {
        const path = new URL(String(input)).pathname;
        expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer test-token");
        calls.push(path);
        if (path.endsWith(id)) return jsonResponse({ request_id: id, state: "SUCCEEDED" });
        if (scenario === "truncated stream") return sseResponse([{ event: "started", data: { request_id: id } }, { event: "delta", data: { text: "partial" } }]);
        return jsonResponse({ request_id: id, state: "DISPATCHED" }, 202);
      },
    });
    const method = scenario.startsWith("generate") ? "generate" : "stream";
    await expect(gateway[method]({ operation: "interview_chat", input: { text: "test" } })).rejects.toMatchObject({
      code: "OUTCOME_UNKNOWN", retryable: false, requestId: id, message: expect.stringContaining("Gateway completed the request"),
    });
    expect(calls).toEqual([`/v1/ai/${method}`, `/v1/ai/requests/${id}`]);
  });

  it("streams interview_chat over POST /v1/ai/stream with Bearer auth, Idempotency-Key, and supports abort", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const mockFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input);
      calls.push({ url, init });
      return sseResponse([
        {
          event: "started",
          data: { event_id: "e1", request_id: "req-chat-1" },
        },
        {
          event: "delta",
          data: { event_id: "e2", request_id: "req-chat-1", text: "Hello " },
        },
        {
          event: "delta",
          data: { event_id: "e3", request_id: "req-chat-1", text: "world!" },
        },
        {
          event: "completed",
          data: {
            event_id: "e4",
            request_id: "req-chat-1",
            model_used: "text_fast",
            usage: { input_tokens: 10, output_tokens: 4 },
          },
        },
      ]);
    });

    const gateway = new GatewayClient({
      gatewayUrl: "https://gateway.aimagic.test/",
      accessToken: "tok_access_123",
      installationId: "inst_abc",
      fetch: mockFetch,
    });
    // Empty raw provider key proves gateway mode never requires or sends a Gemini API key.
    const textService = new GeminiTextService(
      () => "",
      mockFetch,
      () => {},
      gateway,
    );

    const deltas: string[] = [];
    const reply = await textService.chat(
      "gemini-3.5-flash-lite",
      [
        { role: "user", text: "Earlier question" },
        { role: "model", text: "Earlier answer" },
        {
          role: "user",
          text: "Explain queues",
          image: { mimeType: "image/png", data: "iVBORw0=" },
        },
      ],
      "Be concise.",
      new AbortController().signal,
      (chunk) => deltas.push(chunk),
    );

    expect(reply).toBe("Hello world!");
    expect(deltas).toEqual(["Hello ", "world!"]);
    expect(textService.activeModel).toBe("text_fast");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://gateway.aimagic.test/v1/ai/stream");
    expect(calls[0].url).not.toContain("generativelanguage.googleapis.com");
    expect(calls[0].url).not.toContain("tok_access_123");

    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer tok_access_123");
    expect(headers.Accept).toBe("text/event-stream");
    expect(headers["Idempotency-Key"]).toBeTruthy();
    expect(headers["x-goog-api-key"]).toBeUndefined();

    const body = JSON.parse(String(calls[0].init?.body));
    expect(body).toEqual({
      operation: "interview_chat",
      model: "text_fast",
      input: {
        text: "Explain queues",
        systemInstruction: "Be concise.",
        history: [
          { role: "user", text: "Earlier question" },
          { role: "model", text: "Earlier answer" },
        ],
        images: [{ mimeType: "image/png", data: "iVBORw0=" }],
      },
      tools: [],
    });

    // Abort mid-stream
    const abortController = new AbortController();
    const slowFetch: typeof fetch = vi.fn(async (_input, init) => {
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode(
              `event: delta\ndata: ${JSON.stringify({ event_id: "1", text: "partial" })}\n\n`,
            ),
          );
          init?.signal?.addEventListener("abort", () => {
            controller.error(new DOMException("Aborted", "AbortError"));
          });
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    });

    const abortGateway = new GatewayClient({
      gatewayUrl: "https://gateway.aimagic.test",
      accessToken: "tok_access_123",
      installationId: "inst_abc",
      fetch: slowFetch,
    });

    await expect(
      abortGateway.stream(
        {
          operation: "interview_chat",
          model: "text_fast",
          input: { text: "Stop me" },
          tools: [],
        },
        {
          signal: abortController.signal,
          onDelta: () => abortController.abort(new DOMException("Aborted", "AbortError")),
        },
      ),
    ).rejects.toBeDefined();
  });

  it("routes interview_answer through POST /v1/ai/generate with responseFormat json and never auto-replays OUTCOME_UNKNOWN", async () => {
    const structuredAnswer = {
      question: "What is a hash table?",
      category: "technical",
      responseRole: "technical",
      answer: "A hash table maps keys to values in O(1) average time.",
      keyPoints: ["O(1) average lookup"],
      code: null,
      codeExplanation: "",
      language: null,
      timeComplexity: "O(1) average",
      spaceComplexity: "O(n)",
      edgeCases: ["Hash collisions"],
      clarifyingNotes: null,
      status: "success",
    };

    const requests: Array<{ url: string; body: Record<string, unknown>; headers: Record<string, string> }> = [];
    const mockFetch: typeof fetch = vi.fn(async (input, init) => {
      requests.push({
        url: String(input),
        body: JSON.parse(String(init?.body)),
        headers: init?.headers as Record<string, string>,
      });
      return jsonResponse({
        request_id: "req-ans-1",
        model_used: "text_fast",
        text: JSON.stringify(structuredAnswer),
        usage: { input_tokens: 50, output_tokens: 80 },
      });
    });

    const gateway = new GatewayClient({
      gatewayUrl: "https://gateway.aimagic.test",
      accessToken: "tok_ans",
      installationId: "inst_1",
      fetch: mockFetch,
    });
    const answers = new GeminiAnswerService(
      () => "",
      undefined,
      () => {},
      undefined,
      () => {},
      gateway,
    );

    const result = await answers.answer(
      "gemini-3.5-flash-lite",
      "What is a hash table?",
      "{}",
      "",
      new AbortController().signal,
    );

    expect(result.answer).toBe(
      "A hash table maps keys to values in O(1) average time.",
    );
    expect(result.category).toBe("technical");
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe("https://gateway.aimagic.test/v1/ai/generate");
    expect(requests[0].headers.Authorization).toBe("Bearer tok_ans");
    expect(requests[0].headers["Idempotency-Key"]).toBeTruthy();
    expect(requests[0].body).toMatchObject({
      operation: "interview_answer",
      model: "text_fast",
      tools: [],
      input: {
        responseFormat: "json",
      },
    });

    // OUTCOME_UNKNOWN must never be auto-replayed
    const unknownFetch: typeof fetch = vi.fn(async () =>
      jsonResponse(
        {
          code: "OUTCOME_UNKNOWN",
          error: "Upstream outcome unknown",
          request_id: "req-unk",
        },
        504,
      ),
    );
    const unknownGateway = new GatewayClient({
      gatewayUrl: "https://gateway.aimagic.test",
      accessToken: "tok_ans",
      installationId: "inst_1",
      fetch: unknownFetch,
    });
    await expect(
      unknownGateway.generate({
        operation: "interview_answer",
        model: "text_fast",
        input: { text: "Q", responseFormat: "json" },
        tools: [],
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof GatewayError &&
        err.code === "OUTCOME_UNKNOWN" &&
        err.outcomeUnknown === true &&
        err.retryable === false,
    );
    expect(unknownFetch).toHaveBeenCalledTimes(1);
  });

  it("routes interview_agent JSON and google_search through POST /v1/ai/generate without touching Google directly", async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mockFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body));
      requests.push({ url, body });

      if (Array.isArray(body.tools) && body.tools.includes("google_search")) {
        return jsonResponse({
          request_id: "req-search-1",
          model_used: "text_fast",
          text: "React 19 introduces Actions and useOptimistic.",
          grounding_chunks: [
            { title: "React Docs", uri: "https://react.dev/blog/2024/12/05/react-19" },
          ],
        });
      }
      return jsonResponse({
        request_id: "req-json-1",
        model_used: "text_fast",
        text: JSON.stringify({ recommendation: "Use Redis" }),
      });
    });

    const gateway = new GatewayClient({
      gatewayUrl: "https://gateway.aimagic.test",
      accessToken: "tok_agent",
      installationId: "inst_1",
      fetch: mockFetch,
    });
    const agent = new AgentModel(() => "", undefined, () => {}, gateway);

    const parsed = await agent.json(
      "gemini-3.5-flash-lite",
      "Evaluate caching.",
      { topic: "cache" },
      z.object({ recommendation: z.string() }),
      new AbortController().signal,
    );
    expect(parsed).toEqual({ recommendation: "Use Redis" });

    const searchRes = await agent.search(
      "gemini-3.5-flash-lite",
      "React 19 actions",
      "19",
      profileSchema.parse({}),
      new AbortController().signal,
      false,
    );
    expect(searchRes.verifiedOfficialCitations).toBe(true);
    expect(searchRes.sources).toEqual([
      {
        title: "React Docs",
        url: "https://react.dev/blog/2024/12/05/react-19",
      },
    ]);
    expect(searchRes.summary).toContain("React 19");

    expect(requests).toHaveLength(2);
    expect(requests[0].url).toBe("https://gateway.aimagic.test/v1/ai/generate");
    expect(requests[0].body).toMatchObject({
      operation: "interview_agent",
      model: "text_fast",
      tools: [],
      input: { responseFormat: "json" },
    });
    expect(requests[1].body).toMatchObject({
      operation: "interview_agent",
      model: "text_fast",
      tools: ["google_search"],
    });
    for (const req of requests) {
      expect(req.url).not.toContain("generativelanguage.googleapis.com");
    }
  });

  it("supports GET /v1/ai/status and GET /v1/ai/models with Bearer auth only", async () => {
    const urls: string[] = [];
    const mockFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input);
      urls.push(url);
      const headers = init?.headers as Record<string, string>;
      expect(headers.Authorization).toBe("Bearer tok_meta");
      if (url.endsWith("/v1/ai/status")) {
        return jsonResponse({ status: "ok", product: "interview" });
      }
      return jsonResponse({
        policy_version: "2026-12-01",
        product: "interview",
        operations: [{
          operation: "interview_answer",
          kind: "generate",
          models: ["text_fast"],
          tools: [],
          enabled: true,
          limits: { max_output_tokens: 8192 },
        }],
      });
    });

    const gateway = new GatewayClient({
      gatewayUrl: "https://gateway.aimagic.test",
      accessToken: "tok_meta",
      installationId: "inst_1",
      fetch: mockFetch,
    });

    expect(await gateway.status()).toEqual({ status: "ok", product: "interview" });
    expect(await gateway.models()).toEqual({
      policy_version: "2026-12-01",
      product: "interview",
      operations: [{
        operation: "interview_answer",
        kind: "generate",
        models: ["text_fast"],
        tools: [],
        enabled: true,
        limits: { max_output_tokens: 8192 },
      }],
    });
    expect(urls).toEqual([
      "https://gateway.aimagic.test/v1/ai/status",
      "https://gateway.aimagic.test/v1/ai/models",
    ]);
  });
});

describe("aimagic-live.v1 Gateway Live transport", () => {
  it("completes session create, hello -> ready, audio/video/text/tool_call/tool_result/tool_cancel/reauth/close with zero Google calls", async () => {
    MockGatewayWebSocket.instances = [];
    let tokenCounter = 1;
    const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];

    const mockFetch: typeof fetch = vi.fn(async (input, init) => {
      fetchCalls.push({ url: String(input), init });
      return jsonResponse(
        {
          session_id: "sess_live_001",
          ticket: "tkt_one_use_secret",
          connect_path: "/v1/ai/live/connect",
          subprotocol: "aimagic-live.v1",
          limits: { max_audio_frame_bytes: 65536 },
        },
        201,
      );
    });

    const connector = createGatewayLiveConnector({
      gatewayUrl: "https://gateway.aimagic.test",
      accessToken: () => `tok_live_${tokenCounter++}`,
      installationId: "inst_xyz",
      fetch: mockFetch,
      WebSocket: MockGatewayWebSocket as unknown as GatewayWebSocketConstructor,
    });

    let finishTool!: (val: unknown) => void;
    let cancelledSignal!: AbortSignal;
    const events: LiveEvents = {
      status: vi.fn(),
      model: vi.fn(),
      transcript: vi.fn(),
      question: vi.fn(),
      output: vi.fn(),
      audio: vi.fn(),
      error: vi.fn(),
      gap: vi.fn(),
      tool: vi.fn((call, signal) => {
        if (call.id === "call_cancel_1") {
          cancelledSignal = signal;
          return new Promise(() => {});
        }
        return new Promise((resolve) => {
          finishTool = resolve;
        });
      }),
    };

    const live = new GeminiLiveService(connector);
    const startPromise = live.start(
      "gemini-3.8-live",
      "gateway",
      "local-session-1",
      events,
    );

    // Wait for WebSocket construction
    await vi.waitFor(() =>
      expect(MockGatewayWebSocket.instances).toHaveLength(1),
    );
    const ws = MockGatewayWebSocket.instances[0];

    // Verify HTTP session creation
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0].url).toBe(
      "https://gateway.aimagic.test/v1/ai/live/sessions",
    );
    const headers = fetchCalls[0].init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer tok_live_1");
    expect(headers["Idempotency-Key"]).toBeTruthy();
    expect(JSON.parse(String(fetchCalls[0].init?.body))).toEqual({
      operation: "interview_live",
      model: "live_voice",
      tools: ["report_question"],
    });

    // Verify WSS URL & subprotocols (no query string, no API key)
    expect(ws.url).toBe("wss://gateway.aimagic.test/v1/ai/live/connect");
    expect(ws.url).not.toContain("?");
    expect(ws.url).not.toContain("generativelanguage.googleapis.com");
    expect(ws.protocols).toEqual([
      "aimagic-live.v1",
      "ticket.tkt_one_use_secret",
    ]);

    // Trigger socket open -> must send hello
    ws.triggerOpen();
    expect(ws.sent).toHaveLength(1);
    expect(JSON.parse(String(ws.sent[0]))).toEqual({
      type: "hello",
      session_id: "sess_live_001",
      installation_id: "inst_xyz",
    });

    // Trigger ready -> start() resolves
    ws.triggerJson({
      type: "ready",
      session_id: "sess_live_001",
      limits: { max_audio_frame_bytes: 65536 },
    });
    await startPromise;
    expect(events.status).toHaveBeenLastCalledWith("CONNECTED");

    // Outbound binary PCM audio + audio_end + text
    const pcmBase64 = Buffer.from([1, 2, 3, 4]).toString("base64");
    expect(await live.sendAudio(pcmBase64)).toBe(true);
    expect(ws.sent[1]).toBeInstanceOf(Uint8Array);
    expect(Array.from(ws.sent[1] as Uint8Array)).toEqual([1, 2, 3, 4]);

    live.endAudio();
    expect(JSON.parse(String(ws.sent[2]))).toEqual({ type: "audio_end" });

    live.sendText("Follow up question");
    expect(JSON.parse(String(ws.sent[3]))).toEqual({
      type: "text",
      text: "Follow up question",
    });

    // Inbound binary 24kHz audio + transcript + text
    ws.triggerBinary(new Uint8Array([10, 20, 30, 40, 50, 60]));
    expect(events.audio).toHaveBeenCalledWith(6);

    ws.triggerJson({
      type: "transcript",
      role: "input",
      text: "How does TCP work?",
      final: true,
    });
    expect(events.transcript).toHaveBeenCalledWith(
      expect.objectContaining({ text: "How does TCP work?", final: true }),
    );

    ws.triggerJson({ type: "text", text: "TCP is reliable." });
    expect(events.output).toHaveBeenCalledWith("TCP is reliable.");

    // Inbound tool_call (report_question) -> tool_result
    ws.triggerJson({
      type: "tool_call",
      call_id: "call_rq_1",
      name: "report_question",
      args: { question: "How does TCP work?" },
    });
    finishTool({ status: "success", data: { answer: "Three-way handshake." } });
    await vi.waitFor(() =>
      expect(
        ws.sent.some(
          (f) =>
            typeof f === "string" &&
            JSON.parse(f).type === "tool_result" &&
            JSON.parse(f).call_id === "call_rq_1",
        ),
      ).toBe(true),
    );
    const toolResultFrame = ws.sent
      .filter((f): f is string => typeof f === "string")
      .map((f) => JSON.parse(f))
      .find((f) => f.type === "tool_result" && f.call_id === "call_rq_1");
    expect(toolResultFrame).toEqual({
      type: "tool_result",
      call_id: "call_rq_1",
      name: "report_question",
      response: { status: "success", data: { answer: "Three-way handshake." } },
    });

    // Inbound tool_call + tool_cancel -> aborts pending tool signal
    ws.triggerJson({
      type: "tool_call",
      call_id: "call_cancel_1",
      name: "report_question",
      args: { question: "Stale question?" },
    });
    ws.triggerJson({
      type: "tool_cancel",
      call_ids: ["call_cancel_1"],
    });
    expect(cancelledSignal.aborted).toBe(true);

    // Inbound auth_expiring -> automatically sends reauth with fresh token
    ws.triggerJson({
      type: "auth_expiring",
      expires_at: "2026-12-01T01:00:00.000Z",
      grace_ms: 10000,
    });
    await vi.waitFor(() =>
      expect(
        ws.sent.some(
          (f) => typeof f === "string" && JSON.parse(f).type === "reauth",
        ),
      ).toBe(true),
    );
    const reauthFrame = ws.sent
      .filter((f): f is string => typeof f === "string")
      .map((f) => JSON.parse(f))
      .find((f) => f.type === "reauth");
    expect(reauthFrame).toEqual({
      type: "reauth",
      access_token: "tok_live_2",
    });

    // Graceful close sends { type: "close" }
    live.stop();
    const lastFrame = ws.sent
      .filter((f): f is string => typeof f === "string")
      .map((f) => JSON.parse(f))
      .at(-1);
    expect(lastFrame).toEqual({ type: "close" });
    await vi.waitFor(() => expect(fetchCalls.filter((call) => call.init?.method === "DELETE").map((call) => call.url)).toEqual([
      "https://gateway.aimagic.test/v1/ai/live/sessions/sess_live_001",
    ]));
    expect(ws.closedWith?.code).toBe(1000);
  });

  it("supports direct video and text+image frames on the gateway live connection and strips query strings from WS URL", async () => {
    expect(
      buildGatewayWsUrl("https://api.example.com/", "/v1/ai/live/connect?bad=1"),
    ).toBe("wss://api.example.com/v1/ai/live/connect");

    MockGatewayWebSocket.instances = [];
    const mockFetch: typeof fetch = vi.fn(async () =>
      jsonResponse(
        {
          session_id: "sess_vid_1",
          ticket: "tkt_vid",
          connect_path: "/v1/ai/live/connect",
          subprotocol: "aimagic-live.v1",
        },
        201,
      ),
    );

    const connector = createGatewayLiveConnector({
      gatewayUrl: "http://127.0.0.1:4000",
      accessToken: "tok_v",
      installationId: "inst_v",
      fetch: mockFetch,
      WebSocket: MockGatewayWebSocket as unknown as GatewayWebSocketConstructor,
    });

    const connectPromise = connector(
      "live_voice",
      "",
      {},
      { message: vi.fn(), closed: vi.fn() },
      new AbortController().signal,
    );
    await vi.waitFor(() =>
      expect(MockGatewayWebSocket.instances).toHaveLength(1),
    );
    const ws = MockGatewayWebSocket.instances[0];
    expect(ws.url).toBe("ws://127.0.0.1:4000/v1/ai/live/connect");
    ws.triggerOpen();
    ws.triggerJson({ type: "ready", session_id: "sess_vid_1" });
    const conn = await connectPromise;

    conn.sendVideo?.("ZmFrZS1qcGVn", "image/jpeg");
    conn.sendText("Look at this slide", { mime: "image/png", data: "ZmFrZS1wbmc=" });
    conn.close();

    const jsonFrames = ws.sent
      .filter((f): f is string => typeof f === "string")
      .map((f) => JSON.parse(f));
    expect(jsonFrames).toContainEqual({
      type: "video",
      mime: "image/jpeg",
      data: "ZmFrZS1qcGVn",
    });
    expect(jsonFrames).toContainEqual({
      type: "text",
      text: "Look at this slide",
      image: { mime: "image/png", data: "ZmFrZS1wbmc=" },
    });
    expect(jsonFrames.at(-1)).toEqual({ type: "close" });
  });
});
