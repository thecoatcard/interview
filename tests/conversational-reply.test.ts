import { describe, expect, it, vi } from "vitest";
import { conversationalReply } from "../src/services/interview/conversational-reply";
import { Controller } from "../src/main/controller";
import type { LocalStore } from "../src/main/storage";
import { profileSchema } from "../src/shared/contracts";

function controller() {
  const data = new Map<string, unknown>([
    [
      "profile",
      profileSchema.parse({
        name: "Alex Example",
        role: "Backend Developer",
        resume: "Alex Example built Spring Boot APIs.",
      }),
    ],
  ]);
  return new Controller(
    {
      get: (key: string) => data.get(key),
      set: (key: string, value: unknown) => data.set(key, value),
      remove: (key: string) => data.delete(key),
    } as unknown as LocalStore,
    () => "",
    "none",
    () => {},
  );
}
describe("ordinary conversational turns", () => {
  it.each([
    "hi",
    "HI!!!",
    "hello",
    "Hey!",
    "good morning",
    "thanks",
    "okay",
    "how are you?",
    "bye",
  ])(
    "answers %s without candidate-persona generation or grounding",
    async (message) => {
      const c = controller();
      const rest = vi.spyOn(c.service, "chat"),
        sdk = vi.spyOn(c.answers, "answer"),
        review = vi.spyOn(c.reviewer, "check");
      await c.chat({ message, useContext: true, floating: true });
      expect(c.state.chat.at(-1)?.text).toBe(conversationalReply(message));
      expect(c.state.error).toBeNull();
      expect(c.state.floatingHistory?.at(-1)?.status).toBe("complete");
      expect(rest).not.toHaveBeenCalled();
      expect(sdk).not.toHaveBeenCalled();
      expect(review).not.toHaveBeenCalled();
      c.stop();
    },
  );
  it("handles a greeting in the interview answer path without erasing the prior conversation", async () => {
    const c = controller();
    await c.chat({ message: "hello" });
    const answer = await c.answer({ question: "hi" });
    expect(answer?.answer).toBe("Hi!");
    expect(c.state.floatingHistory).toHaveLength(2);
    expect(c.state.floatingHistory?.[0].answer?.answer).toBe("Hello!");
    c.stop();
  });
  it.each([
    "Hi, give two sum code",
    "Thanks, now explain Redis",
    "Okay, optimize it",
    "Yes",
    "No",
    "Who are you?",
    "tell me about yourself",
  ])(
    "keeps substantive requests and follow-ups on their normal route: %s",
    (message) => {
      expect(conversationalReply(message)).toBeUndefined();
    },
  );
});
