import { beforeEach, describe, expect, it, vi } from "vitest";
import { Controller } from "../src/main/controller";
import type { LocalStore } from "../src/main/storage";

const make = (question: string, text: string) => ({
  question,
  category: "technical" as const,
  answer: text,
  keyPoints: [],
  code: null,
  language: null,
  timeComplexity: null,
  spaceComplexity: null,
  edgeCases: [],
  clarifyingNotes: null,
  status: "success" as const,
});

type Deferred = {
  question: string;
  resolve: (text: string) => void;
  signal: AbortSignal;
};

describe("concurrent answers", () => {
  let c: Controller;
  let pending: Deferred[];
  beforeEach(() => {
    c = new Controller(
      {
        get: () => undefined,
        set: vi.fn(),
        saveSession: vi.fn(),
      } as unknown as LocalStore,
      () => "test-key",
      "encrypted",
      vi.fn(),
    );
    c.state.settings.codeExecutionEnabled = false;
    vi.spyOn(c.live, "start").mockResolvedValue();
    vi.spyOn(c.agentModel, "json").mockRejectedValue(new Error("offline"));
    pending = [];
    vi.spyOn(c.answers, "answer").mockImplementation(
      (_model, question, _context, _instruction, signal) =>
        new Promise((resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
          pending.push({
            question,
            signal,
            resolve: (text) => resolve(make(question, text)),
          });
        }),
    );
  });
  const turn = (question: string) =>
    c.state.floatingHistory?.find((t) => t.question === question);

  it("answers both questions when a second is asked while the first is generating", async () => {
    const first = c.answer({ question: "Explain a hash map." });
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    const second = c.answer({ question: "Explain a queue." });
    await vi.waitFor(() => expect(pending).toHaveLength(2));
    expect(pending[0].signal.aborted).toBe(false);
    expect(c.state.answerBusy).toBe(true);
    // The newer question finishing first must not be overwritten when the older one lands later.
    pending[1].resolve("A queue is FIFO.");
    await second;
    pending[0].resolve("A hash map stores key-value pairs.");
    await first;
    expect(turn("Explain a hash map.")?.status).toBe("complete");
    expect(turn("Explain a hash map.")?.answer?.answer).toContain("key-value");
    expect(turn("Explain a queue.")?.status).toBe("complete");
    expect(c.state.answer?.question).toBe("Explain a queue.");
    expect(c.state.answerBusy).toBe(false);
  });

  it("does not cancel a running answer when a floating follow-up chat starts", async () => {
    const first = c.answer({ question: "Explain a hash map." });
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    void c
      .chat({ message: "Thanks", useContext: true, floating: true })
      .catch(() => {});
    await new Promise((r) => setTimeout(r, 20));
    expect(pending[0].signal.aborted).toBe(false);
    pending[0].resolve("A hash map stores key-value pairs.");
    await first;
    expect(turn("Explain a hash map.")?.status).toBe("complete");
    c.cancelChat();
  });

  it("regenerating a question replaces only that question's run", async () => {
    void c.answer({ question: "Explain a hash map." });
    void c.answer({ question: "Explain a queue." });
    await vi.waitFor(() => expect(pending).toHaveLength(2));
    void c.answer({
      question: "Explain a queue.",
      instruction: "Make it shorter.",
    });
    await vi.waitFor(() => expect(pending).toHaveLength(3));
    expect(pending[0].signal.aborted).toBe(false);
    expect(pending[1].signal.aborted).toBe(true);
    expect(pending[2].signal.aborted).toBe(false);
    c.stop();
  });

  it("an explicit stop cancels every in-flight answer", async () => {
    void c.answer({ question: "Explain a hash map." });
    void c.answer({ question: "Explain a queue." });
    await vi.waitFor(() => expect(pending).toHaveLength(2));
    c.cancelAnswer();
    expect(pending.every((p) => p.signal.aborted)).toBe(true);
    expect(c.state.answerBusy).toBe(false);
    expect(turn("Explain a hash map.")?.status).toBe("cancelled");
    expect(turn("Explain a queue.")?.status).toBe("cancelled");
  });

  it("asking the same question twice shares one generation", async () => {
    const a = c.answer({ question: "Explain a hash map." });
    const b = c.answer({ question: "Explain a hash map." });
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    pending[0].resolve("A hash map stores key-value pairs.");
    expect(await a).toBe(await b);
    expect(pending).toHaveLength(1);
  });
});

describe("retrying a failed answer", () => {
  const setup = () => {
    const c = new Controller(
      {
        get: () => undefined,
        set: vi.fn(),
        saveSession: vi.fn(),
      } as unknown as LocalStore,
      () => "test-key",
      "encrypted",
      vi.fn(),
    );
    c.state.settings.codeExecutionEnabled = false;
    vi.spyOn(c.agentModel, "json").mockRejectedValue(new Error("offline"));
    return c;
  };
  it("replaces the failed turn with a fresh attempt instead of duplicating it", async () => {
    const c = setup();
    const generate = vi
      .spyOn(c.answers, "answer")
      .mockRejectedValueOnce(new Error("Gemini is overloaded"))
      .mockResolvedValue(make("Explain a hash map.", "Key-value storage."));
    await c.answer({ question: "Explain a hash map." });
    const failed = c.state.floatingHistory!.find((t) => t.status === "failed")!;
    expect(failed.question).toBe("Explain a hash map.");

    await c.command({ type: "retryTurn", value: failed.id });
    expect(generate).toHaveBeenCalledTimes(2);
    const turns = c.state.floatingHistory!;
    expect(turns).toHaveLength(1);
    expect(turns[0].id).not.toBe(failed.id);
    expect(turns[0].status).toBe("complete");
    expect(turns[0].answer?.answer).toBe("Key-value storage.");
  });
  it("refuses to retry a turn that did not fail", async () => {
    const c = setup();
    vi.spyOn(c.answers, "answer").mockResolvedValue(
      make("Explain a hash map.", "Key-value storage."),
    );
    await c.answer({ question: "Explain a hash map." });
    const done = c.state.floatingHistory![0];
    await expect(
      c.command({ type: "retryTurn", value: done.id }),
    ).rejects.toThrow("Only a failed question can be retried.");
    expect(c.state.floatingHistory).toHaveLength(1);
  });
});
