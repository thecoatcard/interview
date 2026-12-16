import { accountUsageSchemas, type AccountUsageDashboard } from "../../shared/contracts";
import type { ZodType } from "zod";
import { randomUUID } from "node:crypto";
import { GeminiError } from "../gemini/errors";

export interface GatewayWebSocketLike {
  readonly readyState: number;
  binaryType?: string;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null;
  send(data: string | Uint8Array | ArrayBuffer): void;
  close(code?: number, reason?: string): void;
}

export type GatewayWebSocketConstructor = new (
  url: string,
  protocols?: string | string[],
) => GatewayWebSocketLike;

export type GatewayPlatform = "windows" | "macos" | "linux";

export interface GatewayUser {
  email: string;
  role?: string;
  plan?: string;
}

export interface GatewayInstallationSession {
  installation_id: string;
  product: string;
  access_token: string;
  access_expires_in?: number;
  refresh_token: string;
  refresh_expires_at?: string;
  user: GatewayUser;
}

export interface GatewayRefreshResponse {
  installation_id?: string;
  access_token: string;
  access_expires_in?: number;
  refresh_token: string;
  refresh_expires_at?: string;
  user?: GatewayUser;
}

export interface GatewayUsageBucket {
  event_count: number;
  counters: Record<string, number>;
}

export interface GatewayUsageSummary {
  from: string;
  to: string;
  observed: GatewayUsageBucket;
  estimated: GatewayUsageBucket;
  missing: { event_count: number };
  request_count?: number;
  attempt_count?: number;
  request_outcomes?: {
    succeeded: number;
    failed: number;
    cancelled: number;
    unresolved: number;
  };
}

export interface GatewayUsageEvent {
  event_id: string;
  request_id: string;
  operation: string;
  status: string;
  occurred_at: string;
  latency_ms: number | null;
  retries: number;
  usage:
    | ({
        source?: string;
        input_tokens?: number;
        output_tokens?: number;
        total_tokens?: number;
        [key: string]: unknown;
      })
    | null;
}

export interface GatewayUsageEventsResponse {
  events: GatewayUsageEvent[];
  next_cursor: string | null;
}

export interface GatewayConfig {
  /** Base HTTP(S) URL of AiMagicBackend, e.g. https://api.aimagic.example */
  gatewayUrl: string;
  /** Bearer access token or async getter (sent in Authorization header ONLY) */
  accessToken: string | (() => string | Promise<string>);
  /** Installation ID bound to the device session */
  installationId: string;
  /** Optional refresh token or async getter used for automatic 401 token rotation */
  refreshToken?: string | (() => string | Promise<string>);
  /** Called whenever a 401 refresh rotates access/refresh tokens so caller can persist them */
  onTokensRefreshed?: (tokens: {
    accessToken: string;
    refreshToken: string;
    installationId: string;
    accessExpiresIn?: number;
    user?: GatewayUser;
  }) => void | Promise<void>;
  /** Called when refresh fails and the session is no longer valid */
  onSessionInvalid?: () => void | Promise<void>;
  /** Optional custom fetch implementation (e.g. Electron net.fetch or test mock) */
  fetch?: typeof fetch;
  /** Optional custom WebSocket constructor (defaults to globalThis.WebSocket) */
  WebSocket?: GatewayWebSocketConstructor;
  /** Backoff before each retry of an idempotent call (default 500ms, 1.5s, 4s) */
  retryDelaysMs?: number[];
  /** Max simultaneous generate/stream calls (default 2, the backend concurrency limit) */
  maxConcurrent?: number;
}

const DEFAULT_RETRY_DELAYS_MS = [500, 1500, 4000];
const DEFAULT_MAX_CONCURRENT = 2;
const WARM_UP_TIMEOUT_MS = 90_000;

export interface GatewayImageInput {
  mimeType: string;
  data: string;
}

export interface GatewayHistoryTurn {
  role: "user" | "model";
  text: string;
}

export interface GatewayInput {
  text: string;
  systemInstruction?: string;
  history?: GatewayHistoryTurn[];
  images?: GatewayImageInput[];
  temperature?: number;
  responseFormat?: "json";
}

export interface GatewayGenerateRequest {
  operation:
    | "interview_answer"
    | "interview_agent"
    | "interview_chat"
    | (string & {});
  model?: string;
  input: GatewayInput;
  tools?: string[];
  idempotencyKey?: string;
}

export interface GatewayUsage {
  input_tokens?: number;
  output_tokens?: number;
  total_tokens?: number;
  [key: string]: unknown;
}

export interface GatewayGroundingChunk {
  title?: string;
  uri?: string;
  url?: string;
}

export interface GatewayGenerateResponse {
  request_id: string;
  model_used: string;
  text: string;
  usage?: GatewayUsage;
  grounding_chunks?: GatewayGroundingChunk[];
}

export interface GatewayStreamEventData {
  event_id?: string;
  request_id?: string;
  text?: string;
  model_used?: string;
  usage?: GatewayUsage;
  code?: string;
  error?: string;
  state?: string;
}

export interface GatewayStreamEvent {
  event: "started" | "delta" | "usage" | "completed" | "error" | (string & {});
  data: GatewayStreamEventData;
}

export interface GatewayStreamResult {
  request_id: string;
  model_used: string;
  text: string;
  usage?: GatewayUsage;
}

export interface GatewayLiveLimits {
  max_session_ms?: number;
  max_audio_frame_bytes?: number;
  max_message_bytes?: number;
  max_frames_per_second?: number;
  [key: string]: unknown;
}

export interface GatewayLiveSessionRequest {
  operation?: string;
  model?: string;
  tools?: string[];
  idempotencyKey?: string;
}

export interface GatewayLiveSessionResponse {
  session_id: string;
  ticket: string;
  ticket_expires_at?: string;
  connect_path: string;
  subprotocol: string;
  limits?: GatewayLiveLimits;
}

export interface GatewayStatusResponse {
  status: "available" | "unavailable" | (string & {});
  policy_version: string;
  product: string;
  capabilities: { http: boolean; live: boolean };
}

export interface GatewayOperationLimits {
  max_session_ms?: number;
  max_audio_frame_bytes?: number;
  max_message_bytes?: number;
  max_frames_per_second?: number;
  max_input_bytes?: number;
  max_output_tokens?: number;
  max_history_turns?: number;
  max_attachments?: number;
  max_attachment_bytes?: number;
  max_texts?: number;
  dimensions?: number;
}

export interface GatewayOperationCapability {
  operation: string;
  kind: "generate" | "stream" | "embed" | "live" | (string & {});
  models: string[];
  tools: string[];
  enabled: boolean;
  limits: GatewayOperationLimits;
}

export interface GatewayModelsResponse {
  policy_version: string;
  product: string;
  operations: GatewayOperationCapability[];
}

export class GatewayError extends Error {
  readonly code: string;
  readonly status?: number;
  readonly requestId?: string;
  readonly retryable: boolean;
  readonly outcomeUnknown: boolean;
  /** Wait requested by the server on a 429 (Retry-After), in milliseconds. */
  readonly retryAfterMs?: number;

  constructor(
    code: string,
    message: string,
    options?: {
      status?: number;
      requestId?: string;
      retryable?: boolean;
      outcomeUnknown?: boolean;
      retryAfterMs?: number;
    },
  ) {
    super(message);
    this.name = "GatewayError";
    this.code = code;
    this.status = options?.status;
    this.retryAfterMs = options?.retryAfterMs;
    this.requestId = options?.requestId;
    this.outcomeUnknown =
      options?.outcomeUnknown ?? code === "OUTCOME_UNKNOWN";
    // Never auto-replay when outcome is unknown.
    this.retryable = this.outcomeUnknown ? false : (options?.retryable ?? false);
  }
}

export const WAKING_UP_MESSAGE =
  "AiMagic service is waking up, retrying. Try again in a few seconds.";

export function toGeminiError(error: unknown): GeminiError {
  if (error instanceof GeminiError) return error;
  if (error instanceof GatewayError) {
    if (error.outcomeUnknown || error.code === "OUTCOME_UNKNOWN") {
      return new GeminiError("NETWORK", error.message, false, false);
    }
    if (
      error.status === 401 ||
      error.code === "UNAUTHORIZED" ||
      error.code === "TOKEN_EXPIRED"
    ) {
      return new GeminiError("AUTH", error.message, false, false);
    }
    if (
      error.status === 403 ||
      error.code === "CAPABILITY_DENIED" ||
      error.code === "FORBIDDEN" ||
      error.code === "SESSION_REVOKED"
    ) {
      return new GeminiError("PERMISSION", error.message, false, false);
    }
    if (
      error.status === 429 ||
      error.code === "QUOTA_EXCEEDED" ||
      error.code === "RATE_LIMITED"
    ) {
      const wait = error.retryAfterMs
        ? ` Try again in ${Math.ceil(error.retryAfterMs / 1000)} seconds.`
        : "";
      return new GeminiError(
        "RATE_LIMIT",
        `AiMagic rate limit reached.${wait}`,
        false,
        false,
      );
    }
    if (
      error.status === 502 ||
      error.status === 503 ||
      error.status === 504 ||
      error.code === "GATEWAY_UNAVAILABLE"
    ) {
      return new GeminiError("NETWORK", WAKING_UP_MESSAGE, true, false);
    }
    if (
      error.status === 400 ||
      error.status === 409 ||
      error.code === "INVALID_REQUEST" ||
      error.code === "IDEMPOTENCY_CONFLICT" ||
      error.code === "INVALID_RESPONSE"
    ) {
      return new GeminiError("INVALID_RESPONSE", error.message, false, false);
    }
    return new GeminiError("NETWORK", error.message, false, false);
  }
  return new GeminiError(
    "NETWORK",
    error instanceof Error ? error.message : "Gateway request failed.",
    false,
    false,
  );
}

const MAX_SSE_BUFFER_BYTES = 2_000_000;

export async function* decodeGatewaySSE(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<GatewayStreamEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const parseBlock = (block: string): GatewayStreamEvent | undefined => {
    const lines = block.split("\n");
    let eventName = "message";
    const dataLines: string[] = [];

    for (const line of lines) {
      if (!line || line.startsWith(":")) continue;
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }

    const rawData = dataLines.join("\n");
    if (!rawData || rawData === "[DONE]") return undefined;
    try {
      const parsed = JSON.parse(rawData) as GatewayStreamEventData;
      return { event: eventName, data: parsed };
    } catch {
      throw new GatewayError(
        "INVALID_RESPONSE",
        "Malformed SSE payload from gateway.",
      );
    }
  };

  try {
    while (true) {
      signal?.throwIfAborted();
      const { value, done } = await reader.read();
      signal?.throwIfAborted();
      buffer += decoder.decode(value, { stream: !done });
      buffer = buffer.replace(/\r\n/g, "\n");
      if (buffer.length > MAX_SSE_BUFFER_BYTES) {
        throw new GatewayError(
          "INVALID_RESPONSE",
          "Gateway stream buffer exceeded allowed size.",
        );
      }
      let idx: number;
      while ((idx = buffer.indexOf("\n\n")) >= 0) {
        const block = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        const evt = parseBlock(block);
        if (evt) yield evt;
      }
      if (done) {
        const tail = parseBlock(buffer);
        if (tail) yield tail;
        break;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function detectGatewayPlatform(
  platform: NodeJS.Platform = process.platform,
): GatewayPlatform {
  if (platform === "win32") return "windows";
  if (platform === "darwin") return "macos";
  return "linux";
}

function normalizeGatewayBaseUrl(gatewayUrl: string): string {
  return gatewayUrl.trim().replace(/\/+$/, "");
}

async function parseGatewayErrorResponse(
  response: Response,
): Promise<GatewayError> {
  let payload: Record<string, unknown> | undefined;
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    // Non-JSON error body
  }
  const code =
    typeof payload?.code === "string" && payload.code
      ? payload.code
      : response.status === 401
        ? "UNAUTHORIZED"
        : response.status === 403
          ? "CAPABILITY_DENIED"
          : response.status === 429
            ? "QUOTA_EXCEEDED"
            : response.status === 409
              ? "IDEMPOTENCY_CONFLICT"
              : response.status === 502 ||
                  response.status === 503 ||
                  response.status === 504
                ? "GATEWAY_UNAVAILABLE"
                : "GATEWAY_ERROR";
  const message =
    typeof payload?.error === "string" && payload.error
      ? payload.error
      : typeof payload?.message === "string" && payload.message
        ? payload.message
        : `Gateway request failed (HTTP ${response.status}).`;
  const requestId =
    typeof payload?.request_id === "string" ? payload.request_id : undefined;
  const state = typeof payload?.state === "string" ? payload.state : undefined;
  const outcomeUnknown =
    code === "OUTCOME_UNKNOWN" || state === "UNKNOWN" || state === "UNRESOLVED";
  const unavailable =
    response.status === 502 ||
    response.status === 503 ||
    response.status === 504;
  return new GatewayError(code, message, {
    status: response.status,
    requestId,
    outcomeUnknown,
    // A cold or restarting backend is safe to retry with the same Idempotency-Key.
    retryable: unavailable && !outcomeUnknown,
    retryAfterMs:
      response.status === 429
        ? parseRetryAfter(response.headers?.get("retry-after"))
        : undefined,
  });
}

/** Retry-After is either whole seconds or an HTTP date. Returns milliseconds. */
export function parseRetryAfter(
  value: string | null | undefined,
): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0)
    return Math.round(seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const abort = () => {
      clearTimeout(timer);
      reject(signal!.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", abort, { once: true });
  });
}

export async function requestOtp(
  gatewayUrl: string,
  email: string,
  options?: { fetch?: typeof fetch; signal?: AbortSignal },
): Promise<{ message?: string; [key: string]: unknown }> {
  options?.signal?.throwIfAborted();
  const baseUrl = normalizeGatewayBaseUrl(gatewayUrl);
  const fetcher = options?.fetch ?? fetch;
  const response = await fetcher(`${baseUrl}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: email.trim() }),
    signal: options?.signal,
  });
  if (!response.ok) {
    throw await parseGatewayErrorResponse(response);
  }
  try {
    return (await response.json()) as {
      message?: string;
      [key: string]: unknown;
    };
  } catch {
    return {};
  }
}

export async function verifyOtpAndLogin(
  gatewayUrl: string,
  email: string,
  otp: string,
  options?: {
    platform?: GatewayPlatform;
    version?: string;
    referralCode?: string;
    fetch?: typeof fetch;
    signal?: AbortSignal;
  },
): Promise<GatewayInstallationSession> {
  options?.signal?.throwIfAborted();
  const baseUrl = normalizeGatewayBaseUrl(gatewayUrl);
  const fetcher = options?.fetch ?? fetch;

  const verifyResponse = await fetcher(`${baseUrl}/auth/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: email.trim(),
      otp: otp.trim(),
      // Own session slot: signing in here never logs the user out of other AiMagic apps.
      client: "interview",
      ...(options?.referralCode ? { referralCode: options.referralCode } : {}),
    }),
    signal: options?.signal,
  });
  if (!verifyResponse.ok) {
    throw await parseGatewayErrorResponse(verifyResponse);
  }
  const verified = (await verifyResponse.json()) as {
    token?: string;
    user?: GatewayUser;
  };
  const legacyToken = typeof verified?.token === "string" ? verified.token.trim() : "";
  if (!legacyToken) {
    throw new GatewayError(
      "INVALID_RESPONSE",
      "OTP verification response missing token.",
    );
  }

  options?.signal?.throwIfAborted();
  const sessionResponse = await fetcher(
    `${baseUrl}/auth/v2/installations/session`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${legacyToken}`,
      },
      body: JSON.stringify({
        product: "interview",
        platform: options?.platform ?? detectGatewayPlatform(),
        version: options?.version ?? "1.0.0",
      }),
      signal: options?.signal,
    },
  );
  if (!sessionResponse.ok) {
    throw await parseGatewayErrorResponse(sessionResponse);
  }
  const session = (await sessionResponse.json()) as GatewayInstallationSession;
  if (
    !session?.installation_id ||
    !session?.access_token ||
    !session?.refresh_token
  ) {
    throw new GatewayError(
      "INVALID_RESPONSE",
      "Installation session response missing required credentials.",
    );
  }
  return {
    ...session,
    user: session.user ?? verified.user ?? { email: email.trim() },
  };
}

export async function refreshSession(
  gatewayUrl: string,
  refreshToken: string,
  installationId: string,
  options?: { fetch?: typeof fetch; signal?: AbortSignal },
): Promise<GatewayRefreshResponse> {
  options?.signal?.throwIfAborted();
  const baseUrl = normalizeGatewayBaseUrl(gatewayUrl);
  const fetcher = options?.fetch ?? fetch;
  const response = await fetcher(`${baseUrl}/auth/v2/installations/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      refresh_token: refreshToken.trim(),
      installation_id: installationId.trim(),
    }),
    signal: options?.signal,
  });
  if (!response.ok) {
    throw await parseGatewayErrorResponse(response);
  }
  const data = (await response.json()) as GatewayRefreshResponse;
  if (!data?.access_token || !data?.refresh_token) {
    throw new GatewayError(
      "INVALID_RESPONSE",
      "Refresh response missing rotated tokens.",
    );
  }
  return data;
}

export async function logoutSession(
  gatewayUrl: string,
  refreshToken: string,
  installationId: string,
  options?: { fetch?: typeof fetch; signal?: AbortSignal },
): Promise<void> {
  options?.signal?.throwIfAborted();
  const baseUrl = normalizeGatewayBaseUrl(gatewayUrl);
  const fetcher = options?.fetch ?? fetch;
  const response = await fetcher(`${baseUrl}/auth/v2/installations/logout`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      refresh_token: refreshToken.trim(),
      installation_id: installationId.trim(),
    }),
    signal: options?.signal,
  });
  if (!response.ok && response.status !== 401 && response.status !== 404) {
    throw await parseGatewayErrorResponse(response);
  }
}

export async function getUsageSummary(
  gatewayUrl: string,
  accessToken: string,
  params?: { from?: string; to?: string },
  options?: { fetch?: typeof fetch; signal?: AbortSignal },
): Promise<GatewayUsageSummary> {
  options?.signal?.throwIfAborted();
  const baseUrl = normalizeGatewayBaseUrl(gatewayUrl);
  const fetcher = options?.fetch ?? fetch;
  const search = new URLSearchParams();
  if (params?.from) search.set("from", params.from);
  if (params?.to) search.set("to", params.to);
  const qs = search.toString();
  const response = await fetcher(
    `${baseUrl}/v1/ai/usage${qs ? `?${qs}` : ""}`,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken.trim()}` },
      signal: options?.signal,
    },
  );
  if (!response.ok) {
    throw await parseGatewayErrorResponse(response);
  }
  return (await response.json()) as GatewayUsageSummary;
}

export async function getUsageEvents(
  gatewayUrl: string,
  accessToken: string,
  params?: { limit?: number; cursor?: string },
  options?: { fetch?: typeof fetch; signal?: AbortSignal },
): Promise<GatewayUsageEventsResponse> {
  options?.signal?.throwIfAborted();
  const baseUrl = normalizeGatewayBaseUrl(gatewayUrl);
  const fetcher = options?.fetch ?? fetch;
  const search = new URLSearchParams();
  search.set("limit", String(params?.limit ?? 20));
  if (params?.cursor) search.set("cursor", params.cursor);
  const response = await fetcher(
    `${baseUrl}/v1/ai/usage/events?${search.toString()}`,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken.trim()}` },
      signal: options?.signal,
    },
  );
  if (!response.ok) {
    throw await parseGatewayErrorResponse(response);
  }
  return (await response.json()) as GatewayUsageEventsResponse;
}

export class GatewayClient {
  // The session manager restores the selected gateway after construction.
  get baseUrl(): string {
    return normalizeGatewayBaseUrl(this.config.gatewayUrl);
  }
  readonly config: GatewayConfig;
  private readonly fetcher: typeof fetch;
  private overrideAccessToken?: string;
  private overrideRefreshToken?: string;
  private refreshInFlight: Promise<GatewayRefreshResponse> | null = null;
  private sessionVersion = 0;
  private active = 0;
  private waiting: Array<() => void> = [];
  private warm = false;
  private warming: Promise<boolean> | null = null;
  /** Called before each retry so the UI can say the service is waking up. */
  onRetry?: (info: { attempt: number; error: GatewayError }) => void;

  constructor(config: GatewayConfig) {
    this.config = config;
    this.fetcher = config.fetch ?? fetch;
  }

  /** True after a successful /health call, so the backend is known to be awake. */
  isWarm(): boolean {
    return this.warm;
  }

  /** Public GET /health, no auth. Wakes a cold backend. Failures are ignored. */
  warmUp(signal?: AbortSignal): Promise<boolean> {
    if (this.warming) return this.warming;
    const task = (async () => {
      try {
        const response = await this.fetcher(`${this.baseUrl}/health`, {
          method: "GET",
          signal: AbortSignal.any([
            ...(signal ? [signal] : []),
            AbortSignal.timeout(WARM_UP_TIMEOUT_MS),
          ]),
        });
        await response.body?.cancel().catch(() => {});
        this.warm = response.ok;
        return response.ok;
      } catch {
        this.warm = false;
        return false;
      }
    })();
    this.warming = task;
    void task.then(() => {
      if (this.warming === task) this.warming = null;
    });
    return task;
  }

  /** Waits for one of the generate/stream slots. The release function is safe to call twice. */
  private acquire(signal?: AbortSignal): Promise<() => void> {
    const limit = this.config.maxConcurrent ?? DEFAULT_MAX_CONCURRENT;
    const make = () => {
      let released = false;
      return () => {
        if (released) return;
        released = true;
        this.active--;
        this.waiting.shift()?.();
      };
    };
    if (this.active < limit) {
      this.active++;
      return Promise.resolve(make());
    }
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      const grant = () => {
        signal?.removeEventListener("abort", onAbort);
        this.active++;
        resolve(make());
      };
      const onAbort = () => {
        this.waiting = this.waiting.filter((w) => w !== grant);
        reject(signal!.reason);
      };
      this.waiting.push(grant);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  /**
   * Sends an idempotent request. Network errors and 502/503/504 are retried with the SAME
   * Idempotency-Key (the caller builds the headers once), so a retry can never run twice.
   * Resolves only with an ok response; every other outcome throws a GatewayError.
   */
  private async sendWithRetry(
    execute: (token: string) => Promise<Response>,
    signal?: AbortSignal,
  ): Promise<Response> {
    const delays = this.config.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
    const version = this.sessionVersion;
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted();
      this.assertCurrentSession(version);
      let failure: GatewayError;
      try {
        const response = await this.fetchWithAutoRefresh(execute, signal);
        if (response.ok) return response;
        failure = await parseGatewayErrorResponse(response);
      } catch (err) {
        if (err instanceof GatewayError) {
          if (!err.retryable) throw err;
          failure = err;
        } else {
          if (signal?.aborted) throw signal.reason ?? err;
          failure = new GatewayError("GATEWAY_UNAVAILABLE", WAKING_UP_MESSAGE, {
            retryable: true,
          });
        }
      }
      if (!failure.retryable || attempt >= delays.length) throw failure;
      this.onRetry?.({ attempt: attempt + 1, error: failure });
      await sleep(delays[attempt], signal);
    }
  }

  async resolveAccessToken(): Promise<string> {
    const token =
      this.overrideAccessToken !== undefined
        ? this.overrideAccessToken
        : typeof this.config.accessToken === "function"
          ? await this.config.accessToken()
          : this.config.accessToken;
    const trimmed = (token ?? "").trim();
    if (!trimmed) {
      throw new GatewayError(
        "UNAUTHORIZED",
        "Missing gateway access token.",
        { status: 401 },
      );
    }
    return trimmed;
  }

  private async resolveRefreshToken(): Promise<string> {
    const token =
      this.overrideRefreshToken !== undefined
        ? this.overrideRefreshToken
        : typeof this.config.refreshToken === "function"
          ? await this.config.refreshToken()
          : this.config.refreshToken;
    return (token ?? "").trim();
  }

  /** Drops cached rotated tokens so the config getters are the source of truth again. */
  resetTokens(): void {
    this.sessionVersion++;
    this.overrideAccessToken = undefined;
    this.overrideRefreshToken = undefined;
    this.refreshInFlight = null;
  }

  private assertCurrentSession(version: number): void {
    if (version !== this.sessionVersion) {
      throw new GatewayError("UNAUTHORIZED", "Gateway session changed.", { status: 401 });
    }
  }

  canRefresh(): boolean {
    return (
      this.overrideRefreshToken !== undefined ||
      this.config.refreshToken !== undefined
    );
  }

  async refreshAccessToken(signal?: AbortSignal): Promise<string> {
    return (await this.refreshSession(signal)).access_token;
  }

  async refreshSession(signal?: AbortSignal): Promise<GatewayRefreshResponse> {
    if (this.refreshInFlight) return this.refreshInFlight;
    const version = this.sessionVersion;
    const task = (async () => {
      const refreshToken = await this.resolveRefreshToken();
      this.assertCurrentSession(version);
      if (!refreshToken) {
        throw new GatewayError(
          "UNAUTHORIZED",
          "Missing gateway refresh token.",
          { status: 401 },
        );
      }
      try {
        const rotated = await refreshSession(
          this.baseUrl,
          refreshToken,
          this.config.installationId,
          { fetch: this.fetcher, signal },
        );
        this.assertCurrentSession(version);
        this.overrideAccessToken = rotated.access_token;
        this.overrideRefreshToken = rotated.refresh_token;
        await this.config.onTokensRefreshed?.({
          accessToken: rotated.access_token,
          refreshToken: rotated.refresh_token,
          installationId: rotated.installation_id ?? this.config.installationId,
          user: rotated.user,
          accessExpiresIn: rotated.access_expires_in,
        });
        this.assertCurrentSession(version);
        return rotated;
      } catch (error) {
        if (
          this.sessionVersion === version &&
          error instanceof GatewayError &&
          (error.status === 401 || error.status === 403)
        ) {
          await this.config.onSessionInvalid?.();
        }
        throw error;
      }
    })();
    this.refreshInFlight = task;
    try {
      return await task;
    } finally {
      if (this.refreshInFlight === task) {
        this.refreshInFlight = null;
      }
    }
  }

  private async fetchWithAutoRefresh(
    execute: (token: string) => Promise<Response>,
    signal?: AbortSignal,
  ): Promise<Response> {
    const version = this.sessionVersion;
    const token = await this.resolveAccessToken();
    this.assertCurrentSession(version);
    let response = await execute(token);
    if (response.status === 401 && this.canRefresh()) {
      const refreshToken = await this.resolveRefreshToken();
      if (refreshToken) {
        await response.body?.cancel().catch(() => {});
        // A slower request can return 401 after another request has already
        // rotated the single-use refresh token. Retry with that access token.
        const current = await this.resolveAccessToken();
        this.assertCurrentSession(version);
        const freshToken = current === token ? await this.refreshAccessToken(signal) : current;
        this.assertCurrentSession(version);
        signal?.throwIfAborted();
        response = await execute(freshToken);
      }
    }
    return response;
  }

  async logoutSession(signal?: AbortSignal): Promise<void> {
    const refreshToken = await this.resolveRefreshToken();
    if (!refreshToken) return;
    await logoutSession(
      this.baseUrl,
      refreshToken,
      this.config.installationId,
      { fetch: this.fetcher, signal },
    );
  }

  async accountUsage(): Promise<AccountUsageDashboard> {
    const read = async <T>(path: string, schema: ZodType<T>): Promise<T | null> => {
      try {
        const response = await this.fetchWithAutoRefresh((token) =>
          this.fetcher(this.baseUrl + path, { headers: { Authorization: `Bearer ${token}` } }));
        return response.ok ? schema.parse(await response.json()) : null;
      } catch {
        return null;
      }
    };
    const [account, quota, activity, breakdown] = await Promise.all([
      read("/v1/users/me", accountUsageSchemas.account),
      read("/v1/quota", accountUsageSchemas.quota),
      read("/v1/usage", accountUsageSchemas.activity),
      read("/v1/usage/services?days=30", accountUsageSchemas.breakdown),
    ]);
    return { account, quota, activity, breakdown };
  }

  async getUsageSummary(
    params?: { from?: string; to?: string },
    signal?: AbortSignal,
  ): Promise<GatewayUsageSummary> {
    signal?.throwIfAborted();
    const search = new URLSearchParams();
    if (params?.from) search.set("from", params.from);
    if (params?.to) search.set("to", params.to);
    const qs = search.toString();
    const response = await this.fetchWithAutoRefresh(
      (token) =>
        this.fetcher(`${this.baseUrl}/v1/ai/usage${qs ? `?${qs}` : ""}`, {
          method: "GET",
          headers: { Authorization: `Bearer ${token}` },
          signal,
        }),
      signal,
    );
    if (!response.ok) {
      throw await parseGatewayErrorResponse(response);
    }
    return (await response.json()) as GatewayUsageSummary;
  }

  async getUsageEvents(
    params?: { limit?: number; cursor?: string },
    signal?: AbortSignal,
  ): Promise<GatewayUsageEventsResponse> {
    signal?.throwIfAborted();
    const search = new URLSearchParams();
    search.set("limit", String(params?.limit ?? 20));
    if (params?.cursor) search.set("cursor", params.cursor);
    const response = await this.fetchWithAutoRefresh(
      (token) =>
        this.fetcher(
          `${this.baseUrl}/v1/ai/usage/events?${search.toString()}`,
          {
            method: "GET",
            headers: { Authorization: `Bearer ${token}` },
            signal,
          },
        ),
      signal,
    );
    if (!response.ok) {
      throw await parseGatewayErrorResponse(response);
    }
    return (await response.json()) as GatewayUsageEventsResponse;
  }

  async generate(
    req: GatewayGenerateRequest,
    options?: { signal?: AbortSignal },
  ): Promise<GatewayGenerateResponse> {
    options?.signal?.throwIfAborted();
    const release = await this.acquire(options?.signal);
    try {
      return await this.generateInner(req, options);
    } catch (error) {
      throw await this.describeOutcome(error, options?.signal);
    } finally {
      release();
    }
  }

  private async generateInner(
    req: GatewayGenerateRequest,
    options?: { signal?: AbortSignal },
  ): Promise<GatewayGenerateResponse> {
    const idempotencyKey = req.idempotencyKey ?? randomUUID();
    const response = await this.sendWithRetry(
      (token) =>
        this.fetcher(`${this.baseUrl}/v1/ai/generate`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            "Idempotency-Key": idempotencyKey,
          },
          body: JSON.stringify({
            operation: req.operation,
            model: req.model ?? "text_fast",
            input: req.input,
            tools: req.tools ?? [],
          }),
          signal: options?.signal,
        }),
      options?.signal,
    );

    const data = (await response.json()) as GatewayGenerateResponse & { state?: string };
    if (data?.request_id && data.state && typeof data.text !== "string") {
      throw new GatewayError("OUTCOME_UNKNOWN", `Gateway returned request state ${data.state} without answer text.`, { requestId: data.request_id });
    }
    if (typeof data?.text !== "string") {
      throw new GatewayError(
        "INVALID_RESPONSE",
        "Gateway generate response missing text field.",
      );
    }
    return data;
  }

  async stream(
    req: GatewayGenerateRequest,
    options?: {
      signal?: AbortSignal;
      onDelta?: (text: string, event: GatewayStreamEvent) => void;
      onEvent?: (event: GatewayStreamEvent) => void;
    },
  ): Promise<GatewayStreamResult> {
    options?.signal?.throwIfAborted();
    const release = await this.acquire(options?.signal);
    try {
      return await this.streamInner(req, options);
    } catch (error) {
      throw await this.describeOutcome(error, options?.signal);
    } finally {
      release();
    }
  }

  private async streamInner(
    req: GatewayGenerateRequest,
    options?: {
      signal?: AbortSignal;
      onDelta?: (text: string, event: GatewayStreamEvent) => void;
      onEvent?: (event: GatewayStreamEvent) => void;
    },
  ): Promise<GatewayStreamResult> {
    const idempotencyKey = req.idempotencyKey ?? randomUUID();
    const response = await this.sendWithRetry(
      (token) =>
        this.fetcher(`${this.baseUrl}/v1/ai/stream`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "text/event-stream",
            Authorization: `Bearer ${token}`,
            "Idempotency-Key": idempotencyKey,
          },
          body: JSON.stringify({
            operation: req.operation,
            model: req.model ?? "text_fast",
            input: req.input,
            tools: req.tools ?? [],
          }),
          signal: options?.signal,
        }),
      options?.signal,
    );
    if (response.headers.get("content-type")?.includes("application/json")) {
      const data = await response.json();
      if (data?.request_id && typeof data.state === "string") {
        throw new GatewayError("OUTCOME_UNKNOWN", `Gateway returned request state ${data.state} without answer text.`, { requestId: data.request_id });
      }
      throw new GatewayError("INVALID_RESPONSE", "Gateway returned an unexpected stream response.");
    }
    if (!response.body) {
      throw new GatewayError(
        "INVALID_RESPONSE",
        "Gateway stream response has no body.",
      );
    }

    let requestId = "";
    let modelUsed = req.model ?? "text_fast";
    let text = "";
    let usage: GatewayUsage | undefined;

    let completed = false;
    try {
      for await (const evt of decodeGatewaySSE(response.body, options?.signal)) {
        options?.onEvent?.(evt);
        if (evt.data.request_id) requestId = evt.data.request_id;
        if (evt.data.model_used) modelUsed = evt.data.model_used;
        if (evt.data.usage) usage = evt.data.usage;

        if (evt.event === "delta") {
          const chunk = evt.data.text ?? "";
          if (chunk) {
            text += chunk;
            options?.onDelta?.(chunk, evt);
          }
        } else if (evt.event === "completed") {
          completed = true;
          if (!text && typeof evt.data.text === "string") {
            text = evt.data.text;
          }
          break;
        } else if (evt.event === "error") {
          const code = evt.data.code ?? "STREAM_ERROR";
          const outcomeUnknown =
            code === "OUTCOME_UNKNOWN" ||
            evt.data.state === "UNKNOWN" ||
            evt.data.state === "UNRESOLVED";
          throw new GatewayError(
            code,
            evt.data.error ?? "Gateway stream error.",
            {
              requestId: evt.data.request_id ?? (requestId || undefined),
              outcomeUnknown,
              retryable: false,
            },
          );
        }
      }
    } catch (error) {
      if (options?.signal?.aborted || error instanceof GatewayError) throw error;
      throw new GatewayError("OUTCOME_UNKNOWN", "Gateway stream disconnected before completion.", { requestId });
    }
    if (!completed) {
      throw new GatewayError("OUTCOME_UNKNOWN", "Gateway stream ended before completion.", { requestId });
    }
    return {
      request_id: requestId,
      model_used: modelUsed,
      text,
      usage,
    };
  }

  private async describeOutcome(error: unknown, signal?: AbortSignal): Promise<unknown> {
    if (!(error instanceof GatewayError) || !error.outcomeUnknown || signal?.aborted) return error;
    const id = error.requestId;
    if (!id || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return error;
    const timeout = AbortSignal.timeout(3000);
    const lookupSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    try {
      const response = await this.fetchWithAutoRefresh((token) =>
        this.fetcher(`${this.baseUrl}/v1/ai/requests/${encodeURIComponent(id)}`, {
          headers: { Authorization: `Bearer ${token}` }, signal: lookupSignal,
        }), lookupSignal);
      if (!response.ok) {
        await response.body?.cancel();
        return error;
      }
      const status = await response.json();
      if (status?.request_id !== error.requestId || typeof status.state !== "string") return error;
      const state = status.state;
      if (state === "SUCCEEDED") {
        return new GatewayError("OUTCOME_UNKNOWN", "Gateway completed the request but no answer was received. Try sending your message again.", { requestId: error.requestId });
      }
      if (state === "FAILED") {
        return new GatewayError("PROVIDER_FAILED", "The AI provider could not complete this request. Try again, or use a shorter question.", { requestId: error.requestId });
      }
      if (state === "CANCELLED") {
        return new GatewayError("REQUEST_CANCELLED", "The request was cancelled before completion. Try sending your message again.", { requestId: error.requestId });
      }
      return new GatewayError("OUTCOME_UNKNOWN", `Gateway request outcome is unknown (state: ${state}). Try sending your message again.`, { requestId: error.requestId });
    } catch {
      return error;
    }
  }

  async status(signal?: AbortSignal): Promise<GatewayStatusResponse> {
    signal?.throwIfAborted();
    const response = await this.fetchWithAutoRefresh(
      (token) =>
        this.fetcher(`${this.baseUrl}/v1/ai/status`, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
          },
          signal,
        }),
      signal,
    );
    if (!response.ok) {
      throw await parseGatewayErrorResponse(response);
    }
    return (await response.json()) as GatewayStatusResponse;
  }

  async models(signal?: AbortSignal): Promise<GatewayModelsResponse> {
    signal?.throwIfAborted();
    const response = await this.fetchWithAutoRefresh(
      (token) =>
        this.fetcher(`${this.baseUrl}/v1/ai/models`, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
          },
          signal,
        }),
      signal,
    );
    if (!response.ok) {
      throw await parseGatewayErrorResponse(response);
    }
    return (await response.json()) as GatewayModelsResponse;
  }

  async createLiveSession(
    req: GatewayLiveSessionRequest = {},
    signal?: AbortSignal,
  ): Promise<GatewayLiveSessionResponse> {
    signal?.throwIfAborted();
    const idempotencyKey = req.idempotencyKey ?? randomUUID();

    const response = await this.sendWithRetry(
      (token) =>
        this.fetcher(`${this.baseUrl}/v1/ai/live/sessions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            "Idempotency-Key": idempotencyKey,
          },
          body: JSON.stringify({
            operation: req.operation ?? "interview_live",
            model: req.model ?? "live_voice",
            tools: req.tools ?? ["report_question"],
          }),
          signal,
        }),
      signal,
    );

    const data = (await response.json()) as GatewayLiveSessionResponse;
    if (!data?.session_id || !data?.ticket || !data?.connect_path) {
      throw new GatewayError(
        "INVALID_RESPONSE",
        "Gateway live session response missing required fields.",
      );
    }
    return data;
  }

  async deleteLiveSession(
    sessionId: string,
    signal?: AbortSignal,
  ): Promise<void> {
    signal?.throwIfAborted();
    const response = await this.fetchWithAutoRefresh(
      (token) =>
        this.fetcher(
          `${this.baseUrl}/v1/ai/live/sessions/${encodeURIComponent(sessionId)}`,
          {
            method: "DELETE",
            headers: {
              Authorization: `Bearer ${token}`,
            },
            signal,
          },
        ),
      signal,
    );
    if (!response.ok && response.status !== 404) {
      throw await parseGatewayErrorResponse(response);
    }
  }
}
