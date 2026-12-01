import { geminiKey } from "./gemini-key.mjs";
// Explicit integration checks using synthetic evidence only. No device audio or user database.
import { build } from "esbuild";
import { config } from "dotenv";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
config({ quiet: true });
await build({
  stdin: {
    contents: `export {Controller} from './src/main/controller'; export {profileSchema,settingsSchema,answerSchema} from './src/shared/contracts'; export {buildContext} from './src/services/interview/pipeline'; export {createSdkConnector} from './src/services/gemini/live-transport';`,
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: "node",
  format: "cjs",
  external: ["quickjs-emscripten", "typescript"],
  outfile: "dist/check-agent-real.cjs",
  logLevel: "error",
});
const api = createRequire(import.meta.url)(
  resolve("dist/check-agent-real.cjs"),
);
const key = () => geminiKey();
if (!key())
  throw new Error(
    "Configure GEMINI_API_KEYS for this opt-in integration check.",
  );
const profile = api.profileSchema.parse({
  name: "Synthetic Candidate",
  role: "Backend engineer",
  resume:
    "API Platform project: I built Spring Boot APIs and reduced p95 latency by 35% through SQL query optimization.",
  length: "Balanced",
});
const settings = api.settingsSchema.parse({
  textModel: process.env.GEMINI_TEXT_MODEL || "gemini-3.5-flash-lite",
  liveModel: process.env.GEMINI_LIVE_MODEL || "gemini-3.8-live",
  researchEnabled: true,
  codeExecutionEnabled: true,
});
const data = new Map([
  ["profile", profile],
  ["settings", settings],
]);
const store = {
  get: (key) => data.get(key),
  set: (key, value) => data.set(key, value),
  remove: (key) => data.delete(key),
  history: () => [],
  saveSession: () => {},
  deleteSession: () => {},
};
let toolResponses = [];
const sdkConnector = api.createSdkConnector(
  resolve("dist/main/live-worker.cjs"),
);
const connector = async (...args) => {
  const connection = await sdkConnector(...args);
  return {
    ...connection,
    sendToolResponse: (responses) => {
      toolResponses.push(...responses);
      connection.sendToolResponse(responses);
    },
  };
};
const c = new api.Controller(
  store,
  key,
  "environment",
  () => {},
  fetch,
  connector,
);
const checks = {},
  samples = [],
  started = Date.now();
const save = (extra) => {
  mkdirSync("verification", { recursive: true });
  writeFileSync(
    "verification/agent-real-check.json",
    JSON.stringify(
      {
        syntheticOnly: true,
        models: { text: settings.textModel, live: settings.liveModel },
        checks,
        samples,
        durationMs: Date.now() - started,
        ...extra,
      },
      null,
      2,
    ),
  );
};
try {
  const answer = await c.answer({
    question:
      "When would you choose a message queue rather than synchronous HTTP?",
  });
  checks.technicalAnswer = !!answer && answer.answer.length > 100;
  samples.push({ kind: "technical", answer });
  save({ complete: false });
  console.log("Technical preparation completed.");
  const personal = await c.answer({
    question: "Tell me about a performance improvement you delivered.",
  });
  checks.personalAnswerReviewed = [
    "evidence-linked",
    "needs-clarification",
    "limited-evidence",
  ].includes(personal?.grounding?.status);
  samples.push({ kind: "personal", answer: personal });
  save({ complete: false });
  console.log("Personal grounding completed.");
  const context = c.knowledge.context(
    api.buildContext(profile, "Tell me about leading 50 engineers.", []),
    profile,
    "Tell me about leading 50 engineers.",
  );
  const bad = api.answerSchema.parse({
    question: "Tell me about leading 50 engineers.",
    answer:
      "I recently led 50 engineers and reduced latency by 80% by adding indexes.",
    category: "behavioral",
    keyPoints: [],
    code: null,
    language: null,
    timeComplexity: null,
    spaceComplexity: null,
    edgeCases: [],
    clarifyingNotes: null,
    status: "success",
  });
  const review = await c.reviewer.check(
    settings.textModel,
    bad,
    context,
    new AbortController().signal,
  );
  checks.unsupportedClaimsRejected = !review.safe;
  samples.push({ kind: "deliberate-unsupported-claim", review });
  save({ complete: false });
  console.log("Unsupported-claim rejection completed.");
  await c.chat({
    message: "What if that asynchronous operation must not be processed twice?",
    useContext: true,
  });
  checks.restFollowUp = c.state.chat.at(-1)?.text.length > 50 && !c.state.error;
  samples.push({ kind: "REST follow-up", answer: c.state.chat.at(-1)?.text });
  save({ complete: false });
  console.log("REST follow-up completed.");
  const tests = await c.command({
    type: "agentTool",
    value: {
      name: "run_code_tests",
      args: {
        language: "TypeScript",
        code: "function add(a:number,b:number){return a+b;}",
        tests: [{ name: "sum", expression: "add(2,3)", expectedJson: "5" }],
      },
    },
  });
  checks.actualSandbox =
    tests.status === "success" &&
    tests.data.executed &&
    tests.data.tests[0].passed;
  save({ complete: false });
  if (process.argv.includes("--research")) {
    const research = await c.command({
      type: "agentTool",
      value: {
        name: "search_official_docs",
        args: {
          query: "PostgreSQL transaction isolation official documentation",
          version: "current",
        },
      },
    });
    checks.officialResearch =
      research.status === "success" && research.data.sources.length > 0;
    samples.push({ kind: "official research", result: research });
    save({ complete: false });
    console.log("Official research completed.");
  }
  if (process.argv.includes("--live")) {
    await c.start();
    c.state.capture = "CAPTURING";
    c.live.sendText(
      "The interviewer asks the candidate: Explain a hash map and give one practical tradeoff.",
    );
    const deadline = Date.now() + 130000;
    while (
      Date.now() < deadline &&
      !toolResponses.length &&
      c.state.liveStatus !== "ERROR"
    )
      await new Promise((resolve) => setTimeout(resolve, 250));
    checks.realLiveToolResult = toolResponses.some(
      (r) =>
        r.response?.status === "success" &&
        r.response?.data?.answer &&
        !r.response?.received,
    );
    samples.push({
      kind: "Live tool names and statuses",
      tools: toolResponses.map((r) => ({
        name: r.name,
        status: r.response?.status,
      })),
    });
    c.stop();
    save({ complete: false });
    console.log("Live round trip completed.");
  }
  save({ complete: true });
  console.log(
    JSON.stringify({ checks, output: "verification/agent-real-check.json" }),
  );
  if (Object.values(checks).some((value) => !value)) process.exitCode = 1;
} catch (error) {
  const allowed = new Set([
    "MISSING_KEY",
    "AUTH",
    "PERMISSION",
    "MODEL",
    "NETWORK",
    "RATE_LIMIT",
    "INVALID_RESPONSE",
    "TIMEOUT",
    "CANCELLED",
    "BUSY",
  ]);
  save({
    complete: false,
    errorCode: allowed.has(error?.code) ? error.code : "UNKNOWN",
  });
  console.error(
    "Agent integration check could not complete; see safe check results. Private provider details omitted.",
  );
  process.exitCode = 1;
} finally {
  c.stop();
}
