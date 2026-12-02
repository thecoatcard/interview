import { describe, expect, it, vi } from "vitest";
import { Controller } from "../src/main/controller";
import type { LocalStore } from "../src/main/storage";
import { profileSchema } from "../src/shared/contracts";
import { chatAnswer } from "../src/services/interview/chat-answer";
import { verifiedResumeFacts } from "../src/services/interview/resume";

const resume =
  "Alex Example built Spring Boot APIs at Example Labs. Reduced query latency by 35%.";
const fact = {
  category: "project" as const,
  title: "API platform",
  sourceQuote: "Alex Example built Spring Boot APIs at Example Labs.",
};
function fixture(initial: Record<string, unknown> = {}) {
  const data = new Map<string, unknown>(Object.entries(initial));
  const store = {
    get: (key: string) => structuredClone(data.get(key)),
    set: (key: string, value: unknown) => data.set(key, structuredClone(value)),
    remove: (key: string) => data.delete(key),
  };
  const c = new Controller(
    store as unknown as LocalStore,
    () => "synthetic",
    "encrypted",
    () => {},
  );
  return { c, data };
}
describe("floating chat and resume memory", () => {
  it("retrieves relevant earlier conversation and latest corrections after the UI transcript rolls over", async () => {
    const { c } = fixture();
    const sessionId = "00000000-0000-4000-8000-000000000002";
    for (let i = 0; i < 55; i++)
      c.transcript({
        id: String(i),
        sessionId,
        timestamp: Date.now() + i,
        text:
          i === 0
            ? "For the Kafka event-ingestion scenario, we must retain ordering by account."
            : i === 54
              ? "Use Java 21 for the solution, replacing the earlier Java 17 requirement."
              : "An unrelated part of the discussion number " + i,
        final: true,
      });
    expect(c.state.transcripts).toHaveLength(40);
    await c.command({
      type: "profile",
      value: { ...c.state.profile, role: "Backend engineer" },
    });
    const rest = vi
      .spyOn(c.service, "chat")
      .mockResolvedValue(
        "For this scenario, I would use Kafka partitions keyed by account.",
      );
    await c.chat({
      message:
        "For that earlier Kafka event-ingestion scenario, explain the design in Java 21.",
      floating: true,
    });
    expect(rest.mock.calls[0][1][0].text).toContain("ordering by account");
    expect(rest.mock.calls[0][1][0].text).toContain(
      "replacing the earlier Java 17 requirement",
    );
    expect(rest.mock.calls[0][1][0].text).toContain("currentConversation");
  });
  it("preserves all interview and chat turns beyond the bounded model memory until explicitly cleared", async () => {
    const { c } = fixture();
    c.state.settings.codeExecutionEnabled = false;
    c.state.settings.agentEnabled = false;
    vi.spyOn(c.answers, "answer").mockImplementation(async (_model, question) =>
      chatAnswer(question, "A distinct response for " + question),
    );
    for (let i = 0; i < 8; i++)
      await c.answer({ question: `Explain concept number ${i}.` });
    const rest = vi
      .spyOn(c.service, "chat")
      .mockResolvedValue("A contextual follow-up answer.");
    for (let i = 0; i < 5; i++)
      await c.chat({ message: `Follow-up number ${i}`, floating: true });
    expect(c.state.floatingHistory).toHaveLength(13);
    expect(c.state.floatingHistory![0].question).toBe(
      "Explain concept number 0.",
    );
    expect(
      c.state.floatingHistory!.every(
        (turn) => turn.status === "complete" && turn.answer,
      ),
    ).toBe(true);
    expect(c.state.conversationContext.exchanges.length).toBeLessThanOrEqual(3);
    expect(rest).toHaveBeenCalledTimes(5);
    c.stop();
    await c.command({ type: "clearContext" });
    expect(c.state.floatingHistory).toHaveLength(13);
    await c.command({ type: "clearFloatingHistory" });
    expect(c.state.floatingHistory).toEqual([]);
    expect(c.state.answer).toBeNull();
    expect(c.state.floatingReply).toBeNull();
  });
  it("does not resurrect a manually cleared conversation when a cancelled provider ignores abort", async () => {
    const { c } = fixture();
    let finish!: (value: string) => void;
    vi.spyOn(c.service, "chat").mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = c.chat({
      message: "Explain the pending operation.",
      floating: true,
    });
    expect(c.state.floatingHistory?.[0].status).toBe("pending");
    await c.command({ type: "clearFloatingHistory" });
    finish("The late response must stay hidden.");
    await pending;
    expect(c.state.floatingHistory).toEqual([]);
    expect(c.state.floatingReply).toBeNull();
  });
  it("rewrites a selected earlier code answer without overwriting its original or other turns", async () => {
    const { c } = fixture();
    vi.spyOn(c.service, "chat")
      .mockResolvedValueOnce(
        "- Add values.\n```js\nfunction add(a,b){return a+b;}\n```",
      )
      .mockResolvedValueOnce("- The second response explains queues.")
      .mockResolvedValueOnce(
        "- Add values.\n```python\ndef add(a,b):\n    return a+b\n```",
      );
    await c.chat({ message: "Implement add", floating: true });
    const first = c.state.floatingHistory![0];
    await c.chat({ message: "Explain a queue", floating: true });
    await c.command({
      type: "codeLanguage",
      value: "Python",
      entryId: first.id,
    });
    expect(c.state.floatingHistory).toHaveLength(3);
    expect(c.state.floatingHistory![0].answer?.code).toContain("function add");
    expect(c.state.floatingHistory![1].question).toBe("Explain a queue");
    expect(c.state.floatingHistory![2].answer?.code).toContain("def add");
    expect(c.state.floatingHistory![2].question).toBe("Implement add");
  });
  it("applies only validated appearance preferences during active capture", async () => {
    const { c, data } = fixture();
    c.state.sessionId = "00000000-0000-4000-8000-000000000001";
    c.state.capture = "CAPTURING";
    const original = { ...c.state.settings };
    await c.command({
      type: "appearance",
      value: { mode: "solid", surfaceStrength: 0.96, reduceMotion: true },
    });
    expect(c.state.capture).toBe("CAPTURING");
    expect(c.state.sessionId).not.toBeNull();
    expect(c.state.settings.textModel).toBe(original.textModel);
    expect(c.state.settings.retainHistory).toBe(original.retainHistory);
    expect(
      fixture(Object.fromEntries(data)).c.state.settings.appearance.mode,
    ).toBe("solid");
    await expect(
      c.command({
        type: "appearance",
        value: { mode: "glass", surfaceStrength: 0.2 },
      }),
    ).rejects.toThrow();
    await expect(
      c.command({ type: "settings", value: c.state.settings }),
    ).rejects.toThrow("Stop the audio session");
  });
  it("separates one fenced code block, preserves multiple blocks and never loses prose", () => {
    const reply = chatAnswer(
      "Add numbers",
      "- Add both values.\n```python\ndef add(a,b):\n    return a+b\n```\n- O(1) time.",
    );
    expect(reply.codeExplanation).toContain("O(1)");
    expect(reply.code).toContain("return a+b");
    expect(reply.language).toBe("python");
    const multi = "```js\na()\n```\n```js\nb()\n```";
    expect(chatAnswer("example", multi).answer).toBe(multi);
  });
  it("uses REST for floating chat and language rewrites, preserving original question and follow-up context", async () => {
    const { c } = fixture();
    const sdk = vi.spyOn(c.agentModel, "json");
    const rest = vi
      .spyOn(c.service, "chat")
      .mockResolvedValueOnce(
        "- Add values.\n```typescript\nfunction add(a:number,b:number){return a+b;}\n```",
      )
      .mockResolvedValueOnce(
        "- Add values.\n```python\ndef add(a,b):\n    return a+b\n```",
      )
      .mockResolvedValueOnce("- The previous function adds two values.");
    await c.chat({ message: "Implement add", floating: true });
    expect(c.state.floatingReply?.code).toContain("function add");
    expect(rest.mock.calls[0][2]).toContain("TypeScript");
    c.state.capture = "CAPTURING";
    await c.command({ type: "codeLanguage", value: "Python" });
    expect(c.state.floatingReply?.question).toBe("Implement add");
    expect(c.state.floatingReply?.language).toBe("python");
    expect(c.state.settings.defaultCodeLanguage).toBe("TypeScript");
    await c.chat({ message: "What does it do?", floating: true });
    expect(rest.mock.calls[2][1][0].text).toContain("def add");
    expect(sdk).not.toHaveBeenCalled();
    expect(c.state.conversationContext.followUps.at(-1)?.text).toContain(
      "adds two values",
    );
  });
  it("migrates the old language preference and persists the new Settings default", async () => {
    const { c, data } = fixture({
      profile: profileSchema.parse({ programmingLanguage: "Java" }),
    });
    expect(c.state.settings.defaultCodeLanguage).toBe("Java");
    await c.command({
      type: "settings",
      value: { ...c.state.settings, defaultCodeLanguage: "Python" },
    });
    const restored = fixture(Object.fromEntries(data)).c;
    expect(restored.state.settings.defaultCodeLanguage).toBe("Python");
  });
  it("saves only verified resume quotes, retrieves relevant facts and restores them independently of history", async () => {
    const { c, data } = fixture();
    vi.spyOn(c.agentModel, "json").mockResolvedValue({
      facts: [
        fact,
        { ...fact, sourceQuote: "Led a team of 20 and saved $1 million." },
      ],
    });
    await c.importResume(resume);
    expect(c.state.profile.resumeFacts).toEqual([fact]);
    expect(c.state.profile.resumeExtractedAt).toBeTypeOf("number");
    expect(
      c.knowledge.findEvidence(c.state.profile, "Spring Boot")[0].text,
    ).toContain("35%");
    expect(
      c.knowledge.findEvidence(c.state.profile, "Spring Boot")[0].text,
    ).toContain("Example Labs");
    const restored = fixture(Object.fromEntries(data)).c;
    expect(restored.state.profile.resumeFacts).toEqual([fact]);
    expect(restored.state.settings.retainHistory).toBe(false);
    await c.command({
      type: "profile",
      value: {
        ...c.state.profile,
        resume: "A different resume uploaded by the user.",
      },
    });
    expect(c.state.profile.resumeFacts).toEqual([]);
  });
  it("prevents a replaced resume's late extraction from overwriting the new document", async () => {
    const { c } = fixture();
    let finish!: (value: unknown) => void;
    vi.spyOn(c.agentModel, "json")
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValueOnce({
        facts: [{ ...fact, sourceQuote: "Built Python APIs for Example Two." }],
      });
    const old = c.importResume(resume);
    await c.importResume("Built Python APIs for Example Two.");
    finish({ facts: [fact] });
    await old;
    expect(c.state.profile.resume).toBe("Built Python APIs for Example Two.");
    expect(c.state.profile.resumeFacts[0].sourceQuote).toContain("Python");
    expect(c.state.resumeBusy).toBe(false);
  });
  it("keeps the new raw resume and an actionable retry state after extraction failure", async () => {
    const { c } = fixture();
    vi.spyOn(c.agentModel, "json").mockRejectedValue(
      new Error("private provider detail"),
    );
    await c.importResume(resume);
    expect(c.state.profile.resume).toBe(resume);
    expect(c.state.profile.resumeFacts).toEqual([]);
    expect(c.state.resumeError).toContain("retry");
    expect(c.state.resumeError).not.toContain("private");
    expect(
      verifiedResumeFacts(resume, [
        { ...fact, sourceQuote: "Never in the resume" },
      ]),
    ).toEqual([]);
  });
});
