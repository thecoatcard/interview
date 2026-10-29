import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { join } from "node:path";
export class NativeDesktop {
  private process?: ChildProcessWithoutNullStreams;
  private sequence = 0;
  private pending = new Map<
    number,
    {
      resolve: (data: unknown) => void;
      reject: (error: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  constructor(
    private file: string,
    private excludePid = process.pid,
  ) {}
  private start() {
    if (this.process) return;
    if (process.platform !== "win32")
      throw new Error("Desktop controls currently require Windows.");
    const child = (this.process = spawn(
      join(
        process.env.SystemRoot ?? "C:\\Windows",
        "System32/WindowsPowerShell/v1.0/powershell.exe",
      ),
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        this.file,
      ],
      { windowsHide: true, stdio: "pipe" },
    ));
    const lines = createInterface({ input: child.stdout });
    lines.on("line", (line) => {
      try {
        const value = JSON.parse(line.replace(/^\uFEFF/, ""));
        const waiting = this.pending.get(value.id);
        if (!waiting) return;
        clearTimeout(waiting.timer);
        this.pending.delete(value.id);
        if (value.ok) waiting.resolve(value.data);
        else
          waiting.reject(
            new Error("Desktop: " + String(value.error).slice(0, 300)),
          );
      } catch {
        /* Non-protocol output is never evaluated. */
      }
    });
    child.stderr.on("data", () => {});
    const close = () => {
      if (this.process === child) this.close();
    };
    child.once("error", close);
    child.once("exit", close);
  }
  async call<T = unknown>(
    action: string,
    args: Record<string, unknown> = {},
    signal?: AbortSignal,
  ): Promise<T> {
    signal?.throwIfAborted();
    this.start();
    const id = ++this.sequence;
    return new Promise<T>((resolve, reject) => {
      const abort = () => {
        this.close();
        reject(new Error("Desktop action cancelled."));
      };
      const cleanup = () => signal?.removeEventListener("abort", abort);
      this.pending.set(id, {
        resolve: (value) => {
          cleanup();
          resolve(value as T);
        },
        reject: (error) => {
          cleanup();
          reject(error);
        },
        timer: setTimeout(() => {
          this.close();
          reject(
            new Error(
              "Desktop action timed out; observe the target before retrying.",
            ),
          );
        }, 12000),
      });
      signal?.addEventListener("abort", abort, { once: true });
      this.process!.stdin.write(
        JSON.stringify({ ...args, id, action, excludePid: this.excludePid }) +
          "\n",
      );
    });
  }
  close() {
    const child = this.process;
    this.process = undefined;
    for (const waiting of this.pending.values()) {
      clearTimeout(waiting.timer);
      waiting.reject(new Error("Desktop helper stopped."));
    }
    this.pending.clear();
    child?.kill();
  }
}
