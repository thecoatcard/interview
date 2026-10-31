import { Worker } from "node:worker_threads";
import type {
  LiveConnectConfig,
  LiveServerMessage,
  FunctionResponse,
} from "@google/genai";
import { GeminiError, GeminiErrorHandler } from "./errors";
export interface LiveConnection {
  model?: string;
  sendAudio(data: string): Promise<boolean>;
  sendVideo?(data: string): void;
  endAudio(): void;
  sendText(text: string, image?: string): void;
  sendToolResponse?(responses: FunctionResponse[]): void;
  close(): void;
}
export type LiveCallbacks = {
  model?: (model: string) => void;
  message: (message: LiveServerMessage) => void;
  closed: (error: GeminiError) => void;
};
export type LiveConnector = (
  model: string,
  key: string,
  config: LiveConnectConfig,
  callbacks: LiveCallbacks,
  signal: AbortSignal,
) => Promise<LiveConnection>;
export function createSdkConnector(workerFile: string): LiveConnector {
  return (model, key, config, callbacks, signal) =>
    new Promise((resolve, reject) => {
      signal.throwIfAborted();
      const worker = new Worker(workerFile, {
        workerData: { model, key, config },
      });
      let ready = false;
      let disposed = false;
      let socketErrorTimer: ReturnType<typeof setTimeout> | undefined;
      let pending:
        | {
            id: number;
            resolve: (ok: boolean) => void;
            timer: ReturnType<typeof setTimeout>;
          }
        | undefined;
      let id = 0;
      const dispose = () => {
        if (disposed) return;
        disposed = true;
        clearTimeout(timeout);
        if (socketErrorTimer) {
          clearTimeout(socketErrorTimer);
          socketErrorTimer = undefined;
        }
        signal.removeEventListener("abort", abort);
        if (pending) {
          clearTimeout(pending.timer);
          pending.resolve(false);
          pending = undefined;
        }
        try {
          worker.postMessage({ type: "close" });
        } catch {
          // Worker might already be terminated
        }
        void worker.terminate();
      };
      const fail = (error: GeminiError) => {
        if (disposed) return;
        const wasReady = ready;
        dispose();
        if (wasReady) callbacks.closed(error);
        else reject(error);
      };
      const abort = () => {
        dispose();
        reject(signal.reason);
      };
      const timeout = setTimeout(
        () =>
          fail(
            new GeminiError(
              "TIMEOUT",
              "Live connection setup timed out. Check connectivity and model access.",
              true,
            ),
          ),
        15000,
      );
      signal.addEventListener("abort", abort, { once: true });
      worker.on("error", () =>
        fail(
          new GeminiError(
            "NETWORK",
            "Live audio worker failed. Restart the session.",
            true,
          ),
        ),
      );
      worker.on("exit", () => {
        if (!disposed)
          fail(
            new GeminiError(
              "NETWORK",
              "Live audio worker exited unexpectedly.",
              true,
            ),
          );
      });
      worker.on("message", (event) => {
        if (disposed) return;
        if (event.type === "ready") {
          ready = true;
          clearTimeout(timeout);
          resolve({
            sendAudio: (data) => {
              if (disposed || pending) return Promise.resolve(false);
              return new Promise<boolean>((ack) => {
                const current = ++id;
                pending = {
                  id: current,
                  resolve: ack,
                  timer: setTimeout(
                    () =>
                      fail(
                        new GeminiError(
                          "NETWORK",
                          "Live audio transport stalled. Reconnecting.",
                          true,
                        ),
                      ),
                    4000,
                  ),
                };
                worker.postMessage({ type: "audio", id: current, data });
              });
            },
            endAudio: () => {
              if (!disposed) worker.postMessage({ type: "end" });
            },
            sendVideo: (data) => {
              if (!disposed) worker.postMessage({ type: "video", data });
            },
            sendText: (text, image) => {
              if (!disposed) worker.postMessage({ type: "text", text, image });
            },
            sendToolResponse: (responses) => {
              if (!disposed)
                worker.postMessage({ type: "toolResult", responses });
            },
            close: dispose,
          });
        } else if (event.type === "ack" && pending && pending.id === event.id) {
          clearTimeout(pending.timer);
          pending.resolve(true);
          pending = undefined;
        } else if (event.type === "message") callbacks.message(event.message);
        else if (event.type === "connectError") {
          const raw = event.message || "";
          const isDns = /eai_again|getaddrinfo|enotfound/i.test(raw);
          const msg = isDns
            ? "Cannot resolve generativelanguage.googleapis.com. Check your network connection or DNS settings."
            : event.message
              ? `Live connection failed (${event.message}). Check your network and model access.`
              : "Live connection failed. Check your network and model access.";
          fail(
            typeof event.status === "number"
              ? GeminiErrorHandler.http(event.status)
              : new GeminiError("NETWORK", msg, true),
          );
        } else if (event.type === "close") {
          if (socketErrorTimer) {
            clearTimeout(socketErrorTimer);
            socketErrorTimer = undefined;
          }
          const category = event.category as string | undefined;
          const rawReason =
            typeof event.reason === "string" && event.reason.trim()
              ? event.reason.trim()
              : "";
          const isDns = /eai_again|getaddrinfo|enotfound/i.test(rawReason);
          const detail = isDns
            ? ": DNS lookup failed for generativelanguage.googleapis.com. Check your network or DNS settings."
            : rawReason
              ? `: ${rawReason}`
              : "";
          fail(
            category === "MODEL"
              ? new GeminiError(
                  "MODEL",
                  `Live model ${model} is unavailable to this key or endpoint.`,
                )
              : category === "AUTH"
                ? GeminiErrorHandler.http(401)
                : category === "PERMISSION" || event.code === 1008
                  ? GeminiErrorHandler.http(403)
                  : category === "RATE_LIMIT"
                    ? GeminiErrorHandler.http(429)
                    : new GeminiError(
                        "NETWORK",
                        `Gemini Live disconnected ${ready ? "after setup" : "during setup"}${detail} (close code ${typeof event.code === "number" ? event.code : "unknown"}).`,
                        true,
                      ),
          );
        } else if (event.type === "socketError" || event.type === "sendError") {
          const raw =
            typeof event.message === "string" ? event.message.trim() : "";
          const isDns = /eai_again|getaddrinfo|enotfound/i.test(raw);
          const detail = isDns
            ? ": DNS lookup failed for generativelanguage.googleapis.com"
            : raw
              ? `: ${raw}`
              : "";
          // Close carries the actionable protocol reason; a short grace period avoids losing it.
          if (!socketErrorTimer) {
            socketErrorTimer = setTimeout(() => {
              socketErrorTimer = undefined;
              fail(
                new GeminiError(
                  "NETWORK",
                  `Gemini Live socket failed${detail}. Check your connection.`,
                  true,
                ),
              );
            }, 150);
          }
        }
      });
    });
}
