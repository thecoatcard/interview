import type { GenerateContentConfig } from "@google/genai";
import { isPersonalExperienceQuestion } from "./response-policy";
export type ResponseMode = "fast" | "thorough";
// Configure only models whose documented levels are known; never send thinking configuration to Live.
export function textThinking(
  model: string,
): Pick<GenerateContentConfig, "thinkingConfig"> {
  return /^gemini-3\.5-flash-lite(?:-|$)/.test(model)
    ? {
        thinkingConfig: {
          thinkingLevel: "MINIMAL" as import("@google/genai").ThinkingLevel,
        },
      }
    : {};
}
export function compactAnswerContext(context: string): string {
  try {
    const parsed = JSON.parse(context);
    if (Array.isArray(parsed.resumeEvidence) && parsed.resumeEvidence.length) {
      delete parsed.resume;
      delete parsed.projects;
      delete parsed.achievements;
    }
    return JSON.stringify(parsed);
  } catch {
    return context;
  }
}
export function allowsTechnicalPreview(
  question: string,
  context: string,
): boolean {
  if (isPersonalExperienceQuestion(question)) return false;
  try {
    const parsed = JSON.parse(context);
    if (
      (parsed.interviewContext ?? []).some((n: { category: string }) =>
        ["constraint", "correction", "requirement"].includes(n.category),
      )
    )
      return false;
    return !(parsed.resumeEvidence ?? []).some(
      (e: { source?: string }) => e.source !== "user:skills",
    );
  } catch {
    return false;
  }
}
export function safeTechnicalPreview(
  question: string,
  context: string,
  text: string,
): boolean {
  return (
    allowsTechnicalPreview(question, context) &&
    text.length >= 30 &&
    !/\b(?:my|our|candidate|resume|employer|previously|experience)\b|\b(?:I|we)\b(?!\s+(?:would|could|can|should|might)\b)|```/i.test(
      text,
    )
  );
}
// Parse only complete top-level string fields. Never eval partial JSON or match escaped/nested field names.
export function completedJsonString(
  raw: string,
  wanted: string,
): string | undefined {
  if (!raw.trimStart().startsWith("{")) return;
  let depth = 0,
    key = false;
  const stringAt = (
    start: number,
  ): { value: string; end: number } | undefined => {
    for (let i = start + 1; i < raw.length; i++) {
      if (raw[i] === "\\") {
        i++;
        continue;
      }
      if (raw[i] === '"') {
        try {
          return { value: JSON.parse(raw.slice(start, i + 1)), end: i };
        } catch {
          return;
        }
      }
    }
  };
  for (let i = 0; i < raw.length; i++) {
    const char = raw[i];
    if (char === '"') {
      const parsed = stringAt(i);
      if (!parsed) return;
      if (depth === 1 && key) {
        key = false;
        let next = parsed.end + 1;
        while (/\s/.test(raw[next] ?? "") && next < raw.length) next++;
        if (raw[next] !== ":") return;
        next++;
        while (/\s/.test(raw[next] ?? "") && next < raw.length) next++;
        if (parsed.value === wanted)
          return raw[next] === '"' ? stringAt(next)?.value : undefined;
      }
      i = parsed.end;
    } else if (char === "{" || char === "[") {
      depth++;
      if (depth === 1) key = true;
    } else if (char === "}" || char === "]") depth--;
    else if (char === "," && depth === 1) key = true;
  }
}
