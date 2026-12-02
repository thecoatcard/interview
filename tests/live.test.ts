import { describe, expect, it, vi } from "vitest";
import {
  GeminiLiveService,
  type LiveEvents,
} from "../src/services/gemini/live-session";
import { TranscriptNormalizer } from "../src/services/gemini/transcript-normalizer";
import type {
  LiveCallbacks,
  LiveConnection,
  LiveConnector,
} from "../src/services/gemini/live-transport";
import { GeminiError } from "../src/services/gemini/errors";
import { GeminiAnswerService } from "../src/services/gemini/answers";
import type { GenerateContentResponse } from "@google/genai";

const events = (): LiveEvents => ({
  status: vi.fn(),
  transcript: vi.fn(),
  question: vi.fn(),
  output: vi.fn(),
  audio: vi.fn(),
  error: vi.fn(),
  gap: vi.fn(),
});
function fixture() {
  let callbacks!: LiveCallbacks;
  const connection: LiveConnection = {
    sendAudio: vi.fn(async () => true),
    endAudio: vi.fn(),
    sendText: vi.fn(),
    sendToolResponse: vi.fn(),
    close: vi.fn(),
  };
  const connector = vi.fn<LiveConnector>(async (_model, _key, _config, cb) => {
    callbacks = cb;
    return connection;
  });
  const live = new GeminiLiveService(connector);
  const received = events();
  return { live, connector, connection, received, callbacks: () => callbacks };
}
describe("persistent Live service (mocked SDK transport)", () => {
  it("returns actual dispatcher data with the original call ID instead of acknowledging it prematurely", async () => {
    const f = fixture();
    let finish!: (value: unknown) => void;
    f.received.tool = vi.fn(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await f.live.start("gemini-3.8-live", "key", "session", f.received);
    expect(
      (
        f.connector.mock.calls[0][2].tools?.[0] as {
          functionDeclarations: unknown[];
        }
      ).functionDeclarations,
    ).toHaveLength(15);
    f.callbacks().message({
      toolCall: {
        functionCalls: [
          { id: "read-1", name: "get_interview_context", args: {} },
        ],
      },
    } as import("@google/genai").LiveServerMessage);
    expect(f.connection.sendToolResponse).not.toHaveBeenCalled();
    finish({ status: "success", data: { role: "Backend engineer" } });
    await vi.waitFor(() =>
      expect(f.connection.sendToolResponse).toHaveBeenCalledOnce(),
    );
    expect(f.connection.sendToolResponse).toHaveBeenCalledWith([
      expect.objectContaining({
        id: "read-1",
        name: "get_interview_context",
        response: { status: "success", data: { role: "Backend engineer" } },
      }),
    ]);
    f.live.stop();
  });
  it("honors provider tool cancellation and never sends the late result", async () => {
    const f = fixture();
    let finish!: (value: unknown) => void;
    let signal!: AbortSignal;
    f.received.tool = vi.fn((_call, scoped) => {
      signal = scoped;
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    await f.live.start("gemini-3.8-live", "key", "session", f.received);
    f.callbacks().message({
      toolCall: {
        functionCalls: [
          { id: "cancel-1", name: "get_interview_context", args: {} },
        ],
      },
    } as import("@google/genai").LiveServerMessage);
    f.callbacks().message({
      toolCallCancellation: { ids: ["cancel-1"] },
    } as import("@google/genai").LiveServerMessage);
    expect(signal.aborted).toBe(true);
    finish({ data: "old" });
    await Promise.resolve();
    await Promise.resolve();
    expect(f.connection.sendToolResponse).not.toHaveBeenCalled();
    f.live.stop();
  });
  it("selects the exact Live model, audio modality, input/output transcription and semantic question tool", async () => {
    const f = fixture();
    await f.live.start("gemini-3.8-live", "key", "session", f.received);
    expect(f.connector.mock.calls[0][0]).toBe("gemini-3.8-live");
    expect(f.connector.mock.calls[0][2]).toMatchObject({
      responseModalities: ["AUDIO"],
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      sessionResumption: {},
    });
    expect(f.connector.mock.calls[0][2].thinkingConfig).toBeUndefined();
    await f.live.sendAudio("AAAA");
    await f.live.sendAudio("BBBB");
    expect(f.connector).toHaveBeenCalledTimes(1);
    expect(f.connection.sendAudio).toHaveBeenCalledTimes(2);
    f.live.stop();
    expect(f.connection.close).toHaveBeenCalled();
    expect(await f.live.sendAudio("AAAA")).toBe(false);
  });
  it("updates interim/final input, handles output audio separately and processes all fields in one event", async () => {
    const f = fixture();
    await f.live.start("gemini-3.8-live", "key", "session", f.received);
    f.callbacks().message({
      serverContent: {
        inputTranscription: { text: "What is a queue?", finished: true },
        outputTranscription: { text: "Acknowledged." },
        modelTurn: {
          parts: [
            {
              inlineData: {
                mimeType: "audio/pcm;rate=24000",
                data: "QUJDRA==",
              },
            },
          ],
        },
      },
      toolCall: {
        functionCalls: [
          {
            id: "1",
            name: "report_question",
            args: { question: "What is a queue?" },
          },
        ],
      },
    } as never);
    expect(f.received.transcript).toHaveBeenCalledWith(
      expect.objectContaining({ text: "What is a queue?", final: true }),
    );
    expect(f.received.output).toHaveBeenCalledWith("Acknowledged.");
    expect(f.received.audio).toHaveBeenCalled();
    expect(f.received.question).toHaveBeenCalledWith("What is a queue?");
    expect(
      JSON.stringify(vi.mocked(f.received.transcript).mock.calls),
    ).not.toContain("QUJDRA");
    f.live.stop();
  });
  it("does not treat an audio turn completion as a transcript", async () => {
    const f = fixture();
    await f.live.start("gemini-3.8-live", "key", "session", f.received);
    f.callbacks().message({
      serverContent: {
        turnComplete: true,
        modelTurn: {
          parts: [{ inlineData: { data: "AAAA", mimeType: "audio/pcm" } }],
        },
      },
    } as never);
    expect(f.received.transcript).not.toHaveBeenCalled();
    expect(f.received.question).not.toHaveBeenCalled();
    f.live.stop();
  });
  it("debounces actual input text when finished is absent and drops late callbacks after Stop", async () => {
    vi.useFakeTimers();
    try {
      const f = fixture();
      await f.live.start("gemini-3.8-live", "key", "session", f.received, 800);
      const old = f.callbacks();
      old.message({
        serverContent: { inputTranscription: { text: "Explain a queue." } },
      } as never);
      expect(f.received.transcript).toHaveBeenLastCalledWith(
        expect.objectContaining({ final: false }),
      );
      await vi.advanceTimersByTimeAsync(800);
      expect(f.received.transcript).toHaveBeenLastCalledWith(
        expect.objectContaining({ final: true }),
      );
      f.live.stop();
      vi.mocked(f.received.transcript).mockClear();
      old.message({
        serverContent: {
          inputTranscription: { text: "stale", finished: true },
        },
      } as never);
      expect(f.received.transcript).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
  it("debounces interim speech and finalizes when silence ensues without premature cutoffs", async () => {
    vi.useFakeTimers();
    try {
      const f = fixture();
      await f.live.start("gemini-3.8-live", "key", "session", f.received, 800);
      const cb = f.callbacks();
      cb.message({
        serverContent: {
          interimInputTranscription: { text: "How does binary search" },
        },
      } as never);
      expect(f.received.transcript).toHaveBeenLastCalledWith(
        expect.objectContaining({ final: false, text: "How does binary search" }),
      );
      // Advance by 600ms (less than 800ms debounce), another interim arrives
      await vi.advanceTimersByTimeAsync(600);
      expect(f.received.transcript).not.toHaveBeenCalledWith(
        expect.objectContaining({ final: true }),
      );
      cb.message({
        serverContent: {
          interimInputTranscription: { text: "How does binary search work?" },
        },
      } as never);
      // Advance by another 600ms: still speaking, not yet finalized
      await vi.advanceTimersByTimeAsync(600);
      expect(f.received.transcript).not.toHaveBeenCalledWith(
        expect.objectContaining({ final: true }),
      );
      // Now full 800ms elapses without further input
      await vi.advanceTimersByTimeAsync(800);
      expect(f.received.transcript).toHaveBeenLastCalledWith(
        expect.objectContaining({
          final: true,
          text: "How does binary search work?",
        }),
      );
      f.live.stop();
    } finally {
      vi.useRealTimers();
    }
  });
  it("switches to the fallback after disconnect without transferring a model-specific handle or replaying audio", async () => {
    vi.useFakeTimers();
    try {
      const f = fixture();
      await f.live.start("gemini-3.8-live", "key", "session", f.received);
      f.callbacks().message({
        sessionResumptionUpdate: {
          resumable: true,
          newHandle: "resume-handle",
        },
      } as never);
      f.callbacks().closed(new GeminiError("NETWORK", "disconnected", true));
      expect(f.received.status).toHaveBeenLastCalledWith("RECONNECTING");
      expect(await f.live.sendAudio("AAAA")).toBe(false);
      await vi.advanceTimersByTimeAsync(500);
      expect(f.connector).toHaveBeenCalledTimes(2);
      expect(f.connector.mock.calls[1][0]).toBe(
        "gemini-3.8-live-extended-thinking",
      );
      expect(f.connector.mock.calls[1][2].sessionResumption).toEqual({});
      expect(f.connection.sendAudio).not.toHaveBeenCalled();
      f.live.stop();
    } finally {
      vi.useRealTimers();
    }
  });
  it("caps reconnect attempts and tries the fallback once on primary permission failure", async () => {
    vi.useFakeTimers();
    try {
      const f = fixture();
      await f.live.start("gemini-3.8-live", "key", "session", f.received);
      for (let i = 0; i < 4; i++) {
        f.callbacks().closed(new GeminiError("NETWORK", "disconnected", true));
        await vi.advanceTimersByTimeAsync(500 * 2 ** i);
      }
      expect(f.connector).toHaveBeenCalledTimes(4);
      expect(f.received.status).toHaveBeenLastCalledWith("ERROR");
      f.live.stop();
      const g = fixture();
      await g.live.start("gemini-3.8-live", "key", "session", g.received);
      g.callbacks().closed(new GeminiError("PERMISSION", "denied"));
      await vi.advanceTimersByTimeAsync(10000);
      expect(g.connector).toHaveBeenCalledTimes(2);
      g.live.stop();
    } finally {
      vi.useRealTimers();
    }
  });
  it("does not reconnect or switch models on non-retryable no-fallback gateway errors", async () => {
    vi.useFakeTimers();
    try {
      const f = fixture();
      await f.live.start("gemini-3.8-live", "gateway", "session", f.received);
      f.callbacks().model?.("live_voice");
      f.callbacks().closed(
        new GeminiError("AUTH", "Session expired. Sign in again.", false, false),
      );
      await vi.advanceTimersByTimeAsync(10000);
      expect(f.connector).toHaveBeenCalledTimes(1);
      expect(f.received.status).toHaveBeenLastCalledWith("ERROR");
      expect(f.received.error).toHaveBeenCalledTimes(1);
      f.live.stop();
    } finally {
      vi.useRealTimers();
    }
  });
  it("closes a connection whose handshake finishes after cancellation", async () => {
    let finish!: (connection: LiveConnection) => void;
    const f = fixture();
    const connector: LiveConnector = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    const live = new GeminiLiveService(connector);
    const opening = live.start("gemini-3.8-live", "key", "session", f.received);
    live.stop();
    finish(f.connection);
    await opening;
    expect(f.connection.close).toHaveBeenCalled();
    expect(f.received.status).toHaveBeenLastCalledWith("DISCONNECTED");
  });
});
describe("transcript normalization", () => {
  it("accumulates incremental speech, preserves identity and only trusts provided speaker labels", () => {
    const emit = vi.fn();
    const n = new TranscriptNormalizer("session", emit);
    n.input({ text: "What is" });
    n.input({ text: " a queue?", finished: true, speakerLabel: "spk_1" });
    expect(emit.mock.calls[0][0].id).toBe(emit.mock.calls[1][0].id);
    expect(emit.mock.calls[1][0]).toMatchObject({
      text: "What is a queue?",
      final: true,
      speaker: "spk_1",
    });
    const other = vi.fn();
    const m = new TranscriptNormalizer("s", other);
    m.input({ text: "Hi", finished: true });
    expect(other.mock.calls[0][0].speaker).toBeUndefined();
  });
  it("merges interim hypothesis cleanly with committed deltas without duplicate words", () => {
    const emit = vi.fn();
    const n = new TranscriptNormalizer("session", emit);
    // Interim hypothesis
    n.input({ text: "What is a cue" }, true);
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ text: "What is a cue", final: false }),
    );
    // Committed delta arrives
    n.input({ text: "What is a" }, false);
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ text: "What is a", final: false }),
    );
    // Second committed delta arrives
    n.input({ text: " queue?" }, false);
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ text: "What is a queue?", final: false }),
    );
    n.finish();
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ text: "What is a queue?", final: true }),
    );
  });
  it("handles overlapping suffix-prefix chunks and suppresses duplicate speech chunks", () => {
    const emit = vi.fn();
    const n = new TranscriptNormalizer("session", emit);
    n.input({ text: "What is a" });
    // Overlapping chunk: "is a queue?"
    n.input({ text: "is a queue?" });
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ text: "What is a queue?", final: false }),
    );
    // Re-transmitted duplicate chunk: "queue?"
    n.input({ text: "queue?" });
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ text: "What is a queue?", final: false }),
    );
    n.finish();
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({ text: "What is a queue?", final: true }),
    );
  });
  it("parses inline speaker tags from STT stream and strips them from segment text", () => {
    const emit = vi.fn();
    const n = new TranscriptNormalizer("session", emit);
    n.input({ text: "[Speaker 2]: Tell me about yourself.", finished: true });
    expect(emit).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "Tell me about yourself.",
        speaker: "Speaker 2",
        final: true,
      }),
    );
  });
});
describe("automatic answer SDK integration", () => {
  it("uses Flash Lite with schema validation and cancellation", async () => {
    const answer = {
      question: "What is a queue?",
      category: "technical",
      answer: "FIFO storage.",
      keyPoints: [],
      code: null,
      language: null,
      timeComplexity: null,
      spaceComplexity: null,
      edgeCases: [],
      clarifyingNotes: null,
      status: "success",
    };
    const generate = vi.fn(
      async () => ({ text: JSON.stringify(answer) }) as GenerateContentResponse,
    );
    const service = new GeminiAnswerService(() => "key", generate);
    expect(
      (
        await service.answer(
          "gemini-3.5-flash-lite",
          answer.question,
          "{}",
          "",
          new AbortController().signal,
        )
      ).answer,
    ).toBe("FIFO storage.");
    expect(generate.mock.calls[0]).toBeDefined();
    const controller = new AbortController();
    controller.abort();
    await expect(
      service.answer(
        "gemini-3.5-flash-lite",
        answer.question,
        "{}",
        "",
        controller.signal,
      ),
    ).rejects.toBeDefined();
    expect(generate).toHaveBeenCalledTimes(1);
  });
});
