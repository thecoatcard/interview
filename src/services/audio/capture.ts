import { encodePcm16 } from "./wav";
export type CaptureSource = "system" | "microphone" | "both";
export class AudioCapture {
  private streams: MediaStream[] = [];
  private context?: AudioContext;
  private node?: AudioWorkletNode;
  private running = false;
  private paused = false;
  private queue: Float32Array[] = [];
  private sending = false;
  private readonly maxQueueSize = 3;
  private generation = 0;
  private sequence = 0;
  constructor(
    private send: (data: string, sequence: number) => Promise<void>,
    private failure: (message: string) => void,
    private dropped: () => void,
  ) {}
  async start(source: CaptureSource, deviceId?: string) {
    if (this.running) throw new Error("Capture is already running.");
    this.running = true;
    this.paused = false;
    this.queue = [];
    this.sending = false;
    this.sequence = 0;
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
      if (source !== "system")
        accept(
          await navigator.mediaDevices.getUserMedia({
            audio: {
              deviceId: deviceId ? { exact: deviceId } : undefined,
              echoCancellation: true,
              noiseSuppression: true,
            },
            video: false,
          }),
        );
      if (token !== this.generation) throw new Error("Capture was stopped.");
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
        stream.getAudioTracks().forEach((t) =>
          t.addEventListener(
            "ended",
            () => {
              if (this.running) {
                this.stop();
                this.failure(
                  "Audio device disconnected or capture permission was withdrawn.",
                );
              }
            },
            { once: true },
          ),
        );
      }
      const mute = context.createGain();
      mute.gain.value = 0;
      node.connect(mute).connect(context.destination);
      node.port.onmessage = (e: MessageEvent<{ samples: Float32Array; rate?: number }>) => {
        if (!this.running || this.paused || token !== this.generation) return;
        const samples = e.data?.samples;
        if (!samples || !(samples instanceof Float32Array)) return;
        if (this.queue.length >= this.maxQueueSize) {
          this.queue.shift();
          this.dropped();
        }
        this.queue.push(samples);
        void this.processQueue(token);
      };
      await context.resume();
      if (token !== this.generation) throw new Error("Capture was stopped.");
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
  }
  stop() {
    this.running = false;
    ++this.generation;
    this.queue = [];
    this.sending = false;
    this.streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
    this.streams = [];
    if (this.node) {
      this.node.port.onmessage = null;
      this.node.disconnect();
      this.node = undefined;
    }
    void this.context?.close().catch(() => {});
    this.context = undefined;
  }
}
