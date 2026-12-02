import type { FunctionResponse, LiveServerMessage } from "@google/genai";
import { GeminiError } from "../gemini/errors";
import type {
  LiveCallbacks,
  LiveConnection,
  LiveConnector,
} from "../gemini/live-transport";
import {
  GatewayClient,
  type GatewayConfig,
  type GatewayLiveLimits,
  type GatewayWebSocketConstructor,
  type GatewayWebSocketLike,
  toGeminiError,
} from "./gateway-client";

const WS_OPEN = 1;
const DEFAULT_HANDSHAKE_TIMEOUT_MS = 15_000;

export interface GatewayLiveConnectorOptions {
  /** Override tool allowlist sent to POST /v1/ai/live/sessions (default: ["report_question"]) */
  tools?: string[];
  /** Override model alias sent to POST /v1/ai/live/sessions (default: "live_voice") */
  model?: string;
  /** Handshake timeout waiting for ready frame (default: 15000ms) */
  handshakeTimeoutMs?: number;
  /** Optional hook for non-fatal gateway warnings */
  onWarning?: (warning: { code?: string; message?: string }) => void;
  /** Optional hook when auth_expiring arrives (by default automatically refreshes via accessToken getter) */
  onAuthExpiring?: (info: { expires_at?: string; grace_ms?: number }) => void;
  /** Called when a token refresh for a live session fails after all retries. */
  onAuthRefreshFailed?: (error: unknown) => void;
}

const AUTH_REFRESH_RETRY_MS = [1000, 3000];

export function buildGatewayWsUrl(baseUrl: string, connectPath: string): string {
  const parsed = new URL(baseUrl);
  parsed.protocol = parsed.protocol === "https:" ? "wss:" : "ws:";
  parsed.search = "";
  parsed.hash = "";
  const cleanBase = parsed.toString().replace(/\/+$/, "");
  const cleanPath = connectPath.startsWith("/") ? connectPath : `/${connectPath}`;
  // Strip any accidental query string; aimagic-live.v1 rejects query strings on connect.
  const pathOnly = cleanPath.split("?")[0].split("#")[0];
  return `${cleanBase}${pathOnly}`;
}

function mapCloseCodeToError(
  code?: number,
  closingCode?: string,
  closingMessage?: string,
): GeminiError {
  const message =
    closingMessage ||
    (closingCode
      ? `Gateway live session closed (${closingCode}).`
      : `Gateway live session disconnected (close code ${code ?? "unknown"}).`);

  if (code === 4401 || closingCode === "TOKEN_EXPIRED") {
    return new GeminiError("AUTH", message, false, false);
  }
  if (
    code === 4403 ||
    code === 4410 ||
    closingCode === "FORBIDDEN" ||
    closingCode === "SESSION_REVOKED"
  ) {
    return new GeminiError("PERMISSION", message, false, false);
  }
  if (code === 4429 || closingCode === "RATE_LIMITED") {
    return new GeminiError("RATE_LIMIT", message, true, false);
  }
  if (
    code === 4400 ||
    code === 1009 ||
    closingCode === "INVALID_FRAME" ||
    closingCode === "FRAME_TOO_LARGE"
  ) {
    return new GeminiError("INVALID_RESPONSE", message, false, false);
  }
  return new GeminiError("NETWORK", message, true, false);
}

function toBytes(data: unknown): Uint8Array | null {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return null;
}

export function createGatewayLiveConnector(
  configOrClient: GatewayConfig | GatewayClient,
  options: GatewayLiveConnectorOptions = {},
): LiveConnector {
  const client =
    configOrClient instanceof GatewayClient
      ? configOrClient
      : new GatewayClient(configOrClient);

  const WsCtor: GatewayWebSocketConstructor | undefined =
    client.config.WebSocket ??
    (globalThis.WebSocket as unknown as GatewayWebSocketConstructor | undefined);

  const handshakeTimeoutMs =
    options.handshakeTimeoutMs ?? DEFAULT_HANDSHAKE_TIMEOUT_MS;

  return async (
    _model: string,
    _key: string,
    _config,
    callbacks: LiveCallbacks,
    signal: AbortSignal,
  ): Promise<LiveConnection> => {
    signal.throwIfAborted();
    if (!WsCtor) {
      throw new GeminiError(
        "NETWORK",
        "WebSocket is unavailable in this runtime.",
        false,
        false,
      );
    }

    let session;
    try {
      session = await client.createLiveSession(
        {
          operation: "interview_live",
          model: options.model ?? "live_voice",
          tools: options.tools ?? ["report_question"],
        },
        signal,
      );
    } catch (err) {
      if (signal.aborted) throw signal.reason ?? err;
      throw toGeminiError(err);
    }

    const releaseSession = () => {
      void client.deleteLiveSession(session.session_id, AbortSignal.timeout(5000)).catch(() => {});
    };
    if (signal.aborted) {
      releaseSession();
      signal.throwIfAborted();
    }

    const wsUrl = buildGatewayWsUrl(client.baseUrl, session.connect_path);
    const subprotocol = session.subprotocol || "aimagic-live.v1";
    const protocols = [subprotocol, `ticket.${session.ticket}`];

    return new Promise<LiveConnection>((resolve, reject) => {
      let ws: GatewayWebSocketLike;
      try {
        ws = new WsCtor(wsUrl, protocols);
        ws.binaryType = "arraybuffer";
      } catch (err) {
        releaseSession();
        reject(toGeminiError(err));
        return;
      }

      let ready = false;
      let disposed = false;
      let clientClosed = false;
      let limits: GatewayLiveLimits = session.limits ?? {};
      let closingInfo:
        | { code?: string; message?: string; close_code?: number }
        | undefined;

      const sendJson = (payload: Record<string, unknown>): boolean => {
        if (disposed || ws.readyState !== WS_OPEN) return false;
        try {
          ws.send(JSON.stringify(payload));
          return true;
        } catch {
          return false;
        }
      };

      const cleanup = () => {
        releaseSession();
        clearTimeout(timeout);
        signal.removeEventListener("abort", onAbort);
      };

      const fail = (error: GeminiError) => {
        if (disposed) return;
        const wasReady = ready;
        disposed = true;
        cleanup();
        try {
          ws.close(1000, "error");
        } catch {
          // Ignore close errors
        }
        if (wasReady) callbacks.closed(error);
        else reject(error);
      };

      const closeGracefully = () => {
        if (disposed) return;
        clientClosed = true;
        if (ws.readyState === WS_OPEN) {
          sendJson({ type: "close" });
        }
        disposed = true;
        cleanup();
        try {
          ws.close(1000, "client_close");
        } catch {
          // Ignore close errors
        }
      };

      const onAbort = () => {
        closeGracefully();
        reject(signal.reason);
      };

      const timeout = setTimeout(() => {
        fail(
          new GeminiError(
            "TIMEOUT",
            "Gateway live connection setup timed out.",
            true,
            false,
          ),
        );
      }, handshakeTimeoutMs);

      signal.addEventListener("abort", onAbort, { once: true });

      const connection: LiveConnection = {
        model: options.model ?? "live_voice",
        sendAudio: async (base64Pcm: string): Promise<boolean> => {
          if (disposed || !ready || ws.readyState !== WS_OPEN) return false;
          const bytes = Buffer.from(base64Pcm, "base64");
          if (bytes.length < 2 || bytes.length % 2 !== 0) return false;
          const maxBytes = limits.max_audio_frame_bytes;
          if (typeof maxBytes === "number" && maxBytes > 0 && bytes.length > maxBytes) {
            return false;
          }
          try {
            ws.send(bytes);
            return true;
          } catch {
            return false;
          }
        },
        endAudio: () => {
          if (!ready) return;
          sendJson({ type: "audio_end" });
        },
        sendVideo: (
          data: string,
          mime: "image/jpeg" | "image/png" = "image/jpeg",
        ) => {
          if (!ready) return;
          sendJson({ type: "video", mime, data });
        },
        sendText: (
          text: string,
          image?: string | { mime: "image/jpeg" | "image/png"; data: string },
        ) => {
          if (!ready) return;
          const payload: Record<string, unknown> = { type: "text", text };
          if (image) {
            payload.image =
              typeof image === "string"
                ? { mime: "image/jpeg", data: image }
                : image;
          }
          sendJson(payload);
        },
        sendToolResponse: (responses: FunctionResponse[]) => {
          if (!ready) return;
          for (const item of responses) {
            sendJson({
              type: "tool_result",
              call_id: item.id ?? "",
              name: item.name ?? "",
              response: item.response ?? {},
            });
          }
        },
        reauth: (accessToken: string) => {
          if (!ready) return;
          sendJson({ type: "reauth", access_token: accessToken });
        },
        close: closeGracefully,
      };

      ws.onopen = () => {
        if (disposed) return;
        sendJson({
          type: "hello",
          session_id: session.session_id,
          installation_id: client.config.installationId,
        });
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        const raw = event.data;

        // Binary PCM 24kHz audio frame
        const binary = toBytes(raw);
        if (binary) {
          callbacks.message({
            serverContent: {
              modelTurn: {
                parts: [
                  {
                    inlineData: {
                      mimeType: "audio/pcm;rate=24000",
                      data: Buffer.from(binary).toString("base64"),
                    },
                  },
                ],
              },
            },
          } as LiveServerMessage);
          return;
        }

        if (typeof raw !== "string") return;

        let frame: Record<string, unknown>;
        try {
          frame = JSON.parse(raw) as Record<string, unknown>;
        } catch {
          return;
        }

        switch (frame.type) {
          case "ready": {
            if (!ready) {
              ready = true;
              clearTimeout(timeout);
              if (frame.limits && typeof frame.limits === "object") {
                limits = {
                  ...limits,
                  ...(frame.limits as GatewayLiveLimits),
                };
              }
              callbacks.model?.(connection.model ?? "live_voice");
              resolve(connection);
            }
            break;
          }
          case "transcript": {
            const role = frame.role;
            const text = typeof frame.text === "string" ? frame.text : "";
            const final = Boolean(frame.final);
            if (role === "input") {
              callbacks.message({
                serverContent: {
                  inputTranscription: { text, finished: final },
                },
              } as LiveServerMessage);
            } else if (role === "output") {
              callbacks.message({
                serverContent: {
                  outputTranscription: { text, finished: final },
                },
              } as LiveServerMessage);
            }
            break;
          }
          case "text": {
            if (typeof frame.text === "string") {
              callbacks.message({
                serverContent: {
                  outputTranscription: { text: frame.text },
                },
              } as LiveServerMessage);
            }
            break;
          }
          case "tool_call": {
            const callId =
              typeof frame.call_id === "string" ? frame.call_id : "";
            const name = typeof frame.name === "string" ? frame.name : "";
            const args =
              frame.args && typeof frame.args === "object"
                ? (frame.args as Record<string, unknown>)
                : {};
            if (callId && name) {
              callbacks.message({
                toolCall: {
                  functionCalls: [{ id: callId, name, args }],
                },
              } as LiveServerMessage);
            }
            break;
          }
          case "tool_cancel": {
            const ids = Array.isArray(frame.call_ids)
              ? frame.call_ids.filter(
                  (id): id is string => typeof id === "string",
                )
              : [];
            if (ids.length) {
              callbacks.message({
                toolCallCancellation: { ids },
              } as LiveServerMessage);
            }
            break;
          }
          case "turn_complete": {
            callbacks.message({
              serverContent: { turnComplete: true },
            } as LiveServerMessage);
            break;
          }
          case "interrupted": {
            callbacks.message({
              serverContent: { interrupted: true },
            } as LiveServerMessage);
            break;
          }
          case "auth_expiring": {
            options.onAuthExpiring?.({
              expires_at:
                typeof frame.expires_at === "string"
                  ? frame.expires_at
                  : undefined,
              grace_ms:
                typeof frame.grace_ms === "number" ? frame.grace_ms : undefined,
            });
            void refreshLiveToken();
            break;
          }
          case "warning": {
            options.onWarning?.({
              code: typeof frame.code === "string" ? frame.code : undefined,
              message:
                typeof frame.message === "string" ? frame.message : undefined,
            });
            break;
          }
          case "closing": {
            closingInfo = {
              code: typeof frame.code === "string" ? frame.code : undefined,
              message:
                typeof frame.message === "string" ? frame.message : undefined,
              close_code:
                typeof frame.close_code === "number"
                  ? frame.close_code
                  : undefined,
            };
            break;
          }
          case "auth_extended":
          case "usage_checkpoint":
          case "pong":
          default:
            break;
        }
      };

      // Refreshes the access token and sends it on the open socket, so the session outlives expiry.
      const refreshLiveToken = async () => {
        for (let attempt = 0; ; attempt++) {
          if (disposed || clientClosed) return;
          try {
            const fresh = client.canRefresh()
              ? await client.refreshAccessToken()
              : await client.resolveAccessToken();
            connection.reauth?.(fresh);
            return;
          } catch (error) {
            if (attempt >= AUTH_REFRESH_RETRY_MS.length) {
              options.onAuthRefreshFailed?.(error);
              return;
            }
            await new Promise((resolve) =>
              setTimeout(resolve, AUTH_REFRESH_RETRY_MS[attempt]),
            );
          }
        }
      };

      ws.onerror = () => {
        if (disposed) return;
        fail(
          new GeminiError(
            "NETWORK",
            "Gateway live WebSocket encountered an error.",
            true,
            false,
          ),
        );
      };

      ws.onclose = (event) => {
        if (disposed || clientClosed) return;
        const code = closingInfo?.close_code ?? event?.code;
        fail(mapCloseCodeToError(code, closingInfo?.code, closingInfo?.message));
      };
    });
  };
}
