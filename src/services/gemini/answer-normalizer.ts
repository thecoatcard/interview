import { answerSchema, type Answer } from "../../shared/contracts";
import { classifyQuestion } from "../interview/pipeline";
import { detectedCodeLanguage } from "../../shared/code-language";
import { mathToText } from "../../shared/math-text";

export class AnswerFormatError extends Error {
  constructor(public readonly fields: string[]) {
    super("Answer format needs recovery.");
  }
}
const optionalText = (value: unknown) =>
  value === undefined || value === "" ? null : value;
export function normalizeAnswer(raw: string, question: string): Answer {
  if (!raw.trim() || raw.length > 120000)
    throw new AnswerFormatError(["response"]);
  const trimmed = raw.trim().replace(/^\uFEFF/, "");
  const fenced = /^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i.exec(trimmed);
  let decoded: unknown;
  try {
    decoded = JSON.parse(fenced?.[1] ?? trimmed);
  } catch {
    const fenceMatch = /```(?:json)?\s*\n?([\s\S]*?)\n?```/i.exec(trimmed);
    if (fenceMatch) {
      try {
        decoded = JSON.parse(fenceMatch[1].trim());
      } catch {
        // try finding brace bounds
      }
    }
    if (!decoded) {
      const first = trimmed.indexOf("{");
      const last = trimmed.lastIndexOf("}");
      if (first >= 0 && last > first) {
        try {
          decoded = JSON.parse(trimmed.slice(first, last + 1));
        } catch {
          // ignore
        }
      }
    }
    if (!decoded) {
      throw new AnswerFormatError(["json"]);
    }
  }
  if (!decoded || typeof decoded !== "object" || Array.isArray(decoded))
    throw new AnswerFormatError(["response"]);
  const value = decoded as Record<string, unknown>;
  // The request owns the question and successful status. Never accept an explicit error as an answer.
  if (
    value.status !== undefined &&
    value.status !== "success" &&
    value.status !== "ok"
  )
    throw new AnswerFormatError(["status"]);
  const aliases: Record<string, string> = {
    programming: "coding",
    algorithm: "coding",
    algorithms: "coding",
    system_design: "system-design",
    "system design": "system-design",
    behavioural: "behavioral",
    "follow-up": "clarification",
  };
  const category =
    typeof value.category === "string"
      ? value.category.trim().toLowerCase()
      : value.category;

  let code = optionalText(value.code);
  let codeExplanation = value.codeExplanation;
  let answerText =
    typeof value.answer === "string" ? value.answer.trim() : value.answer;

  if (typeof code === "string") {
    const codeFenced = /^```[^\r\n`]*\r?\n([\s\S]*?)\n?```$/.exec(code.trim());
    if (codeFenced) {
      code = codeFenced[1].trimEnd();
    }
  }

  if (!code && typeof answerText === "string") {
    const blockMatch =
      /^[ \t]*```([^\r\n`]*)\r?\n([\s\S]*?)(?:^[ \t]*```[ \t]*$|$)/m.exec(
        answerText,
      );
    if (blockMatch) {
      const pre = answerText.slice(0, blockMatch.index).trim();
      const extractedCode = blockMatch[2].trimEnd();
      const post = answerText
        .slice(blockMatch.index + blockMatch[0].length)
        .trim();
      if (extractedCode) {
        code = extractedCode;
        answerText = pre || "Code solution:";
        if (!codeExplanation && post) {
          codeExplanation = post;
        }
      }
    }
  }

  if (code && typeof answerText === "string" && !codeExplanation) {
    const walkthroughMatch =
      /(?:^|\n)(?:###?\s*(?:Walkthrough|Explanation|Code Explanation|Line[- ]by[- ]line)|(?:Walkthrough|Code Explanation):)\s*\n([\s\S]*)$/i.exec(
        answerText,
      );
    if (walkthroughMatch) {
      codeExplanation = walkthroughMatch[0].trim();
      answerText = answerText.slice(0, walkthroughMatch.index).trim();
    }
  }

  const parsed = answerSchema.safeParse({
    question,
    responseRole: value.responseRole,
    category:
      category === undefined || category === null || category === ""
        ? classifyQuestion(question)
        : (aliases[category as string] ?? category),
    answer: answerText,
    keyPoints: value.keyPoints ?? [],
    code,
    codeExplanation,
    language:
      (typeof code === "string" && detectedCodeLanguage(code)) ||
      optionalText(value.language),
    timeComplexity: optionalText(value.timeComplexity),
    spaceComplexity: optionalText(value.spaceComplexity),
    edgeCases: value.edgeCases ?? [],
    clarifyingNotes: optionalText(value.clarifyingNotes),
    status: "success",
  });
  if (!parsed.success)
    throw new AnswerFormatError(
      [
        ...new Set(
          parsed.error.issues.map(
            (issue) => issue.path.join(".") || "response",
          ),
        ),
      ].slice(0, 12),
    );
  // The model may write math as LaTeX; every prose field is stored as readable text.
  const { data } = parsed;
  const text = <T extends string | null | undefined>(value: T): T =>
    (typeof value === "string" ? mathToText(value) : value) as T;
  return {
    ...data,
    answer: mathToText(data.answer),
    keyPoints: data.keyPoints.map(mathToText),
    codeExplanation: text(data.codeExplanation),
    timeComplexity: text(data.timeComplexity),
    spaceComplexity: text(data.spaceComplexity),
    edgeCases: data.edgeCases.map(mathToText),
    clarifyingNotes: text(data.clarifyingNotes),
  };
}
