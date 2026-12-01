import { geminiKey } from "./gemini-key.mjs";
// Real Gemini calls with synthetic questions only. No actual profile database is opened.
import { build } from "esbuild";
import { config } from "dotenv";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
config({ quiet: true });
await build({
  stdin: {
    contents:
      "export {Controller} from './src/main/controller'; export {promptVersion} from './src/services/interview/model-prompts';",
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: "node",
  format: "cjs",
  external: ["quickjs-emscripten", "typescript"],
  outfile: "dist/check-coding-prompts.cjs",
});
const { Controller, promptVersion } = createRequire(import.meta.url)(
  resolve("dist/check-coding-prompts.cjs"),
);
const store = new Map();
const c = new Controller(
  {
    get: (key) => store.get(key),
    set: (key, value) => store.set(key, value),
    remove: (key) => store.delete(key),
    saveSession: () => {},
  },
  () => geminiKey(),
  "environment",
  () => {},
);
c.state.settings.codeExecutionEnabled = false;
c.setFloatingVisible(true);
const outcomes = [];
const tests = [
  {
    name: "normal",
    expression: "twoSum([2,7,11,15],9).slice().sort((a,b)=>a-b)",
    expected: [0, 1],
  },
  {
    name: "duplicates",
    expression: "twoSum([3,3],6).slice().sort((a,b)=>a-b)",
    expected: [0, 1],
  },
  {
    name: "negative numbers",
    expression: "twoSum([-3,4,3],0).slice().sort((a,b)=>a-b)",
    expected: [0, 2],
  },
  {
    name: "zero and original indices",
    expression: "twoSum([0,4,3,0],0).slice().sort((a,b)=>a-b)",
    expected: [0, 3],
  },
];
async function check(kind, run) {
  const started = Date.now();
  const answer = await run();
  const runtime = answer?.code
    ? await c.codeTools.run(
        "tests",
        { language: answer.language, code: answer.code, tests },
        new AbortController().signal,
      )
    : null;
  const result = {
    kind,
    codeReturned: !!answer?.code,
    walkthroughReturned: (answer?.codeExplanation?.length ?? 0) > 40,
    noGenericFallback:
      !/(could not be verified|work within the stated requirements)/i.test(
        answer?.answer || "",
      ),
    language: answer?.language,
    allExecutionCasesPass:
      runtime?.executed === true &&
      runtime.tests.length === tests.length &&
      runtime.tests.every((test) => test.passed),
    elapsedMs: Date.now() - started,
    errorPresent: !!c.state.error,
  };
  outcomes.push(result);
  console.log(JSON.stringify(result));
}
try {
  await check("REST exact reported request, no resume", async () => {
    await c.chat({ message: "give two sum code", floating: true });
    return c.state.floatingReply;
  });
  c.knowledge.addNote({
    text: "Use TypeScript and return two distinct original indices.",
    category: "constraint",
    source: "user",
    reviewed: true,
    active: true,
  });
  await check(
    "REST with explicit active constraints and JSON review",
    async () => {
      await c.chat({ message: "give two sum code", floating: true });
      return c.state.floatingReply;
    },
  );
  await check("SDK answer path used by Live", () =>
    c.answer({ question: "give two sum code" }),
  );
  await c.chat({
    message:
      "Explain that code and its complexity without repeating the implementation.",
    floating: true,
  });
  const explanationWorks =
    !!c.state.floatingReply?.answer &&
    /O\(n\)|linear|hash|map/i.test(c.state.floatingReply.answer) &&
    !c.state.error;
  mkdirSync("verification", { recursive: true });
  writeFileSync(
    "verification/coding-prompt-check.json",
    JSON.stringify(
      { promptVersion, syntheticOnly: true, outcomes, explanationWorks },
      null,
      2,
    ),
  );
  if (
    !explanationWorks ||
    outcomes.some(
      (result) =>
        !result.codeReturned ||
        !result.walkthroughReturned ||
        !result.noGenericFallback ||
        !result.allExecutionCasesPass ||
        result.errorPresent,
    )
  )
    process.exitCode = 1;
} finally {
  c.stop();
}
