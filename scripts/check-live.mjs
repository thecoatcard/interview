// Explicit billable Live checks. Input is local synthetic speech, never a device recording.
import { build } from "esbuild";
import { config } from "dotenv";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
config({ quiet: true });
await build({
  stdin: {
    contents: `export {GeminiLiveService} from './src/services/gemini/live-session'; export {createSdkConnector} from './src/services/gemini/live-transport'; export {GeminiAnswerService} from './src/services/gemini/answers'; export {GeminiConfig} from './src/services/gemini/config';`,
    resolveDir: process.cwd(),
  },
  bundle: true,
  platform: "node",
  format: "cjs",
  outfile: "dist/check-live.cjs",
});
const {
  GeminiLiveService,
  createSdkConnector,
  GeminiAnswerService,
  GeminiConfig,
} = createRequire(import.meta.url)(resolve("dist/check-live.cjs"));
const models = new GeminiConfig();
const live = new GeminiLiveService(
  createSdkConnector(resolve("dist/main/live-worker.cjs")),
);
const result = {
  model: models.liveModel,
  setup: false,
  inputTranscription: false,
  finalInput: false,
  inputMatchesExpected: false,
  semanticQuestion: false,
  questionMatchesExpected: false,
  outputTranscription: false,
  outputAudio: false,
  answer: false,
  closed: false,
};
const wait = async (predicate, timeout = 20000) => {
  const until = Date.now() + timeout;
  while (!predicate() && Date.now() < until)
    await new Promise((r) => setTimeout(r, 50));
  if (!predicate()) throw Error("Timed out waiting for Live event");
};
let failure;
const callback = {
  status: (s) => {
    if (s === "CONNECTED") result.setup = true;
  },
  transcript: (s) => {
    if (s.text.trim()) result.inputTranscription = true;
    if (s.final) {
      result.finalInput = true;
      if (/hash\s*map/i.test(s.text)) result.inputMatchesExpected = true;
    }
  },
  question: (text) => {
    result.semanticQuestion = true;
    if (/hash\s*map/i.test(text)) result.questionMatchesExpected = true;
  },
  output: (text) => {
    if (text.trim()) result.outputTranscription = true;
  },
  audio: (bytes) => {
    if (bytes > 0) result.outputAudio = true;
  },
  error: (e) => {
    failure = e.code;
  },
  gap: () => {},
};
try {
  await live.start(
    models.liveModel,
    process.env.GEMINI_API_KEY || "",
    "real-api-check",
    callback,
  );
  const wav = readFileSync(
    resolve(process.argv[2] || "tests/fixtures/live-question.wav"),
  );
  let pcm;
  for (let offset = 12; offset + 8 <= wav.length;) {
    const size = wav.readUInt32LE(offset + 4);
    const type = wav.toString("ascii", offset, offset + 4);
    if (
      type === "fmt " &&
      (wav.readUInt16LE(offset + 8) !== 1 ||
        wav.readUInt16LE(offset + 10) !== 1 ||
        wav.readUInt32LE(offset + 12) !== 16000 ||
        wav.readUInt16LE(offset + 22) !== 16)
    )
      throw Error("Expected synthetic PCM16 mono WAV at 16kHz");
    if (type === "data") pcm = wav.subarray(offset + 8, offset + 8 + size);
    offset += 8 + size + (size % 2);
  }
  if (!pcm) throw Error("No synthetic PCM speech data found");
  for (let offset = 0; offset < pcm.length; offset += 3200) {
    await live.sendAudio(
      pcm.subarray(offset, offset + 3200).toString("base64"),
    );
    await new Promise((r) => setTimeout(r, 100));
  }
  live.endAudio();
  await wait(
    () =>
      result.inputTranscription &&
      result.finalInput &&
      result.semanticQuestion &&
      result.inputMatchesExpected &&
      result.questionMatchesExpected,
  );
  await new GeminiAnswerService(() => process.env.GEMINI_API_KEY || "").answer(
    models.textModel,
    "What is a hash map?",
    "{}",
    "Use one sentence.",
    new AbortController().signal,
  );
  result.answer = true;
  live.sendText("For this protocol test only, say Ready aloud in one word.");
  await wait(() => result.outputTranscription && result.outputAudio);
} catch (error) {
  failure = error.code || error.name || "failure";
} finally {
  live.stop();
  result.closed = true;
  mkdirSync("verification", { recursive: true });
  writeFileSync(
    "verification/live-api-check.json",
    JSON.stringify({ ...result, failure: failure || null }, null, 2),
  );
  console.log(JSON.stringify({ ...result, failure: failure || null }));
}
process.exitCode = failure ? 1 : 0;
