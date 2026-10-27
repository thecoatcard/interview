export const isCodingRequest = (question: string) =>
  /\b(?:code|coding|implement|implementation|algorithm|debug|program|function|leetcode|SQL)\b|\b(?:two|three)[ -]?sum\b|\bbinary search\b/i.test(
    question,
  );
export function requiresCodeOutput(question: string) {
  if (!isCodingRequest(question)) return false;
  if (
    /^(?:(?:can|could|would) you (?:please )?)?(?:explain|review|walk (?:me )?through|why|what does|how does)\b/i.test(
      question.trim(),
    ) &&
    !/\b(?:give|write|show|provide|include|implement|rewrite|convert)\b/i.test(
      question,
    )
  )
    return false;
  return (
    /\b(?:give|write|show|provide|include|implement|generate|solve|rewrite|convert|return)\b|^\s*(?:two|three)[ -]?sum\b/i.test(
      question,
    ) ||
    /\bdo you have\b.{0,60}\bcode\b|\b(?:can|could|would) you\b.{0,60}\b(?:code|implement)\b/i.test(
      question,
    )
  );
}
export const proseOnly = (text: string) =>
  text.replace(/```[\s\S]*?```/g, "").replace(/`[^`]*`/g, "");
export const explicitCareerClaim = (text: string) =>
  /\b(?:my|our) (?:previous |last |current |past )?(?:job|employer|company|career|professional experience|project|team|role)\b|\bI (?:worked (?:at|for)|led \d|managed \d|have \d+ years)|\b(?:at|for) my (?:last|previous)\b/i.test(
    proseOnly(text),
  );
