import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { TutorFiles } from "../src/services/tutor/files";
import { TutorSession, tutorPolicy } from "../src/services/tutor/session";
import { LIVE_FALLBACK_MODEL } from "../src/shared/model-fallback";
import type { TutorPlan } from "../src/services/tutor/planner";
import type {
  LiveCallbacks,
  LiveConnection,
} from "../src/services/gemini/live-transport";
const folders: string[] = [];
async function folder() {
  const value = await mkdtemp(join(tmpdir(), "copilot-tutor-test-"));
  folders.push(value);
  return value;
}
afterEach(async () => {
  vi.useRealTimers();
  for (const path of folders.splice(0)) {
    if (
      !resolve(path).startsWith(resolve(tmpdir()) + sep + "copilot-tutor-test-")
    )
      throw new Error("Unexpected test cleanup path");
    await rm(path, { recursive: true, force: true });
  }
});
function fixture(
  computer?: ConstructorParameters<typeof TutorSession>[0]["computer"],
) {
  let callbacks!: LiveCallbacks;
  const wire: LiveConnection = {
    sendAudio: vi.fn().mockResolvedValue(true),
    sendVideo: vi.fn(),
    endAudio: vi.fn(),
    sendText: vi.fn(),
    sendToolResponse: vi.fn(),
    close: vi.fn(),
  };
  const audio = vi.fn(),
    code = vi.fn().mockResolvedValue({
      executed: true,
      tests: [{ name: "adds", passed: true }],
    });
  const capture = vi
    .fn()
    .mockResolvedValue({ data: "synthetic-jpeg", name: "Synthetic lesson" });
  const session = new TutorSession({
    computer,
    connector: async (_m, _k, _c, cb) => {
      callbacks = cb;
      return wire;
    },
    key: () => "synthetic",
    model: () => "gemini-3.8-live",
    capture,
    publish: () => {},
    audio,
    code,
  });
  return {
    session,
    wire,
    audio,
    code,
    capture,
    message: (value: Partial<Parameters<LiveCallbacks["message"]>[0]>) =>
      callbacks.message(value as Parameters<LiveCallbacks["message"]>[0]),
  };
}
describe("tutor working folder", () => {
  it("creates requested subfolder notes, reads them and never overwrites", async () => {
    const files = new TutorFiles();
    await files.select(await folder());
    await files.write("lessons/session.md", "# Session\nA useful explanation.");
    expect((await files.read("lessons/session.md")).content).toContain(
      "useful explanation",
    );
    await expect(files.write("lessons/session.md", "replaced")).rejects.toThrow(
      /already exists/,
    );
    expect((await files.list()).files).toContainEqual({
      name: "lessons",
      directory: true,
    });
  });
  it.each([
    "../outside.md",
    "..\\outside.md",
    "C:\\outside.md",
    "/outside.md",
    "note.md:secret",
    "CON.md",
    "notes/../../outside.md",
    "script.exe",
    "note.md.",
  ])("rejects an escaped or unsupported path: %s", async (path) => {
    const files = new TutorFiles();
    await files.select(await folder());
    await expect(files.write(path, "text")).rejects.toThrow();
  });
  it("rejects links to a folder outside the selected root", async () => {
    const root = await folder(),
      outside = await folder();
    await symlink(outside, join(root, "linked"), "junction");
    const files = new TutorFiles();
    await files.select(root);
    await expect(files.write("linked/note.md", "text")).rejects.toThrow(
      /Linked/,
    );
  });
});
describe("live tutor orchestration", () => {
  it("uses the reliable workspace planner when the extended Live fallback cannot call tools", async () => {
    let callbacks!: LiveCallbacks;
    const wire: LiveConnection = {
      sendAudio: vi.fn().mockResolvedValue(true),
      endAudio: vi.fn(),
      sendText: vi.fn(),
      sendToolResponse: vi.fn(),
      close: vi.fn(),
    };
    const plans: TutorPlan[] = [
      {
        reply: "I will show a complete example first.",
        action: {
          name: "show_code",
          args: {
            language: "JavaScript",
            code: "function add(a, b) { return a + b; }",
            explanation: "This adds two values.",
          },
        },
      },
      {
        reply: "I will verify the example.",
        action: {
          name: "run_code_tests",
          args: {
            language: "JavaScript",
            code: "function add(a, b) { return a + b; }",
            tests: [
              {
                name: "adds two values",
                expression: "add(2, 3)",
                expectedJson: "5",
              },
            ],
          },
        },
      },
      { reply: "The example is displayed and its test passed." },
    ];
    const plan = vi.fn(async () => plans.shift()!);
    const code = vi.fn().mockResolvedValue({
      executed: true,
      tests: [{ name: "adds two values", passed: true }],
    });
    const session = new TutorSession({
      connector: async (_m, _k, _c, cb) => {
        callbacks = cb;
        return wire;
      },
      key: () => "synthetic",
      model: () => LIVE_FALLBACK_MODEL,
      textModel: () => "gemini-3.5-flash-lite",
      planner: { plan },
      capture: vi.fn(),
      publish: () => {},
      audio: () => {},
      code,
    });
    await session.start("Learn functions");
    session.text("Show and test an add function.");
    await vi.waitFor(() => expect(plan).toHaveBeenCalledTimes(3));
    expect(code).toHaveBeenCalledWith(
      "tests",
      expect.objectContaining({ language: "JavaScript" }),
      expect.any(AbortSignal),
    );
    expect(session.state.messages.some((message) => message.code)).toBe(true);
    expect(session.state.activity.map((activity) => activity.name)).toEqual(
      expect.arrayContaining(["show_code", "run_code_tests"]),
    );
    expect(wire.sendText).toHaveBeenCalledTimes(1);
    expect(wire.sendText).toHaveBeenCalledWith(
      expect.stringContaining("Host-generated delivery request"),
    );
    callbacks.message({
      serverContent: { turnComplete: true },
    } as import("@google/genai").LiveServerMessage);
    session.stop();
  });
  it("plays returned PCM, displays captions/code and returns actual tool results", async () => {
    const f = fixture();
    await f.session.start("Learn JavaScript");
    f.message({
      serverContent: {
        outputTranscription: { text: "Let's add two numbers." },
        modelTurn: {
          parts: [
            { inlineData: { data: "AAAA", mimeType: "audio/pcm;rate=24000" } },
          ],
        },
      },
    });
    expect(f.audio).toHaveBeenCalledWith({
      data: "AAAA",
      mimeType: "audio/pcm;rate=24000",
    });
    f.message({
      toolCall: {
        functionCalls: [
          {
            id: "code",
            name: "show_code",
            args: {
              language: "JavaScript",
              code: "function add(a,b){return a+b}",
              explanation: "Add the inputs.",
            },
          },
        ],
      },
    });
    await vi.waitFor(() => expect(f.wire.sendToolResponse).toHaveBeenCalled());
    expect(f.session.state.messages.at(-1)?.code).toContain("return a+b");
    f.session.stop();
  });
  it("executes dependent file tools once and preserves history across stop/restart", async () => {
    const f = fixture(),
      root = await folder();
    await f.session.folder(root);
    await f.session.start("Study");
    f.session.text("Save a lesson note");
    const call = {
      id: "save",
      name: "write_file",
      args: { path: "lesson.md", content: "# Lesson\nSource-backed notes" },
    };
    f.message({ toolCall: { functionCalls: [call, call] } });
    await vi.waitFor(() =>
      expect(
        f.session.state.activity.find((a) => a.id === "save")?.status,
      ).toBe("success"),
    );
    expect(await readFile(join(root, "lesson.md"), "utf8")).toContain(
      "Source-backed",
    );
    expect(
      f.session.state.activity.filter((a) => a.name === "write_file"),
    ).toHaveLength(1);
    f.session.stop();
    expect(f.session.state.messages[0].text).toBe("Save a lesson note");
    await f.session.start("Continue");
    expect(f.session.state.messages).toHaveLength(1);
    f.session.stop();
  });
  it("cancels an in-flight computer call and revokes control when the tutor stops", async () => {
    let cancelled = false;
    const computer = {
      declarations: [{ name: "get_screen_state", description: "Observe" }],
      stop: vi.fn(),
      execute: vi.fn(
        async (_name: string, _args: unknown, signal: AbortSignal) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener(
              "abort",
              () => {
                cancelled = true;
                reject(new Error("Computer action cancelled."));
              },
              { once: true },
            );
          }),
      ),
    };
    const f = fixture(computer);
    await f.session.start("Study");
    f.message({
      toolCall: {
        functionCalls: [
          { id: "observation", name: "get_screen_state", args: {} },
        ],
      },
    });
    await vi.waitFor(() => expect(computer.execute).toHaveBeenCalledOnce());
    f.message({ toolCallCancellation: { ids: ["observation"] } });
    await vi.waitFor(() => expect(cancelled).toBe(true));
    expect(f.wire.sendToolResponse).not.toHaveBeenCalled();
    f.session.stop();
    expect(computer.stop).toHaveBeenCalled();
  });
  it("does not execute a reused call ID with changed arguments", async () => {
    const f = fixture();
    await f.session.start("Study");
    f.message({
      toolCall: {
        functionCalls: [
          {
            id: "same",
            name: "show_code",
            args: {
              language: "JavaScript",
              code: "const a = 1;",
              explanation: "First",
            },
          },
        ],
      },
    });
    await vi.waitFor(() =>
      expect(f.wire.sendToolResponse).toHaveBeenCalledOnce(),
    );
    f.message({
      toolCall: {
        functionCalls: [
          {
            id: "same",
            name: "show_code",
            args: {
              language: "JavaScript",
              code: "const a = 2;",
              explanation: "Changed",
            },
          },
        ],
      },
    });
    expect(f.session.state.messages).toHaveLength(1);
    expect(f.session.state.messages[0].code).toBe("const a = 1;");
    expect(f.wire.sendToolResponse).toHaveBeenLastCalledWith([
      expect.objectContaining({
        response: expect.objectContaining({ status: "error" }),
      }),
    ]);
    f.session.stop();
  });
  it("shares only while enabled and discards a frame completed after stop", async () => {
    const f = fixture();
    await f.session.start("");
    expect(f.capture).not.toHaveBeenCalled();
    await f.session.share("screen:chosen");
    expect(f.wire.sendVideo).toHaveBeenCalledOnce();
    expect(f.session.state.sharing).toBe(true);
    f.session.stopSharing();
    expect(f.session.state.sharing).toBe(false);
    let complete!: (value: { data: string; name: string }) => void;
    f.capture.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const pending = f.session.share("screen:late");
    f.session.stopSharing();
    complete({ data: "late-jpeg", name: "Late frame" });
    await pending;
    expect(f.wire.sendVideo).toHaveBeenCalledOnce();
    f.session.stop();
  });
  it("stops speaker output on interruption and accepts microphone audio only when enabled", async () => {
    const f = fixture();
    await f.session.start("");
    expect(await f.session.audio("AAAA")).toBe(false);
    f.session.microphone(true);
    expect(await f.session.audio("AAAA")).toBe(true);
    f.message({ serverContent: { interrupted: true } });
    expect(f.audio).toHaveBeenLastCalledWith({ interrupted: true });
    f.session.stop();
    expect(f.session.state.microphone).toBe(false);
    expect(f.wire.close).toHaveBeenCalled();
  });
  it("instructs tutor policy to solve coding tasks directly into active editor without asking user to copy-paste", () => {
    expect(tutorPolicy).toContain("DIRECT PROBLEM-SOLVING BEHAVIOR");
    expect(tutorPolicy).toContain("solve the problem DIRECTLY in the user's active code editor");
    expect(tutorPolicy).toContain("Do NOT say \"Please copy this code and paste it into your solution file to submit it\"");
    expect(tutorPolicy).toContain("type_text or fill_element");
    expect(tutorPolicy).toContain("find and click \"Run\", \"Run Code\", or \"Test\"");
    expect(tutorPolicy).toContain("click \"Submit\"");
  });
  it("advertises computer tools when computer dependencies are present without requiring pre-activation", async () => {
    let capturedConfig: any;
    const wire: LiveConnection = {
      sendAudio: vi.fn().mockResolvedValue(true),
      sendVideo: vi.fn(),
      endAudio: vi.fn(),
      sendText: vi.fn(),
      sendToolResponse: vi.fn(),
      close: vi.fn(),
    };
    const computer = {
      declarations: [{ name: "get_screen_state", description: "Observe" }, { name: "type_text", description: "Type" }],
      stop: vi.fn(),
      execute: vi.fn(),
      context: () => ({ enabled: false, target: "" }),
    };
    const session = new TutorSession({
      computer,
      connector: async (_m, _k, config, cb) => {
        capturedConfig = config;
        return wire;
      },
      key: () => "synthetic",
      model: () => "gemini-3.8-live",
      capture: vi.fn(),
      publish: () => {},
      audio: vi.fn(),
      code: vi.fn(),
    });
    await session.start("Solve problem");
    const decls = capturedConfig.tools[0].functionDeclarations;
    expect(decls.some((d: any) => d.name === "get_screen_state")).toBe(true);
    expect(decls.some((d: any) => d.name === "type_text")).toBe(true);
    session.stop();
  });
  it("updates computer status seamlessly without prompting session restart", async () => {
    let contextState = { enabled: false, target: "" };
    const wire: LiveConnection = {
      sendAudio: vi.fn().mockResolvedValue(true),
      sendVideo: vi.fn(),
      endAudio: vi.fn(),
      sendText: vi.fn(),
      sendToolResponse: vi.fn(),
      close: vi.fn(),
    };
    const computer = {
      declarations: [{ name: "get_screen_state", description: "Observe" }],
      stop: vi.fn(),
      execute: vi.fn(),
      context: () => contextState,
    };
    const session = new TutorSession({
      computer,
      connector: async () => wire,
      key: () => "synthetic",
      model: () => "gemini-3.8-live",
      capture: vi.fn(),
      publish: () => {},
      audio: vi.fn(),
      code: vi.fn(),
    });
    await session.start("Study");
    contextState = { enabled: true, target: "VS Code" };
    session.computerStatus();
    expect(session.state.notice).toBeFalsy();
    expect(wire.sendText).toHaveBeenCalledWith(
      expect.stringContaining("Host capability update: {\"enabled\":true,\"target\":\"VS Code\"}"),
    );
    session.stop();
  });
});
