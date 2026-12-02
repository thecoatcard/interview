import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AudioCapture,
  computeAudioRms,
  normalizeAudioLevel,
} from "../src/services/audio/capture";

type Listener = (...args: unknown[]) => void;

function createMockTrack(overrides: { readyState?: string; muted?: boolean } = {}) {
  const listeners = new Map<string, Set<Listener>>();
  const track = {
    kind: "audio",
    enabled: true,
    readyState: overrides.readyState ?? "live",
    muted: overrides.muted ?? false,
    stop: vi.fn(),
    addEventListener: vi.fn((event: string, fn: Listener) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(fn);
    }),
    removeEventListener: vi.fn((event: string, fn: Listener) => {
      listeners.get(event)?.delete(fn);
    }),
    dispatch(event: string) {
      listeners.get(event)?.forEach((fn) => fn());
    },
  };
  return track;
}

function createMockStream(tracks: ReturnType<typeof createMockTrack>[]) {
  return {
    getAudioTracks: () => tracks,
    getVideoTracks: () => [],
    getTracks: () => tracks,
  } as unknown as MediaStream;
}

describe("AudioCapture resilience and mic feedback", () => {
  let lastWorkletPort: {
    onmessage: ((e: MessageEvent<{ samples: Float32Array }>) => void) | null;
    postMessage: ReturnType<typeof vi.fn>;
  } | null = null;
  let getUserMedia: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    lastWorkletPort = null;
    getUserMedia = vi.fn();

    vi.stubGlobal("navigator", {
      mediaDevices: {
        getUserMedia,
        getDisplayMedia: vi.fn(),
      },
    });
    vi.stubGlobal(
      "MediaStream",
      class MockMediaStream {
        constructor(public tracks: unknown[] = []) {}
      },
    );
    vi.stubGlobal(
      "AudioContext",
      class MockAudioContext {
        destination = {};
        audioWorklet = { addModule: vi.fn(async () => {}) };
        createMediaStreamSource = vi.fn(() => ({ connect: vi.fn() }));
        createGain = vi.fn(() => ({
          gain: { value: 1 },
          connect: vi.fn(),
        }));
        resume = vi.fn(async () => {});
        close = vi.fn(async () => {});
      },
    );
    vi.stubGlobal(
      "AudioWorkletNode",
      class MockAudioWorkletNode {
        port = {
          onmessage: null as
            | ((e: MessageEvent<{ samples: Float32Array }>) => void)
            | null,
          postMessage: vi.fn(),
        };
        connect = vi.fn(() => ({ connect: vi.fn() }));
        disconnect = vi.fn();
        constructor() {
          lastWorkletPort = this.port;
        }
      },
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("computes RMS and normalized audio levels safely", () => {
    expect(computeAudioRms(new Float32Array(0))).toBe(0);
    expect(computeAudioRms(new Float32Array([0, 0, 0, 0]))).toBe(0);
    const loud = computeAudioRms(new Float32Array([0.5, -0.5, 0.5, -0.5]));
    expect(loud).toBeCloseTo(0.5, 4);
    expect(normalizeAudioLevel(0)).toBe(0);
    expect(normalizeAudioLevel(loud)).toBeGreaterThan(0.8);
    expect(normalizeAudioLevel(10)).toBe(1);
  });

  it("falls back to system default microphone when saved deviceId is unplugged", async () => {
    const track = createMockTrack();
    const err = new Error("Requested device not found");
    err.name = "OverconstrainedError";
    getUserMedia
      .mockRejectedValueOnce(err)
      .mockResolvedValueOnce(createMockStream([track]));

    const capture = new AudioCapture(vi.fn(), vi.fn(), vi.fn());
    await capture.start("microphone", "unplugged-usb-mic");

    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(getUserMedia.mock.calls[0][0].audio.deviceId).toEqual({
      exact: "unplugged-usb-mic",
    });
    expect(getUserMedia.mock.calls[1][0].audio.deviceId).toBeUndefined();
    capture.stop();
  });

  it("rejects immediately when the acquired audio track is already ended", async () => {
    const endedTrack = createMockTrack({ readyState: "ended" });
    getUserMedia.mockResolvedValueOnce(createMockStream([endedTrack]));

    const capture = new AudioCapture(vi.fn(), vi.fn(), vi.fn());
    await expect(capture.start("microphone")).rejects.toThrow(/disconnected/i);
    expect(endedTrack.stop).toHaveBeenCalled();
  });

  it("warns on sustained microphone silence and clears once voiced audio arrives", async () => {
    vi.useFakeTimers();
    const track = createMockTrack();
    getUserMedia.mockResolvedValueOnce(createMockStream([track]));

    const levels: number[] = [];
    const silenceEvents: Array<[boolean, string | undefined]> = [];
    const capture = new AudioCapture(
      vi.fn(async () => {}),
      vi.fn(),
      vi.fn(),
      {
        silenceWarnMs: 2500,
        onLevel: (level) => levels.push(level),
        onSilenceChange: (silent, reason) => silenceEvents.push([silent, reason]),
      },
    );

    await capture.start("microphone");
    // Send quiet chunks before watchdog fires
    lastWorkletPort?.onmessage?.({
      data: { samples: new Float32Array(160) },
    } as MessageEvent<{ samples: Float32Array }>);
    expect(silenceEvents).toEqual([]);

    await vi.advanceTimersByTimeAsync(2500);
    expect(silenceEvents).toHaveLength(1);
    expect(silenceEvents[0][0]).toBe(true);
    expect(silenceEvents[0][1]).toMatch(/No microphone audio/i);

    // Send voiced audio chunk — warning should clear and level should rise
    const voiced = new Float32Array(160).fill(0.25);
    lastWorkletPort?.onmessage?.({
      data: { samples: voiced },
    } as MessageEvent<{ samples: Float32Array }>);

    expect(levels.at(-1)).toBeGreaterThan(0.5);
    expect(silenceEvents.at(-1)).toEqual([false, undefined]);
    capture.stop();
  });

  it("detects muted microphone track immediately and clears on unmute", async () => {
    vi.useFakeTimers();
    const track = createMockTrack({ muted: true });
    getUserMedia.mockResolvedValueOnce(createMockStream([track]));

    const silenceEvents: Array<[boolean, string | undefined]> = [];
    const capture = new AudioCapture(
      vi.fn(async () => {}),
      vi.fn(),
      vi.fn(),
      {
        silenceWarnMs: 3000,
        onSilenceChange: (silent, reason) => silenceEvents.push([silent, reason]),
      },
    );

    await capture.start("microphone");
    expect(silenceEvents).toHaveLength(1);
    expect(silenceEvents[0][0]).toBe(true);
    expect(silenceEvents[0][1]).toMatch(/muted/i);

    track.muted = false;
    track.dispatch("unmute");
    expect(silenceEvents.at(-1)).toEqual([false, undefined]);
    capture.stop();
  });
});
