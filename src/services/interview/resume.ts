import { resumeExtractionPolicy } from "./model-prompts";
import { z } from "zod";
import { resumeFactSchema, type Profile } from "../../shared/contracts";
import type { JsonRequest } from "../agent/model";

export const extractedResumeSchema = z.object({
  facts: z.array(resumeFactSchema).max(80),
  profile: z
    .object({
      name: z.string().max(160).nullable().default(null),
      role: z.string().max(240).nullable().default(null),
      company: z.string().max(240).nullable().default(null),
      experience: z.string().max(500).nullable().default(null),
      skills: z.array(z.string().min(1).max(160)).max(100).default([]),
      summaryFactIndexes: z
        .array(z.number().int().min(0).max(79))
        .max(4)
        .default([]),
      additionalNoteQuotes: z.array(z.string().max(2000)).max(10).default([]),
    })
    .default({
      name: null,
      role: null,
      company: null,
      experience: null,
      skills: [],
      summaryFactIndexes: [],
      additionalNoteQuotes: [],
    }),
});
export const normalizedResumeText = (text: string) =>
  text
    .normalize("NFC")
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[\u00A0\u200B\uFEFF]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
// A model's labels help retrieval; only a quote verified against the actual resume is personal evidence.
export function verifiedResumeFacts(
  text: string,
  facts: z.infer<typeof resumeFactSchema>[],
) {
  const source = normalizedResumeText(text);
  const sourceLower = source.toLowerCase();
  const seen = new Set<string>();
  return facts
    .filter((fact) => {
      const quote = normalizedResumeText(fact.sourceQuote);
      if (quote.length < 2) return false;
      const quoteLower = quote.toLowerCase();
      if (!sourceLower.includes(quoteLower) || seen.has(quoteLower)) return false;
      seen.add(quoteLower);
      return true;
    })
    .map((fact) => ({
      ...fact,
      sourceQuote: normalizedResumeText(fact.sourceQuote),
    }));
}
export const resumeContentFields = [
  "name",
  "role",
  "company",
  "experience",
  "skills",
  "summary",
  "projects",
  "achievements",
  "education",
  "certifications",
  "notes",
  "instructions",
] as const;
export function resumeProfileFields(
  text: string,
  extracted: z.infer<typeof extractedResumeSchema>,
): Pick<Profile, (typeof resumeContentFields)[number]> {
  const source = normalizedResumeText(text);
  const sourceLower = source.toLowerCase();
  const facts = verifiedResumeFacts(text, extracted.facts);
  const groups = (category: (typeof facts)[number]["category"]) => [
    ...new Set(
      facts
        .filter((fact) => fact.category === category)
        .map((fact) => fact.sourceQuote),
    ),
  ];
  const atomic = (value: string | null | undefined) => {
    if (!value) return "";
    const norm = normalizedResumeText(value);
    if (!norm) return "";
    const normLower = norm.toLowerCase();
    // For short tokens (e.g. "C", "Go", "R", "SQL"), require word boundary match so it doesn't match inside a word
    if (norm.length <= 3) {
      const escaped = normLower.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const regex = new RegExp(`\\b${escaped}\\b`, "i");
      if (!regex.test(source)) return "";
    } else {
      if (!sourceLower.includes(normLower)) return "";
    }
    return norm;
  };
  const list = (values: string[]) =>
    values
      .map((value) => "• " + value)
      .join("\n")
      .slice(0, 30000);
  const selectedSummary = (extracted.profile?.summaryFactIndexes ?? [])
    .map((index) => extracted.facts[index])
    .filter(
      (fact) =>
        fact &&
        facts.some(
          (valid) =>
            normalizedResumeText(valid.sourceQuote).toLowerCase() ===
            normalizedResumeText(fact.sourceQuote).toLowerCase(),
        ),
    )
    .map((fact) => normalizedResumeText(fact.sourceQuote));
  const skills = [
    ...new Set((extracted.profile?.skills ?? []).map(atomic).filter(Boolean)),
  ];
  const notes = (extracted.profile?.additionalNoteQuotes ?? [])
    .map(atomic)
    .filter(Boolean);
  return {
    name: atomic(extracted.profile?.name),
    role: atomic(extracted.profile?.role),
    company: atomic(extracted.profile?.company),
    experience:
      atomic(extracted.profile?.experience) ||
      groups("experience").slice(0, 2).join("\n"),
    skills: skills.length ? skills.join(", ") : groups("skill").join(", "),
    summary: [
      ...new Set(
        selectedSummary.length
          ? selectedSummary
          : groups("background").length || groups("experience").length
            ? [...groups("background").slice(0,2), ...groups("experience").slice(0,1)]
            : [...groups("project").slice(0,1), ...groups("skill").slice(0,1)],
      ),
    ]
      .slice(0, 4)
      .join("\n"),
    projects: list(groups("project")),
    achievements: list(groups("achievement")),
    education: list(groups("education")),
    certifications: list(groups("certification")),
    notes: notes.length ? list(notes) : list(groups("experience")),
    instructions:
      "Answer in first person using the saved profile and the current conversation transcript. Select the most relevant documented project automatically. Keep explanations practical and concise. Solve technical and coding requests directly. Do not invent personal history, implementation details or outcomes, and do not interrupt answers with clarification questions.",
  };
}
export async function extractResume(
  json: JsonRequest,
  model: string,
  text: string,
  signal: AbortSignal,
) {
  const result = await json(
    model,
    resumeExtractionPolicy,
    { resume: text },
    extractedResumeSchema,
    signal,
    { maxOutputTokens: 12000 },
  );
  const facts = verifiedResumeFacts(text, result.facts);
  if (!facts.length)
    throw new Error(
      "No source-backed facts were extracted. Check the resume text and retry.",
    );
  return { facts, fields: resumeProfileFields(text, result) };
}
