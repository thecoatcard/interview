import { geminiKey } from "./gemini-key.mjs";
// Opt-in synthetic request. No credential, resume, transcript or provider body is logged.
import { build } from "esbuild";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { writeFileSync } from "node:fs";
import { config } from "dotenv";
config({ quiet: true });
if (!geminiKey()) throw new Error("Configure a Gemini key before running this opt-in verification.");
await build({ entryPoints: ["src/services/gemini/rest.ts"], outfile: "dist/verify-rest-fallback.cjs", bundle: true, platform: "node", format: "cjs" });
const require = createRequire(import.meta.url);
const { GeminiTextService } = require(resolve("dist/verify-rest-fallback.cjs"));
const notices = [];
const service = new GeminiTextService(() => geminiKey(), fetch, (from, to) => notices.push({ from, to }));
let report;
try {
  const text = await service.chat("gemini-text-unavailable-fallback-fixture", [{ role: "user", text: "Reply with exactly OK." }], "Synthetic connectivity test.", AbortSignal.timeout(60000), () => {});
  report = { syntheticOnly: true, restFallbackModel: service.activeModel, receivedText: Boolean(text.trim()), fallbackWasUsed: notices.some(n => n.to === "gemini-3.1-flash-lite") };
} catch (error) { report = { syntheticOnly: true, verified: false, code: error.code ?? error.name ?? "ERROR", fallbackWasAttempted: notices.length > 0 }; }
writeFileSync("verification/model-fallback-live-check.json", JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
if (!report.receivedText) process.exitCode = 1;
