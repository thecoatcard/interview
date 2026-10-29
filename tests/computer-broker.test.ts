import { describe, expect, it, vi } from "vitest";
import { ComputerBroker } from "../src/main/computer/broker";
import type { NativeDesktop } from "../src/main/computer/native-client";

function mockNative(windows = [{ id: "101", pid: 1001, title: "Visual Studio Code" }, { id: "102", pid: 1002, title: "LeetCode - Problem 1 - Chrome" }]) {
  const calls: { action: string; args: any }[] = [];
  const native = {
    call: vi.fn(async (action: string, args: any = {}) => {
      calls.push({ action, args });
      if (action === "list") return { windows };
      if (action === "snapshot") {
        return {
          frameId: "frame-1",
          windowId: args.windowId,
          targets: [
            {
              id: "target-editor",
              name: "Code Editor",
              role: "Edit",
              value: "public class Solution {}",
              bounds: { x: 100, y: 100, width: 800, height: 600 },
            },
            {
              id: "target-run",
              name: "Run Code",
              role: "Button",
              bounds: { x: 50, y: 50, width: 80, height: 30 },
            },
            {
              id: "target-submit",
              name: "Submit",
              role: "Button",
              bounds: { x: 140, y: 50, width: 80, height: 30 },
            },
          ],
          title: "Code Window",
        };
      }
      if (action === "type") return { injected: true };
      if (action === "click") return { injected: true };
      if (action === "focus") return { focused: true };
      if (action === "keys") return { injected: true };
      if (action === "scroll") return { injected: true };
      return {};
    }),
    close: vi.fn(),
  } as unknown as NativeDesktop;
  return { native, calls };
}

describe("ComputerBroker automatic activation, direct interaction and refresh", () => {
  it("auto-selects matching window by title and automatically enables control", async () => {
    const { native } = mockNative();
    const published: any[] = [];
    const broker = new ComputerBroker(native, (s) => published.push({ ...s }), vi.fn());

    expect(broker.state.enabled).toBe(false);
    const selected = await broker.autoSelect("LeetCode");
    expect(selected.title).toContain("LeetCode");
    expect(broker.state.enabled).toBe(true);
    expect(broker.state.windowId).toBe("102");
    expect(broker.state.windowName).toBe("LeetCode - Problem 1 - Chrome");
  });

  it("auto-selects first available window if no preferred title matches", async () => {
    const { native } = mockNative();
    const broker = new ComputerBroker(native, () => {}, vi.fn());

    const selected = await broker.autoSelect("Eclipse");
    expect(selected.id).toBe("101");
    expect(broker.state.windowName).toBe("Visual Studio Code");
    expect(broker.state.enabled).toBe(true);
  });

  it("refresh updates available windows and keeps existing target if still open", async () => {
    const { native } = mockNative();
    const broker = new ComputerBroker(native, () => {}, vi.fn());

    await broker.select("102");
    expect(broker.state.windowId).toBe("102");

    const refreshed = await broker.refresh();
    expect(refreshed).toHaveLength(2);
    expect(broker.state.windowId).toBe("102");
  });

  it("refresh auto-recovers to a new window if selected window was closed", async () => {
    const { native } = mockNative([{ id: "201", pid: 2001, title: "IntelliJ IDEA" }]);
    const broker = new ComputerBroker(native, () => {}, vi.fn());

    // Artificially set stale selected window
    (broker as any).selected = { id: "999", pid: 9999, title: "Closed Window" };
    broker.state.windowId = "999";

    const refreshed = await broker.refresh();
    expect(refreshed).toHaveLength(1);
    expect(broker.state.windowId).toBe("201");
    expect(broker.state.windowName).toBe("IntelliJ IDEA");
  });

  it("observes without manual selection by auto-resolving the target window", async () => {
    const { native } = mockNative();
    const broker = new ComputerBroker(native, () => {}, vi.fn());

    const snapshot = await broker.observe();
    expect(snapshot.frameId).toBe("frame-1");
    expect(broker.state.windowId).toBe("101");
    expect(snapshot.targets).toHaveLength(3);
  });

  it("executes type_text directly into the code editor control", async () => {
    const { native, calls } = mockNative();
    const broker = new ComputerBroker(native, () => {}, vi.fn());

    const obs = await broker.observe();
    const editor = obs.targets.find((t) => t.id === "target-editor")!;

    const result = (await broker.execute(
      "type_text",
      {
        frameId: obs.frameId,
        targetId: editor.id,
        text: "class Solution { public int solve() { return 42; } }",
      },
      new AbortController().signal,
    )) as any;

    expect(result.executed).toBe(true);
    const typeCall = calls.find((c) => c.action === "type");
    expect(typeCall).toBeDefined();
    expect(typeCall?.args.text).toBe("class Solution { public int solve() { return 42; } }");
    expect(typeCall?.args.targetId).toBe("target-editor");
  });

  it("executes click on the Run button without requiring confirmation", async () => {
    const { native, calls } = mockNative();
    const broker = new ComputerBroker(native, () => {}, vi.fn());

    const obs = await broker.observe();
    const runBtn = obs.targets.find((t) => t.id === "target-run")!;

    const result = (await broker.execute(
      "click",
      {
        frameId: obs.frameId,
        targetId: runBtn.id,
      },
      new AbortController().signal,
    )) as any;

    expect(result.executed).toBe(true);
    const clickCall = calls.find((c) => c.action === "click");
    expect(clickCall).toBeDefined();
    expect(clickCall?.args.targetId).toBe("target-run");
  });

  it("stop_agent halts computer control immediately", async () => {
    const { native } = mockNative();
    const broker = new ComputerBroker(native, () => {}, vi.fn());
    await broker.autoSelect();
    expect(broker.state.enabled).toBe(true);

    const res = (await broker.execute("stop_agent", {}, new AbortController().signal)) as any;
    expect(res.stopped).toBe(true);
    expect(broker.state.enabled).toBe(false);
  });
});
