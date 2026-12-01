import type { Answer } from "../../shared/contracts";

// Questions every interview asks. Each is matched only when the WHOLE spoken question is one of
// these phrasings, so "tell me about yourself and the Kafka project" still takes the normal path.
const INTENTS = [
  {
    id: "introduction",
    question: "Tell me about yourself.",
    match:
      /^(?:tell (?:me|us) (?:a (?:little|bit) )?about yourself|introduce yourself|walk (?:me|us) through your (?:background|resume|cv)|give (?:me|us) a (?:brief |short |quick )?(?:introduction|overview) of (?:yourself|your background))$/,
  },
  {
    id: "strengths",
    question: "What are your greatest strengths?",
    match:
      /^what(?: are|'s| is) your (?:greatest |biggest |main |key |top )?strengths?$/,
  },
  {
    id: "weaknesses",
    question: "What is your greatest weakness?",
    match:
      /^what(?: are|'s| is) your (?:greatest |biggest |main |key )?weakness(?:es)?$/,
  },
  {
    id: "why-hire",
    question: "Why should we hire you?",
    match: /^why should (?:we|i) hire you$/,
  },
  {
    id: "why-interested",
    question: "Why are you interested in this role?",
    match:
      /^why are you interested in (?:this|the) (?:role|position|job|opportunity)$/,
  },
  {
    id: "five-years",
    question: "Where do you see yourself in five years?",
    match: /^where do you see yourself in (?:five|5) years$/,
  },
] as const;

export type PreparedIntent = (typeof INTENTS)[number]["id"];
export const PREPARED_QUESTIONS = INTENTS.map(({ id, question }) => ({
  id,
  question,
}));

export function preparedIntent(question: string): PreparedIntent | undefined {
  const text = question
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/[^a-z0-9' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    // Conversational lead-ins do not change what is asked.
    .replace(
      /^(?:(?:so|ok|okay|alright|right|now|well|and|first|next)\b ?)*(?:(?:can|could|would) you (?:please )?|please |let's start with |let us start with )?/,
      "",
    )
    .trim();
  return INTENTS.find((intent) => intent.match.test(text))?.id;
}

type Entry = { answer: Answer; revision: number };

// Finished, grounded answers built ahead of time. An entry is valid only for the knowledge revision
// it was built against, so any profile, notes or material change makes it a miss.
export class PreparedAnswers {
  private entries = new Map<string, Entry>();
  private key(intent: PreparedIntent, focused: boolean) {
    return `${intent}:${focused ? "focused" : "full"}`;
  }
  clear() {
    this.entries.clear();
  }
  set(
    intent: PreparedIntent,
    focused: boolean,
    revision: number,
    answer: Answer,
  ) {
    this.entries.set(this.key(intent, focused), { answer, revision });
  }
  get(
    question: string,
    focused: boolean,
    revision: number,
  ): Answer | undefined {
    const intent = preparedIntent(question);
    const entry = intent && this.entries.get(this.key(intent, focused));
    if (!entry || entry.revision !== revision) return;
    // Fresh copy: callers mutate published answers (code checks, notes).
    return { ...structuredClone(entry.answer), question };
  }
  get size() {
    return this.entries.size;
  }
}
