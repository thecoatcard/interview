// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { ChatWorkLog, TypingPlaceholder, useTurnTimings } from "../src/renderer/ChatTurn";

afterEach(cleanup);

it("shows a live title while running and a summary when done", () => {
  const start = Date.now() - 12_000;
  const { rerender } = render(
    <ChatWorkLog timing={{ start, context: true }} hasText={false} running />,
  );
  expect(screen.getByRole("button").textContent).toMatch(/Working on it · Reading your question · 1\ds/);
  // the step list is open while it runs
  expect(screen.getByText("Used remembered interview context")).toBeTruthy();
  rerender(
    <ChatWorkLog timing={{ start, end: start + 12_000, context: true }} hasText running={false} />,
  );
  expect(screen.getByRole("button").textContent).toBe("›Worked for 12s · 3 steps");
  expect(screen.getByRole("button").getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(screen.getByRole("button"));
  expect(screen.getByText("Writing the answer")).toBeTruthy();
});

it("reports a stopped reply that produced no text", () => {
  const start = Date.now() - 4_000;
  render(<ChatWorkLog timing={{ start, end: start + 4_000, context: false }} hasText={false} running={false} />);
  expect(screen.getByRole("button").textContent).toBe("›Stopped after 4s");
});

it("records when a reply starts and ends", () => {
  const { result, rerender } = renderHook(
    ({ length, busy }) => useTurnTimings(length, busy, true, false),
    { initialProps: { length: 2, busy: true } },
  );
  expect(result.current[1]?.start).toBeGreaterThan(0);
  expect(result.current[1]?.end).toBeUndefined();
  rerender({ length: 2, busy: false });
  expect(result.current[1]?.end).toBeGreaterThan(0);
  rerender({ length: 0, busy: false });
  expect(result.current).toEqual({});
});

it("renders the typing placeholder", () => {
  render(<TypingPlaceholder />);
  expect(screen.getByRole("status").getAttribute("aria-label")).toBe("AiMagic is replying");
});
