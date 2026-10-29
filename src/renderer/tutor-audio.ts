import type { TutorAudio } from "../shared/tutor";

export class TutorPlayback {
  private context?: AudioContext;
  private next = 0;
  private sources = new Set<AudioBufferSourceNode>();
  muted = false;
  async enable() {
    this.context ??= new AudioContext({ sampleRate: 24000 });
    await this.context.resume();
  }
  push(audio: TutorAudio) {
    if (audio.interrupted) {
      this.flush();
      return;
    }
    if (
      !this.context ||
      this.muted ||
      !audio.data ||
      audio.data.length > 2000000
    )
      return;
    const rate = Number(audio.mimeType?.match(/rate=(\d+)/)?.[1] ?? 24000);
    if (!Number.isFinite(rate) || rate < 8000 || rate > 48000) return;
    const binary = atob(audio.data);
    if (binary.length % 2) return;
    const buffer = this.context.createBuffer(1, binary.length / 2, rate),
      samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) {
      const value =
        binary.charCodeAt(i * 2) | (binary.charCodeAt(i * 2 + 1) << 8);
      samples[i] = (value > 32767 ? value - 65536 : value) / 32768;
    }
    if (this.next > this.context.currentTime + 10) this.flush();
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.context.destination);
    this.sources.add(source);
    source.onended = () => {
      this.sources.delete(source);
      source.disconnect();
    };
    this.next = Math.max(this.next, this.context.currentTime + 0.02);
    source.start(this.next);
    this.next += buffer.duration;
  }
  flush() {
    for (const source of this.sources) {
      try {
        source.stop();
      } catch {
        /* Already ended. */
      }
    }
    this.sources.clear();
    this.next = 0;
  }
  stop() {
    this.flush();
    void this.context?.close();
    this.context = undefined;
  }
}
