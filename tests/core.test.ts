import { describe, expect, it } from "vitest";
import {
  answerSchema,
  audioSchema,
  profileSchema,
  settingsSchema,
  answerRequestSchema,
} from "../src/shared/contracts";
import { GeminiConfig, requireRestModel } from "../src/services/gemini/config";
import { GeminiErrorHandler } from "../src/services/gemini/errors";
import {
  QuestionDetector,
  buildContext,
  classifyQuestion,
  normalizeTranscript,
} from "../src/services/interview/pipeline";
import { encodeWav, validateWav } from "../src/services/audio/wav";
export const answerFixture = {
  question: "Explain a hash map.",
  category: "technical" as const,
  answer: "A hash map stores key-value pairs.",
  keyPoints: ["Average O(1) lookup"],
  code: null,
  language: null,
  timeComplexity: null,
  spaceComplexity: null,
  edgeCases: [],
  clarifyingNotes: null,
  status: "success" as const,
};
describe("configuration and contracts", () => {
  it("retains exact requested model defaults", () => {
    const c = new GeminiConfig({});
    expect(c.textModel).toBe("gemini-3.5-flash-lite");
    expect(c.liveModel).toBe("gemini-3.8-live");
    expect(c.liveModel).toBe("gemini-3.8-live");
  });
  it("allows explicit model configuration without fallback", () => {
    expect(
      new GeminiConfig({ GEMINI_TEXT_MODEL: "gemini-custom" }).textModel,
    ).toBe("gemini-custom");
    expect(() => new GeminiConfig({ GEMINI_TEXT_MODEL: "bad/path" })).toThrow();
  });
  it("rejects Live models on REST endpoints", () => {
    expect(() => requireRestModel("gemini-3.8-live")).toThrow("WebSockets");
  });
  it("defaults to no transcript retention, taskbar display, and humanized speech", () => {
    expect(settingsSchema.parse({}).retainHistory).toBe(false);
    expect(settingsSchema.parse({}).systemTray).toBe(false);
    expect(settingsSchema.parse({ systemTray: true }).systemTray).toBe(true);
    expect(settingsSchema.parse({}).humanizeSpeech).toBe(true);
    expect(settingsSchema.parse({ humanizeSpeech: false }).humanizeSpeech).toBe(
      false,
    );
  });
  it("validates complete answers", () => {
    expect(answerSchema.parse(answerFixture)).toEqual(answerFixture);
    expect(
      answerSchema.safeParse({ ...answerFixture, answer: "" }).success,
    ).toBe(false);
    expect(answerSchema.safeParse({ ...answerFixture, code: 1 }).success).toBe(
      false,
    );
  });
  it("validates IPC boundary inputs", () => {
    expect(answerRequestSchema.safeParse({ question: " " }).success).toBe(
      false,
    );
    expect(
      audioSchema.safeParse({ data: "../etc", sessionId: "bad", sequence: -1 })
        .success,
    ).toBe(false);
    expect(
      settingsSchema.safeParse({ opacity: 0, clipSeconds: 100 }).success,
    ).toBe(false);
  });
});
describe("question pipeline", () => {
  it("normalizes whitespace without assigning a speaker", () => {
    expect(normalizeTranscript("  How\n  are you? ")).toBe("How are you?");
  });
  it("ignores interim, incomplete and nonquestion utterances", () => {
    const d = new QuestionDetector();
    expect(d.accept("What is a hash map?", false)).toBeNull();
    expect(d.accept("What is a", true)).toBeNull();
    expect(d.accept("I like working here.", true)).toBeNull();
  });
  it("deduplicates punctuation and casing changes", () => {
    const d = new QuestionDetector();
    expect(d.accept("What is a hash map?", true)).toBeTruthy();
    expect(d.accept("WHAT is a hash map!", true)).toBeNull();
    d.reset();
    expect(d.accept("What is a hash map?", true)).toBeTruthy();
  });
  it("accepts a complete semantic follow-up", () => {
    expect(new QuestionDetector().accept("And the tradeoffs", true, true)).toBe(
      "And the tradeoffs",
    );
  });
  it("rejects explicit requests to another person", () => {
    expect(
      new QuestionDetector().accept("Alex, explain the queue.", true, true),
    ).toBeNull();
  });
  it.each([
    ["Implement a queue.", "coding"],
    ["Design a scalable cache.", "system-design"],
    ["Tell me about a time with conflict.", "behavioral"],
    ["What do you mean by that?", "clarification"],
    ["Explain indexing.", "technical"],
  ])("classifies %s", (q, category) =>
    expect(classifyQuestion(q)).toBe(category),
  );
  it("selects behavioral experience without uploading it for coding questions", () => {
    const p = profileSchema.parse({
      resume: "private work history",
      projects: "queue migration",
      programmingLanguage: "Java",
    });
    const coding = buildContext(p, "Implement a queue.", []);
    expect(coding).toContain("Java");
    expect(coding).not.toContain("private work history");
    expect(
      buildContext(p, "Tell me about a time with conflict.", []),
    ).toContain("private work history");
  });
});
describe("audio preparation", () => {
  it("encodes real mono PCM16 WAV headers and clips sample values", () => {
    const bytes = encodeWav(new Float32Array([-2, 0, 2]));
    const v = new DataView(bytes.buffer);
    expect(validateWav(bytes)).toBe(true);
    expect(v.getInt16(44, true)).toBe(-32768);
    expect(v.getInt16(48, true)).toBe(32767);
  });
  it("rejects metadata-only format changes and oversized input", () => {
    expect(validateWav(encodeWav(new Float32Array(100), 48000))).toBe(false);
    expect(validateWav(new Uint8Array(700000))).toBe(false);
    expect(validateWav(new Uint8Array(2))).toBe(false);
  });
});
describe("error handling", () => {
  it.each([
    [401, "AUTH"],
    [403, "PERMISSION"],
    [404, "MODEL"],
    [429, "RATE_LIMIT"],
    [503, "NETWORK"],
  ])("maps HTTP %s", (status, code) =>
    expect(GeminiErrorHandler.http(Number(status)).code).toBe(code),
  );
  it("never echoes secret provider errors", () =>
    expect(
      GeminiErrorHandler.message(new Error("SECRET_API_KEY")),
    ).not.toContain("SECRET_API_KEY"));
});
