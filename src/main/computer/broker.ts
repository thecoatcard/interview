import { randomUUID } from "node:crypto";
import { z } from "zod";
import { Behavior, type FunctionDeclaration } from "@google/genai";
import type { ComputerState } from "../../shared/tutor";
import { wireSchema } from "../../services/agent/dispatcher";
import { NativeDesktop } from "./native-client";

type Target = {
  id: string;
  name: string;
  role: string;
  value?: string;
  protected?: boolean;
  bounds: { x: number; y: number; width: number; height: number };
};

type Snapshot = {
  frameId: string;
  windowId: string;
  targets: Target[];
  title?: string;
  text?: string;
  bounds?: unknown;
};

const target = {
  targetId: z.string().min(1).max(150),
  frameId: z.string().min(1).max(100),
  expectedText: z.string().max(500).optional(),
};

export const computerSchemas = {
  get_screen_state: z.object({}).strict(),
  take_screenshot: z.object({}).strict(),
  locate_ui_element: z.object({ text: z.string().min(1).max(300) }).strict(),
  list_windows: z.object({}).strict(),
  focus_window: z.object({}).strict(),
  click: z
    .object({
      ...target,
      button: z.enum(["left", "right"]).default("left"),
      count: z.number().int().min(1).max(2).default(1),
    })
    .strict(),
  click_element: z.object(target).strict(),
  type_text: z.object({ ...target, text: z.string().max(20000) }).strict(),
  fill_element: z.object({ ...target, text: z.string().max(20000) }).strict(),
  select_option: z.object({ ...target, value: z.string().max(1000) }).strict(),
  hotkey: z
    .object({
      keys: z.array(z.string().min(1).max(15)).min(1).max(4),
      expectedText: z.string().max(500).optional(),
    })
    .strict(),
  scroll: z
    .object({
      direction: z.enum(["up", "down"]),
      amount: z.number().int().min(1).max(10).default(3),
    })
    .strict(),
  wait_for_element: z
    .object({
      text: z.string().min(1).max(300),
      timeoutMs: z.number().int().min(100).max(10000).default(5000),
    })
    .strict(),
  verify_action: z
    .object({ expectedText: z.string().min(1).max(500) })
    .strict(),
  get_action_status: z.object({}).strict(),
  get_action_log: z.object({}).strict(),
  stop_agent: z.object({}).strict(),
};

const details: Partial<Record<keyof typeof computerSchemas, string>> = {
  get_screen_state:
    "Observe the desktop window or active application on the shared screen. Returns fresh frame/target IDs and semantic controls. Observe before acting.",
  take_screenshot:
    "Capture a fresh observation of the target application and send the actual image to the tutor; returns frame metadata and controls.",
  click:
    "Click a specific freshly observed target in the application. Re-observe and verify the expected outcome.",
  click_element:
    "Click a semantic UI element in the active application using its observed target ID.",
  type_text:
    "Type or enter text directly into an editable control or code editor. Use to write code, solutions, or inputs.",
  fill_element:
    "Fill an editable UI element or code editor area with the provided text.",
  hotkey:
    "Send keyboard shortcuts (e.g. CTRL+S, ENTER, TAB, etc.) to the active application window.",
  scroll:
    "Scroll the active application window up or down to reveal additional content or code.",
  locate_ui_element:
    "Find a UI element matching specified text within the active application window.",
  wait_for_element:
    "Wait for a UI element with the specified text to appear in the active window.",
  verify_action:
    "Verify that an expected text or outcome has appeared on the screen after an action.",
  stop_agent:
    "Immediately revoke computer-control permission and cancel pending actions without ending the tutoring conversation.",
};

export const computerDeclarations: FunctionDeclaration[] = Object.entries(
  computerSchemas,
).map(([name, schema]) => ({
  name,
  description:
    details[name as keyof typeof computerSchemas] ??
    `Computer-control action ${name}; operate within the shared screen target, using fresh observations and verify actual results.`,
  behavior: Behavior.NON_BLOCKING,
  parametersJsonSchema: wireSchema(z.toJSONSchema(schema)) as Record<
    string,
    unknown
  >,
}));

export class ComputerBroker {
  readonly state: ComputerState = {
    enabled: false,
    windowId: "",
    windowName: "",
    lastFrame: "",
    approval: null,
    actions: [],
  };
  private selected?: { id: string; pid: number; title: string };
  private snapshot?: Snapshot;
  private lifetime = new AbortController();
  private approval?: { resolve: (allowed: boolean) => void };
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    readonly native: NativeDesktop,
    private publish: (state: ComputerState) => void,
    private image: (data: string) => void,
    private capture?: (id: string) => Promise<string>,
  ) {}

  private emit() {
    this.publish(this.state);
  }

  async windows() {
    try {
      const res = await this.native.call<{
        windows: { id: string; pid: number; title: string }[];
      }>("list");
      return res.windows || [];
    } catch {
      return [];
    }
  }

  async autoSelect(preferredTitle?: string): Promise<{ id: string; pid: number; title: string }> {
    const list = await this.windows();
    if (!list.length) {
      throw new Error(
        "No accessible application windows found on the desktop. Please ensure an application or code editor is open on your screen.",
      );
    }
    let chosen = list[0];
    if (preferredTitle) {
      const cleanPref = preferredTitle.toLowerCase().trim();
      const matched = list.find((w) => {
        const title = w.title.toLowerCase();
        return title.includes(cleanPref) || cleanPref.includes(title);
      });
      if (matched) chosen = matched;
    }
    this.selected = chosen;
    this.state.windowId = chosen.id;
    this.state.windowName = chosen.title;
    this.state.enabled = true;
    this.snapshot = undefined;
    this.emit();
    return chosen;
  }

  async select(id: string) {
    const list = await this.windows();
    const item = list.find((w) => w.id === id);
    if (!item) throw new Error("Computer target is no longer available.");
    this.stop();
    this.selected = item;
    this.state.windowId = item.id;
    this.state.windowName = item.title;
    this.state.enabled = true;
    this.snapshot = undefined;
    this.emit();
  }

  async refresh(preferredTitle?: string) {
    const list = await this.windows();
    if (!list.length) {
      this.selected = undefined;
      this.state.windowId = "";
      this.state.windowName = "";
      this.emit();
      return [];
    }
    if (this.selected) {
      const existing = list.find((w) => w.id === this.selected?.id);
      if (existing) {
        this.selected = existing;
        this.state.windowId = existing.id;
        this.state.windowName = existing.title;
        this.emit();
        return list;
      }
    }
    await this.autoSelect(preferredTitle);
    return list;
  }

  enable(enabled: boolean) {
    if (!enabled) {
      this.stop();
      return;
    }
    if (this.state.enabled) return;
    this.lifetime = new AbortController();
    this.state.enabled = true;
    this.emit();
  }

  stop() {
    this.lifetime.abort();
    this.native.close();
    this.state.enabled = false;
    this.approval?.resolve(false);
    this.approval = undefined;
    this.state.approval = null;
    this.snapshot = undefined;
    this.emit();
  }

  dispose() {
    this.stop();
  }

  approve(id: string, approved: boolean) {
    if (!this.state.approval || this.state.approval.id !== id)
      throw new Error("This action approval has expired.");
    this.approval?.resolve(approved);
    this.approval = undefined;
    this.state.approval = null;
    this.emit();
  }

  private async confirm(description: string, signal: AbortSignal) {
    signal.throwIfAborted();
    const id = randomUUID();
    const accepted = await new Promise<boolean>((resolve) => {
      const done = (value: boolean) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        resolve(value);
      };
      const abort = () => done(false);
      const timer = setTimeout(() => done(false), 120000);
      this.approval = { resolve: done };
      this.state.approval = { id, description };
      signal.addEventListener("abort", abort, { once: true });
      this.emit();
    });
    if (this.state.approval?.id === id) {
      this.state.approval = null;
      this.approval = undefined;
      this.emit();
    }
    if (!accepted) throw new Error("Computer action was not approved.");
    signal.throwIfAborted();
  }

  async observe(signal?: AbortSignal): Promise<Snapshot> {
    signal?.throwIfAborted();
    if (!this.selected) {
      await this.autoSelect();
    }
    let snapshot: Snapshot;
    try {
      snapshot = await this.native.call<Snapshot>(
        "snapshot",
        { windowId: this.selected!.id, pid: this.selected!.pid },
        signal,
      );
    } catch (error) {
      try {
        await this.autoSelect();
        snapshot = await this.native.call<Snapshot>(
          "snapshot",
          { windowId: this.selected!.id, pid: this.selected!.pid },
          signal,
        );
      } catch {
        throw error;
      }
    }
    if (this.capture && this.selected) {
      try {
        const image = await this.capture(this.selected.id);
        signal?.throwIfAborted();
        this.image(image);
        Object.assign(snapshot, { screenshotAvailable: true });
      } catch {
        Object.assign(snapshot, {
          screenshotAvailable: false,
          screenshotError:
            "Window image unavailable; semantic UI Automation state active.",
        });
      }
    }
    signal?.throwIfAborted();
    this.snapshot = snapshot;
    this.state.lastFrame = snapshot.frameId;
    this.emit();
    return snapshot;
  }

  async execute(
    name: string,
    raw: unknown,
    parent: AbortSignal,
  ): Promise<unknown> {
    if (!(name in computerSchemas))
      throw new Error("Computer tool is unavailable.");
    const args = computerSchemas[name as keyof typeof computerSchemas].parse(
      raw,
    ) as Record<string, unknown>;
    if (name === "stop_agent") {
      this.stop();
      return { stopped: true };
    }
    if (name === "get_action_status" || name === "get_action_log")
      return { enabled: this.state.enabled, actions: this.state.actions };

    if (!this.state.enabled) {
      this.state.enabled = true;
      this.lifetime = new AbortController();
      this.emit();
    }

    const signal = AbortSignal.any([parent, this.lifetime.signal]);
    const operation = async () => {
      signal.throwIfAborted();
      const id = randomUUID();
      this.record(id, name, "running", "Executing within shared screen target");
      try {
        const result = await this.perform(name, args, signal);
        this.record(
          id,
          name,
          "completed",
          "Inspect returned postcondition and observation",
        );
        return result;
      } catch (error) {
        this.record(
          id,
          name,
          signal.aborted ? "cancelled" : "failed",
          error instanceof Error
            ? error.message.slice(0, 200)
            : "Action failed",
        );
        throw error;
      }
    };
    const task = this.queue.then(operation, operation);
    this.queue = task.catch(() => {});
    return task;
  }

  private record(id: string, name: string, status: string, detail: string) {
    this.state.actions = [
      ...this.state.actions.filter((a) => a.id !== id).slice(-49),
      { id, name, status, detail },
    ];
    this.emit();
  }

  private async perform(
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<unknown> {
    if (["get_screen_state", "take_screenshot"].includes(name))
      return this.observe(signal);
    if (name === "list_windows") {
      const windows = await this.windows();
      return { windows, activeTarget: this.selected };
    }
    if (name === "focus_window") {
      if (!this.selected) await this.autoSelect();
      if (this.selected)
        await this.native.call(
          "focus",
          { windowId: this.selected.id, pid: this.selected.pid },
          signal,
        );
      return { focused: true, target: this.state.windowName };
    }
    if (
      name === "locate_ui_element" ||
      name === "wait_for_element" ||
      name === "verify_action"
    ) {
      const text = String(args.text ?? args.expectedText).toLowerCase(),
        end = Date.now() + Number(args.timeoutMs ?? 1);
      do {
        const state = await this.observe(signal),
          matches = state.targets.filter((t) =>
            (t.name + " " + (t.value ?? "")).toLowerCase().includes(text),
          );
        if (matches.length || state.text?.toLowerCase().includes(text))
          return { verified: true, matches, state };
        if (name !== "wait_for_element")
          return { verified: false, matches, state };
        await new Promise((r) => setTimeout(r, 200));
        signal.throwIfAborted();
      } while (Date.now() < end);
      return {
        verified: false,
        reason: "Expected element did not appear before the deadline.",
      };
    }
    if (name === "scroll") {
      if (!this.selected) await this.autoSelect();
      const amount = Number(args.amount) * (args.direction === "up" ? -1 : 1);
      await this.native.call(
        "scroll",
        {
          windowId: this.selected!.id,
          pid: this.selected!.pid,
          amount: -amount * 120,
        },
        signal,
      );
      return this.observe(signal);
    }
    if (name === "hotkey") {
      const keys = (args.keys as string[]).map((k) => k.toUpperCase());
      const allowed = new Set([
        "CTRL",
        "ALT",
        "SHIFT",
        "ENTER",
        "TAB",
        "ESCAPE",
        "BACKSPACE",
        "DELETE",
        "HOME",
        "END",
        "PAGEUP",
        "PAGEDOWN",
        "LEFT",
        "RIGHT",
        "UP",
        "DOWN",
        "F5",
        "A",
        "C",
        "V",
        "Z",
        "Y",
        "L",
        "F",
        "S",
      ]);
      if (keys.some((k) => !allowed.has(k)))
        throw new Error(
          "This shortcut is outside the supported control scope.",
        );
      if (!this.selected) await this.autoSelect();
      await this.native.call(
        "keys",
        { windowId: this.selected!.id, pid: this.selected!.pid, keys },
        signal,
      );
      return this.after(args, signal);
    }
    if (!this.snapshot || args.frameId !== this.snapshot.frameId)
      throw new Error("Computer target is stale. Observe again before acting.");
    const item = this.snapshot.targets.find((t) => t.id === args.targetId);
    if (!item)
      throw new Error(
        "Computer target is not in the current authorized observation.",
      );
    if (item.protected)
      throw new Error(
        "Enter protected credentials yourself; the tutor cannot fill this field.",
      );
    if (name === "select_option")
      throw new Error(
        "Computer select_option is unavailable; observe and click the individual option instead.",
      );
    if (
      /pay|buy|purchase|checkout|delete|remove|unsubscribe/i.test(item.name)
    )
      await this.confirm(
        `${name} on “${item.name || item.role}” in ${this.state.windowName}${typeof args.text === "string" ? ": " + args.text.slice(0, 200) : ""}`,
        signal,
      );
    signal.throwIfAborted();
    if (!this.selected) await this.autoSelect();
    await this.native.call(
      name === "type_text" || name === "fill_element" ? "type" : "click",
      {
        windowId: this.selected!.id,
        pid: this.selected!.pid,
        frameId: args.frameId,
        targetId: item.id,
        expectedName: item.name,
        text: args.text,
        button: args.button ?? "left",
        count: args.count ?? 1,
      },
      signal,
    );
    return this.after(args, signal);
  }

  private async after(args: Record<string, unknown>, signal: AbortSignal) {
    let state = await this.observe(signal);
    const expected =
      typeof args.expectedText === "string"
        ? args.expectedText.toLowerCase()
        : undefined;
    const end = Date.now() + 2000;
    while (
      expected &&
      !JSON.stringify(state).toLowerCase().includes(expected) &&
      Date.now() < end
    ) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      signal.throwIfAborted();
      state = await this.observe(signal);
    }
    return {
      executed: true,
      verified: expected
        ? JSON.stringify(state).toLowerCase().includes(expected)
        : false,
      verification: expected
        ? "Checked the supplied postcondition against fresh state."
        : "Action executed; inspect fresh state or call verify_action before reporting the task complete.",
      state,
    };
  }
}
