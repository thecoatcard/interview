// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { AgentPanel } from "../src/renderer/AgentPanel";
import { toolCatalog, toolUnavailable } from "../src/renderer/tool-catalog";
import { toolNames } from "../src/shared/agent";
import {
  profileSchema,
  settingsSchema,
  type AppState,
} from "../src/shared/contracts";

afterEach(cleanup);
const state = (overrides: Partial<AppState> = {}) =>
  ({
    settings: settingsSchema.parse({}),
    profile: profileSchema.parse({}),
    hasKey: true,
    answerBusy: false,
    chatBusy: false,
    answer: null,
    agent: {
      stage: "idle",
      notes: [],
      trace: [],
      materials: [],
      clarification: null,
      questionId: "q",
      revision: 0,
    },
    ...overrides,
  }) as AppState;
function setup(s = state(), data: unknown = { value: 200, unit: "requests" }) {
  const command = vi.fn().mockResolvedValue({
    ok: true,
    value: { status: "success", data, warnings: [], sourceIds: [] },
  });
  Object.defineProperty(window, "copilot", {
    configurable: true,
    value: { command },
  });
  render(<AgentPanel state={s} send={vi.fn().mockResolvedValue(undefined)} />);
  return command;
}
describe("operational agent workspace", () => {
  it("describes every registered tool and gates real dependencies", () => {
    expect(toolCatalog.map((t) => t.name).sort()).toEqual(
      [...toolNames].sort(),
    );
    expect(
      toolUnavailable("inspect_code", state({ hasKey: false })),
    ).toBeUndefined();
    expect(
      toolUnavailable("evaluate_options", state({ hasKey: false })),
    ).toMatch(/Sign in to AiMagic/);
    expect(
      toolUnavailable(
        "run_code_tests",
        state({
          settings: settingsSchema.parse({ codeExecutionEnabled: false }),
        }),
      ),
    ).toMatch(/code execution/);
  });
  it("executes unit-aware storage calculations and renders readable output", async () => {
    const command = setup();
    fireEvent.click(screen.getByRole("tab", { name: "Capacity" }));
    fireEvent.change(screen.getByLabelText("Calculation"), {
      target: { value: "storage" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Calculate" }));
    await screen.findByLabelText("Tool result");
    expect(command).toHaveBeenCalledWith({
      type: "agentTool",
      value: {
        name: "estimate_capacity",
        args: {
          operation: "storage",
          values: [1000, 86400, 1024],
          units: ["requests/second", "seconds", "bytes/request"],
        },
      },
    });
    expect(screen.getByText("200")).toBeTruthy();
  });
  it("submits note corrections through a visible editor", async () => {
    const command = setup(
      state({
        agent: {
          questionId: "q",
          revision: 1,
          stage: "idle",
          trace: [],
          materials: [],
          clarification: null,
          notes: [
            {
              id: "note",
              text: "Use Java 17",
              source: "user",
              reviewed: true,
              active: true,
              category: "constraint",
              timestamp: 1,
            },
          ],
        },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Propose correction" }));
    fireEvent.change(screen.getByLabelText("Replacement note"), {
      target: { value: "Use Java 21" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Submit correction for review" }),
    );
    await waitFor(() =>
      expect(command).toHaveBeenCalledWith({
        type: "agentTool",
        value: {
          name: "propose_correction",
          args: { noteId: "note", text: "Use Java 21" },
        },
      }),
    );
  });
  it("passes the requested documentation version to the actual research tool", async () => {
    const command = setup(
      state({ settings: settingsSchema.parse({ researchEnabled: true }) }),
    );
    fireEvent.click(screen.getByRole("tab", { name: "Research" }));
    fireEvent.change(screen.getByLabelText("Technical question and version"), {
      target: { value: "PostgreSQL isolation" },
    });
    fireEvent.change(
      screen.getByLabelText("Documentation version (optional)"),
      { target: { value: "17" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Search official documentation" }),
    );
    await waitFor(() =>
      expect(command).toHaveBeenCalledWith({
        type: "agentTool",
        value: {
          name: "search_official_docs",
          args: { query: "PostgreSQL isolation", version: "17" },
        },
      }),
    );
  });
  it("does not run disabled model tools or show fabricated activity", () => {
    const command = setup(state({ hasKey: false }));
    fireEvent.click(screen.getByRole("tab", { name: "Answer lab" }));
    expect(
      (
        screen.getByRole("button", {
          name: "Prepare answer",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole("tab", { name: "Activity" }));
    expect(screen.getByText(/No tools have run/)).toBeTruthy();
    expect(command).not.toHaveBeenCalled();
  });
});
