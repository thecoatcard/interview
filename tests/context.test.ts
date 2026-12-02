import { describe, expect, it, vi } from "vitest";
import { Controller } from "../src/main/controller";
import type { LocalStore } from "../src/main/storage";
import {
  ConversationMemory,
  contextForPrompt,
} from "../src/services/interview/conversation-context";
import {
  GeminiLiveService,
  type LiveEvents,
} from "../src/services/gemini/live-session";
import type { LiveConnector } from "../src/services/gemini/live-transport";
import {
  buildContext,
  QuestionDetector,
} from "../src/services/interview/pipeline";
import { profileSchema, settingsSchema } from "../src/shared/contracts";
const solution = {
  question: "Implement a queue.",
  category: "coding" as const,
  answer: "Use FIFO semantics.",
  keyPoints: ["Enqueue and dequeue"],
  code: "class Queue { items: number[] = []; enqueue(x: number) { this.items.push(x); } }",
  language: "TypeScript",
  timeComplexity: "O(1)",
  spaceComplexity: "O(n)",
  edgeCases: ["Empty queue"],
  clarifyingNotes: null,
  status: "success" as const,
};
function storeFixture(retainHistory = false) {
  const values = new Map<string, unknown>([
    ["settings", settingsSchema.parse({ retainHistory })],
  ]);
  const store = {
    get: <T>(key: string) => structuredClone(values.get(key)) as T | undefined,
    set: vi.fn((key: string, value: unknown) =>
      values.set(key, structuredClone(value)),
    ),
    remove: vi.fn((key: string) => values.delete(key)),
    deleteSession: vi.fn(),
    saveSession: vi.fn(),
  };
  const create = () => {
    const c = new Controller(
      store as unknown as LocalStore,
      () => "key",
      "encrypted",
      () => {},
    );
    vi.spyOn(c.live, "start").mockResolvedValue();
    c.state.settings.codeExecutionEnabled = false;
    vi.spyOn(c.agentModel, "json").mockRejectedValue(
      new Error("Mocked model unavailable"),
    );
    return c;
  };
  return { store, values, create };
}
describe("shared question context and retention", () => {
  it("recognizes short follow-up questions without triggering on ordinary continuing statements", () => {
    const detector = new QuestionDetector();
    expect(detector.accept("And I worked on that project.", true)).toBeNull();
    expect(
      detector.accept("And what about its space complexity?", true),
    ).toBeTruthy();
    expect(detector.accept("Optimize that.", true)).toBeTruthy();
  });
  it("clearing manual chat removes remembered chat excerpts while retaining the interview question", async () => {
    const f = storeFixture(true);
    const c = f.create();
    vi.spyOn(c.answers, "answer").mockResolvedValue(solution);
    await c.answer({ question: solution.question });
    vi.spyOn(c.service, "chat").mockResolvedValue("Contextual explanation");
    await c.chat({ message: "Explain that.", useContext: true });
    await c.command({ type: "clearChat" });
    expect(c.state.conversationContext.followUps).toEqual([]);
    expect(c.state.conversationContext.exchanges.at(-1)?.question).toBe(
      solution.question,
    );
    expect(f.create().state.conversationContext.followUps).toEqual([]);
  });
  it("automatically gives contextual REST chat the last question, answer and complete code", async () => {
    const f = storeFixture();
    const c = f.create();
    vi.spyOn(c.answers, "answer").mockResolvedValue(solution);
    await c.answer({ question: solution.question });
    const chat = vi
      .spyOn(c.service, "chat")
      .mockResolvedValue("A queue is FIFO.");
    await c.chat({ message: "Can you explain that code?" });
    expect(chat.mock.calls[0][1][0].text).toContain(solution.question);
    expect(chat.mock.calls[0][1][0].text).toContain(solution.code);
    expect(c.state.conversationContext.followUps).toHaveLength(2);
    expect(f.values.has("conversationContext")).toBe(false);
  });
  it("supports opting out of interview context for an unrelated chat", async () => {
    const f = storeFixture();
    const c = f.create();
    vi.spyOn(c.answers, "answer").mockResolvedValue(solution);
    await c.answer({ question: solution.question });
    const chat = vi.spyOn(c.service, "chat").mockResolvedValue("Hello");
    await c.chat({ message: "Explain the water cycle", useContext: false });
    expect(chat.mock.calls[0][1][0].text).not.toContain(solution.question);
    expect(c.state.conversationContext.followUps).toHaveLength(0);
  });
  it("keeps question/code and chat follow-ups across Stop and a new audio session", async () => {
    const c = storeFixture().create();
    const generate = vi.spyOn(c.answers, "answer").mockResolvedValue(solution);
    await c.answer({ question: solution.question });
    vi.spyOn(c.service, "chat").mockResolvedValue("Consider an index pointer.");
    await c.chat({
      message: "What alternative would improve dequeue?",
      useContext: true,
    });
    c.stop();
    await c.start();
    expect(vi.mocked(c.live.start).mock.calls[0][5]).toContain(
      solution.question,
    );
    await c.answer({ question: "And what is its time complexity?" });
    const context = generate.mock.calls[1][2];
    expect(context).toContain(solution.code);
    expect(context).toContain("index pointer");
  });
  it("restores the latest question and answer after restart only with retention enabled", async () => {
    const f = storeFixture(true);
    const c = f.create();
    vi.spyOn(c.answers, "answer").mockResolvedValue(solution);
    await c.answer({ question: solution.question });
    const reopened = f.create();
    expect(reopened.state.question).toBe(solution.question);
    expect(reopened.state.answer?.code).toBe(solution.code);
    const off = storeFixture();
    const memory = off.create();
    vi.spyOn(memory.answers, "answer").mockResolvedValue(solution);
    await memory.answer({ question: solution.question });
    expect(off.create().state.question).toBe("");
  });
  it("disabling retention removes the saved snapshot but keeps the current in-memory context", async () => {
    const f = storeFixture(true);
    const c = f.create();
    vi.spyOn(c.answers, "answer").mockResolvedValue(solution);
    await c.answer({ question: solution.question });
    await c.command({
      type: "settings",
      value: { ...c.state.settings, retainHistory: false },
    });
    expect(f.values.has("conversationContext")).toBe(false);
    expect(c.state.conversationContext.exchanges.at(-1)?.question).toBe(
      solution.question,
    );
    expect(f.create().state.question).toBe("");
  });
  it("does not attach the previous answer as the answer to a newer pending question", async () => {
    const c = storeFixture().create();
    const generate = vi
      .spyOn(c.answers, "answer")
      .mockResolvedValueOnce(solution);
    await c.answer({ question: solution.question });
    let finish!: (value: typeof solution) => void;
    generate.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const task = c.answer({ question: "What about its space complexity?" });
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    const chat = vi
      .spyOn(c.service, "chat")
      .mockResolvedValue("It is pending.");
    await c.chat({ message: "Explain that.", useContext: true });
    const reference = chat.mock.calls[0][1][0].text;
    expect(reference).toContain("What about its space complexity?");
    expect(reference).toContain(solution.code);
    expect(c.state.conversationContext.exchanges.at(-1)?.answer).toBeNull();
    await c.command({ type: "clearContext" });
    finish(solution);
    await task;
    expect(c.state.conversationContext.exchanges).toEqual([]);
    expect(c.state.answer).toBeNull();
  });
  it("clearing history removes retained context as well", async () => {
    const f = storeFixture(true);
    const c = f.create();
    vi.spyOn(c.answers, "answer").mockResolvedValue(solution);
    await c.answer({ question: solution.question });
    await c.command({ type: "clearHistory" });
    expect(f.values.has("conversationContext")).toBe(false);
    expect(c.state.conversationContext.exchanges).toHaveLength(0);
    expect(c.state.question).toBe("");
  });
  it("bounds retained exchanges and follow-ups and discards invalid snapshots", () => {
    const f = storeFixture(true);
    const m = new ConversationMemory(f.store, true);
    for (let i = 0; i < 10; i++) {
      const id = m.begin("Question " + i + "?", null);
      m.complete(id, { ...solution, question: "Question " + i + "?" });
      m.followUp("Clarify", "Explanation");
    }
    expect(m.snapshot().exchanges).toHaveLength(3);
    expect(m.snapshot().followUps).toHaveLength(6);
    expect(JSON.stringify(contextForPrompt(m.snapshot()))).toContain(
      solution.code,
    );
    f.values.set("conversationContext", { version: 99, private: "invalid" });
    expect(new ConversationMemory(f.store, true).snapshot().exchanges).toEqual(
      [],
    );
    expect(f.values.has("conversationContext")).toBe(false);
  });
  it("uses the original answer category and programming language for short follow-ups", () => {
    const f = storeFixture();
    const m = new ConversationMemory(f.store, false);
    const id = m.begin(solution.question, null);
    m.complete(id, solution);
    const prompt = JSON.parse(
      buildContext(
        profileSchema.parse({ programmingLanguage: "Java" }),
        "Optimize that.",
        [],
        [],
        m.snapshot(),
      ),
    );
    expect(prompt.programmingLanguage).toBe("Java");
    expect(prompt.rememberedConversation.exchanges[0].answer.code).toBe(
      solution.code,
    );
  });
  it("seeds a restarted Live connection with reference context without generating a turn", async () => {
    const connector = vi.fn<LiveConnector>(async () => ({
      sendAudio: async () => true,
      endAudio() {},
      sendText() {},
      close() {},
    }));
    const live = new GeminiLiveService(connector);
    const events: LiveEvents = {
      status() {},
      transcript() {},
      question() {},
      output() {},
      audio() {},
      error() {},
      gap() {},
    };
    await live.start(
      "gemini-3.8-live",
      "key",
      "session",
      events,
      800,
      "Last question: Implement a queue.",
    );
    expect(connector.mock.calls[0][2].systemInstruction).toContain(
      "Implement a queue.",
    );
    live.stop();
  });
});
