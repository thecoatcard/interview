// Owns the SDK socket so Stop/timeout can terminate it even during a stuck SDK handshake.
import dns from "node:dns";
try {
  dns.setDefaultResultOrder?.("ipv4first");
} catch {
  // Ignore environments without setDefaultResultOrder
}
import { parentPort, workerData } from "node:worker_threads";
import {
  GoogleGenAI,
  type Session,
  type LiveServerMessage,
} from "@google/genai";
const port = parentPort!;
const extended = workerData.model === "gemini-3.8-live-extended-thinking";
let session: Session | undefined;
let setupComplete = false;
let announced = false;
let closed = false;
let retryTimer: NodeJS.Timeout | undefined;

const ready = () => {
  if (session && setupComplete && !announced) {
    announced = true;
    port.postMessage({ type: "ready" });
  }
};

port.on("message", (message) => {
  try {
    if (message.type === "close") {
      closed = true;
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = undefined;
      }
      session?.close();
      return;
    }
    if (!session) return;
    if (message.type === "audio") {
      session.sendRealtimeInput({
        audio: { data: message.data, mimeType: "audio/pcm;rate=16000" },
      });
      port.postMessage({ type: "ack", id: message.id });
    }
    if (message.type === "end")
      session.sendRealtimeInput({ audioStreamEnd: true });
    if (message.type === "video")
      session.sendRealtimeInput({
        video: { data: message.data, mimeType: "image/jpeg" },
      });
    if (message.type === "text")
      session.sendClientContent({
        turns: [
          {
            role: "user",
            parts: [
              ...(message.image
                ? [
                    {
                      inlineData: {
                        data: message.image,
                        mimeType: "image/jpeg",
                      },
                    },
                  ]
                : []),
              { text: message.text },
            ],
          },
        ],
        turnComplete: true,
      });
    if (message.type === "toolResult")
      session.sendToolResponse({
        functionResponses: extended
          ? message.responses.map(
              (response: import("@google/genai").FunctionResponse) => {
                const { scheduling: _scheduling, ...result } = response;
                return result;
              },
            )
          : message.responses,
      });
  } catch {
    port.postMessage({ type: "sendError" });
  }
});
const cleanKey = (workerData.key || "")
  .trim()
  .replace(/^["']|["']$/g, "")
  .replace(/[\r\n\t]/g, "")
  .trim();
const ai = new GoogleGenAI({
  apiKey: cleanKey,
  httpOptions: { apiVersion: "v1beta" },
});
let lastError: string | undefined;
let connectAttempts = 0;
const MAX_ATTEMPTS = 3;

function isTransientNetworkError(err: string): boolean {
  const lower = err.toLowerCase();
  return (
    lower.includes("eai_again") ||
    lower.includes("enotfound") ||
    lower.includes("econnreset") ||
    lower.includes("etimedout") ||
    lower.includes("getaddrinfo") ||
    lower.includes("temporary failure in name resolution")
  );
}

function scheduleRetry(delay: number) {
  if (closed || retryTimer || setupComplete || connectAttempts >= MAX_ATTEMPTS)
    return;
  retryTimer = setTimeout(() => {
    retryTimer = undefined;
    connectSession();
  }, delay);
}

function connectSession() {
  if (closed) return;
  connectAttempts++;

  ai.live
    .connect({
      model: workerData.model,
      config: workerData.config,
      callbacks: {
        onmessage: (message: LiveServerMessage) => {
          if (message.setupComplete) {
            setupComplete = true;
            ready();
          }
          port.postMessage({ type: "message", message });
        },
        onerror: (err: unknown) => {
          const errObj = err as
            | { message?: string; error?: { message?: string } }
            | null
            | undefined;
          const message =
            errObj?.message ||
            errObj?.error?.message ||
            (typeof err === "string" ? err : "");
          lastError = message;
          if (
            setupComplete ||
            !isTransientNetworkError(message) ||
            connectAttempts >= MAX_ATTEMPTS ||
            closed
          ) {
            port.postMessage({ type: "socketError", message });
          }
        },
        onclose: (e: unknown) => {
          const closeObj = e as
            | { reason?: string; code?: number }
            | null
            | undefined;
          // Interpret known failure categories locally, without forwarding raw close reasons.
          const rawReason = closeObj?.reason || lastError || "";
          const reason = rawReason.toLowerCase();
          const category =
            /not found|not supported|not available|model.*unavailable|404/.test(
              reason,
            )
              ? "MODEL"
              : /401|api.?key.*(?:invalid|not valid)|unauthenticated/.test(reason)
                ? "AUTH"
                : /429|quota|resource.exhausted|rate.limit/.test(reason)
                  ? "RATE_LIMIT"
                  : /403|permission|denied/.test(reason)
                    ? "PERMISSION"
                    : undefined;

          if (
            !setupComplete &&
            !category &&
            isTransientNetworkError(rawReason) &&
            connectAttempts < MAX_ATTEMPTS &&
            !closed
          ) {
            scheduleRetry(800 * connectAttempts);
            return;
          }

          port.postMessage({
            type: "close",
            code: closeObj?.code,
            reason: rawReason,
            category,
          });
        },
      },
    })
    .then((value) => {
      if (closed) {
        value.close();
        return;
      }
      session = value;
      ready();
    })
    .catch((error) => {
      const errMsg = error instanceof Error ? error.message : String(error);
      lastError = errMsg;
      if (
        !setupComplete &&
        isTransientNetworkError(errMsg) &&
        connectAttempts < MAX_ATTEMPTS &&
        !closed
      ) {
        scheduleRetry(800 * connectAttempts);
        return;
      }
      port.postMessage({
        type: "connectError",
        status: typeof error?.status === "number" ? error.status : undefined,
        message: errMsg,
      });
    });
}

connectSession();
