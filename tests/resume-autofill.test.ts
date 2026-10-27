import { describe, expect, it, vi } from "vitest";
import { Controller } from "../src/main/controller";
import type { LocalStore } from "../src/main/storage";
import { profileSchema } from "../src/shared/contracts";
import {
  extractedResumeSchema,
  resumeProfileFields,
} from "../src/services/interview/resume";
const source =
  "Alex Example. Senior Backend Engineer at Example Labs. 8 years of experience. Skills: Java, Spring Boot, SQL. Project: Orders Platform built Spring Boot APIs. Reduced query latency by 35%. Bachelor of Technology at Example University. Oracle Certified Java Programmer.";
const extracted = extractedResumeSchema.parse({
  profile: {
    name: "Alex Example",
    role: "Senior Backend Engineer",
    company: "Example Labs",
    experience: "8 years",
    skills: ["Java", "Spring Boot", "SQL"],
    summaryFactIndexes: [0],
  },
  facts: [
    {
      category: "background",
      title: "Background",
      sourceQuote:
        "Senior Backend Engineer at Example Labs. 8 years of experience.",
    },
    {
      category: "project",
      title: "Orders Platform",
      sourceQuote: "Project: Orders Platform built Spring Boot APIs.",
    },
    {
      category: "achievement",
      title: "Latency",
      sourceQuote: "Reduced query latency by 35%.",
    },
    {
      category: "education",
      title: "Degree",
      sourceQuote: "Bachelor of Technology at Example University.",
    },
    {
      category: "certification",
      title: "Certification",
      sourceQuote: "Oracle Certified Java Programmer.",
    },
    {
      category: "experience",
      title: "Experience",
      sourceQuote: "8 years of experience.",
    },
  ],
});
describe("resume upload populates related profile fields", () => {
  it("maps verified facts into their blocks and creates useful default answer instructions", () => {
    const fields = resumeProfileFields(source, extracted);
    expect(fields.name).toBe("Alex Example");
    expect(fields.role).toBe("Senior Backend Engineer");
    expect(fields.company).toBe("Example Labs");
    expect(fields.experience).toBe("8 years");
    expect(fields.skills).toBe("Java, Spring Boot, SQL");
    expect(fields.summary).toContain("8 years");
    expect(fields.projects).toContain("Orders Platform");
    expect(fields.achievements).toContain("35%");
    expect(fields.education).toContain("Example University");
    expect(fields.certifications).toContain("Oracle");
    expect(fields.notes).toContain("8 years");
    expect(fields.instructions).toContain("current conversation transcript");
    expect(fields.projects).not.toContain("Bachelor");
    expect(fields.education).not.toContain("Orders Platform");
    expect("jobDescription" in fields).toBe(false);
  });
  it("drops invented identity values, unquoted skills and unsupported summaries", () => {
    const fields = resumeProfileFields(source, {
      ...extracted,
      profile: {
        ...extracted.profile,
        name: "Invented Person",
        role: "Director of Engineering",
        skills: ["Java", "Kubernetes"],
        summaryFactIndexes: [79],
        additionalNoteQuotes: ["I led 100 people."],
      },
    });
    expect(fields.name).toBe("");
    expect(fields.role).toBe("");
    expect(fields.skills).toBe("Java");
    expect(fields.notes).not.toContain("100 people");
  });
  it("replaces old resume content, preserves job description/preferences and persists the mapped fields", async () => {
    const values = new Map<string, unknown>([
      [
        "profile",
        profileSchema.parse({
          name: "Old Name",
          projects: "Old unrelated project",
          jobDescription: "KEEP THIS JOB DESCRIPTION exactly.",
          language: "Hindi",
          style: "Structured",
          length: "Detailed",
        }),
      ],
    ]);
    const store = {
      get: (key: string) => structuredClone(values.get(key)),
      set: (key: string, value: unknown) =>
        values.set(key, structuredClone(value)),
      remove: (key: string) => values.delete(key),
    };
    const c = new Controller(
      store as unknown as LocalStore,
      () => "synthetic",
      "encrypted",
      () => {},
    );
    vi.spyOn(c.agentModel, "json").mockResolvedValue(extracted);
    await c.importResume(source);
    expect(c.state.profile.name).toBe("Alex Example");
    expect(c.state.profile.projects).not.toContain("Old unrelated");
    expect(c.state.profile.jobDescription).toBe(
      "KEEP THIS JOB DESCRIPTION exactly.",
    );
    expect(c.state.profile.language).toBe("Hindi");
    expect(c.state.profile.style).toBe("Structured");
    expect(c.state.profile.length).toBe("Detailed");
    const restored = new Controller(
      store as unknown as LocalStore,
      () => "synthetic",
      "encrypted",
      () => {},
    );
    expect(restored.state.profile.education).toContain("Example University");
    expect(restored.state.profile.company).toBe("Example Labs");
  });
  it("does not invent missing categories", () => {
    const fields = resumeProfileFields(
      "Alex Example knows Java.",
      extractedResumeSchema.parse({
        facts: [{ category: "skill", title: "Java", sourceQuote: "Java" }],
        profile: { name: "Alex Example", skills: ["Java"] },
      }),
    );
    expect(fields.projects).toBe("");
    expect(fields.achievements).toBe("");
    expect(fields.education).toBe("");
    expect(fields.company).toBe("");
  });
});
