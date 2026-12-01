import { geminiKey } from "./gemini-key.mjs";
// Explicit small billable REST chat check. No device audio is captured.
import { build } from "esbuild";
import { config } from "dotenv";
import { createRequire } from "node:module";
import { resolve } from "node:path";
config({ quiet: true });
await build({
  stdin: {
    contents: `export {GeminiTextService} from './src/services/gemini/rest'; export {GeminiConfig} from './src/services/gemini/config';`,
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: "node",
  format: "cjs",
  outfile: "dist/check-chat.cjs",
});
const { GeminiTextService, GeminiConfig } = createRequire(import.meta.url)(
  resolve("dist/check-chat.cjs"),
);
try {
  await new GeminiTextService(() => geminiKey()).chat(
    new GeminiConfig().textModel,
    [{ role: "user", text: "Say hello in one word." }],
    "Be brief.",
    new AbortController().signal,
    () => {},
  );
  console.log("REST chat: PASS");
} catch (error) {
  console.log("REST chat: FAIL (" + (error.code || error.name) + ")");
  process.exitCode = 1;
}
