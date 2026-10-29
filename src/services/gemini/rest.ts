import { z } from "zod";
import { GoogleGenAI } from "@google/genai";
import type { ChatMessage } from "../../shared/contracts";
import { GeminiError, GeminiErrorHandler } from "./errors";
import { requireRestModel } from "./config";
import { textThinking } from "../interview/latency";
import { withTextFallback, type FallbackNotice } from "./fallback";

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
  private client?: { key: string; value: GoogleGenAI };

  constructor(
    private key: () => string,
    private request: typeof fetch = fetch,
    private fallback: FallbackNotice = () => {},
  ) {}

  private sdk(key: string) {
    const cleanKey = key
      .trim()
      .replace(/^["']|["']$/g, "")
      .replace(/[\r\n\t]/g, "")
      .trim();
    if (this.client?.key !== cleanKey)
      this.client = {
        key: cleanKey,
        value: new GoogleGenAI({ apiKey: cleanKey }),
      };
    return this.client.value;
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
        "Add a Gemini API key in Settings before starting.",
      );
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
              "x-goog-api-key": apiKey,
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
      if (!error.retryable || attempt === 2) throw error;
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
        return result;
      },
      this.fallback,
    );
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
        "Add a Gemini API key in Settings before starting.",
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

    // Default & Production: Official @google/genai SDK
    const ai = this.sdk(apiKey);
    const contents = messages.map((m) => ({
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
    }));

    try {
      const responseStream = await ai.models.generateContentStream({
        model,
        contents,
        config: {
          systemInstruction: system ? { parts: [{ text: system }] } : undefined,
          maxOutputTokens: options?.maxOutputTokens ?? 8192,
          ...(options?.responseJsonSchema
            ? {
                responseMimeType: "application/json",
                responseSchema: options.responseJsonSchema,
              }
            : {}),
          ...textThinking(model),
        },
      });

      let result = "";
      for await (const chunk of responseStream) {
        scoped.throwIfAborted();
        const text = chunk.text ?? "";
        if (text) {
          result += text;
          if (result.length > 60000)
            throw new GeminiError(
              "INVALID_RESPONSE",
              "Chat response exceeded the allowed size.",
            );
          delta(text);
        }
      }
      if (!result.trim())
        throw new GeminiError(
          "INVALID_RESPONSE",
          "Gemini returned no text. Try rephrasing your message.",
        );
      return result;
    } catch (err: unknown) {
      scoped.throwIfAborted();
      if (err instanceof GeminiError) throw err;
      const status =
        typeof (err as { status?: unknown })?.status === "number"
          ? (err as { status: number }).status
          : undefined;
      if (status) throw GeminiErrorHandler.http(status);
      const msg = err instanceof Error ? err.message : String(err);
      if (/401|api.?key.*(?:invalid|not valid)|unauthenticated/i.test(msg))
        throw GeminiErrorHandler.http(401);
      if (/404|not found/i.test(msg)) throw GeminiErrorHandler.http(404);
      if (/429|quota|rate/i.test(msg)) throw GeminiErrorHandler.http(429);
      if (/403|permission/i.test(msg)) throw GeminiErrorHandler.http(403);
      throw new GeminiError(
        "NETWORK",
        `Cannot reach Gemini (${msg}). Check your internet connection and retry.`,
        true,
      );
    }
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
