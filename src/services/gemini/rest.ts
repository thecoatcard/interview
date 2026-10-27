import { z } from "zod";
import type { ChatMessage } from "../../shared/contracts";
import { GeminiError, GeminiErrorHandler } from "./errors";
import { requireRestModel } from "./config";
import { textThinking } from "../interview/latency";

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
  constructor(
    private key: () => string,
    private request: typeof fetch = fetch,
  ) {}
  private async open(
    model: string,
    body: unknown,
    signal: AbortSignal,
  ): Promise<Response> {
    requireRestModel(model);
    const apiKey = this.key();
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
      } catch {
        signal.throwIfAborted();
        throw new GeminiError(
          "NETWORK",
          "Cannot reach Gemini. Check your internet connection and retry.",
        );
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
    messages: ChatMessage[],
    system: string,
    signal: AbortSignal,
    delta: (value: string) => void,
    options?: {
      maxOutputTokens?: number;
      responseJsonSchema?: Record<string, unknown>;
    },
  ): Promise<string> {
    const scoped = AbortSignal.any([signal, AbortSignal.timeout(60000)]);
    const response = await this.open(
      model,
      {
        contents: messages.map((m) => ({
          role: m.role,
          parts: [{ text: m.text }],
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
    return `Connected to ${model} over REST.`;
  }
}
