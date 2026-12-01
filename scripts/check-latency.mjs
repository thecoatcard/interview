import { geminiKey } from "./gemini-key.mjs";
// Paired synthetic coding scenario. Baseline bundle is captured before optimization; no device capture/user DB.
import { build } from "esbuild";
import { config } from "dotenv";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
config({ quiet: true });
const baseline = process.argv.includes("--baseline");
if (!baseline)
  await build({
    stdin: {
      contents:
        "export {Controller} from './src/main/controller';export {settingsSchema} from './src/shared/contracts';",
      resolveDir: process.cwd(),
    },
    bundle: true,
    platform: "node",
    format: "cjs",
    external: ["quickjs-emscripten", "typescript"],
    outfile: "dist/latency-optimized.cjs",
  });
const { Controller, settingsSchema } = createRequire(import.meta.url)(
  resolve(`dist/latency-${baseline ? "baseline" : "optimized"}.cjs`),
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
let firstUsefulMs;
let started = 0;
const c = new Controller(
  store,
  () => geminiKey(),
  "environment",
  (state) => {
    if (state.answerPreview && firstUsefulMs === undefined)
      firstUsefulMs = Date.now() - started;
  },
);
started = Date.now();
let generationRequests = 0,
  auxiliaryRequests = 0;
const generate = c.answers.answer.bind(c.answers);
c.answers.answer = (...args) => {
  generationRequests++;
  return generate(...args);
};
const json = c.agentModel.json.bind(c.agentModel);
c.agentModel.json = (...args) => {
  auxiliaryRequests++;
  return json(...args);
};
const file = `verification/latency-${baseline ? "baseline" : "optimized"}.json`;
const save = (value) => {
  mkdirSync("verification", { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2));
};
try {
  const answer = await c.answer({
    question:
      "Implement a standalone JavaScript function double(x) that returns x * 2. Inputs are finite numbers with absolute value below 1e100. No input validation is needed. Test normal values and zero only.",
  });
  const result = {
    syntheticOnly: true,
    mode: baseline ? "0.3.0 baseline" : c.state.settings.responseMode,
    firstAnswerMs: Date.now() - started,
    firstUsefulMs: firstUsefulMs ?? Date.now() - started,
    answerReturned: !!answer?.code,
    firstVerificationStatus: answer?.codeVerification?.status,
    generationRequestsBeforeReady: generationRequests,
    auxiliaryRequestsStartedBeforeReady: auxiliaryRequests,
    diagnostics: c.state.diagnostics,
  };
  save(result);
  console.log(
    JSON.stringify({
      firstAnswerMs: result.firstAnswerMs,
      firstVerificationStatus: result.firstVerificationStatus,
    }),
  );
  const deadline = Date.now() + 60000;
  while (
    c.state.answer?.codeVerification?.status === "pending" &&
    Date.now() < deadline
  )
    await new Promise((resolve) => setTimeout(resolve, 50));
  save({
    ...result,
    completeMs: Date.now() - started,
    finalVerification: c.state.answer?.codeVerification,
    diagnostics: c.state.diagnostics,
  });
  if (!result.answerReturned) process.exitCode = 1;
} finally {
  c.stop();
}
