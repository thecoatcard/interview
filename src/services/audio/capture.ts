import { encodePcm16 } from "./wav";
export type CaptureSource = "system" | "microphone" | "both";
export interface AudioCaptureOptions {
  onLevel?: (level: number) => void;
  onSilenceChange?: (silent: boolean, reason?: string) => void;
  silenceWarnMs?: number;
  silenceRmsThreshold?: number;
}
const DEFAULT_SILENCE_WARN_MS = 3000;
const DEFAULT_SILENCE_RMS_THRESHOLD = 0.008;
const MUTED_MIC_WARNING =
  "Microphone appears muted. Unmute it in system settings.";
const SILENT_MIC_WARNING =
  "No microphone audio detected. Check your mic or system mute.";

export function computeAudioRms(samples: Float32Array): number {
  if (!samples.length) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    sum += s * s;
  }
  return Math.sqrt(sum / samples.length);
}

export function normalizeAudioLevel(rms: number): number {
  if (!Number.isFinite(rms) || rms <= 0) return 0;
  return Math.min(1, Math.max(0, Math.sqrt(rms) * 1.6 - 0.12));
}

function isOverconstrainedError(error: unknown): boolean {
  const name =
    error instanceof Error
      ? error.name
      : (error as { name?: string } | null)?.name;
  return name === "OverconstrainedError" || name === "NotFoundError";
}

export class AudioCapture {
  private streams: MediaStream[] = [];
  private micTracks: MediaStreamTrack[] = [];
  private context?: AudioContext;
  private node?: AudioWorkletNode;
  private running = false;
  private paused = false;
  private source: CaptureSource = "system";
  private queue: Float32Array[] = [];
  private sending = false;
  private readonly maxQueueSize = 3;
  private generation = 0;
  private sequence = 0;
  private silenceTimer?: ReturnType<typeof setTimeout>;
  private hasVoicedAudio = false;
  private silentReported = false;
  private silenceReason?: string;
  private trackCleanups: Array<() => void> = [];
  private readonly silenceWarnMs: number;
  private readonly silenceRmsThreshold: number;
  constructor(
    private send: (data: string, sequence: number) => Promise<void>,
    private failure: (message: string) => void,
    private dropped: () => void,
    private options: AudioCaptureOptions = {},
  ) {
    this.silenceWarnMs = options.silenceWarnMs ?? DEFAULT_SILENCE_WARN_MS;
    this.silenceRmsThreshold =
      options.silenceRmsThreshold ?? DEFAULT_SILENCE_RMS_THRESHOLD;
  }
  private setSilence(silent: boolean, reason?: string) {
    if (silent === this.silentReported && reason === this.silenceReason) return;
    this.silentReported = silent;
    this.silenceReason = silent ? reason : undefined;
    this.options.onSilenceChange?.(silent, this.silenceReason);
  }
  private clearSilenceTimer() {
    if (this.silenceTimer) {
      clearTimeout(this.silenceTimer);
      this.silenceTimer = undefined;
    }
  }
  private armSilenceWatchdog(token: number) {
    this.clearSilenceTimer();
    if (this.source !== "microphone" || !this.running || this.paused) return;
    if (this.hasVoicedAudio) return;
    if (this.micTracks.some((t) => t.muted)) {
      this.setSilence(true, MUTED_MIC_WARNING);
      return;
    }
    this.silenceTimer = setTimeout(() => {
      this.silenceTimer = undefined;
      if (
        !this.running ||
        this.paused ||
        token !== this.generation ||
        this.hasVoicedAudio
      )
        return;
      const muted = this.micTracks.some((t) => t.muted);
      this.setSilence(true, muted ? MUTED_MIC_WARNING : SILENT_MIC_WARNING);
    }, this.silenceWarnMs);
  }
  async start(source: CaptureSource, deviceId?: string) {
    if (this.running) throw new Error("Capture is already running.");
    this.running = true;
    this.paused = false;
    this.source = source;
    this.queue = [];
    this.sending = false;
    this.sequence = 0;
    this.hasVoicedAudio = false;
    this.micTracks = [];
    this.trackCleanups = [];
    this.setSilence(false);
    const token = ++this.generation;
    const accept = (stream: MediaStream) => {
      if (token !== this.generation) {
        stream.getTracks().forEach((t) => t.stop());
        throw new Error("Capture was stopped.");
      }
      this.streams.push(stream);
    };
    try {
      if (source !== "microphone") {
        const stream = await navigator.mediaDevices.getDisplayMedia({
          audio: true,
          video: true,
        });
        accept(stream);
        if (!stream.getAudioTracks().length)
          throw new Error(
            "System audio is unavailable. Choose microphone or check Windows loopback support.",
          );
        stream.getVideoTracks().forEach((t) => {
          t.enabled = false;
        });
      }
      if (source !== "system") {
        let micStream: MediaStream;
        try {
          micStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              deviceId: deviceId ? { exact: deviceId } : undefined,
              echoCancellation: true,
              noiseSuppression: true,
            },
            video: false,
          });
        } catch (error) {
          if (deviceId && isOverconstrainedError(error)) {
            micStream = await navigator.mediaDevices.getUserMedia({
              audio: {
                echoCancellation: true,
                noiseSuppression: true,
              },
              video: false,
            });
          } else {
            throw error;
          }
        }
        accept(micStream);
        this.micTracks = micStream.getAudioTracks();
      }
      if (token !== this.generation) throw new Error("Capture was stopped.");
      const allAudioTracks = this.streams.flatMap((s) => s.getAudioTracks());
      if (allAudioTracks.some((t) => t.readyState === "ended")) {
        throw new Error(
          "Audio device disconnected or capture permission was withdrawn.",
        );
      }
      // Prefer requested 16 kHz AudioContext; fall back gracefully if device mandates native rate.
      // AudioWorklet automatically performs continuous resampling to 16 kHz PCM.
      let context: AudioContext;
      try {
        context = new AudioContext({ sampleRate: 16000 });
      } catch {
        context = new AudioContext();
      }
      this.context = context;
      await context.audioWorklet.addModule("./audio-worklet.js");
      if (token !== this.generation) throw new Error("Capture was stopped.");
      const node = new AudioWorkletNode(context, "live-pcm-processor");
      this.node = node;
      for (const stream of this.streams) {
        context
          .createMediaStreamSource(new MediaStream(stream.getAudioTracks()))
          .connect(node);
        stream.getAudioTracks().forEach((t) => {
          const onEnded = () => {
            if (this.running && token === this.generation) {
              this.stop();
              this.failure(
                "Audio device disconnected or capture permission was withdrawn.",
              );
            }
          };
          t.addEventListener("ended", onEnded, { once: true });
          this.trackCleanups.push(() => t.removeEventListener("ended", onEnded));
        });
      }
      for (const track of this.micTracks) {
        const onMute = () => {
          if (!this.running || this.paused || token !== this.generation) return;
          this.setSilence(true, MUTED_MIC_WARNING);
        };
        const onUnmute = () => {
          if (!this.running || this.paused || token !== this.generation) return;
          if (!this.micTracks.some((t) => t.muted)) {
            this.setSilence(false);
            this.armSilenceWatchdog(token);
          }
        };
        track.addEventListener("mute", onMute);
        track.addEventListener("unmute", onUnmute);
        this.trackCleanups.push(() => {
          track.removeEventListener("mute", onMute);
          track.removeEventListener("unmute", onUnmute);
        });
      }
      const mute = context.createGain();
      mute.gain.value = 0;
      node.connect(mute).connect(context.destination);
      node.port.onmessage = (
        e: MessageEvent<{ samples: Float32Array; rate?: number }>,
      ) => {
        if (!this.running || this.paused || token !== this.generation) return;
        const samples = e.data?.samples;
        if (!samples || !(samples instanceof Float32Array)) return;
        const rms = computeAudioRms(samples);
        this.options.onLevel?.(normalizeAudioLevel(rms));
        if (rms >= this.silenceRmsThreshold) {
          this.hasVoicedAudio = true;
          this.clearSilenceTimer();
          if (this.silentReported) this.setSilence(false);
        }
        if (this.queue.length >= this.maxQueueSize) {
          this.queue.shift();
          this.dropped();
        }
        this.queue.push(samples);
        void this.processQueue(token);
      };
      await context.resume();
      if (token !== this.generation) throw new Error("Capture was stopped.");
      this.armSilenceWatchdog(token);
    } catch (error) {
      if (token === this.generation) this.stop();
      throw error;
    }
  }
  private async processQueue(token: number) {
    if (this.sending || !this.running || this.paused || token !== this.generation) return;
    this.sending = true;
    try {
      while (
        this.queue.length > 0 &&
        this.running &&
        !this.paused &&
        token === this.generation
      ) {
        const samples = this.queue.shift()!;
        const bytes = encodePcm16(samples);
        let binary = "";
        for (let i = 0; i < bytes.length; i += 8192)
          binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
        await this.send(btoa(binary), this.sequence++);
      }
    } catch {
      if (token === this.generation) {
        this.stop();
        this.failure(
          "Live audio streaming failed. Check the error message and restart capture.",
        );
      }
    } finally {
      if (token === this.generation) this.sending = false;
    }
  }
  pause(paused: boolean) {
    if (paused === this.paused) return;
    this.paused = paused;
    this.queue = [];
    this.streams.forEach((s) =>
      s.getAudioTracks().forEach((t) => {
        t.enabled = !paused;
      }),
    );
    this.node?.port.postMessage("reset");
    if (paused) {
      this.clearSilenceTimer();
      this.setSilence(false);
      this.options.onLevel?.(0);
    } else {
      this.hasVoicedAudio = false;
      this.armSilenceWatchdog(this.generation);
    }
  }
  stop() {
    this.running = false;
    ++this.generation;
    this.clearSilenceTimer();
    this.hasVoicedAudio = false;
    this.queue = [];
    this.sending = false;
    this.trackCleanups.forEach((fn) => fn());
    this.trackCleanups = [];
    this.micTracks = [];
    this.streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
    this.streams = [];
    if (this.node) {
      this.node.port.onmessage = null;
      this.node.disconnect();
      this.node = undefined;
    }
    void this.context?.close().catch(() => {});
    this.context = undefined;
    this.setSilence(false);
    this.options.onLevel?.(0);
  }
}
