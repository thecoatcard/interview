import type {
  Profile,
  Segment,
  Answer,
  ConversationContext,
} from "../../shared/contracts";
import { contextForPrompt } from "./conversation-context";
export function normalizeTranscript(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 6000);
}
export function classifyQuestion(text: string): Answer["category"] {
  if (
    /system design|design (?:a|an|the)|scalab|architecture|load balanc/i.test(
      text,
    )
  )
    return "system-design";
  if (
    /implement|write.*(?:code|function|query)|algorithm|debug|SQL|complexity|program/i.test(
      text,
    )
  )
    return "coding";
  if (
    /tell me about a time|conflict|achievement|challenge|strength|weakness|yourself/i.test(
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
        !/^(?:what|why|how|can|could|would|do|does|is|are|tell|explain|describe|implement|write|design|compare|and|also|simplify|optimi[sz]e|elaborate|give|rewrite)\b/i.test(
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
    conversation: segments
      .slice(-6)
      .map((s) => s.text)
      .join("\n")
      .slice(-6000),
    previousAnswers: previous
      .slice(-2)
      .map((a) => ({ question: a.question, answer: a.answer.slice(0, 1500) })),
    ...(memory ? { rememberedConversation: contextForPrompt(memory) } : {}),
  };
  if (
    category === "behavioral" ||
    /experience|project|resume|yourself/i.test(question)
  )
    Object.assign(context, {
      name: profile.name,
      projects: profile.projects.slice(0, 6000),
      achievements: profile.achievements.slice(0, 3000),
      resume: profile.resume.slice(0, 8000),
    });
  if (category === "coding")
    context.programmingLanguage = profile.programmingLanguage;
  if (["technical", "system-design", "general"].includes(category))
    context.jobDescription = profile.jobDescription.slice(0, 5000);
  return JSON.stringify(context);
}
