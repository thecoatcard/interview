import { beforeEach, describe, expect, it, vi } from "vitest";
import { Controller } from "../src/main/controller";
import type { LocalStore } from "../src/main/storage";
const answer = {
  question: "Explain a hash map.",
  category: "technical" as const,
  answer: "Key-value storage.",
  keyPoints: [],
  code: null,
  language: null,
  timeComplexity: null,
  spaceComplexity: null,
  edgeCases: [],
  clarifyingNotes: null,
  status: "success" as const,
};
describe("session orchestration (mocked transport and storage)", () => {
  let c: Controller;
  let save: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    save = vi.fn();
    c = new Controller(
      {
        get: () => undefined,
        set: vi.fn(),
        saveSession: save,
      } as unknown as LocalStore,
      () => "test-key",
      "encrypted",
      vi.fn(),
    );
    vi.spyOn(c.live, "start").mockResolvedValue();
    c.state.settings.codeExecutionEnabled = false;
    vi.spyOn(c.agentModel, "json").mockRejectedValue(
      new Error("Mocked model unavailable"),
    );
  });
  it("prevents duplicate starts and transitions through pause/stop", async () => {
    await c.start();
    expect(c.state.capture).toBe("STARTING");
    await expect(c.start()).rejects.toThrow();
    c.state.capture = "CAPTURING";
    c.pause();
    expect(c.state.capture).toBe("PAUSED");
    c.pause();
    expect(c.state.capture).toBe("CAPTURING");
    c.stop();
    expect(c.state.sessionId).toBeNull();
    expect(c.state.capture).toBe("STOPPED");
  });
  it("keeps no retained history by default", async () => {
    await c.start();
    c.stop();
    expect(save).not.toHaveBeenCalled();
  });
  it("persists sessions only when opted in", async () => {
    c.state.settings.retainHistory = true;
    await c.start();
    c.stop();
    expect(save).toHaveBeenCalledOnce();
  });
  it("drops stale answers after stop even if the transport ignores cancellation", async () => {
    let finish!: (a: typeof answer) => void;
    vi.spyOn(c.answers, "answer").mockImplementation(
      () =>
        new Promise((r) => {
          finish = r;
        }),
    );
    await c.start();
    const task = c.answer({ question: "Explain a hash map." });
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    c.stop();
    finish(answer);
    await task;
    expect(c.state.answer).toBeNull();
    expect(c.state.answerBusy).toBe(false);
  });
  it("replaces obsolete generations with a newer question", async () => {
    let finish!: (a: typeof answer) => void;
    vi.spyOn(c.answers, "answer")
      .mockImplementationOnce(
        () =>
          new Promise((r) => {
            finish = r;
          }),
      )
      .mockResolvedValueOnce({ ...answer, question: "Explain a tree." });
    const first = c.answer({ question: "Explain a hash map." });
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    await c.answer({ question: "Explain a tree." });
    finish(answer);
    await first;
    expect(c.state.answer?.question).toBe("Explain a tree.");
  });
  it("manual chat works while audio is stopped", async () => {
    vi.spyOn(c.service, "chat").mockImplementation(
      async (_model, _messages, _system, _signal, delta) => {
        delta("Hello");
        return "Hello";
      },
    );
    await c.chat({ message: "Hi", useContext: false });
    expect(c.state.capture).toBe("STOPPED");
    expect(c.state.chat.at(-1)?.text).toBe("Hi!");
    expect(c.state.chatBusy).toBe(false);
  });
  it("rejects out-of-session audio without sending it to Live", async () => {
    const send = vi.spyOn(c.live, "sendAudio").mockResolvedValue(true);
    await c.audio({
      sessionId: "9d233d0a-360d-4f31-b898-1389ab86f41c",
      sequence: 0,
      data: "AAAA",
    });
    expect(send).not.toHaveBeenCalled();
  });
  it("deduplicates PCM sequence and routes consecutive completed transcripts to SDK answers", async () => {
    const id = await c.start();
    c.state.capture = "CAPTURING";
    const send = vi.spyOn(c.live, "sendAudio").mockResolvedValue(true);
    const generate = vi
      .spyOn(c.answers, "answer")
      .mockResolvedValueOnce(answer)
      .mockResolvedValue({
        ...answer,
        question: "Implement a queue.",
        category: "coding",
        code: "class Queue { private items: number[] = []; enqueue(value:number){this.items.push(value);} dequeue(){return this.items.shift();} }",
        language: "TypeScript",
      });
    const chunk = { sessionId: id, sequence: 0, data: "AAAAAA==" };
    await c.audio(chunk);
    await c.audio(chunk);
    await c.audio({ ...chunk, sequence: 1 });
    expect(send).toHaveBeenCalledTimes(2);
    c.transcript({
      id: "segment-1",
      sessionId: id!,
      timestamp: Date.now(),
      text: "Explain a hash map.",
      final: true,
    });
    await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
    c.transcript({
      id: "segment-2",
      sessionId: id!,
      timestamp: Date.now(),
      text: "Implement a queue.",
      final: true,
    });
    await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(2));
    expect(c.state.transcripts).toHaveLength(2);
  });
  it("rejects the removed saveKey command so no provider key can be stored", async () => {
    await expect(
      c.command({
        type: "saveKey",
        value: { key: "AIzaSyD-dummy-key-123456789012345" },
      } as never),
    ).rejects.toThrow(/Unsupported operation/);
  });
});
