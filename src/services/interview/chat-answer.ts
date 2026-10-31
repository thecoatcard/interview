import type { Answer } from "../../shared/contracts";
import { detectedCodeLanguage } from "../../shared/code-language";

export function chatAnswer(
  question: string,
  text: string,
  grounding?: Answer["grounding"],
): Answer {
  const blocks = [
    ...text.matchAll(/^[ \t]*```([^\r\n`]*)\r?\n([\s\S]*?)^[ \t]*```\s*$/gm),
  ];
  const block = blocks.length === 1 ? blocks[0] : undefined;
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
