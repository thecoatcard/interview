// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { TutorPlayback } from "../src/renderer/tutor-audio";
afterEach(() => vi.unstubAllGlobals());
describe("tutor PCM speaker playback", () => {
  it("decodes signed little-endian PCM, schedules audio and flushes on interruption", async () => {
    const samples: Float32Array[] = [],
      starts = vi.fn(),
      stops = vi.fn();
    class Context {
      currentTime = 1;
      destination = {};
      resume = vi.fn().mockResolvedValue(undefined);
      close = vi.fn().mockResolvedValue(undefined);
      createBuffer(_channels: number, length: number, rate: number) {
        const array = new Float32Array(length);
        samples.push(array);
        return { duration: length / rate, getChannelData: () => array };
      }
      createBufferSource() {
        return {
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: starts,
          stop: stops,
          buffer: null,
          onended: null,
        };
      }
    }
    vi.stubGlobal("AudioContext", Context);
    const player = new TutorPlayback();
    await player.enable();
    player.push({
      data: btoa(String.fromCharCode(0, 0, 255, 127, 0, 128)),
      mimeType: "audio/pcm;rate=24000",
    });
    expect([...samples[0]]).toEqual([0, 32767 / 32768, -1]);
    expect(starts).toHaveBeenCalledOnce();
    player.push({ interrupted: true });
    expect(stops).toHaveBeenCalledOnce();
    player.muted = true;
    player.push({ data: "AAAA", mimeType: "audio/pcm;rate=24000" });
    expect(starts).toHaveBeenCalledOnce();
    player.stop();
  });
});
