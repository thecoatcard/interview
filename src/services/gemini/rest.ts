import { z } from "zod";
import type { ChatMessage } from "../../shared/contracts";
import { GeminiError, GeminiErrorHandler } from "./errors";
import { requireRestModel } from "./config";
import { textThinking } from "../interview/latency";
import { withTextFallback, type FallbackNotice } from "./fallback";
import { reportKeyFailure } from "./key-pool";
import { mathToText } from "../../shared/math-text";
import {
  GatewayError,
  type GatewayClient,
  type GatewayImageInput,
  toGeminiError,
} from "../gateway/gateway-client";

export type GeminiTextMessage = ChatMessage & {
  image?: { data: string; mimeType: string };
};

const BASE = "https://generativelanguage.googleapis.com/v1beta/models/";
const candidateSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z
          .object({
            parts: z.array(
              z
                .object({
                  text: z.string().optional(),
                  thought: z.boolean().optional(),
                })
                .passthrough(),
            ),
          })
          .optional(),
        finishReason: z.string().optional(),
      }),
    )
    .optional(),
});

export function responseText(value: unknown): string {
  const result = candidateSchema.safeParse(value);
  if (!result.success)
    throw new GeminiError(
      "INVALID_RESPONSE",
      "Gemini returned an invalid response. Retry the request.",
    );
  const candidate = result.data.candidates?.[0];
  if (
    candidate?.finishReason &&
    !["STOP", "MAX_TOKENS"].includes(candidate.finishReason)
  )
    throw new GeminiError(
      "INVALID_RESPONSE",
      "Gemini did not return a usable answer. Try rephrasing your request.",
      false,
      false,
    );
  return (
    candidate?.content?.parts
      .filter((p) => !p.thought)
      .map((p) => p.text ?? "")
      .join("") ?? ""
  );
}

export async function* readSSE(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
): AsyncGenerator<unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const parse = (block: string) => {
    const data = block
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trimStart())
      .join("\n");
    if (!data || data === "[DONE]") return undefined;
    try {
      return JSON.parse(data);
    } catch {
      throw new GeminiError(
        "INVALID_RESPONSE",
        "Malformed streaming response. Please retry.",
      );
    }
  };
  try {
    while (true) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      buffer = buffer.replace(/\r\n/g, "\n");
      if (buffer.length > 2_000_000)
        throw new GeminiError(
          "INVALID_RESPONSE",
          "Streaming response exceeded the allowed size.",
        );
      let index: number;
      while ((index = buffer.indexOf("\n\n")) >= 0) {
        const item = parse(buffer.slice(0, index));
        buffer = buffer.slice(index + 2);
        if (item !== undefined) yield item;
      }
      if (done) {
        const item = parse(buffer);
        if (item !== undefined) yield item;
        break;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export class GeminiTextService {
  activeModel = "";

  constructor(
    private key: () => string,
    private request: typeof fetch = fetch,
    private fallback: FallbackNotice = () => {},
    private gateway?: GatewayClient,
  ) {}

  setGateway(gateway?: GatewayClient) {
    this.gateway = gateway;
  }

  private async open(
    model: string,
    body: unknown,
    signal: AbortSignal,
  ): Promise<Response> {
    requireRestModel(model);
    const rawKey = this.key();
    const apiKey = rawKey
      ? rawKey
          .trim()
          .replace(/^["']|["']$/g, "")
          .replace(/[\r\n\t]/g, "")
          .trim()
      : "";
    if (!apiKey)
      throw new GeminiError(
        "MISSING_KEY",
        "Sign in to AiMagic before starting.",
      );
    let currentKey = apiKey;
    for (let attempt = 0; attempt < 3; attempt++) {
      signal.throwIfAborted();
      let response: Response;
      try {
        response = await this.request(
          `${BASE}${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": currentKey,
            },
            body: JSON.stringify(body),
            signal,
          },
        );
      } catch (err: unknown) {
        signal.throwIfAborted();
        if (err instanceof GeminiError) throw err;
        const causeMsg =
          (err as { cause?: { message?: string } })?.cause?.message ||
          (err instanceof Error ? err.message : String(err));
        if (attempt === 2) {
          throw new GeminiError(
            "NETWORK",
            `Cannot reach Gemini (${causeMsg}). Check your internet connection and retry.`,
            true,
          );
        }
        const delay = Math.min(5000, 500 * 2 ** attempt);
        await new Promise<void>((resolve, reject) => {
          const abort = () => {
            clearTimeout(timer);
            reject(signal.reason);
          };
          const timer = setTimeout(() => {
            signal.removeEventListener("abort", abort);
            resolve();
          }, delay);
          signal.addEventListener("abort", abort, { once: true });
        });
        continue;
      }
      if (response.ok) return response;
      await response.body?.cancel();
      const error = GeminiErrorHandler.http(response.status);
      reportKeyFailure(this.key, currentKey, { status: response.status });
      if (!error.retryable || attempt === 2) throw error;
      currentKey = this.key() || currentKey;
      const delay = Math.min(
        5000,
        Math.max(
          500 * 2 ** attempt,
          Number(response.headers.get("retry-after") || 0) * 1000,
        ),
      );
      await new Promise<void>((resolve, reject) => {
        const abort = () => {
          clearTimeout(timer);
          reject(signal.reason);
        };
        const timer = setTimeout(() => {
          signal.removeEventListener("abort", abort);
          resolve();
        }, delay);
        signal.addEventListener("abort", abort, { once: true });
      });
    }
    throw new GeminiError("NETWORK", "Gemini request failed.");
  }

  async chat(
    model: string,
    messages: GeminiTextMessage[],
    system: string,
    signal: AbortSignal,
    delta: (value: string) => void,
    options?: {
      maxOutputTokens?: number;
      responseJsonSchema?: Record<string, unknown>;
    },
  ): Promise<string> {
    if (this.gateway) {
      return this.gatewayChat(messages, system, signal, delta, options);
    }
    requireRestModel(model);
    return withTextFallback(
      model,
      signal,
      async (selected, scoped) => {
        const chunks: string[] = [];
        const result = await this.chatAttempt(
          selected,
          messages,
          system,
          scoped,
          (chunk) => chunks.push(chunk),
          options,
        );
        this.activeModel = selected;
        chunks.forEach((chunk) => delta(chunk));
        // Structured (JSON) replies are data; only prose replies get LaTeX converted.
        return options?.responseJsonSchema ? result : mathToText(result);
      },
      this.fallback,
    );
  }

  private async gatewayChat(
    messages: GeminiTextMessage[],
    system: string,
    signal: AbortSignal,
    delta: (value: string) => void,
    options?: {
      maxOutputTokens?: number;
      responseJsonSchema?: Record<string, unknown>;
    },
  ): Promise<string> {
    const scoped = AbortSignal.any([signal, AbortSignal.timeout(60000)]);
    scoped.throwIfAborted();
    const last = messages.at(-1);
    const history = messages
      .slice(0, -1)
      .map((m) => ({ role: m.role, text: m.text }));
    const images: GatewayImageInput[] = messages
      .filter((m): m is GeminiTextMessage & { image: GatewayImageInput } => !!m.image)
      .map((m) => ({ mimeType: m.image.mimeType, data: m.image.data }));

    let streamedLength = 0;
    const request = {
      operation: "interview_chat",
      model: "text_fast",
      input: {
        text: last?.text ?? "",
        ...(system ? { systemInstruction: system } : {}),
        ...(history.length ? { history } : {}),
        ...(images.length ? { images } : {}),
        ...(options?.responseJsonSchema
          ? { responseFormat: "json" as const }
          : {}),
      },
      tools: [],
    };
    const streamOptions = {
      signal: scoped,
      onDelta: (chunk: string) => {
        streamedLength += chunk.length;
        if (streamedLength > 60000) {
          throw new GeminiError(
            "INVALID_RESPONSE",
            "Chat response exceeded the allowed size.",
          );
        }
        delta(chunk);
      },
    };
    try {
      let result;
      try {
        result = await this.gateway!.stream(request, streamOptions);
      } catch (first) {
        // The gateway could not tell whether the first attempt finished. Nothing reached the
        // screen yet, so one fresh request (new idempotency key) is safe and saves a manual retry.
        const resend =
          first instanceof GatewayError &&
          first.outcomeUnknown &&
          streamedLength === 0 &&
          !scoped.aborted;
        if (!resend) throw first;
        result = await this.gateway!.stream(request, streamOptions);
      }
      this.activeModel = result.model_used || "text_fast";
      if (!result.text.trim()) {
        throw new GeminiError(
          "INVALID_RESPONSE",
          "Gateway returned no text. Try rephrasing your message.",
        );
      }
      return options?.responseJsonSchema
        ? result.text
        : mathToText(result.text);
    } catch (err) {
      if (scoped.aborted) throw err;
      throw toGeminiError(err);
    }
  }

  private async chatAttempt(
    model: string,
    messages: GeminiTextMessage[],
    system: string,
    signal: AbortSignal,
    delta: (value: string) => void,
    options?: {
      maxOutputTokens?: number;
      responseJsonSchema?: Record<string, unknown>;
    },
  ): Promise<string> {
    const rawKey = this.key();
    const apiKey = rawKey
      ? rawKey
          .trim()
          .replace(/^["']|["']$/g, "")
          .replace(/[\r\n\t]/g, "")
          .trim()
      : "";
    if (!apiKey)
      throw new GeminiError(
        "MISSING_KEY",
        "Sign in to AiMagic before starting.",
      );

    const scoped = AbortSignal.any([signal, AbortSignal.timeout(60000)]);

    // When an explicit mock fetch is passed for tests, use the HTTP mock transport
    if (
      this.request &&
      this.request !== fetch &&
      this.request !== globalThis.fetch
    ) {
      return this.httpChatAttempt(
        model,
        messages,
        system,
        scoped,
        delta,
        options,
      );
    }

    // No direct SDK path exists. Without a gateway the only transport is an injected fetch
    // (tests); a real app has no key source and fails closed above.
    throw new GeminiError(
      "AUTH",
      "Sign in to AiMagic to use AI features. Direct provider access is disabled.",
      false,
      false,
    );
  }

  private async httpChatAttempt(
    model: string,
    messages: GeminiTextMessage[],
    system: string,
    scoped: AbortSignal,
    delta: (value: string) => void,
    options?: {
      maxOutputTokens?: number;
      responseJsonSchema?: Record<string, unknown>;
    },
  ): Promise<string> {
    const response = await this.open(
      model,
      {
        contents: messages.map((m) => ({
          role: m.role,
          parts: [
            ...(m.image
              ? [
                  {
                    inlineData: {
                      data: m.image.data,
                      mimeType: m.image.mimeType,
                    },
                  },
                ]
              : []),
            { text: m.text },
          ],
        })),
        systemInstruction: { parts: [{ text: system }] },
        generationConfig: {
          ...(options?.responseJsonSchema
            ? {
                responseMimeType: "application/json",
                responseJsonSchema: options.responseJsonSchema,
              }
            : {}),
          maxOutputTokens: options?.maxOutputTokens ?? 8192,
          ...textThinking(model),
        },
      },
      scoped,
    );
    if (!response.body)
      throw new GeminiError(
        "INVALID_RESPONSE",
        "Empty Gemini stream. Retry your message.",
      );
    let result = "";
    for await (const event of readSSE(response.body, scoped)) {
      const chunk = responseText(event);
      result += chunk;
      if (result.length > 60000)
        throw new GeminiError(
          "INVALID_RESPONSE",
          "Chat response exceeded the allowed size.",
        );
      if (chunk) delta(chunk);
    }
    if (!result.trim())
      throw new GeminiError(
        "INVALID_RESPONSE",
        "Gemini returned no text. Try rephrasing your message.",
      );
    return result;
  }
}

export class GeminiHealthCheck {
  constructor(private service: GeminiTextService) {}
  async test(model: string, signal: AbortSignal) {
    await this.service.chat(
      model,
      [{ role: "user", text: "Say OK in one word." }],
      "Connectivity test.",
      signal,
      () => {},
    );
    return `Connected to ${this.service.activeModel || model} via Gemini SDK.`;
  }
}
