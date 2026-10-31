import { Worker } from "node:worker_threads";
import { createRequire } from "node:module";
import { resolve } from "node:path";
const require = createRequire(
  typeof __filename === "string" ? __filename : resolve("package.json"),
);
const workerDependency = (name: string) =>
  require.resolve(name).replace(/app\.asar([\\/])/, "app.asar.unpacked$1");
export class CodeTools {
  constructor(private workerFile = resolve("dist/main/code-worker.cjs")) {}
  async run(
    mode: "inspect" | "tests",
    input: unknown,
    signal: AbortSignal,
  ): Promise<unknown> {
    signal.throwIfAborted();
    return new Promise((accept, reject) => {
      const worker = new Worker(this.workerFile, {
        workerData: {
          mode,
          input,
          quickjsPath: workerDependency("quickjs-emscripten"),
          typescriptPath: workerDependency("typescript"),
        },
        resourceLimits: { maxOldGenerationSizeMb: 128, stackSizeMb: 2 },
      });
      const cleanup = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
        worker.removeAllListeners();
        void worker.terminate();
      };
      const fail = () => {
        cleanup();
        reject(
          new Error(
            "Code tool cancelled, unavailable or resource limit exceeded.",
          ),
        );
      };
      const cancel = fail;
      const timer = setTimeout(fail, 5000);
      signal.addEventListener("abort", cancel, { once: true });
      worker.once("message", (value) => {
        cleanup();
        accept(value);
      });
      worker.once("error", fail);
      worker.once("exit", (code) => {
        if (code !== 0) fail();
      });
      if (signal.aborted) cancel();
    });
  }
}
