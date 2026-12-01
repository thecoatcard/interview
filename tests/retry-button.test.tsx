// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FloatingAnswer } from "../src/renderer/FloatingAnswer";
import type { FloatingTurn } from "../src/shared/contracts";

beforeEach(() => {
  HTMLElement.prototype.scrollTo = vi.fn();
});
afterEach(cleanup);

const turn = (patch: Partial<FloatingTurn>): FloatingTurn => ({
  id: "t1",
  question: "Explain a hash map.",
  answer: null,
  source: "interview",
  status: "failed",
  error: "Gemini request failed (HTTP 503). Try again shortly.",
  createdAt: 1,
  ...patch,
});

const props = {
  question: "",
  answer: null,
  busy: false,
  defaultLanguage: "TypeScript",
  onCopy: vi.fn().mockResolvedValue(undefined),
  onChat: vi.fn().mockResolvedValue(true),
  onLanguage: vi.fn().mockResolvedValue(undefined),
  onCancel: vi.fn(),
  onClear: vi.fn().mockResolvedValue(undefined),
};

describe("retry for failed answers", () => {
  it("shows the error with a Retry button that retries that turn", () => {
    const onRetry = vi.fn();
    render(<FloatingAnswer {...props} history={[turn({})]} onRetry={onRetry} />);
    expect(screen.getByText(/HTTP 503/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(onRetry).toHaveBeenCalledExactlyOnceWith("t1");
  });

  it("offers retry for failed follow-up chats too", () => {
    render(
      <FloatingAnswer
        {...props}
        history={[turn({ source: "chat" })]}
        onRetry={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: /retry/i })).toBeTruthy();
  });

  it("does not offer retry for pending, cancelled or code-rewrite turns", () => {
    render(
      <FloatingAnswer
        {...props}
        history={[
          turn({ id: "a", status: "pending", error: undefined }),
          turn({ id: "b", status: "cancelled", error: undefined }),
          turn({ id: "c", source: "rewrite" }),
        ]}
        onRetry={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: /retry/i })).toBeNull();
  });
});
