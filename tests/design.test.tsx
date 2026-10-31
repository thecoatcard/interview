// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { FloatingAnswer } from "../src/renderer/FloatingAnswer";
import { useSavedDraft, useReducedMotion } from "../src/renderer/hooks";
import { profileSchema } from "../src/shared/contracts";
import { chatAnswer } from "../src/services/interview/chat-answer";
import type { FloatingTurn } from "../src/shared/contracts";
beforeEach(() => {
  HTMLElement.prototype.scrollTo = vi.fn();
});
afterEach(cleanup);
const answer = chatAnswer(
  "Implement add",
  "- Add both numbers.\n```js\nfunction add(a,b){return a+b;}\n```",
);
const props = {
  question: answer.question,
  answer,
  busy: false,
  defaultLanguage: "TypeScript",
  onCopy: vi.fn().mockResolvedValue(undefined),
  onChat: vi.fn().mockResolvedValue(true),
  onLanguage: vi.fn().mockResolvedValue(undefined),
  onCancel: vi.fn(),
  onClear: vi.fn().mockResolvedValue(undefined),
};
describe("reading and draft interaction", () => {
  it("renders logic, code and walkthrough in that reading order", () => {
    const solution = {
      ...answer,
      answer: "First add the two inputs.",
      codeExplanation: "The add function returns a + b.",
    };
    const ui = render(<FloatingAnswer {...props} answer={solution} />);
    const logic = ui.container.querySelector(".float-focus-answer")!;
    const code = ui.container.querySelector(".float-focus-code")!;
    const walkthrough = ui.container.querySelector(".float-code-walkthrough")!;
    expect(
      logic.compareDocumentPosition(code) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      code.compareDocumentPosition(walkthrough) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(walkthrough.textContent).toContain(
      "The add function returns a + b.",
    );
  });
  it("keeps completed content during follow-ups and clears only when the supplied history is explicitly cleared", async () => {
    const first: FloatingTurn = {
      id: "first",
      question: answer.question,
      answer,
      source: "interview",
      status: "complete",
      createdAt: 1,
    };
    const next: FloatingTurn = {
      id: "next",
      question: "New question",
      answer: null,
      source: "chat",
      status: "pending",
      createdAt: 2,
    };
    const ui = render(<FloatingAnswer {...props} history={[first]} />);
    ui.rerender(
      <FloatingAnswer
        {...props}
        history={[first, next]}
        answer={null}
        busy
        chatBusy
      />,
    );
    expect(screen.getByText("Add both numbers.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "New question" })).toBeTruthy();
    expect(HTMLElement.prototype.scrollTo).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Clear conversation" }));
    expect(props.onClear).toHaveBeenCalled();
    ui.rerender(
      <FloatingAnswer {...props} history={[]} answer={null} question="" />,
    );
    ui.rerender(
      <FloatingAnswer
        {...props}
        history={[next]}
        answer={null}
        question="New question"
        busy
      />,
    );
    expect(screen.queryByText("Add both numbers.")).toBeNull();
  });
  it("restores a failed submission without overwriting a newer typed draft", async () => {
    let finish!: (value: boolean) => void;
    const send = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
    );
    render(<FloatingAnswer {...props} onChat={send} />);
    const input = screen.getByLabelText(
      "Chat follow-up",
    ) as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "Explain this" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    finish(false);
    await waitFor(() => expect(input.value).toBe("Explain this"));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    fireEvent.change(input, { target: { value: "New draft" } });
    finish(false);
    await waitFor(() => expect(input.value).toBe("New draft"));
  });
  it("shows separate feedback for copying the answer and code", async () => {
    render(<FloatingAnswer {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /^Copy$/ }));
    await screen.findByRole("button", { name: /^Copied$/ });
    expect(screen.getByRole("button", { name: "Copy code" }).textContent).toBe(
      "Copy code",
    );
    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
    await waitFor(() => expect(screen.getAllByText("Copied").length).toBe(2));
  });
  it("merges imported resume facts while preserving unrelated unsaved profile edits", async () => {
    function Form({
      profile,
    }: {
      profile: ReturnType<typeof profileSchema.parse>;
    }) {
      const [draft, setDraft] = useSavedDraft(profile);
      return (
        <>
          <input
            aria-label="Role"
            value={draft.role}
            onChange={(e) => setDraft({ ...draft, role: e.target.value })}
          />
          <span>{draft.resume}</span>
        </>
      );
    }
    const ui = render(<Form profile={profileSchema.parse({})} />);
    fireEvent.change(screen.getByLabelText("Role"), {
      target: { value: "Unfinished role" },
    });
    ui.rerender(
      <Form profile={profileSchema.parse({ resume: "Imported resume" })} />,
    );
    await screen.findByText("Imported resume");
    expect((screen.getByLabelText("Role") as HTMLInputElement).value).toBe(
      "Unfinished role",
    );
  });
  it("honors data-motion attribute for reduced motion in hooks", async () => {
    function MotionProbe() {
      const reduced = useReducedMotion();
      return <div data-testid="motion">{reduced ? "reduced" : "normal"}</div>;
    }
    const { unmount } = render(<MotionProbe />);
    expect(screen.getByTestId("motion").textContent).toBe("normal");

    document.documentElement.dataset.motion = "reduced";
    await waitFor(() =>
      expect(screen.getByTestId("motion").textContent).toBe("reduced"),
    );

    document.documentElement.dataset.motion = "system";
    await waitFor(() =>
      expect(screen.getByTestId("motion").textContent).toBe("normal"),
    );
    unmount();
    delete document.documentElement.dataset.motion;
  });
  it("falls back to navigator.clipboard.writeText when bridge copy fails", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    const failingCopy = vi.fn().mockRejectedValue(new Error("Bridge error"));
    render(<FloatingAnswer {...props} onCopy={failingCopy} />);

    fireEvent.click(screen.getByRole("button", { name: /^Copy$/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    await screen.findByRole("button", { name: /^Copied$/ });
  });
});
