import { build } from "esbuild";
import { copyFile } from "node:fs/promises";
await build({
  entryPoints: ["src/services/interview/resume-worker.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  outfile: "dist/main/resume-worker.cjs",
  external: ["pdfjs-dist"],
  sourcemap: true,
});
await build({
  entryPoints: ["src/services/agent/code-worker.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  outfile: "dist/main/code-worker.cjs",
  sourcemap: true,
});
await build({
  entryPoints: ["src/services/gemini/live-worker.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  outfile: "dist/main/live-worker.cjs",
  sourcemap: true,
});
await build({
  entryPoints: ["src/main/main.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  outfile: "dist/main/main.cjs",
  external: ["electron", "node:sqlite", "quickjs-emscripten", "typescript"],
  sourcemap: true,
});
await build({
  entryPoints: ["src/preload/index.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  outfile: "dist/preload/index.cjs",
  external: ["electron"],
  sourcemap: true,
});
await copyFile(
  "src/main/computer/windows-helper.ps1",
  "dist/main/windows-helper.ps1",
);
