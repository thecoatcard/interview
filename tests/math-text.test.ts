import { describe, expect, it } from "vitest";
import { mathToText } from "../src/shared/math-text";

describe("LaTeX in answers becomes readable text", () => {
  it.each([
    ["Lookups are $O(\\log n)$ instead of $O(n)$.", "Lookups are O(log n) instead of O(n)."],
    ["Sorting is $O(n \\log n)$.", "Sorting is O(n log n)."],
    ["Quadratic: $O(n^2)$ and $2^{n+1}$.", "Quadratic: O(n²) and 2ⁿ⁺¹."],
    ["Space is $O(\\sqrt{n})$.", "Space is O(√n)."],
    ["Halving gives $\\frac{n}{2}$ then $\\frac{n+1}{2k}$.", "Halving gives n/2 then (n+1)/(2k)."],
    ["Recurrence $T(n) = 2T(n/2) + n$.", "Recurrence T(n) = 2T(n/2) + n."],
    ["Bound $n \\leq 10^5$ and $x \\to \\infty$.", "Bound n ≤ 10⁵ and x → ∞."],
    ["Pairs: $n \\times m$, $a_1 + a_2$.", "Pairs: n × m, a₁ + a₂."],
    ["Theta: $\\Theta(n \\log n)$ and $\\text{cost} \\cdot 3$.", "Theta: Θ(n log n) and cost · 3."],
    ["Display: $$\\sum_{i=1}^{n} i$$", "Display: ∑ᵢ₌₁ⁿ i"],
    ["Parens \\(O(1)\\) and brackets \\[O(n)\\].", "Parens O(1) and brackets O(n)."],
    ["Padded $ T(n) = 2T(n/2) + n $ works.", "Padded T(n) = 2T(n/2) + n works."],
    [
      "Nested $T(n) = 2T\\left(\\frac{n}{2}\\right) + \\Theta(n)$ and $k = \\log_2 n$.",
      "Nested T(n) = 2T(n/2) + Θ(n) and k = log₂ n.",
    ],
    ["Bold **$T(n)$** and $\\mathcal{O}(n\\log n)$.", "Bold **T(n)** and O(n log n)."],
    ["Unknown \\(\\foo{x}\\) degrades.", "Unknown foox degrades."],
  ])("%s", (input, expected) => expect(mathToText(input)).toBe(expected));

  it("leaves currency and other dollar signs alone", () => {
    for (const text of [
      "It costs $5 and $10 in total.",
      "Between $5-$10 per month.",
      "Pay $100 now, $200 later.",
      "Only a lone $ sign here.",
      "Price: $5.",
      "Pay $ 5 and then $ 10 more.",
      "It was $ 5 cheaper and $ 7 less.",
    ])
      expect(mathToText(text)).toBe(text);
  });

  it("never touches fenced or inline code, including a fence still streaming in", () => {
    const fenced = "Use:\n```js\nconst s = `$${a} \\frac{x}{y} $O(n)$`;\n```\nand $O(n)$.";
    expect(mathToText(fenced)).toBe(
      "Use:\n```js\nconst s = `$${a} \\frac{x}{y} $O(n)$`;\n```\nand O(n).",
    );
    expect(mathToText("Run `echo $HOME` and `$O(n)$` here, $O(1)$.")).toBe(
      "Run `echo $HOME` and `$O(n)$` here, O(1).",
    );
    const streaming = "Intro $O(n)$\n```py\nx = '$O(n)$'";
    expect(mathToText(streaming)).toBe("Intro O(n)\n```py\nx = '$O(n)$'");
  });

  it("returns text without math markers unchanged", () => {
    const text = "Plain answer with no math at all.";
    expect(mathToText(text)).toBe(text);
    expect(mathToText("")).toBe("");
  });
});

describe("structured answers", () => {
  it("convert math in every prose field and leave code untouched", async () => {
    const { normalizeAnswer } = await import(
      "../src/services/gemini/answer-normalizer"
    );
    const code = "total = price * qty  # costs $5 or $O(n)$ stays as written";
    const answer = normalizeAnswer(
      JSON.stringify({
        category: "technical",
        answer: "Lookups are $O(\\log n)$.",
        keyPoints: ["Space is $O(n^2)$"],
        code,
        language: "Python",
        codeExplanation: "Runs in $O(n \\log n)$.",
        timeComplexity: "$O(n \\log n)$",
        spaceComplexity: "$O(1)$",
        edgeCases: ["Empty input is $O(1)$"],
        clarifyingNotes: "Assumes $n \\leq 10^5$.",
      }),
      "Explain lookups",
    );
    expect(answer.answer).toBe("Lookups are O(log n).");
    expect(answer.keyPoints).toEqual(["Space is O(n²)"]);
    expect(answer.codeExplanation).toBe("Runs in O(n log n).");
    expect(answer.timeComplexity).toBe("O(n log n)");
    expect(answer.spaceComplexity).toBe("O(1)");
    expect(answer.edgeCases).toEqual(["Empty input is O(1)"]);
    expect(answer.clarifyingNotes).toBe("Assumes n ≤ 10⁵.");
    expect(answer.code).toBe(code);
  });
});
