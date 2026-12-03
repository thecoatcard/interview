import { describe, expect, it } from "vitest";
import { notesToText } from "../src/main/update-notes";

describe("notesToText", () => {
  it("turns GitHub release HTML into plain text", () => {
    const out = notesToText(
      "<h2>What&#39;s Changed</h2><ul><li>Fix &amp; speed up</li><li>New <b>page</b></li></ul>",
    );
    expect(out).toContain("What's Changed");
    expect(out).toContain("- Fix & speed up");
    expect(out).toContain("- New page");
    expect(out).not.toContain("<");
  });

  it("joins a list of notes and handles empty input", () => {
    expect(notesToText([{ version: "1", note: "a" }, { version: "2", note: "b" }])).toBe("a\n\nb");
    expect(notesToText(null)).toBe("");
    expect(notesToText(undefined)).toBe("");
  });

  it("limits very long notes", () => {
    expect(notesToText("x".repeat(10000)).length).toBe(4000);
  });
});
