import { describe, expect, it, vi } from "vitest";
import {
  GroundingReviewer,
  unsupportedPastTechniques,
} from "../src/services/agent/grounding";
import type { JsonRequest } from "../src/services/agent/model";
import {
  interviewResponsePolicy,
  isPersonalExperienceQuestion,
} from "../src/services/interview/response-policy";
import { chatAnswer } from "../src/services/interview/chat-answer";
describe("candidate voice without clarification interruptions", () => {
  it("keeps the reviewed introduction while dropping an unsupported technique sentence", async () => {
    const evidence = {
      id: "resume:1",
      text: "Alex Example built Spring Boot APIs. Reduced query latency by 35%. Skills: Java, SQL, Redis.",
      source: "user:resume",
      personal: true,
    };
    const service = new GroundingReviewer(
      vi.fn().mockResolvedValue({
        safe: true,
        hasPersonalClaims: true,
        issues: [],
        evidence: [{ id: evidence.id, quote: evidence.text }],
        clarification: null,
      }) as JsonRequest,
    );
    const proposed = chatAnswer(
      "Who are you?",
      "- I am Alex Example, and I built Spring Boot APIs.\n- I optimized caching layers using Redis.",
    );
    const result = await service.check(
      "gemini-3.5-flash-lite",
      proposed,
      JSON.stringify({ resumeEvidence: [evidence] }),
      new AbortController().signal,
    );
    const final = service.finish(
      proposed,
      result,
      JSON.stringify({ resumeEvidence: [evidence] }),
    );
    expect(final.answer).toContain("I am Alex Example");
    expect(final.answer).not.toMatch(/caching|Redis/);
    expect(final.grounding?.status).toBe("evidence-linked");
  });
  it("does not turn a skills list and a performance metric into invented implementation methods", () => {
    const evidence = [
      {
        id: "resume:1",
        text: "Alex Example built Spring Boot APIs. Reduced query latency by 35%. Skills: Java, SQL, Redis.",
        source: "user:resume",
        personal: true,
      },
    ];
    expect(
      unsupportedPastTechniques(
        "I optimized database and caching layers using SQL and Redis.",
        evidence,
      ),
    ).toHaveLength(3);
    expect(
      unsupportedPastTechniques(
        "I built Spring Boot APIs and reduced query latency by 35%.",
        evidence,
      ),
    ).toEqual([]);
    expect(
      unsupportedPastTechniques(
        "For this scenario, I would use Redis caching.",
        evidence,
      ),
    ).toEqual([]);
  });
  it.each([
    "Who are you?",
    "Tell me something about yourself.",
    "Introduce yourself.",
  ])("grounds the candidate introduction: %s", (question) => {
    expect(isPersonalExperienceQuestion(question)).toBe(true);
    expect(interviewResponsePolicy).toContain(
      "Only in candidate mode, speak in the first person",
    );
    expect(interviewResponsePolicy).toContain(
      "Choose the most relevant documented project yourself",
    );
  });
  it("replaces a clarification request with available resume evidence without inventing details", () => {
    const service = new GroundingReviewer(vi.fn() as JsonRequest);
    const output = service.finish(
      chatAnswer("Tell me about my project", "Which project should I use?"),
      {
        safe: true,
        personal: true,
        evidenceIds: [],
        warnings: [],
        clarification: null,
      },
      JSON.stringify({
        resumeEvidence: [
          {
            id: "resume:project",
            text: "I built Spring Boot APIs and reduced query latency by 35%.",
            source: "user:resume",
            personal: true,
          },
        ],
      }),
    );
    expect(output.answer).toContain("35%");
    expect(output.answer).not.toContain("?");
    expect(output.grounding?.status).toBe("evidence-linked");
  });
  it("does not publish generic filler as a successful answer when unsupported claims remain", () => {
    const service = new GroundingReviewer(vi.fn() as JsonRequest);
    expect(() =>
      service.finish(
        chatAnswer("Describe leading a team", "I led 50 people."),
        {
          safe: false,
          personal: true,
          evidenceIds: [],
          warnings: ["Unsupported personal claim"],
          clarification: "Which team?",
        },
        "{}",
      ),
    ).toThrow(/could not be grounded/);
  });
});
