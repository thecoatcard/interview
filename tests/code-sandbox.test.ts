import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { CodeTools } from "../src/services/agent/code-tools";
const directory = mkdtempSync(join(tmpdir(), "copilot-sandbox-test-"));
let tools: CodeTools;
beforeAll(async () => {
  const path = join(directory, "worker.cjs");
  await build({
    entryPoints: ["src/services/agent/code-worker.ts"],
    bundle: true,
    platform: "node",
    format: "cjs",
    outfile: path,
  });
  tools = new CodeTools(path);
});
afterAll(() => rmSync(directory, { recursive: true, force: true }));
const signal = () => new AbortController().signal;
type Execution = {
  executed: boolean;
  error?: string;
  stdout?: string;
  tests: { passed: boolean; error?: string }[];
  diagnostics: { message: string }[];
};
describe("actual isolated QuickJS runtime", { timeout: 15000 }, () => {
  it("normalizes lowercase fenced-code language tags before compiling TypeScript", async () => {
    const result = (await tools.run(
      "tests",
      {
        language: "typescript",
        code: "function add(a:number,b:number){return a+b;}",
        tests: [{ name: "sum", expression: "add(2,3)", expected: 5 }],
      },
      signal(),
    )) as Execution;
    expect(result.executed).toBe(true);
    expect(result.tests[0].passed).toBe(true);
  });
  it("executes TypeScript with actual test outcomes and captures bounded stdout", async () => {
    const result = (await tools.run(
      "tests",
      {
        language: "TypeScript",
        code: "function add(a: number,b: number): number { console.log('running'); return a+b; }",
        tests: [
          { name: "sum", expression: "add(2,3)", expected: 5 },
          { name: "wrong expectation", expression: "add(2,3)", expected: 6 },
        ],
      },
      signal(),
    )) as Execution;
    expect(result.executed).toBe(true);
    expect(result.diagnostics).toEqual([]);
    expect(result.tests.map((t) => t.passed)).toEqual([true, false]);
    expect(result.stdout).toContain("running");
  });
  it("reports a type error without executing the snippet", async () => {
    const result = (await tools.run(
      "inspect",
      { language: "TypeScript", code: 'const number: number = "wrong";' },
      signal(),
    )) as Execution;
    expect(result.executed).toBe(false);
    expect(
      result.diagnostics.some((d) => d.message.includes("not assignable")),
    ).toBe(true);
  });
  it("exposes no Node, network or credential APIs, including through Function constructors", async () => {
    const result = (await tools.run(
      "tests",
      {
        language: "JavaScript",
        code: "",
        tests: [
          {
            name: "no host",
            expression:
              'Function(\'return typeof process+":"+typeof require+":"+typeof fetch\')()',
            expected: "undefined:undefined:undefined",
          },
        ],
      },
      signal(),
    )) as Execution;
    expect(result.tests[0].passed).toBe(true);
  });
  it("compares expected values outside untrusted globals and handles null and objects", async () => {
    const result = (await tools.run(
      "tests",
      {
        language: "JavaScript",
        code: 'JSON.stringify=()=>"spoof";',
        tests: [
          { name: "cannot forge", expression: "0", expected: 1 },
          { name: "null", expression: "null", expected: null },
          {
            name: "object order",
            expression: "({b:2,a:1})",
            expected: { a: 1, b: 2 },
          },
        ],
      },
      signal(),
    )) as Execution;
    expect(result.tests.map((t) => t.passed)).toEqual([false, true, true]);
  });
  it("interrupts infinite loops within the hard worker deadline", async () => {
    const started = Date.now();
    const result = (await tools.run(
      "tests",
      { language: "JavaScript", code: "while(true) {}", tests: [] },
      signal(),
    )) as Execution;
    expect(result.error).toBeTruthy();
    expect(result.error).not.toBe("[object Object]");
    expect(result.error).toContain("interrupted");
    expect(Date.now() - started).toBeLessThan(5000);
  }, 8000);
  it("serializes runtime errors properly without [object Object]", async () => {
    const result = (await tools.run(
      "tests",
      {
        language: "JavaScript",
        code: "throw new Error('custom failure message');",
        tests: [],
      },
      signal(),
    )) as Execution;
    expect(result.executed).toBe(true);
    expect(result.error).toContain("custom failure message");
    expect(result.error).not.toContain("[object Object]");
  });
  it("marks syntax errors as unexecuted and reports syntax diagnostics", async () => {
    const result = (await tools.run(
      "tests",
      {
        language: "JavaScript",
        code: "function ( {",
        tests: [],
      },
      signal(),
    )) as Execution;
    expect(result.executed).toBe(false);
    expect(result.error).toBeTruthy();
    expect(result.error).not.toContain("[object Object]");
  });
  it("resists Object.prototype.then pollution from making synchronous objects appear async", async () => {
    const result = (await tools.run(
      "tests",
      {
        language: "JavaScript",
        code: "Object.prototype.then = function() {};",
        tests: [
          { name: "sync-object", expression: "({ value: 42 })", expected: { value: 42 } },
        ],
      },
      signal(),
    )) as Execution;
    expect(result.executed).toBe(true);
    expect(result.tests[0].passed).toBe(true);
    expect(result.tests[0].error).toBeUndefined();
  });
  it("rejects async test results and terminates on cancellation", async () => {
    const result = (await tools.run(
      "tests",
      {
        language: "JavaScript",
        code: "",
        tests: [
          { name: "async", expression: "Promise.resolve(1)", expected: {} },
        ],
      },
      signal(),
    )) as Execution;
    expect(result.tests[0].passed).toBe(false);
    expect(result.tests[0].error).toContain("Async");
    const abort = new AbortController();
    const task = tools.run(
      "tests",
      { language: "JavaScript", code: "while(true) {}", tests: [] },
      abort.signal,
    );
    abort.abort();
    await expect(task).rejects.toThrow();
  });
});
