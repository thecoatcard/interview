import { randomUUID } from "node:crypto";
import type { Segment } from "../../shared/contracts";
import type { Transcription } from "@google/genai";
import { normalizeTranscript } from "../interview/pipeline";
export class TranscriptNormalizer {
  private current?: Segment;
  private text = "";
  constructor(
    private sessionId: string,
    private emit: (segment: Segment) => void,
  ) {}
  input(transcription: Transcription, interim = false) {
    if (typeof transcription.text !== "string") {
      if (transcription.finished) this.finish();
      return;
    }
    if (!this.current)
      this.current = {
        id: randomUUID(),
        sessionId: this.sessionId,
        timestamp: Date.now(),
        text: "",
        final: false,
      };
    const next = transcription.text;
    // Interim events are complete hypotheses. Regular input events are deltas, sometimes cumulative.
    this.text =
      interim || next.startsWith(this.text)
        ? next
        : next === this.text
          ? this.text
          : this.text + next;
    this.text = this.text.slice(-6000);
    this.current.text = normalizeTranscript(this.text);
    if (transcription.speakerLabel)
      this.current.speaker = transcription.speakerLabel.slice(0, 100);
    if (transcription.finished) this.finish();
    else this.emit({ ...this.current });
  }
  finish() {
    if (this.current?.text.trim()) this.emit({ ...this.current, final: true });
    this.reset();
  }
  reset() {
    this.current = undefined;
    this.text = "";
  }
}
