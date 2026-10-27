import { Worker } from "node:worker_threads";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { listPackage, extractFile } from "@electron/asar";
const app = resolve(
  process.argv[2] ||
    `release/glass-conversation-${JSON.parse(readFileSync("package.json", "utf8")).version}/win-unpacked`,
);
const root = join(app, "resources/app.asar.unpacked");
const require = createRequire(join(root, "sandbox-check.cjs"));
const workerPath = join(root, "dist/main/code-worker.cjs");
const runtime = {
  quickjsPath: require.resolve("quickjs-emscripten"),
  typescriptPath: require.resolve("typescript"),
};
async function run(mode, input) {
  return new Promise((accept, reject) => {
    const worker = new Worker(workerPath, {
      workerData: { mode, input, ...runtime },
      resourceLimits: { maxOldGenerationSizeMb: 128 },
    });
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(new Error("Packaged sandbox deadline exceeded."));
    }, 7000);
    worker.once("message", (result) => {
      clearTimeout(timer);
      void worker.terminate();
      accept(result);
    });
    worker.once("error", (error) => {
      clearTimeout(timer);
      void worker.terminate();
      reject(error);
    });
  });
}
const result = await run("tests", {
  language: "TypeScript",
  code: "function add(a:number,b:number){return a+b;}",
  tests: [
    { name: "sum", expression: "add(2,3)", expected: 5 },
    {
      name: "no host",
      expression: 'typeof process+":"+typeof require+":"+typeof fetch',
      expected: "undefined:undefined:undefined",
    },
  ],
});
const inspection = await run("inspect", {
  language: "TypeScript",
  code: 'const value: number = "wrong";',
});
const archive = join(app, "resources/app.asar");
const main = listPackage(archive).find((path) =>
  /dist[\\/]main[\\/]main.cjs$/.test(path),
);
const packed = extractFile(archive, main.replace(/^[\\/]/, ""));
const checks = {
  packagedMainMatchesBuild: packed.equals(readFileSync("dist/main/main.cjs")),
  packagedWorkerMatchesBuild: readFileSync(workerPath).equals(
    readFileSync("dist/main/code-worker.cjs"),
  ),
  packagedWasmExecutes: result.executed === true && result.tests[0].passed,
  packagedGuestHasNoHostApis: result.tests[1].passed,
  packagedTypeInspection:
    inspection.executed === false &&
    inspection.diagnostics.some((d) => d.message.includes("not assignable")),
};
mkdirSync("verification", { recursive: true });
writeFileSync(
  "verification/packaged-agent-check.json",
  JSON.stringify({ checks, runtime: result.runtime }, null, 2),
);
console.log(JSON.stringify(checks));
if (Object.values(checks).some((value) => !value)) process.exitCode = 1;
