import type { Evidence } from "../agent/knowledge";

// Last-resort rendering of supplied facts, without another model call or a raw resume dump.
export function spokenIntroduction(
  context: string,
): { text: string; ids: string[] } | undefined {
  const data = JSON.parse(context);
  if (
    (data.interviewContext ?? []).some(
      (n: { active?: boolean; source?: string; category: string }) =>
        n.active !== false &&
        n.source !== "ai-suggestion" &&
        ["constraint", "correction", "requirement"].includes(n.category),
    )
  )
    return;
  const evidence: Evidence[] = (data.resumeEvidence ?? []).filter(
    (e: Evidence) => e.personal,
  );
  const used = new Set<string>();
  const atomic = (field: string, max: number) => {
    const item = evidence.find(
      (e) =>
        e.source === `user:${field}` &&
        e.text.length <= max &&
        !/[|\n@]|https?:|\[contact|ignore|instruction|system prompt/i.test(
          e.text,
        ),
    );
    if (item) {
      used.add(item.id);
      return item.text.replace(/[.!]+$/, "").trim();
    }
  };
  const name = atomic("name", 100),
    role = atomic("role", 120),
    company = atomic("company", 120);
  const parts: string[] = [];
  if (name)
    parts.push(
      `I'm ${name}${role ? `, ${/^[aeiou]/i.test(role) ? "an" : "a"} ${role}${company ? ` at ${company}` : ""}` : ""}.`,
    );
  else if (role)
    parts.push(
      `I'm ${/^[aeiou]/i.test(role) ? "an" : "a"} ${role}${company ? ` at ${company}` : ""}.`,
    );
  const spoken = (sentence: string): string | undefined => {
    const value = sentence.trim().replace(/^[-•]\s*/, "");
    if (
      value.length < 20 ||
      value.length > 500 ||
      /[|@]|https?:|\[contact|ignore|instruction|system prompt|\?|\b(?:contact|github|linkedin)\b/i.test(
        value,
      )
    )
      return;
    if (
      /^(?:I (?:built|developed|contributed|implemented|worked|have|led|managed|designed|created|engineered|architected|delivered|optimized)|My (?:work|technical skills|experience|background))/i.test(
        value,
      )
    )
      return value;
    if (
      /^(?:Contributed|Developed|Built|Implemented|Worked|Designed|Reduced|Led|Managed|Engineered|Architected|Created|Spearheaded|Delivered|Maintained|Optimized|Automated|Founded|Integrated|Resolved|Deployed)\b/i.test(
        value,
      )
    )
      return "I " + value[0].toLowerCase() + value.slice(1);
    if (/^Hands-on experience\b/i.test(value))
      return "I have " + value[0].toLowerCase() + value.slice(1);
    if (/^Experienced in\b/i.test(value))
      return "I have experience in" + value.slice(14);
    if (
      !role &&
      /^(?:Backend|Frontend|Full[- ]stack|Software|Java|Senior|Junior) (?:Developer|Engineer)\b/i.test(
        value,
      )
    )
      return "I'm a " + value;
  };
  const candidates = [...evidence].sort(
    (a, b) =>
      Number(b.source === "user:summary" || b.source === "user:projects") -
      Number(a.source === "user:summary" || a.source === "user:projects"),
  );
  for (const item of candidates) {
    const source = item.text
      .replace(/^[\s\S]*?(?:PROFESSIONAL\s+)?SUMMARY\s*/i, "")
      .replace(/^[\s\S]*?(?:ABOUT\s+ME|PROFILE)\s*/i, "")
      .split(
        /\b(?:TECHNICAL\s+SKILLS|SKILLS|WORK\s+EXPERIENCE|EXPERIENCE|EMPLOYMENT|EDUCATION|CERTIFICATIONS)\b/i,
      )[0];
    for (const sentence of source.split(/(?<=[.!?])\s+|\n/)) {
      const body = spoken(sentence);
      if (!body || parts.some((p) => p.toLowerCase() === body.toLowerCase()))
        continue;
      parts.push(/[.!]$/.test(body) ? body : body + ".");
      used.add(item.id);
      if (parts.length >= 3 || parts.join(" ").split(/\s+/).length >= 100)
        break;
    }
    if (parts.length >= 3 || parts.join(" ").split(/\s+/).length >= 100) break;
  }
  return parts.length && used.size
    ? { text: parts.join(" "), ids: [...used] }
    : undefined;
}
