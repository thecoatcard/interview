// Read-only verification; no personal window names, files or screen images are logged.
import { build } from "esbuild";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { extractFile } from "@electron/asar";
const version = JSON.parse(readFileSync("package.json", "utf8")).version;
const root = resolve(`release/glass-conversation-${version}/win-unpacked/resources`);
const archive = join(root, "app.asar");
const unpacked = join(root, "app.asar.unpacked");
const matches = path => extractFile(archive, path).equals(readFileSync(path));
const checks = {
  mainMatchesBuild: matches(join("dist", "main", "main.cjs")),
  preloadMatchesBuild: matches(join("dist", "preload", "index.cjs")),
  liveWorkerMatchesBuild: readFileSync(join(unpacked, "dist/main/live-worker.cjs")).equals(readFileSync("dist/main/live-worker.cjs")),
  helperMatchesBuild: readFileSync(join(unpacked, "dist/main/windows-helper.ps1")).equals(readFileSync("dist/main/windows-helper.ps1")),
  rendererMatchesBuild: readdirSync("dist/renderer", { recursive: true }).filter(path => statSync(join("dist/renderer", path)).isFile()).every(path => matches(join("dist/renderer", path))),
};
await build({ entryPoints: ["src/main/computer/native-client.ts"], outfile: "dist/verify-native.cjs", bundle: true, platform: "node", format: "cjs" });
const require = createRequire(import.meta.url);
const { NativeDesktop } = require(resolve("dist/verify-native.cjs"));
const helper = new NativeDesktop(join(unpacked, "dist/main/windows-helper.ps1"));
try {
  const display = await helper.call("display"), inventory = await helper.call("list");
  checks.packagedHelperReadsDisplay = display.width > 0 && display.height > 0;
  checks.packagedHelperReadsWindowInventory = Array.isArray(inventory.windows);
} finally { helper.close(); }
writeFileSync("verification/packaged-computer-check.json", JSON.stringify({ readOnly: true, checks }, null, 2));
console.log(JSON.stringify(checks));
if (!Object.values(checks).every(Boolean)) process.exitCode = 1;
