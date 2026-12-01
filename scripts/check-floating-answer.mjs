import { geminiKey } from "./gemini-key.mjs";
// Focused floating response and REST follow-up, synthetic state only.
import { build } from "esbuild";
import { config } from "dotenv";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
config({ quiet: true });
await build({
  stdin: {
    contents: "export {Controller} from './src/main/controller';",
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: "node",
  format: "cjs",
  external: ["quickjs-emscripten", "typescript"],
  outfile: "dist/check-floating-answer.cjs",
});
const { Controller } = createRequire(import.meta.url)(
  resolve("dist/check-floating-answer.cjs"),
);
const data = new Map();
const store = {
  get: (key) => data.get(key),
  set: (key, value) => data.set(key, value),
  remove: (key) => data.delete(key),
  saveSession: () => {},
  history: () => [],
  deleteSession: () => {},
};
const c = new Controller(
  store,
  () => geminiKey(),
  "environment",
  () => {},
);
c.state.settings.codeExecutionEnabled = false;
c.setFloatingVisible(true);
try {
  const answer = await c.answer({
    question:
      "How do hash maps handle collisions? Explain the mechanism and main tradeoff.",
  });
  const body = answer?.answer ?? "";
  const bullets = (body.match(/^\s*[-*]\s+/gm) ?? []).length;
  const words = body.split(/\s+/).filter(Boolean).length;
  await c.chat({
    message:
      "What data structure was the last question about? Reply only with its name.",
    useContext: true,
  });
  const checks = {
    answerReturned: !!body,
    focusedBullets: bullets >= 2 && bullets <= 4,
    concise: words <= 100,
    noCannedIntro: !/^(?:certainly|here is|sure|I'd be happy)/i.test(
      body.trim(),
    ),
    restFollowUpWorks:
      /hash\s*(map|table)/i.test(c.state.chat.at(-1)?.text ?? "") &&
      !c.state.error,
  };
  mkdirSync("verification", { recursive: true });
  writeFileSync(
    "verification/floating-answer-check.json",
    JSON.stringify(
      {
        syntheticOnly: true,
        checks,
        words,
        bullets,
        answer: body,
        diagnostics: c.state.diagnostics,
      },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ checks, words, bullets }));
  if (Object.values(checks).some((value) => !value)) process.exitCode = 1;
} finally {
  c.stop();
}
