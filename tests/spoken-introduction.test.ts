import { describe, expect, it, vi } from "vitest";
import { GroundingReviewer } from "../src/services/agent/grounding";
import { AgentKnowledge } from "../src/services/agent/knowledge";
import { buildContext } from "../src/services/interview/pipeline";
import { chatAnswer } from "../src/services/interview/chat-answer";
import { profileSchema } from "../src/shared/contracts";
import type { JsonRequest } from "../src/services/agent/model";
import { Controller } from "../src/main/controller";
import type { LocalStore } from "../src/main/storage";

const profile = profileSchema.parse({
  name: "Alex Example",
  role: "Backend Developer",
  company: "Example Labs",
  resume:
    "ALEX EXAMPLE BACKEND DEVELOPER | JAVA | SPRING BOOT City | contact@example.test | GitHub: https://example.test PROFESSIONAL SUMMARY Backend Developer at Example Labs. Hands-on experience developing RESTful APIs using Java and Spring Boot. Contributed to a Travel Booking platform by implementing booking requests and document submission.",
  summary:
    "Backend Developer at Example Labs. Hands-on experience developing RESTful APIs using Java and Spring Boot.",
  projects:
    "Contributed to a Travel Booking platform by implementing booking requests and document submission.",
});
const knowledge = () =>
  new AgentKnowledge(
    { get: () => undefined, set: () => {}, remove: () => {} },
    () => false,
    () => {},
  );
const question = "tell me about yourself";
const context = () =>
  knowledge().context(buildContext(profile, question, []), profile, question);
const failedReview = {
  safe: false,
  personal: true,
  evidenceIds: [],
  warnings: ["Reviewer returned an invalid evidence reference."],
  clarification: null,
};

describe("spoken introductions", () => {
  it("honors the model's technical role while still checking actual career claims", async () => {
    const json = vi
      .fn()
      .mockResolvedValue({
        safe: false,
        hasPersonalClaims: true,
        issues: ["Invented employment"],
        evidence: [],
        clarification: null,
      }) as JsonRequest;
    const reviewer = new GroundingReviewer(json);
    const technical = {
      ...chatAnswer(
        "How have you used dependency injection?",
        "Dependency injection supplies dependencies from outside a class. For example, pass a repository into a service constructor.",
      ),
      responseRole: "technical" as const,
    };
    const review = await reviewer.check(
      "gemini-3.5-flash-lite",
      technical,
      "{}",
      new AbortController().signal,
    );
    expect(review.safe).toBe(true);
    expect(review.personal).toBe(false);
    expect(json).not.toHaveBeenCalled();
    const claim = await reviewer.check(
      "gemini-3.5-flash-lite",
      { ...technical, answer: "I worked at Invented Company." },
      "{}",
      new AbortController().signal,
    );
    expect(claim.safe).toBe(false);
    expect(claim.personal).toBe(true);
    expect(json).toHaveBeenCalledOnce();
  });
  it("keeps atomic identity and a project available despite large resume excerpts", () => {
    const evidence = knowledge().findEvidence(profile, question);
    expect(evidence.map((e) => e.source)).toEqual(
      expect.arrayContaining([
        "user:name",
        "user:role",
        "user:company",
        "user:projects",
      ]),
    );
  });
  it("renders source-backed speech rather than a resume/header dump after a failed review", () => {
    const reviewer = new GroundingReviewer(vi.fn() as JsonRequest);
    const final = reviewer.finish(
      chatAnswer(question, "I managed 50 engineers."),
      failedReview,
      context(),
    );
    expect(final.answer).toMatch(
      /^I'm Alex Example, a Backend Developer at Example Labs\./,
    );
    expect(final.answer).toContain(
      "I contributed to a Travel Booking platform",
    );
    expect(final.answer).not.toMatch(
      /50|\||contact|https?:|documented|PROFESSIONAL SUMMARY|resume states|evidence/i,
    );
    expect(final.keyPoints).toEqual([]);
  });
  it("accepts whitespace and typographic variations only for the same real source ID", async () => {
    const json = vi.fn().mockResolvedValue({
      safe: true,
      hasPersonalClaims: true,
      issues: [],
      evidence: [
        { id: "real", quote: "Alex’s backend\n project delivered APIs." },
      ],
      clarification: null,
    }) as JsonRequest;
    const reviewer = new GroundingReviewer(json);
    const result = await reviewer.check(
      "gemini-3.5-flash-lite",
      chatAnswer(question, "I delivered APIs."),
      JSON.stringify({
        resumeEvidence: [
          {
            id: "real",
            text: "Alex's backend project delivered APIs.",
            personal: true,
          },
        ],
      }),
      new AbortController().signal,
    );
    expect(result.safe).toBe(true);
    expect(result.evidenceIds).toEqual(["real"]);
  });
  it("never publishes header/contact text even if an AI reviewer calls it safe", async () => {
    const evidence = {
      id: "real",
      text: profile.resume,
      personal: true,
      source: "user:resume",
    };
    const json = vi.fn().mockResolvedValue({
      safe: true,
      hasPersonalClaims: true,
      issues: [],
      evidence: [{ id: "real", quote: profile.resume }],
      clarification: null,
    }) as JsonRequest;
    const result = await new GroundingReviewer(json).check(
      "gemini-3.5-flash-lite",
      chatAnswer(question, profile.resume),
      JSON.stringify({ resumeEvidence: [evidence] }),
      new AbortController().signal,
    );
    expect(result.safe).toBe(false);
    expect(result.warnings.join(" ")).toContain("natural first-person speech");
  });
  it("Fast REST chat repairs a rejected introduction using REST only", async () => {
    const data = new Map<string, unknown>([["profile", profile]]);
    const c = new Controller(
      {
        get: (key: string) => data.get(key),
        set: (key: string, value: unknown) => data.set(key, value),
        remove: (key: string) => data.delete(key),
      } as unknown as LocalStore,
      () => "synthetic",
      "encrypted",
      () => {},
    );
    const evidence = c.knowledge
      .findEvidence(profile, question)
      .find((e) => e.source === "user:name")!;
    const rest = vi
      .spyOn(c.service, "chat")
      .mockResolvedValueOnce("I led 50 engineers.")
      .mockResolvedValueOnce(
        JSON.stringify({
          safe: false,
          hasPersonalClaims: true,
          issues: ["Unsupported leadership claim."],
          evidence: [],
          clarification: null,
        }),
      )
      .mockResolvedValueOnce("I'm Alex Example.")
      .mockResolvedValueOnce(
        JSON.stringify({
          safe: true,
          hasPersonalClaims: true,
          issues: [],
          evidence: [{ id: evidence.id, quote: evidence.text }],
          clarification: null,
        }),
      );
    const sdk = vi.spyOn(c.agentModel, "json");
    await c.chat({ message: question, useContext: true, floating: true });
    expect(rest).toHaveBeenCalledTimes(4);
    expect(c.state.floatingReply?.answer).toBe("I'm Alex Example.");
    expect(sdk).not.toHaveBeenCalled();
    c.stop();
  });
});
