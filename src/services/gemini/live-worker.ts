// Owns the SDK socket so Stop/timeout can terminate it even during a stuck SDK handshake.
import { parentPort, workerData } from "node:worker_threads";
import {
  GoogleGenAI,
  type Session,
  type LiveServerMessage,
  FunctionResponseScheduling,
} from "@google/genai";
const port = parentPort!;
let session: Session | undefined;
port.on("message", (message) => {
  try {
    if (!session) return;
    if (message.type === "audio") {
      session.sendRealtimeInput({
        audio: { data: message.data, mimeType: "audio/pcm;rate=16000" },
      });
      port.postMessage({ type: "ack", id: message.id });
    }
    if (message.type === "end")
      session.sendRealtimeInput({ audioStreamEnd: true });
    if (message.type === "text")
      session.sendClientContent({
        turns: [{ role: "user", parts: [{ text: message.text }] }],
        turnComplete: true,
      });
    if (message.type === "close") session.close();
  } catch {
    port.postMessage({ type: "sendError" });
  }
});
const ai = new GoogleGenAI({
  apiKey: workerData.key,
  httpOptions: { apiVersion: "v1beta" },
});
void ai.live
  .connect({
    model: workerData.model,
    config: workerData.config,
    callbacks: {
      onmessage: (message: LiveServerMessage) => {
        port.postMessage({ type: "message", message });
        const calls = message.toolCall?.functionCalls;
        if (calls?.length && session)
          session.sendToolResponse({
            functionResponses: calls.map((call) => ({
              id: call.id,
              name: call.name,
              response: { received: true },
              scheduling: FunctionResponseScheduling.SILENT,
            })),
          });
      },
      onerror: () => port.postMessage({ type: "socketError" }),
      onclose: (e) => {
        // Interpret known failure categories locally, without forwarding raw close reasons.
        const reason = e.reason.toLowerCase();
        const category =
          /not found|not supported|not available|model.*unavailable/.test(
            reason,
          )
            ? "MODEL"
            : /api.?key.*(?:invalid|not valid)|unauthenticated/.test(reason)
              ? "AUTH"
              : /quota|resource.exhausted|rate.limit/.test(reason)
                ? "RATE_LIMIT"
                : /permission|denied/.test(reason)
                  ? "PERMISSION"
                  : undefined;
        port.postMessage({ type: "close", code: e.code, category });
      },
    },
  })
  .then((value) => {
    session = value;
    port.postMessage({ type: "ready" });
  })
  .catch((error) =>
    port.postMessage({
      type: "connectError",
      status: typeof error?.status === "number" ? error.status : undefined,
    }),
  );
