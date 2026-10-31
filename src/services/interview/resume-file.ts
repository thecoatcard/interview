import { Worker } from "node:worker_threads";
import { stat } from "node:fs/promises";

export async function readResume(
  path: string,
  workerPath: string,
): Promise<string> {
  if ((await stat(path)).size > 10 * 1024 * 1024)
    throw new Error("Resume must be under 10 MB.");
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerPath, {
      workerData: { path },
      resourceLimits: { maxOldGenerationSizeMb: 256 },
    });
    let settled = false;
    const finish = (error?: Error, text?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      if (error) reject(error);
      else resolve(text!.normalize("NFC").slice(0, 30000));
    };
    const timer = setTimeout(
      () =>
        finish(
          new Error(
            "Resume parsing timed out. Export a simpler PDF or TXT file and retry.",
          ),
        ),
      20000,
    );
    worker.once("message", (result: { text?: string; error?: string }) =>
      finish(result.error ? new Error(result.error) : undefined, result.text),
    );
    worker.once("error", () =>
      finish(
        new Error("Resume parsing failed. Try a searchable PDF or TXT file."),
      ),
    );
    worker.once("exit", () => {
      if (!settled)
        finish(new Error("Resume parser stopped before reading the document."));
    });
  });
}
