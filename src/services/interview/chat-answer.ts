import type { Answer } from "../../shared/contracts";
import { detectedCodeLanguage } from "../../shared/code-language";
import { isCodingRequest } from "../../shared/request-intent";

// A short illustrative snippet stays inline in the reply; only a real code solution gets the
// separate code panel (language picker, test status).
const SOLUTION_MIN_LINES = 6;
const DEFINES_CODE =
  /\b(?:def|function|class|func|fn|fun|interface|struct|impl)\s+\w+|=>/;
const isSolution = (code: string) =>
  DEFINES_CODE.test(code) ||
  code.split(/\r?\n/).filter((line) => line.trim()).length >=
    SOLUTION_MIN_LINES;

export function chatAnswer(
  question: string,
  text: string,
  grounding?: Answer["grounding"],
): Answer {
  const blocks = [
    ...text.matchAll(/^[ \t]*```([^\r\n`]*)\r?\n([\s\S]*?)^[ \t]*```\s*$/gm),
  ];
  const only = blocks.length === 1 ? blocks[0] : undefined;
  const block =
    only && (isCodingRequest(question) || isSolution(only[2]))
      ? only
      : undefined;
  return {
    question: question.slice(0, 6000),
    category: block ? "coding" : "general",
    answer: block
      ? text.slice(0, block.index).trim() || "Code solution:"
      : text,
    code: block?.[2].trimEnd() ?? null,
    codeExplanation: block
      ? text.slice(block.index! + block[0].length).trim() || undefined
      : undefined,
    language:
      (block && detectedCodeLanguage(block[2])) || block?.[1].trim() || null,
    status: "success",
    keyPoints: [],
    edgeCases: [],
    timeComplexity: null,
    spaceComplexity: null,
    clarifyingNotes: null,
    grounding,
  };
}
