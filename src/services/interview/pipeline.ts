import type {
  Profile,
  Segment,
  Answer,
  ConversationContext,
} from "../../shared/contracts";
import { contextForPrompt } from "./conversation-context";
import { isPersonalExperienceQuestion } from "./response-policy";
import { score } from "../agent/knowledge";
import { isCodingRequest } from "../../shared/request-intent";
import {
  cleanTranscriptText,
  deduplicateAndMergeSegments,
} from "./transcript-cleaner";
export {
  cleanTranscriptText,
  deduplicateAndMergeSegments,
  distillConversationTranscript,
} from "./transcript-cleaner";

export const MAX_CONTEXT_CHARS = 24000; // ~6k tokens; leaves headroom for instructions

export function normalizeTranscript(text: string): string {
  return cleanTranscriptText(text);
}
import { requestedProgrammingLanguage } from "../../shared/code-language";
export { requestedProgrammingLanguage } from "../../shared/code-language";
export function classifyQuestion(text: string): Answer["category"] {
  if (
    isCodingRequest(text) ||
    /complexity|\b(?:algorithm|function|method|class|data structure|leetcode)\b/i.test(
      text,
    )
  )
    return "coding";
  if (
    /system design|design (?:a|an|the|[A-Z]\w+|systems?|microservices?|database|api|schema|cache|pipeline)\b|scalab|architecture|load balanc|\bdesign\b/i.test(
      text,
    )
  )
    return "system-design";
  if (
    /\b(?:tell (?:me|us) about (?:a time|yourself)|describe a (?:time|situation)|give (?:me |us )?an example of|conflict|achievement|accomplishment|challenge|strength|weakness|yourself|proudest|failure|leadership)\b|\bwhy (?:should we hire you|do you want to work here)\b/i.test(
      text,
    )
  )
    return "behavioral";
  if (/clarify|mean by|elaborate|simpler/i.test(text)) return "clarification";
  if (/explain|how|what|difference|why/i.test(text)) return "technical";
  return "general";
}
export class QuestionDetector {
  private seen = new Map<string, number>();
  reset() {
    this.seen.clear();
  }
  accept(
    text: string,
    final: boolean,
    confirmedByModel = false,
  ): string | null {
    const normalized = normalizeTranscript(text);
    if (!final || normalized.length < 8) return null;
    if (
      !confirmedByModel &&
      /^(and|also)\b/i.test(normalized) &&
      !normalized.endsWith("?")
    )
      return null;
    if (
      !confirmedByModel &&
      (!/[?.!]$/.test(normalized) ||
        !/^(?:what|why|how|can|could|would|should|will|shall|do|does|did|is|are|was|were|have|has|had|tell|explain|describe|implement|write|show|provide|create|build|solve|design|compare|and|also|simplify|optimi[sz]e|elaborate|give|rewrite|walk|refactor|convert|debug|please|let's|find|code)\b/i.test(
          normalized,
        ))
    )
      return null;
    if (
      /\b(?:ask|asking) (?:him|her|them)|^(?:john|sarah|alex),/i.test(
        normalized,
      )
    )
      return null;
    const key = normalized.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
    const now = Date.now();
    for (const [k, t] of this.seen) if (now - t > 120000) this.seen.delete(k);
    if (this.seen.has(key)) return null;
    this.seen.set(key, now);
    if (this.seen.size > 100) this.seen.delete(this.seen.keys().next().value!);
    return normalized;
  }
}
export function buildContext(
  profile: Profile,
  question: string,
  segments: Segment[],
  previous: Answer[] = [],
  memory?: ConversationContext,
): string {
  const latestAnswer = memory?.exchanges.findLast(
    (entry) => entry.answer,
  )?.answer;
  const followUp =
    /\b(it|that|this|those|previous|above|same)\b|^(and|also|what about|how about|optimi[sz]e|simplify|elaborate|rewrite)\b/i.test(
      question,
    );
  const category =
    followUp && latestAnswer
      ? latestAnswer.category
      : classifyQuestion(question);
  const context: Record<string, unknown> = {
    role: profile.role,
    company: profile.company,
    experience: profile.experience,
    skills: profile.skills,
    language: profile.language,
    answerStyle: profile.style,
    answerLength: profile.length,
    customInstructions: profile.instructions.slice(0, 4000),
    notes: profile.notes.slice(0, 2000),
    conversation: deduplicateAndMergeSegments(segments)
      .slice(-12)
      .map((s) => (s.speaker ? `[${s.speaker}] ${s.text}` : s.text))
      .join("\n")
      .slice(-9000),
    currentConversation: {
      recentSegments: segments.slice(-12).map((segment) => ({
        id: segment.id,
        text: segment.text.slice(0, 1400),
        speaker: segment.speaker ?? "unverified",
      })),
      relevantEarlierSegments: segments
        .slice(0, -12)
        .map((segment) => ({ segment, rank: score(segment.text, question) }))
        .filter((entry) => entry.rank > 0)
        .sort((a, b) => b.rank - a.rank)
        .slice(0, 6)
        .sort((a, b) => a.segment.timestamp - b.segment.timestamp)
        .map(({ segment }) => ({
          id: segment.id,
          text: segment.text.slice(0, 1400),
          speaker: segment.speaker ?? "unverified",
        })),
      rules:
        "Use the latest spoken requirements and corrections to answer the current question and resolve references. Earlier relevant dialogue provides problem context. A speaker marked unverified must not be assumed to be the candidate; interviewer examples and hypotheticals do not establish the candidate's personal work history.",
    },
    previousAnswers: previous
      .slice(-2)
      .map((a) => ({ question: a.question, answer: a.answer.slice(0, 1500) })),
    ...(memory ? { rememberedConversation: contextForPrompt(memory) } : {}),
  };
  if (
    category === "behavioral" ||
    /experience|project|resume|yourself/i.test(question) ||
    isPersonalExperienceQuestion(question)
  )
    Object.assign(context, {
      name: profile.name,
      professionalSummary: profile.summary.slice(0, 3000),
      education: profile.education.slice(0, 3000),
      certifications: profile.certifications.slice(0, 2000),
      projects: profile.projects.slice(0, 6000),
      achievements: profile.achievements.slice(0, 3000),
      resume: profile.resume.slice(0, 8000),
    });
  if (category === "coding")
    context.programmingLanguage =
      requestedProgrammingLanguage(question) ?? profile.programmingLanguage;
  if (["technical", "system-design", "general"].includes(category))
    context.jobDescription = profile.jobDescription.slice(0, 5000);

  // Token budget enforcement: truncate fields on the context object so
  // JSON.stringify(context) stays under MAX_CONTEXT_CHARS (~6k tokens)
  // without corrupting JSON syntax or cutting inside string escapes.
  let json = JSON.stringify(context);
  if (json.length > MAX_CONTEXT_CHARS) {
    let excess = json.length - MAX_CONTEXT_CHARS;
    // 1. Trim conversation history first (largest variable field)
    if (typeof context.conversation === "string" && context.conversation.length > 0) {
      const cut = Math.min(excess, context.conversation.length);
      context.conversation = context.conversation.slice(cut);
      json = JSON.stringify(context);
      excess = json.length - MAX_CONTEXT_CHARS;
    }
    // 2. Trim resume text if still over
    if (excess > 0 && typeof context.resume === "string" && context.resume.length > 0) {
      const cut = Math.min(excess, context.resume.length);
      context.resume = context.resume.slice(0, context.resume.length - cut);
      json = JSON.stringify(context);
      excess = json.length - MAX_CONTEXT_CHARS;
    }
    // 3. Trim relevantEarlierSegments if still over
    if (
      excess > 0 &&
      typeof context.currentConversation === "object" &&
      context.currentConversation !== null
    ) {
      const curConv = context.currentConversation as {
        relevantEarlierSegments?: unknown[];
      };
      if (
        Array.isArray(curConv.relevantEarlierSegments) &&
        curConv.relevantEarlierSegments.length > 0
      ) {
        curConv.relevantEarlierSegments = [];
        json = JSON.stringify(context);
        excess = json.length - MAX_CONTEXT_CHARS;
      }
    }
    // 4. Trim other large string fields if still over
    for (const field of [
      "projects",
      "customInstructions",
      "professionalSummary",
      "education",
      "jobDescription",
    ] as const) {
      if (excess <= 0) break;
      if (
        typeof context[field] === "string" &&
        (context[field] as string).length > 300
      ) {
        const str = context[field] as string;
        const cut = Math.min(excess, str.length - 200);
        if (cut > 0) {
          context[field] = str.slice(0, str.length - cut);
          json = JSON.stringify(context);
          excess = json.length - MAX_CONTEXT_CHARS;
        }
      }
    }
  }
  return json;
}
