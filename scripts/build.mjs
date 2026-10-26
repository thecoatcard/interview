import { build } from "esbuild";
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
  external: ["electron", "node:sqlite"],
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
