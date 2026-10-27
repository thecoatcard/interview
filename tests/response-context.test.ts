import { describe, expect, it } from "vitest";
import { buildContext } from "../src/services/interview/pipeline";
import { requestedProgrammingLanguage } from "../src/services/interview/pipeline";
import { profileSchema } from "../src/shared/contracts";

describe("personal example context", () => {
  it("honors an explicit coding language over the profile default", () => {
    const profile = profileSchema.parse({ programmingLanguage: "TypeScript" });
    expect(
      JSON.parse(
        buildContext(profile, "Implement a JavaScript add function.", []),
      ).programmingLanguage,
    ).toBe("JavaScript");
    expect(
      requestedProgrammingLanguage("Regenerate the solution in Python."),
    ).toBe("Python");
    expect(
      requestedProgrammingLanguage("Go through this code."),
    ).toBeUndefined();
  });
  const profile = profileSchema.parse({
    resume:
      "Built Spring Boot APIs; reduced p95 latency by 35% through SQL optimization.",
    projects: "API Platform",
  });
  it.each([
    "Who are you?",
    "Introduce yourself.",
    "Briefly describe my documented Spring Boot project and its measured result.",
    "Tell me about a performance improvement you delivered.",
    "Tell me about leading a migration.",
    "What have you built?",
  ])("provides saved candidate evidence for %s", (question) => {
    const context = JSON.parse(buildContext(profile, question, []));
    expect(context.resume).toBe(profile.resume);
    expect(context.projects).toBe(profile.projects);
  });
  it("does not attach unrelated personal documents for a technical topic prompt", () => {
    const context = JSON.parse(
      buildContext(profile, "Tell me about message queues.", []),
    );
    expect(context.resume).toBeUndefined();
  });
});
