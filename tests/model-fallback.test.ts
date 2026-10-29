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
  LiveCallbacks,
  LiveConnector,
  LiveConnection,
} from "../src/services/gemini/live-transport";
import { TutorSession } from "../src/services/tutor/session";
import { GeminiError } from "../src/services/gemini/errors";
const wire = (): LiveConnection => ({
  sendText: vi.fn(),
  sendAudio: vi.fn().mockResolvedValue(true),
  endAudio: vi.fn(),
  close: vi.fn(),
  sendToolResponse: vi.fn(),
});
describe("model fallback", () => {
  it("keeps listening after an extended-thinking utterance and resets the tool budget only at IDLE", async () => {
    let callback!: LiveCallbacks;
    const connection = wire();
    const tutor = new TutorSession({
      connector: async (_m, _k, _c, cb) => {
        callback = cb;
        return connection;
      },
      key: () => "synthetic",
      model: () => LIVE_FALLBACK_MODEL,
      capture: vi.fn(),
      publish: () => {},
      audio: () => {},
      code: vi.fn(),
    });
    await tutor.start("Study");
    const send = (message: Partial<import("@google/genai").LiveServerMessage>) => callback.message(message as import("@google/genai").LiveServerMessage);
    const call = (id: string) =>
      send({
        toolCall: {
          functionCalls: [
            {
              id,
              name: "show_content",
              args: { title: "Lesson", markdown: "Text" },
            },
          ],
        },
      });
    for (let i = 0; i < 8; i++) call(String(i));
    await vi.waitFor(() =>
      expect(connection.sendToolResponse).toHaveBeenCalledTimes(8),
    );
    send({
      serverContent: {
        turnComplete: true,
        interactionStatus:
          "IN_PROGRESS" as import("@google/genai").InteractionStatus,
      },
    });
    call("over-budget");
    await vi.waitFor(() =>
      expect(connection.sendToolResponse).toHaveBeenCalledTimes(9),
    );
    expect(
      tutor.state.activity.find((a) => a.id === "over-budget")?.status,
    ).toBe("error");
    send({
      serverContent: {
        turnComplete: true,
        interactionStatus: "IDLE" as import("@google/genai").InteractionStatus,
      },
    });
    call("next-turn");
    await vi.waitFor(() =>
      expect(
        tutor.state.activity.find((a) => a.id === "next-turn")?.status,
      ).toBe("success"),
    );
    tutor.stop();
  });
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
  it("resumes a dropped Tutor connection before using a fallback and revokes control", async () => {
    let callbacks!: LiveCallbacks;
    const connect = vi.fn<LiveConnector>(async (_model, _key, _config, cb) => {
      callbacks = cb;
      return wire();
    });
    const stop = vi.fn();
    const tutor = new TutorSession({
      connector: connect,
      key: () => "synthetic",
      model: () => "gemini-3.8-live",
      capture: vi.fn(),
      publish: () => {},
      audio: () => {},
      code: vi.fn(),
      computer: { declarations: [], execute: vi.fn(), stop },
    });
    await tutor.start("Study arrays");
    tutor.text("Explain binary search");
    callbacks.message({
      sessionResumptionUpdate: {
        resumable: true,
        newHandle: "tutor-resume-handle",
      },
    } as import("@google/genai").LiveServerMessage);
    callbacks.closed(new GeminiError("NETWORK", "Connection lost", true));
    await vi.waitFor(() => expect(tutor.state.status).toBe("CONNECTED"));
    expect(tutor.state.activeModel).toBe("gemini-3.8-live");
    expect(tutor.state.messages[0].text).toBe("Explain binary search");
    expect(String(connect.mock.calls[1][2].systemInstruction)).toContain(
      "Explain binary search",
    );
    expect(connect.mock.calls[1][2].sessionResumption).toEqual({
      handle: "tutor-resume-handle",
    });
    expect(stop.mock.calls.length).toBeGreaterThan(1);
    expect(tutor.state.microphone).toBe(false);
    expect(tutor.state.sharing).toBe(false);
    tutor.stop();
    expect(tutor.state.status).toBe("STOPPED");
    expect(connect).toHaveBeenCalledTimes(2);
  });
});
