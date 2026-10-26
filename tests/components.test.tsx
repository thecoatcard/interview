// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AnswerCard } from "../src/renderer/components";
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
