// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AnswerCard, ErrorBoundary } from "../src/renderer/components";
import HighlightedCode from "../src/renderer/HighlightedCode";

afterEach(cleanup);
const answer = {
  question: "Implement a queue.",
  category: "coding" as const,
  answer: "Use an array.",
  keyPoints: ["FIFO"],
  code: "const queue = [];",
  language: "javascript",
  timeComplexity: "O(1)",
  spaceComplexity: "O(n)",
  edgeCases: ["Empty queue"],
  clarifyingNotes: null,
  status: "success" as const,
};

it("renders loading, answer and code with working copy/regenerate controls", () => {
  const copy = vi.fn();
  const action = vi.fn();
  const view = render(
    <AnswerCard answer={null} busy onCopy={copy} onAction={action} />,
  );
  expect(screen.getByText("PREPARING YOUR RESPONSE")).toBeTruthy();
  view.rerender(
    <AnswerCard answer={answer} busy={false} onCopy={copy} onAction={action} />,
  );
  expect(screen.getByText("Use an array.")).toBeTruthy();
  fireEvent.click(screen.getByText("Simplify"));
  expect(action).toHaveBeenCalled();
  fireEvent.click(screen.getByText("Code · javascript"));
  expect(screen.getByText("O(1)")).toBeTruthy();
  fireEvent.click(screen.getByText("Copy code"));
  expect(copy).toHaveBeenCalledWith("const queue = [];");
});

it("renders gracefully and allows copy when optional arrays like keyPoints/edgeCases are missing", () => {
  const copy = vi.fn();
  const action = vi.fn();
  const bareAnswer = {
    ...answer,
    keyPoints: undefined as unknown as string[],
    edgeCases: undefined as unknown as string[],
    code: null,
    timeComplexity: null,
    spaceComplexity: null,
  };
  render(
    <AnswerCard answer={bareAnswer} busy={false} onCopy={copy} onAction={action} />,
  );
  expect(screen.getByText("Use an array.")).toBeTruthy();
  fireEvent.click(screen.getByText("Copy answer"));
  expect(copy).toHaveBeenCalled();
});

it("catches child errors inside ErrorBoundary and allows recovery", () => {
  const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  function CrashingChild({ crash }: { crash: boolean }) {
    if (crash) throw new Error("Intentional rendering failure");
    return <div>Child working normally</div>;
  }
  const onReset = vi.fn();
  render(
    <ErrorBoundary fallbackTitle="Custom error title" onReset={onReset}>
      <CrashingChild crash={true} />
    </ErrorBoundary>,
  );
  expect(screen.getByText("Custom error title")).toBeTruthy();
  expect(screen.getByText("Intentional rendering failure")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Reload section" }));
  expect(onReset).toHaveBeenCalled();
  consoleSpy.mockRestore();
});

it("highlights code safely even with unknown or malformed language grammar", () => {
  const view = render(
    <HighlightedCode code="SELECT * FROM table;" language="unknown-custom-lang" />,
  );
  expect(view.container.querySelector("code")).toBeTruthy();
  expect(view.container.textContent).toContain("SELECT * FROM table;");
});
