import { describe, expect, it, vi } from "vitest";
import { Controller } from "../src/main/controller";
import type { LocalStore } from "../src/main/storage";
import { chatAnswer } from "../src/services/interview/chat-answer";
import { classifyQuestion } from "../src/services/interview/pipeline";
import { isPersonalExperienceQuestion } from "../src/services/interview/response-policy";
import { requiresCodeOutput } from "../src/shared/request-intent";
import { GroundingReviewer } from "../src/services/agent/grounding";
import type { JsonRequest } from "../src/services/agent/model";
const markdown =
  "I have a lookup table for complements.\n```typescript\nfunction twoSum(nums: number[], target: number): number[] { const seen = new Map<number, number>(); for(let i=0;i<nums.length;i++){const j=seen.get(target-nums[i]);if(j!==undefined)return [j,i];seen.set(nums[i],i);}return []; }\n```\nO(n) time and O(n) space.";
const solution = chatAnswer("give two sum code", markdown);
function fixture() {
  const values = new Map<string, unknown>();
  const c = new Controller(
    {
      get: (key: string) => values.get(key),
      set: (key: string, value: unknown) => values.set(key, value),
      remove: (key: string) => values.delete(key),
    } as unknown as LocalStore,
    () => "synthetic-key",
    "encrypted",
    () => {},
  );
  c.state.settings.codeExecutionEnabled = false;
  return c;
}
function constraint(c: Controller) {
  c.knowledge.addNote({
    text: "Use TypeScript and return original indices.",
    category: "constraint",
    source: "user",
    reviewed: true,
    active: true,
  });
}
describe("coding requests do not become personal-history fallback prose", () => {
  it("keeps a revised technical answer with an honest warning when the AI reviewer still disagrees", () => {
    const result = new GroundingReviewer(vi.fn() as JsonRequest).finish(
      solution,
      {
        safe: false,
        personal: false,
        evidenceIds: [],
        warnings: ["Optional reviewer could not establish the tradeoff."],
        clarification: null,
      },
    );
    expect(result.answer).toBe(solution.answer);
    expect(result.code).toBe(solution.code);
    expect(result.grounding?.status).toBe("unchecked");
  });
  it("separates the pre-code logic from the post-code walkthrough without moving either", async () => {
    const text =
      "First, compute the complement and track original indices.\n```typescript\nfunction twoSum() { return [0, 1]; }\n```\n### Walkthrough\nThe function returns the two original indices.";
    const parsed = chatAnswer("give two sum code", text);
    expect(parsed.answer).toBe(
      "First, compute the complement and track original indices.",
    );
    expect(parsed.codeExplanation).toContain("### Walkthrough");
    expect(parsed.answer).not.toContain("The function returns");
    const c = fixture();
    vi.spyOn(c.service, "chat").mockResolvedValue(text);
    await c.chat({ message: "give two sum code", floating: true });
    expect(c.state.chat.at(-1)?.text?.replace(/\n{2,}/g, "\n")).toBe(text);
    expect(c.state.floatingReply?.codeExplanation).toContain(
      "The function returns",
    );
    c.stop();
  });
  it("keeps the prior code language for a follow-up instead of reverting to the default", async () => {
    const c = fixture();
    const rest = vi
      .spyOn(c.service, "chat")
      .mockResolvedValue(
        "Use a map.\n```java\nint[] twoSum(int[] nums, int target) { return new int[]{0,1}; }\n```",
      );
    await c.chat({ message: "Give two sum code in Java", floating: true });
    await c.chat({ message: "Optimize it", floating: true });
    expect(rest.mock.calls[1][2]).toContain(
      "Use Java as the default code language",
    );
    expect(c.state.settings.defaultCodeLanguage).toBe("TypeScript");
  });
  it("reviews the latest context instead of rejecting a response because a note arrived during generation", async () => {
    const c = fixture();
    const rest = vi
      .spyOn(c.service, "chat")
      .mockImplementationOnce(async () => {
        constraint(c);
        return markdown;
      })
      .mockResolvedValueOnce(
        JSON.stringify({
          safe: true,
          hasPersonalClaims: false,
          issues: [],
          evidence: [],
          clarification: null,
        }),
      );
    await c.chat({ message: "give two sum code", floating: true });
    expect(c.state.error).toBeNull();
    expect(c.state.floatingReply?.code).toContain("twoSum");
    expect(rest.mock.calls[1][1][0].text).toContain("original indices");
  });
  it.each([
    "give two sum code",
    "do you have code for two sum?",
    "write binary search in Java",
    "Implement a queue.",
  ])("routes %s as coding", (question) => {
    expect(classifyQuestion(question)).toBe("coding");
    expect(isPersonalExperienceQuestion(question)).toBe(false);
    expect(requiresCodeOutput(question)).toBe(true);
  });
  it("keeps explanation-only follow-ups as explanations", () => {
    expect(requiresCodeOutput("Explain this two sum code")).toBe(false);
    expect(requiresCodeOutput("Can you explain that code?")).toBe(false);
  });
  it("does not demand resume evidence for solution narration or comments", async () => {
    const json = vi.fn() as JsonRequest;
    const reviewer = new GroundingReviewer(json);
    const result = await reviewer.check(
      "gemini-3.5-flash-lite",
      solution,
      "{}",
      new AbortController().signal,
    );
    expect(result.safe).toBe(true);
    expect(result.personal).toBe(false);
    expect(json).not.toHaveBeenCalled();
    expect(reviewer.finish(solution, result).code).toContain("twoSum");
  });
  it("preserves useful code when an optional constraint check is unavailable", async () => {
    const reviewer = new GroundingReviewer(
      vi.fn().mockRejectedValue(new Error("review offline")) as JsonRequest,
    );
    const result = await reviewer.check(
      "gemini-3.5-flash-lite",
      solution,
      JSON.stringify({
        interviewContext: [{ category: "constraint", text: "Return indices" }],
      }),
      new AbortController().signal,
    );
    const final = reviewer.finish(solution, result);
    expect(final.code).toBe(solution.code);
    expect(final.answer).toContain("lookup table");
    expect(final.grounding?.status).toBe("unchecked");
  });
  it("ignores inactive constraints and AI suggestions as binding requirements", async () => {
    const json = vi.fn() as JsonRequest;
    const reviewer = new GroundingReviewer(json);
    const result = await reviewer.check(
      "gemini-3.5-flash-lite",
      solution,
      JSON.stringify({
        interviewContext: [
          { category: "constraint", active: false, text: "Java only" },
          {
            category: "requirement",
            source: "ai-suggestion",
            text: "Use Python",
          },
        ],
      }),
      new AbortController().signal,
    );
    expect(result.safe).toBe(true);
    expect(json).not.toHaveBeenCalled();
  });
  it("returns fenced REST code in chat and parsed code in floating history", async () => {
    const c = fixture();
    const sdk = vi.spyOn(c.agentModel, "json");
    const rest = vi.spyOn(c.service, "chat").mockResolvedValue(markdown);
    await c.chat({ message: "give two sum code", floating: true });
    expect(c.state.chat.at(-1)?.text).toContain("```typescript");
    expect(c.state.floatingReply?.code).toContain("twoSum");
    expect(c.state.floatingHistory?.[0].answer?.code).toContain("twoSum");
    expect(c.state.error).toBeNull();
    expect(rest).toHaveBeenCalledOnce();
    expect(sdk).not.toHaveBeenCalled();
  });
  it("uses real JSON output mode for REST review and keeps code if that review fails", async () => {
    const c = fixture();
    constraint(c);
    const rest = vi
      .spyOn(c.service, "chat")
      .mockResolvedValueOnce(markdown)
      .mockRejectedValueOnce(new Error("review unavailable"));
    await c.chat({ message: "give two sum code", floating: true });
    expect(rest.mock.calls[1][5]?.responseJsonSchema).toBeTruthy();
    expect(c.state.chat.at(-1)?.text).toContain("function twoSum");
    expect(c.state.floatingReply?.grounding?.status).toBe("unchecked");
    expect(c.state.error).toBeNull();
  });
  it("repairs missing code instead of publishing the reported filler response", async () => {
    const c = fixture();
    const rest = vi
      .spyOn(c.service, "chat")
      .mockResolvedValueOnce(
        "I would work within the stated requirements and validate the approach before relying on a specific implementation.",
      )
      .mockResolvedValueOnce(markdown);
    await c.chat({ message: "give two sum code", floating: true });
    expect(rest).toHaveBeenCalledTimes(2);
    expect(c.state.floatingReply?.code).toContain("twoSum");
    expect(c.state.chat.at(-1)?.text).not.toContain("could not be verified");
  });
  it("repairs a concrete constraint violation in Fast chat without removing the code", async () => {
    const c = fixture();
    constraint(c);
    const rest = vi
      .spyOn(c.service, "chat")
      .mockResolvedValueOnce(markdown)
      .mockResolvedValueOnce(
        JSON.stringify({
          safe: false,
          hasPersonalClaims: false,
          issues: ["Return distinct original indices instead of values."],
          evidence: [],
          clarification: null,
        }),
      )
      .mockResolvedValueOnce(markdown)
      .mockResolvedValueOnce(
        JSON.stringify({
          safe: true,
          hasPersonalClaims: false,
          issues: [],
          evidence: [],
          clarification: null,
        }),
      );
    await c.chat({ message: "give two sum code", floating: true });
    expect(rest).toHaveBeenCalledTimes(4);
    expect(c.state.floatingReply?.code).toContain("twoSum");
    expect(c.state.error).toBeNull();
  });
  it("repairs a missing structured implementation in the SDK answer path", async () => {
    const c = fixture();
    c.state.settings.agentEnabled = false;
    const generate = vi
      .spyOn(c.answers, "answer")
      .mockResolvedValueOnce({ ...solution, code: null })
      .mockResolvedValueOnce(solution);
    const answer = await c.answer({ question: "give two sum code" });
    expect(generate).toHaveBeenCalledTimes(2);
    expect(answer?.code).toContain("twoSum");
    expect(c.state.floatingHistory).toHaveLength(1);
  });
});
