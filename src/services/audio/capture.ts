import { encodePcm16 } from "./wav";
export type CaptureSource = "system" | "microphone" | "both";
export class AudioCapture {
  private streams: MediaStream[] = [];
  private context?: AudioContext;
  private node?: AudioWorkletNode;
  private running = false;
  private paused = false;
  private busy = false;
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
          video: { width: 1, height: 1, frameRate: 1 },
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
      // Chromium's audio engine resamples the hardware input to 16 kHz; no metadata relabeling.
      const context = new AudioContext({ sampleRate: 16000 });
      this.context = context;
      if (context.sampleRate !== 16000)
        throw new Error(
          "This audio device cannot supply the requested 16 kHz format.",
        );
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
      node.port.onmessage = async (e) => {
        if (!this.running || this.paused || token !== this.generation) return;
        if (this.busy) {
          this.dropped();
          return;
        }
        this.busy = true;
        try {
          const bytes = encodePcm16(e.data.samples);
          let binary = "";
          for (let i = 0; i < bytes.length; i += 8192)
            binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
          await this.send(btoa(binary), this.sequence++);
        } catch {
          if (token === this.generation) {
            this.stop();
            this.failure(
              "Live audio streaming failed. Check the error message and restart capture.",
            );
          }
        } finally {
          if (token === this.generation) this.busy = false;
        }
      };
      await context.resume();
      if (token !== this.generation) throw new Error("Capture was stopped.");
    } catch (error) {
      if (token === this.generation) this.stop();
      throw error;
    }
  }
  pause(paused: boolean) {
    if (paused === this.paused) return;
    this.paused = paused;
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
    this.busy = false;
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
