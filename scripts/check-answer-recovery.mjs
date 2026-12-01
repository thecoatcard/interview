import { geminiKey } from "./gemini-key.mjs";
// First malformed output is simulated; the repair and coding answer use the real API.
import { build } from "esbuild";
import { config } from "dotenv";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { GoogleGenAI } from "@google/genai";
config({ quiet: true });
await build({
  stdin: {
    contents: `export {GeminiAnswerService} from './src/services/gemini/answers'; export {GeminiConfig} from './src/services/gemini/config';`,
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: "node",
  format: "cjs",
  outfile: "dist/check-recovery.cjs",
});
const { GeminiAnswerService, GeminiConfig } = createRequire(import.meta.url)(
  resolve("dist/check-recovery.cjs"),
);
const key = geminiKey();
const model = new GeminiConfig().textModel;
let calls = 0;
const recovery = [];
const result = {
  simulatedMalformedFirstResponse: true,
  realApiRepair: false,
  realCodingAnswer: false,
};
try {
  const service = new GeminiAnswerService(
    () => key,
    async (k, params) =>
      ++calls === 1
        ? { text: '{"answer":"A hash map stores key-value pairs",' }
        : new GoogleGenAI({ apiKey: k }).models.generateContent(params),
    (event) => recovery.push(event),
  );
  const repaired = await service.answer(
    model,
    "Explain a hash map.",
    "{}",
    "Keep it short.",
    new AbortController().signal,
  );
  result.realApiRepair =
    !!repaired.answer &&
    calls === 2 &&
    recovery.includes("answer-format-recovery");
  const code = await new GeminiAnswerService(() => key).answer(
    model,
    "Write a TypeScript function that reverses a string. Explain time and space complexity.",
    "{}",
    "Keep code concise.",
    new AbortController().signal,
  );
  result.realCodingAnswer = !!code.code && !!code.answer;
} catch (error) {
  result.failure = error.code || error.name || "failure";
}
mkdirSync("verification", { recursive: true });
writeFileSync(
  "verification/answer-recovery-check.json",
  JSON.stringify(result, null, 2),
);
console.log(JSON.stringify(result));
if (!result.realApiRepair || !result.realCodingAnswer) process.exitCode = 1;
