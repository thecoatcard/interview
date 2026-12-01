import { describe, expect, it } from "vitest";
import { chatAnswer } from "../src/services/interview/chat-answer";

const sqlExample =
  "Here is one:\n```sql\nCREATE INDEX idx_users_email ON users (email);\n```";
const longSolution =
  "```python\ndef two_sum(nums, target):\n    seen = {}\n    for i, n in enumerate(nums):\n        if target - n in seen:\n            return [seen[target - n], i]\n        seen[n] = i\n```";

describe("when a chat reply becomes a code solution", () => {
  it("keeps a short illustrative snippet inline instead of showing a code panel", () => {
    const answer = chatAnswer(
      "Give me a one line example of an index.",
      sqlExample,
    );
    expect(answer.code).toBeNull();
    expect(answer.category).toBe("general");
    expect(answer.answer).toBe(sqlExample);
  });

  it("does not replace a code-only snippet reply with the placeholder 'Code solution:'", () => {
    const answer = chatAnswer(
      "Show me a quick example of a unique constraint.",
      "```sql\nALTER TABLE users ADD UNIQUE (email);\n```",
    );
    expect(answer.answer).not.toBe("Code solution:");
    expect(answer.code).toBeNull();
  });

  it("still treats an explicit coding request as a code solution, even when short", () => {
    const answer = chatAnswer(
      "Write the SQL to create an index on email.",
      "Create the index:\n```sql\nCREATE INDEX idx_email ON users (email);\n```\nIt speeds up lookups.",
    );
    expect(answer.code).toBe("CREATE INDEX idx_email ON users (email);");
    expect(answer.category).toBe("coding");
    expect(answer.codeExplanation).toBe("It speeds up lookups.");
  });

  it("still treats a substantial block as a solution for follow-ups that are not phrased as code requests", () => {
    const answer = chatAnswer("Make it faster.", longSolution);
    expect(answer.code).toContain("def two_sum");
    expect(answer.category).toBe("coding");
    expect(answer.language).toBe("python");
  });

  it("treats a short block that defines a function as a solution", () => {
    const answer = chatAnswer(
      "Add numbers",
      "- Add both values.\n```python\ndef add(a,b):\n    return a+b\n```\n- O(1) time.",
    );
    expect(answer.code).toContain("return a+b");
    expect(answer.category).toBe("coding");
  });

  it("leaves replies without code, and replies with several blocks, as plain text", () => {
    expect(chatAnswer("What is an index?", "A lookup structure.").code).toBeNull();
    const multi = "```sql\nSELECT 1;\n```\nand\n```sql\nSELECT 2;\n```";
    expect(chatAnswer("Give me examples", multi).answer).toBe(multi);
  });
});
