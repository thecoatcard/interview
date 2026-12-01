import { geminiKey } from "./gemini-key.mjs";
// Real automatic code-preparation workflow; synthetic input, isolated store, no device capture.
import { build } from "esbuild";
import { config } from "dotenv";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
config({ quiet: true });
await build({
  stdin: {
    contents:
      "export {Controller} from './src/main/controller'; export {settingsSchema} from './src/shared/contracts';",
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: "node",
  format: "cjs",
  external: ["quickjs-emscripten", "typescript"],
  outfile: "dist/check-agent-code.cjs",
});
const { Controller, settingsSchema } = createRequire(import.meta.url)(
  resolve("dist/check-agent-code.cjs"),
);
const data = new Map([
  [
    "settings",
    settingsSchema.parse({
      textModel: process.env.GEMINI_TEXT_MODEL || "gemini-3.5-flash-lite",
    }),
  ],
]);
const store = {
  get: (key) => data.get(key),
  set: (key, value) => data.set(key, value),
  remove: (key) => data.delete(key),
  saveSession: () => {},
  deleteSession: () => {},
  history: () => [],
};
const c = new Controller(
  store,
  () => geminiKey(),
  "environment",
  () => {},
);
try {
  const started = Date.now();
  let answer = await c.answer({
    question:
      "Implement a standalone JavaScript function add(a, b) that returns the sum of two finite numbers. Include simple normal and edge test cases.",
  });
  const firstAnswerMs = Date.now() - started;
  const deadline = Date.now() + 60000;
  while (
    c.state.answer?.codeVerification?.status === "pending" &&
    Date.now() < deadline
  )
    await new Promise((resolve) => setTimeout(resolve, 50));
  answer = c.state.answer;
  const checks = {
    answerReturned: !!answer?.code,
    requestedLanguageHonored: answer?.language === "JavaScript",
    automaticRuntimeExecuted: answer?.codeVerification?.executed === true,
    automaticTestsPassed:
      answer?.codeVerification?.status === "passed" &&
      answer.codeVerification.tests.length > 0,
  };
  mkdirSync("verification", { recursive: true });
  writeFileSync(
    "verification/agent-code-check.json",
    JSON.stringify(
      {
        syntheticOnly: true,
        checks,
        firstAnswerMs,
        completeMs: Date.now() - started,
        answer,
        trace: c.knowledge.state.trace,
      },
      null,
      2,
    ),
  );
  console.log(
    JSON.stringify({ checks, output: "verification/agent-code-check.json" }),
  );
  if (Object.values(checks).some((value) => !value)) process.exitCode = 1;
} finally {
  c.stop();
}
