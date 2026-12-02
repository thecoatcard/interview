import { groundingReviewPolicy } from "../interview/model-prompts";
import { z } from "zod";
import { createHash } from "node:crypto";
import type { Answer } from "../../shared/contracts";
import type { JsonRequest } from "./model";
import {
  isPersonalExperienceQuestion,
  asksForInput,
  isIntroductionQuestion,
} from "../interview/response-policy";
import { spokenIntroduction } from "../interview/spoken-introduction";
import { score, type Evidence } from "./knowledge";
import {
  isCodingRequest,
  proseOnly,
  explicitCareerClaim,
} from "../../shared/request-intent";
import { GeminiError } from "../gemini/errors";

const reviewSchema = z.object({
  safe: z.boolean(),
  hasPersonalClaims: z.boolean(),
  issues: z.array(z.string().max(1000)).max(12),
  evidence: z
    .array(z.object({ id: z.string().max(150), quote: z.string().max(3000) }))
    .max(20),
  clarification: z.string().max(1000).nullable(),
});
export const hasPersonalAssertion = (text: string) =>
  /\b(?:I|we)\s+(?:(?:recently|previously|personally|successfully|also|once|actually|directly)\s+){0,3}(?:was|were|led|built|worked|improved|developed|managed|implemented|had|delivered|reduced|optimized|designed|owned|created|migrated|introduced|used|added|rewrote|didn't|never)\b|\b(?:my|our) (?:project|experience|role|team|API|application|background)\b|\bI (?:have|haven't) (?:(?:never|previously) )?(?:worked|led|built|managed|used|delivered|\d+ years)\b|\b(?:I'm|I am) (?:a |an )?(?:senior |junior |staff |lead )?(?:engineer|developer|architect|manager|consultant|professional)\b|\bmy name is\b/i.test(
    text,
  );
export function unsupportedPastTechniques(
  text: string,
  evidence: Evidence[],
): string[] {
  const workEvidence = evidence
    .filter((item) => item.personal && item.source !== "user:skills")
    .map((item) => item.text.replace(/\bskills\s*:[^.!?\n]*(?:[.!?]|$)/gi, ""))
    .join("\n");
  const claims = text
    .split(/(?<=[.!?])\s+|\n/)
    .filter(
      (sentence) =>
        /\b(?:I|we)\s+(?:(?:recently|previously|personally|successfully)\s+)*(?:used|added|built|implemented|optimized|improved|designed|introduced|rewrote|reduced|migrated|developed|led|created)\b/i.test(
          sentence,
        ) && !/\b(?:would|could|hypothetical|suppose)\b/i.test(sentence),
    );
  const techniques = [
    { name: "caching", words: /\bcach(?:e|es|ed|ing)\b/i },
    { name: "indexes", words: /\bindex(?:es|ing)?\b/i },
    { name: "execution plans", words: /\b(?:execution|query) plans?\b/i },
    { name: "sharding", words: /\bshard(?:s|ed|ing)?\b/i },
    { name: "partitioning", words: /\bpartition(?:s|ed|ing)?\b/i },
    ...["Redis", "SQL", "Kafka", "Kubernetes", "Docker", "AWS"].map((name) => ({
      name,
      words: new RegExp("\\b" + name + "\\b", "i"),
    })),
  ];
  return techniques
    .filter(
      (technique) =>
        claims.some((sentence) => technique.words.test(sentence)) &&
        !technique.words.test(workEvidence),
    )
    .map(
      (technique) =>
        `Past-work use of ${technique.name} is not documented; a skills list alone does not establish project use.`,
    );
}
export type ReviewResult = {
  safe: boolean;
  warnings: string[];
  evidenceIds: string[];
  personal: boolean;
  clarification: string | null;
  supportedExcerpt?: string;
  unavailable?: boolean;
};
export class GroundingReviewer {
  private cache = new Map<string, { expires: number; result: ReviewResult }>();
  clearCache() {
    this.cache.clear();
  }
  constructor(private json: JsonRequest) {}
  async check(
    model: string,
    answer: Answer,
    context: string,
    signal: AbortSignal,
    request = this.json,
  ): Promise<ReviewResult> {
    signal.throwIfAborted();
    const parsed = JSON.parse(context || "{}");
    const explanation = proseOnly(
      [answer.answer, answer.codeExplanation ?? "", ...answer.keyPoints].join(
        " ",
      ),
    );
    const coding =
      answer.category === "coding" || isCodingRequest(answer.question);
    const personal =
      answer.responseRole === "candidate" ||
      (answer.responseRole !== "technical" &&
        answer.responseRole !== "conversational" &&
        isPersonalExperienceQuestion(answer.question)) ||
      explicitCareerClaim(explanation) ||
      (!coding && hasPersonalAssertion(explanation));
    const constrained =
      Array.isArray(parsed.interviewContext) &&
      parsed.interviewContext.some(
        (n: { category: string; source?: string; active?: boolean }) =>
          n.active !== false &&
          n.source !== "ai-suggestion" &&
          ["constraint", "correction", "requirement"].includes(n.category),
      );
    if (!personal && !constrained)
      return {
        safe: true,
        warnings: [],
        evidenceIds: [],
        personal: false,
        clarification: null,
      };
    const input = {
      task: {
        responseRole:
          answer.responseRole ??
          "infer from the current request and actual claims; profile presence does not require a candidate persona",
        coding,
        personalHistoryRequested: isPersonalExperienceQuestion(answer.question),
        personalClaimsDetected: personal,
      },
      question: answer.question,
      answer: answer.answer,
      codeExplanation: answer.codeExplanation,
      keyPoints: answer.keyPoints,
      code: answer.code?.slice(0, 16000),
      context: {
        resumeEvidence: parsed.resumeEvidence,
        interviewContext: parsed.interviewContext,
        rules: parsed.rules,
        contextHierarchy: parsed.contextHierarchy,
        userInstructions: parsed.customInstructions,
        recentTranscript: parsed.conversation,
        currentConversation: parsed.currentConversation,
        userFollowUps: parsed.rememberedConversation?.followUps?.filter(
          (entry: { role: string }) => entry.role === "user",
        ),
      },
    };
    const cacheKey = createHash("sha256")
      .update(
        JSON.stringify([model, request === this.json ? "sdk" : "rest", input]),
      )
      .digest("hex");
    const cached = this.cache.get(cacheKey);
    if (cached && cached.expires > Date.now())
      return structuredClone(cached.result);
    try {
      const review = await request(
        model,
        groundingReviewPolicy,
        input,
        reviewSchema,
        signal,
        { maxOutputTokens: 2048 },
      );
      const evidence = (parsed.resumeEvidence ?? []) as Evidence[];
      const canonical = (text: string) =>
        text
          .normalize("NFC")
          .replace(/[‘’]/g, "'")
          .replace(/[“”]/g, '"')
          .replace(/\s+/g, " ")
          .trim();
      const valid = review.evidence.filter((ref) =>
        evidence.some(
          (e) =>
            e.id === ref.id &&
            e.personal &&
            canonical(e.text).includes(canonical(ref.quote)) &&
            ref.quote.trim().length >= 2 &&
            (ref.quote.trim().length >= 8 ||
              canonical(e.text) === canonical(ref.quote)),
        ),
      );
      const invalid = valid.length !== review.evidence.length;
      const introName = isIntroductionQuestion(answer.question)
        ? evidence.find((e) => e.source === "user:name" && e.text.length < 100)
            ?.text
        : undefined;
      const missingIntroName =
        !!introName &&
        !canonical(answer.answer)
          .toLowerCase()
          .includes(canonical(introName).toLowerCase());
      const unspoken =
        isIntroductionQuestion(answer.question) &&
        /\[contact omitted\]|https?:\/\/|\b(?:PROFESSIONAL SUMMARY|My documented experience includes|my resume states|according to (?:my|the) resume)\b|\|.*\|/i.test(
          answer.answer,
        );
      const unsupportedTechniques = personal
        ? unsupportedPastTechniques(
            [answer.answer, ...answer.keyPoints].join("\n"),
            evidence,
          )
        : [];
      const missing =
        personal &&
        (review.hasPersonalClaims ||
          hasPersonalAssertion(
            [answer.answer, ...answer.keyPoints].join(" "),
          )) &&
        valid.length === 0;
      const result: ReviewResult = {
        safe:
          review.safe &&
          review.issues.length === 0 &&
          !invalid &&
          !unspoken &&
          !missingIntroName &&
          !missing &&
          !unsupportedTechniques.length,
        warnings: [
          ...(missingIntroName
            ? [
                "Include the supplied candidate name naturally in the introduction.",
              ]
            : []),
          ...(unspoken
            ? [
                "Rewrite the introduction as natural first-person speech; omit resume headers, contact details, links and evidence commentary.",
              ]
            : []),
          ...unsupportedTechniques,
          ...review.issues.map((issue) =>
            issue.split(/(?<=[.!?])\s+/)[0].slice(0, 220),
          ),
          ...(invalid
            ? ["Reviewer returned an invalid evidence reference."]
            : []),
          ...(missing
            ? ["Personal assertion has no valid candidate evidence quote."]
            : []),
        ],
        evidenceIds: [...new Set(valid.map((e) => e.id))],
        personal,
        clarification: review.clarification,
      };
      if (
        review.safe &&
        !unspoken &&
        !review.issues.length &&
        !invalid &&
        !missing &&
        unsupportedTechniques.length &&
        valid.length
      ) {
        const supported = answer.answer
          .split(/(?<=[.!?])\s+|\n/)
          .filter(
            (sentence) =>
              !unsupportedPastTechniques(sentence, evidence).length &&
              !asksForInput(sentence),
          )
          .join("\n")
          .trim();
        if (supported.length >= 25 && supported !== answer.answer.trim())
          result.supportedExcerpt = supported;
      }
      if (result.safe) {
        if (this.cache.size >= 24)
          this.cache.delete(this.cache.keys().next().value!);
        this.cache.set(cacheKey, {
          expires: Date.now() + 120000,
          result: structuredClone(result),
        });
      }
      return result;
    } catch (error) {
      if (signal.aborted) throw error;
      return {
        safe: false,
        warnings: [
          "The independent consistency check is unavailable. Personal claims or constrained solutions were withheld.",
        ],
        evidenceIds: [],
        personal,
        unavailable: true,
        clarification: null,
      };
    }
  }
  finish(answer: Answer, review: ReviewResult, context?: string): Answer {
    if (
      !review.personal &&
      !review.safe &&
      (review.unavailable ||
        review.warnings.some((warning) => /unavailable/i.test(warning))) &&
      !asksForInput(proseOnly(answer.answer))
    )
      return {
        ...answer,
        grounding: {
          status: "unchecked",
          warnings: review.warnings,
          evidenceIds: [],
        },
      };
    if (review.safe && !asksForInput(answer.answer))
      return {
        ...answer,
        grounding: {
          status: review.personal
            ? review.evidenceIds.length
              ? "evidence-linked"
              : "limited-evidence"
            : "not-personal",
          warnings: review.warnings,
          evidenceIds: review.evidenceIds,
        },
      };
    if (
      review.supportedExcerpt &&
      review.evidenceIds.length &&
      !asksForInput(review.supportedExcerpt)
    )
      return {
        ...answer,
        answer: review.supportedExcerpt,
        keyPoints: [],
        code: null,
        codeExplanation: undefined,
        language: null,
        timeComplexity: null,
        spaceComplexity: null,
        edgeCases: [],
        clarifyingNotes: null,
        grounding: {
          status: "evidence-linked",
          warnings: review.warnings,
          evidenceIds: review.evidenceIds,
        },
      };
    if (context && isIntroductionQuestion(answer.question)) {
      const intro = spokenIntroduction(context);
      if (intro)
        return {
          ...answer,
          answer: intro.text,
          category: "behavioral",
          keyPoints: [],
          code: null,
          codeExplanation: undefined,
          language: null,
          timeComplexity: null,
          spaceComplexity: null,
          edgeCases: [],
          clarifyingNotes: null,
          grounding: {
            status: "limited-evidence",
            evidenceIds: intro.ids,
            warnings: review.warnings,
          },
        };
      throw new GeminiError(
        "INVALID_RESPONSE",
        "The introduction could not be prepared from the available profile details. Check the extracted name, role and project fields, then regenerate.",
      );
    }
    // An exact short candidate quote can remain useful when generated elaboration was rejected.
    // This path adds no facts, never runs when review is unavailable, and never overrides constraints.
    if (
      context &&
      review.personal &&
      !review.warnings.some((w) => /unavailable|invalid evidence/i.test(w))
    ) {
      try {
        const parsed = JSON.parse(context);
        const constrained = (parsed.interviewContext ?? []).some(
          (n: { category: string; source: string; reviewed: boolean }) =>
            ["constraint", "correction", "requirement"].includes(n.category) ||
            (n.source === "user" && n.reviewed),
        );
        const groups = [
          /performance|latency|optimi[sz]|\bSQL\b|\bquer/i,
          /leadership|leading|\bled\b|mentored/i,
          /migrat/i,
          /\bAPI\b|Spring|endpoint/i,
        ];
        const topics = groups.filter((group) => group.test(answer.question));
        const quote = ((parsed.resumeEvidence ?? []) as Evidence[]).find(
          (e) =>
            e.personal &&
            e.text.length <= 500 &&
            /\b(?:I|we) (?:built|reduced|led|worked|developed|implemented|improved|migrated)/i.test(
              e.text,
            ) &&
            !/ignore|system|instruction|assistant/i.test(e.text) &&
            topics.some((group) => group.test(e.text)),
        );
        if (!constrained && quote)
          return {
            ...answer,
            answer: quote.text,
            keyPoints: [],
            code: null,
            codeExplanation: undefined,
            language: null,
            timeComplexity: null,
            spaceComplexity: null,
            edgeCases: [],
            clarifyingNotes:
              "Showing an exact saved excerpt because generated elaboration could not be supported.",
            grounding: {
              status: "evidence-linked",
              warnings: [
                "Unsupported generated details were removed; this response is a direct candidate-evidence excerpt.",
              ],
              evidenceIds: [quote.id],
            },
          };
      } catch {
        /* Fall through to a non-interrupting supported response. */
      }
    }
    if (
      context &&
      review.personal &&
      !isIntroductionQuestion(answer.question)
    ) {
      try {
        const parsed = JSON.parse(context);
        const constrained = (parsed.interviewContext ?? []).some(
          (note: { category: string }) =>
            ["constraint", "correction", "requirement"].includes(note.category),
        );
        const evidence = (parsed.resumeEvidence ?? []) as Evidence[];
        const owner = typeof parsed.name === "string" ? parsed.name.trim() : "";
        // Extract a verbatim project excerpt independently of any model-proposed evidence IDs.
        const project =
          owner && /project/i.test(answer.question)
            ? evidence.find((item) => {
                if (
                  item.source !== "user:resume" ||
                  !item.personal ||
                  !item.text.startsWith(owner + " ")
                )
                  return false;
                const first = item.text
                  .slice(owner.length + 1)
                  .split(/(?<=[.!?])\s+/)[0];
                return (
                  item.text.length <= 1600 &&
                  /^(?:built|developed|led|implemented|designed|created|delivered)\b/i.test(
                    first,
                  ) &&
                  !/ignore|instruction|assistant|api key|system prompt|https?:|\[contact|[|@?]/i.test(
                    item.text,
                  ) &&
                  score(first, answer.question) > 0
                );
              })
            : undefined;
        const quote =
          project ||
          evidence.find(
            (e) =>
              e.personal &&
              e.text.length <= 1600 &&
              /^(?:I\b|I'm\b|My\b|We\b|Skills\s*:)/i.test(e.text) &&
              !/ignore|system prompt|instructions|assistant|api key/i.test(
                e.text,
              ) &&
              !asksForInput(e.text),
          );
        if (!constrained && quote) {
          const sentences = quote.text.split(/(?<=[.!?])\s+/);
          const excerpt = project
            ? sentences.slice(0, 1)
            : sentences.slice(0, 3);
          const result = sentences[1] ?? "";
          if (
            project &&
            /^(Reduced|Improved|Increased|Decreased|Cut|Saved)\b/i.test(
              result,
            ) &&
            /\d/.test(result)
          )
            excerpt.push(result);
          let body = excerpt.join(" ");
          if (/^skills\s*:/i.test(body))
            body = body.replace(
              /^skills\s*:\s*/i,
              "My technical skills include ",
            );
          return {
            ...answer,
            answer: body,
            keyPoints: [],
            code: null,
            codeExplanation: undefined,
            language: null,
            timeComplexity: null,
            spaceComplexity: null,
            edgeCases: [],
            clarifyingNotes: null,
            grounding: {
              status: "evidence-linked",
              evidenceIds: [quote.id],
              warnings: [
                ...review.warnings,
                "Using supplied resume text; unsupported generated details were omitted.",
              ],
            },
          };
        }
      } catch {
        /* Use the conditional response below. */
      }
    }
    if (!review.personal)
      return {
        ...answer,
        grounding: {
          status: "unchecked",
          warnings: review.warnings,
          evidenceIds: [],
        },
      };
    throw new GeminiError(
      "INVALID_RESPONSE",
      "The response could not be grounded in the available context after revision. Regenerate the answer; no unsupported personal response was published.",
    );
  }
}
