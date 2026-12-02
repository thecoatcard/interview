import { describe, expect, it, vi } from "vitest";
import {
  compilerContract,
  compilerContractIssue,
  lookupProblem,
} from "../src/services/interview/coding-task";
import {
  extractLeetCodeId,
  isCodeDiagnostic,
  requiresCodeOutput,
} from "../src/shared/request-intent";
import { chatAnswer } from "../src/services/interview/chat-answer";
import { classifyQuestion } from "../src/services/interview/pipeline";
import { Controller } from "../src/main/controller";
import type { LocalStore } from "../src/main/storage";

export const diagnostic =
  "Line 7: error: cannot find symbol [in __Driver__.java] String[] ret = new Solution().createGrid(param_1, param_2); ^ symbol: method createGrid(int,int) location: class Solution";
const java =
  "class Solution { public String[] createGrid(int m, int n) { String[] result = new String[m]; for(int r=0;r<m;r++){ char[] row=new char[n]; for(int c=0;c<n;c++) row[c]=(r==0||c==n-1)?'.':'#'; result[r]=new String(row); } return result; } }";
const markdown =
  "Open the first row and last column, blocking every other cell.\n```java\n" +
  java +
  "\n```\nThe method returns one string per row.";
function fixture() {
  const map = new Map<string, unknown>();
  const c = new Controller(
    {
      get: (key: string) => map.get(key),
      set: (key: string, value: unknown) => map.set(key, value),
      remove: (key: string) => map.delete(key),
    } as unknown as LocalStore,
    () => "synthetic",
    "encrypted",
    () => {},
  );
  c.state.settings.defaultCodeLanguage = "Java";
  c.state.settings.codeExecutionEnabled = false;
  return c;
}
describe("numbered coding tasks and compiler follow-ups", () => {
  it.each(["3963 on leetcode", "LeetCode 3963", "leetcode problem #3963"])(
    "resolves the exact numbered task: %s",
    async (question) => {
      expect(extractLeetCodeId(question)).toBe("3963");
      expect(requiresCodeOutput(question)).toBe(true);
      const problem = await lookupProblem(
        question,
        new AbortController().signal,
      );
      expect(problem?.title).toBe("Create Grid With Exactly One Path");
      expect(problem?.entryPoint).toBe("createGrid");
      expect(problem?.verified).toBe(true);
    },
  );
  it("extracts the actual Java driver return type rather than assuming a 2D array", () => {
    expect(compilerContract(diagnostic)).toMatchObject({
      language: "Java",
      returnType: "String[]",
      method: "createGrid",
      parameterTypes: ["int", "int"],
    });
    expect(isCodeDiagnostic(diagnostic)).toBe(true);
    expect(classifyQuestion(diagnostic)).toBe("coding");
    expect(requiresCodeOutput(diagnostic)).toBe(true);
    expect(
      requiresCodeOutput("Explain this TypeError: value is undefined"),
    ).toBe(false);
    expect(requiresCodeOutput("What is a TypeError?")).toBe(false);
    expect(
      compilerContractIssue(
        diagnostic,
        "class Solution { public int[][] createGrid(int a,int b){return null;} }",
      ),
    ).toContain("String[]");
    expect(compilerContractIssue(diagnostic, java)).toBeUndefined();
  });
  it("does not label unmistakable Java as JavaScript", () => {
    expect(
      chatAnswer(diagnostic, "```javascript\n" + java + "\n```").language,
    ).toBe("Java");
  });
  it("repairs an unrelated Two Sum substitution for an exact grid problem", async () => {
    const c = fixture();
    const rest = vi
      .spyOn(c.service, "chat")
      .mockResolvedValueOnce(
        "```java\nclass Solution { public int[] twoSum(int[] a, int t){return null;} }\n```",
      )
      .mockResolvedValueOnce(markdown);
    await c.chat({ message: "3963 on leetcode", floating: true });
    expect(rest).toHaveBeenCalledTimes(2);
    expect(rest.mock.calls[0][1][0].text).toContain(
      "Create Grid With Exactly One Path",
    );
    expect(c.state.floatingReply?.code).toContain("String[] createGrid");
    expect(c.state.error).toBeNull();
    c.stop();
  });
  it("uses the last code, prior numbered problem and driver contract for a bare compiler error", async () => {
    const c = fixture();
    c.state.floatingHistory = [
      {
        id: "previous",
        question: "3963 on leetcode",
        answer: chatAnswer(
          "3963 on leetcode",
          "```java\nclass Solution { public int[] twoSum(int[] nums,int target){return null;} }\n```",
        ),
        source: "chat",
        status: "complete",
        createdAt: 1,
      },
    ];
    const rest = vi.spyOn(c.service, "chat").mockResolvedValue(markdown);
    await c.chat({ message: diagnostic, floating: true });
    expect(rest.mock.calls[0][2]).not.toContain("previousCode");
    expect(Buffer.byteLength(rest.mock.calls[0][2])).toBeLessThanOrEqual(16 * 1024);
    expect(rest.mock.calls[0][1][0].text).toContain("previousCode");
    expect(rest.mock.calls[0][1][0].text).toContain("twoSum");
    expect(rest.mock.calls[0][1][0].text).toContain(
      "Create Grid With Exactly One Path",
    );
    expect(rest.mock.calls[0][1][0].text).toContain("String[]");
    expect(c.state.floatingReply?.language).toBe("Java");
    expect(c.state.floatingReply?.code).toContain("String[] createGrid");
    expect(c.state.error).toBeNull();
    c.stop();
  });
  it("never invents a known replacement when official lookup fails", async () => {
    const failed = vi.fn().mockRejectedValue(new Error("offline"));
    const result = await lookupProblem(
      "leetcode 99999",
      new AbortController().signal,
      failed,
    );
    expect(result).toEqual({ id: "99999", verified: false });
  });
});
