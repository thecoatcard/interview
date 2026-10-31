export const isCodingRequest = (question: string) =>
  isCodeDiagnostic(question) ||
  /\b(?:code|coding|implement|implementation|algorithm|debug|program|function|leetcode|SQL)\b|\b(?:two|three)[ -]?sum\b|\bbinary search\b/i.test(
    question,
  );
export function requiresCodeOutput(question: string) {
  if (extractLeetCodeId(question)) return true;
  if (!isCodingRequest(question)) return false;
  if (
    /^(?:(?:can|could|would) you (?:please )?)?(?:explain|review|walk (?:me )?through|why|what (?:does|is)|how does)\b/i.test(
      question.trim(),
    ) &&
    !/\b(?:give|write|show|provide|include|implement|rewrite|convert)\b/i.test(
      question,
    )
  )
    return false;
  if (isCodeDiagnostic(question)) return true;
  return (
    /\b(?:give|write|show|provide|include|implement|generate|solve|rewrite|convert|return)\b|^\s*(?:two|three)[ -]?sum\b|^\s*(?:please\s+)?code\b/i.test(
      question,
    ) ||
    /\bdo you have\b.{0,60}\bcode\b|\b(?:can|could|would) you\b.{0,60}\b(?:code|implement)\b/i.test(
      question,
    )
  );
}
export function extractLeetCodeId(text: string): string | undefined {
  return (
    text.match(/\b(?:leetcode|lc)\s*(?:problem\s*)?#?\s*(\d{1,5})\b/i)?.[1] ??
    text.match(/\b(\d{1,5})\s+(?:(?:on|in|from)\s+)?(?:leetcode|lc)\b/i)?.[1]
  );
}
export const isCodeDiagnostic = (text: string) =>
  /cannot find symbol|__Driver__|(?:compile|compiler|compilation|runtime|syntax|type|reference|index|key|value|attribute)\s*error|\b(?:TypeError|SyntaxError|ReferenceError|Traceback|NullPointerException|IndexOutOfBoundsException)\b|\b(?:wrong answer|test case failed|expected .+ (?:but )?(?:got|received))\b|\b(?:Line|line)\s+\d+\s*[:;]/i.test(
    text,
  );
export const proseOnly = (text: string) =>
  text.replace(/```[\s\S]*?```/g, "").replace(/`[^`]*`/g, "");
export const explicitCareerClaim = (text: string) =>
  /\b(?:my|our) (?:previous |last |current |past )?(?:job|employer|company|career|professional experience|project|team|role)\b|\bI (?:worked (?:at|for)|led \d|managed \d|have \d+ years)|\b(?:at|for) my (?:last|previous)\b/i.test(
    proseOnly(text),
  );
