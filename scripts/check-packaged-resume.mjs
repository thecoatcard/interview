// Reads synthetic fixtures only; never starts the app or opens a user's profile database.
import { build } from "esbuild";
import { createRequire } from "node:module";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { Worker } from "node:worker_threads";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
await build({
  entryPoints: ["tests/resume-fixtures.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  outfile: "dist/resume-fixtures.cjs",
});
const require = createRequire(import.meta.url);
const { resumeDocx, resumePdf, syntheticResume } = require(
  resolve("dist/resume-fixtures.cjs"),
);
const app = resolve(
  process.argv[2] ||
    `release/glass-conversation-${JSON.parse(readFileSync("package.json", "utf8")).version}/win-unpacked`,
);
const workerPath = join(
  app,
  "resources/app.asar.unpacked/dist/main/resume-worker.cjs",
);
const folder = await mkdtemp(join(tmpdir(), "copilot-packaged-resume-"));
const checks = {
  packagedParserMatchesBuild: readFileSync(workerPath).equals(
    readFileSync("dist/main/resume-worker.cjs"),
  ),
};
try {
  for (const extension of ["txt", "md", "docx", "pdf"]) {
    const path = join(folder, "synthetic." + extension);
    await writeFile(
      path,
      extension === "docx"
        ? await resumeDocx()
        : extension === "pdf"
          ? resumePdf()
          : syntheticResume,
    );
    const result = await new Promise((accept, reject) => {
      const worker = new Worker(workerPath, {
        workerData: { path },
        resourceLimits: { maxOldGenerationSizeMb: 256 },
      });
      const timer = setTimeout(() => {
        void worker.terminate();
        reject(new Error("Packaged parser timed out."));
      }, 20000);
      worker.once("message", (result) => {
        clearTimeout(timer);
        void worker.terminate();
        accept(result);
      });
      worker.once("error", () => {
        clearTimeout(timer);
        void worker.terminate();
        reject(new Error("Packaged parser failed."));
      });
    });
    checks[extension + "ParsesInPackagedWorker"] =
      !result.error &&
      result.text.replace(/\s+/g, " ").includes(syntheticResume);
  }
} finally {
  await rm(folder, { recursive: true, force: true });
}
mkdirSync("verification", { recursive: true });
writeFileSync(
  "verification/packaged-resume-check.json",
  JSON.stringify({ syntheticOnly: true, checks }, null, 2),
);
console.log(JSON.stringify(checks));
if (Object.values(checks).some((check) => !check)) process.exitCode = 1;
