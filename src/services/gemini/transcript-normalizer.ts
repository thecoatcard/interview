import { randomUUID } from "node:crypto";
import type { Segment } from "../../shared/contracts";
import type { Transcription } from "@google/genai";
import { normalizeTranscript } from "../interview/pipeline";

export function mergeTranscriptStrings(base: string, next: string): string {
  if (!base) return next;
  if (!next) return base;

  // Exact match, already ends with next (duplicate / retransmit)
  if (base === next || base.endsWith(next)) return base;
  // Cumulative update
  if (next.startsWith(base)) return next;
  // Substring duplicate
  if (base.includes(next)) return base;

  // Check suffix of base matching prefix of next
  const maxOverlap = Math.min(base.length, next.length);
  for (let len = maxOverlap; len > 0; len--) {
    if (base.slice(-len) === next.slice(0, len)) {
      return base + next.slice(len);
    }
  }

  const needSpace = !/\s$/.test(base) && !/^[\s.,?!;:]/.test(next);
  return needSpace ? base + " " + next : base + next;
}

export class TranscriptNormalizer {
  private current?: Segment;
  private committedText = "";
  private interimText = "";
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

    let rawText = transcription.text;

    // Inline speaker tags parsing (e.g. "[Speaker 1]: ...", "Speaker 1: ...", "spk_1: ...")
    const speakerMatch = rawText.match(
      /^\s*\[?(?:(?:speaker\s*([0-9a-z_-]+))|(spk_\d+))\]?:\s*/i,
    );
    if (speakerMatch) {
      if (!this.current.speaker) {
        this.current.speaker = speakerMatch[1]
          ? `Speaker ${speakerMatch[1]}`
          : speakerMatch[2];
      }
      rawText = rawText.slice(speakerMatch[0].length);
    }

    if (transcription.speakerLabel)
      this.current.speaker = transcription.speakerLabel.slice(0, 100);

    if (interim) {
      this.interimText = rawText;
    } else {
      this.committedText = mergeTranscriptStrings(
        this.committedText,
        rawText,
      ).slice(-6000);
      this.interimText = "";
    }

    const fullText = this.interimText
      ? mergeTranscriptStrings(this.committedText, this.interimText).slice(
          -6000,
        )
      : this.committedText;

    this.current.text = normalizeTranscript(fullText);

    if (transcription.finished) this.finish();
    else this.emit({ ...this.current });
  }

  finish() {
    if (this.interimText && !this.committedText) {
      this.committedText = this.interimText;
    }
    const finalRaw = mergeTranscriptStrings(
      this.committedText,
      this.interimText,
    );
    const text = normalizeTranscript(finalRaw);
    if (this.current && text.trim()) {
      this.current.text = text;
      this.emit({ ...this.current, final: true });
    }
    this.reset();
  }

  reset() {
    this.current = undefined;
    this.committedText = "";
    this.interimText = "";
  }
}
