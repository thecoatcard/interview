import { describe, expect, it } from "vitest";
import {
  responseModeInstruction,
  behavioralQuestionPolicy,
  systemDesignQuestionPolicy,
} from "../src/services/interview/model-prompts";
import { answerToMarkdown } from "../src/renderer/components";
import { supportedCodeLanguages } from "../src/shared/code-language";
import type { Answer } from "../src/shared/contracts";

describe("audit and UX improvement contracts", () => {
  it("provides tailored response mode instructions", () => {
    expect(responseModeInstruction("quick")).toContain("2-4 sentences");
    expect(responseModeInstruction("detailed")).toContain("tradeoffs");
    expect(responseModeInstruction("code-focus")).toContain("complete, working code");
    expect(responseModeInstruction("mock")).toContain("probing questions");
    expect(responseModeInstruction("balanced")).toBe("");
    expect(responseModeInstruction("unknown")).toBe("");
  });

  it("verifies behavioral and system design prompt policies exist and contain key instructions", () => {
    expect(behavioralQuestionPolicy).toContain("STAR");
    expect(behavioralQuestionPolicy).toContain("[your specific project]");
    expect(behavioralQuestionPolicy).toContain("Do not invent specific employers");

    expect(systemDesignQuestionPolicy).toContain("High-level architecture");
    expect(systemDesignQuestionPolicy).toContain("Data model and API design");
    expect(systemDesignQuestionPolicy).toContain("60-second interview presentation summary");
  });

  it("formats structured answers as clean markdown", () => {
    const sampleAnswer: Answer = {
      question: "Two Sum",
      category: "coding",
      answer: "Use a hash map to look up complements in O(n) time.",
      keyPoints: ["Check complement before insert"],
      code: "function twoSum(nums, target) { return [0, 1]; }",
      codeExplanation: "Iterate through the array and check map.",
      language: "TypeScript",
      timeComplexity: "O(n)",
      spaceComplexity: "O(n)",
      edgeCases: ["Duplicate numbers"],
      clarifyingNotes: "Return zero-based indices",
      status: "success",
    };

    const md = answerToMarkdown(sampleAnswer);
    expect(md).toContain("# Two Sum");
    expect(md).toContain("## Answer\nUse a hash map");
    expect(md).toContain("## Key Talking Points\n- Check complement before insert");
    expect(md).toContain("```typescript\nfunction twoSum");
    expect(md).toContain("## Code Walkthrough\nIterate through");
    expect(md).toContain("- **Time**: O(n)");
    expect(md).toContain("- **Space**: O(n)");
    expect(md).toContain("## Edge Cases\n- Duplicate numbers");
    expect(md).toContain("## Additional Notes\nReturn zero-based indices");
  });

  it("includes all canonical interview languages in supportedCodeLanguages", () => {
    expect(supportedCodeLanguages).toContain("TypeScript");
    expect(supportedCodeLanguages).toContain("JavaScript");
    expect(supportedCodeLanguages).toContain("Python");
    expect(supportedCodeLanguages).toContain("Java");
    expect(supportedCodeLanguages).toContain("C++");
    expect(supportedCodeLanguages).toContain("C#");
    expect(supportedCodeLanguages).toContain("Go");
    expect(supportedCodeLanguages).toContain("Rust");
    expect(supportedCodeLanguages).toContain("SQL");
    expect(supportedCodeLanguages).toContain("Kotlin");
    expect(supportedCodeLanguages).toContain("Swift");
  });

  it("exports App component cleanly with interview and chat focus", async () => {
    const appModule = await import("../src/renderer/App");
    expect(appModule.App).toBeDefined();
  });
});
