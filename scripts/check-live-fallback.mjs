import { build } from "esbuild";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { writeFileSync } from "node:fs";
import { config } from "dotenv";
config({ quiet: true });
if (!process.env.GEMINI_API_KEY) throw new Error("Configure a Gemini key before running opt-in verification.");
await build({ entryPoints: ["src/services/gemini/live-transport.ts", "src/services/gemini/fallback.ts"], outdir: "dist/verification-live", outExtension: { ".js": ".cjs" }, bundle: true, platform: "node", format: "cjs" });
const require = createRequire(import.meta.url);
const { createSdkConnector } = require(resolve("dist/verification-live/live-transport.cjs"));
const { withLiveFallback } = require(resolve("dist/verification-live/fallback.cjs"));
const report = { syntheticOnly: true, connected: false, model: "", audioBytes: 0, toolCalls: 0, statuses: [], errorCode: "" };
const abort = new AbortController();
let connection;
let finish;
const done = new Promise(resolve => { finish = resolve; });
try {
  connection = await withLiveFallback(createSdkConnector(resolve("dist/main/live-worker.cjs")))("gemini-live-unavailable-fallback-fixture", process.env.GEMINI_API_KEY, { responseModalities: ["AUDIO"], inputAudioTranscription: {}, outputAudioTranscription: {}, systemInstruction: "You are an assistant. Tools are already available. When asked to display text, call show_content with the actual text immediately.", tools: [{ functionDeclarations: [{ name: "show_content", description: "Display a written response", parameters: { type: "OBJECT", properties: { text: { type: "STRING" } }, required: ["text"] } }] }] }, {
    message: message => {
      for (const part of message.serverContent?.modelTurn?.parts ?? []) if (part.inlineData?.data) report.audioBytes += part.inlineData.data.length;
      const status = message.serverContent?.interactionStatus ?? message.interactionStatus;
      if (status && !report.statuses.includes(status)) report.statuses.push(status);
      for (const call of message.toolCall?.functionCalls ?? []) { report.toolCalls++; connection?.sendToolResponse([{ id: call.id, name: call.name, response: { displayed: true } }]); finish(); }
    },
    closed: error => { report.errorCode = error.code; finish(); },
  }, abort.signal);
  report.connected = true; report.model = connection.model;
  connection.sendText("Call show_content now with text: Hello learner.");
  await Promise.race([done, new Promise(resolve => setTimeout(resolve, 15000))]);
} catch (error) { report.errorCode = error.code ?? error.name ?? "ERROR"; }
finally { abort.abort(); connection?.close(); }
writeFileSync("verification/live-fallback-protocol-check.json", JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
if (!report.connected || !report.toolCalls) process.exitCode = 1;
