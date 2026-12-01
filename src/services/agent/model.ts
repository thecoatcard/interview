import {
  referenceDataPolicy,
  officialResearchPolicy,
} from "../interview/model-prompts";
import { z } from "zod";
import { wireSchema } from "./dispatcher";
import type { Profile } from "../../shared/contracts";
import { redactContact } from "./knowledge";
import type { Generate } from "../gemini/answers";
import { lookupOfficialDocs } from "./official-docs";
import { textThinking } from "../interview/latency";
import { GeminiError } from "../gemini/errors";
import { withTextFallback, type FallbackNotice } from "../gemini/fallback";
import { reportKeyFailure } from "../gemini/key-pool";
import { type GatewayClient, toGeminiError } from "../gateway/gateway-client";

export type JsonRequest = <T>(
  model: string,
  system: string,
  input: unknown,
  schema: z.ZodType<T>,
  signal: AbortSignal,
  options?: { maxOutputTokens?: number },
) => Promise<T>;
export function parseJson(text: string): unknown {
  return JSON.parse(
    text
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, ""),
  );
}
export const officialDomains = [
  "developer.mozilla.org",
  "typescriptlang.org",
  "docs.python.org",
  "docs.oracle.com",
  "learn.microsoft.com",
  "docs.aws.amazon.com",
  "cloud.google.com",
  "ai.google.dev",
  "kubernetes.io",
  "docs.docker.com",
  "postgresql.org",
  "redis.io",
  "spring.io",
  "docs.spring.io",
  "react.dev",
  "nodejs.org",
  "go.dev",
  "docs.github.com",
  "rabbitmq.com",
  "www.rabbitmq.com",
  "apache.org",
  "kafka.apache.org",
];
export async function resolveOfficialCitation(
  uri: string,
  signal: AbortSignal,
  request: typeof fetch = fetch,
): Promise<string | null> {
  try {
    let url = new URL(uri);
    for (let attempt = 0; attempt < 4; attempt++) {
      if (url.protocol !== "https:" || url.username || url.password || url.port)
        return null;
      if (url.hostname !== "vertexaisearch.cloud.google.com")
        return officialDomains.some(
          (d) => url.hostname === d || url.hostname.endsWith("." + d),
        )
          ? url.href
          : null;
      if (!url.pathname.startsWith("/grounding-api-redirect/")) return null;
      const response = await request(url, {
        method: "HEAD",
        redirect: "manual",
        signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]),
      });
      await response.body?.cancel();
      const location = response.headers.get("location");
      if (response.status < 300 || response.status >= 400 || !location)
        return null;
      url = new URL(location, url);
    }
  } catch {
    /* Unverified citations are omitted; no arbitrary URL is fetched. */
  }
  return null;
}
export class AgentModel {
  constructor(
    private key: () => string,
    // No direct Gemini client exists; without a gateway every call fails closed.
    private generate: Generate = () => {
      throw new GeminiError(
        "AUTH",
        "Sign in to AiMagic to use AI features. Direct provider access is disabled.",
        false,
        false,
      );
    },
    private fallback: FallbackNotice = () => {},
    private gateway?: GatewayClient,
  ) {}
  setGateway(gateway?: GatewayClient) {
    this.gateway = gateway;
  }
  readonly json: JsonRequest = async (
    model,
    system,
    input,
    schema,
    signal,
    options,
  ) => {
    if (this.gateway) {
      const scoped = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
      scoped.throwIfAborted();
      try {
        const response = await this.gateway.generate(
          {
            operation: "interview_agent",
            model: "text_fast",
            input: {
              text: JSON.stringify(input),
              systemInstruction:
                system +
                "\n" +
                referenceDataPolicy +
                "\nReturn one JSON object matching this schema: " +
                JSON.stringify(wireSchema(z.toJSONSchema(schema))),
              responseFormat: "json",
            },
            tools: [],
          },
          { signal: scoped },
        );
        return schema.parse(parseJson(response.text));
      } catch (error) {
        if (scoped.aborted) throw error;
        throw toGeminiError(error);
      }
    }
    return withTextFallback(
      model,
      signal,
      (selected, scoped) =>
        this.jsonAttempt(selected, system, input, schema, scoped, options),
      this.fallback,
    );
  };
  private readonly jsonAttempt: JsonRequest = async (
    model,
    system,
    input,
    schema,
    signal,
    options,
  ) => {
    const key = this.key();
    const response = await this.generate(key, {
      model,
      contents: JSON.stringify(input),
      config: {
        systemInstruction: system + "\n" + referenceDataPolicy,
        responseMimeType: "application/json",
        responseJsonSchema: wireSchema(z.toJSONSchema(schema)) as Record<
          string,
          unknown
        >,
        httpOptions: { retryOptions: { attempts: 1 } },
        maxOutputTokens: options?.maxOutputTokens ?? 6000,
        ...textThinking(model),
        abortSignal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
      },
    }).catch((error: unknown) => {
      reportKeyFailure(this.key, key, error);
      throw error;
    });
    return schema.parse(parseJson(response.text ?? ""));
  };
  async search(
    model: string,
    query: string,
    version: string,
    profile: Profile,
    signal: AbortSignal,
    preferDirect = false,
  ) {
    const sanitized = redactContact(query + " " + version)
      .replace(/https?:\/\/\S+/gi, "")
      .trim();
    const privateLabels = [profile.name, profile.company].filter(
      (v) => v.trim().length > 2,
    );
    if (
      sanitized !== (query + " " + version).trim() ||
      privateLabels.some((v) =>
        sanitized.toLowerCase().includes(v.toLowerCase()),
      )
    )
      throw new Error("Research query contains private identifiers.");
    for (const field of [
      profile.resume,
      profile.projects,
      profile.notes,
      profile.jobDescription,
    ]) {
      const words = field.toLowerCase().split(/\s+/);
      for (let i = 0; i + 6 <= words.length; i++)
        if (sanitized.toLowerCase().includes(words.slice(i, i + 6).join(" ")))
          throw new Error(
            "Use a public technical query without private excerpts.",
          );
    }
    if (preferDirect) {
      const direct = await lookupOfficialDocs(sanitized, version, signal);
      if (direct.verifiedOfficialCitations)
        return {
          ...direct,
          warnings: [
            "Fast mode used ranked excerpts from the official-document catalogue. This is a targeted lookup, not comprehensive web search.",
            ...direct.warnings.slice(1),
          ],
        };
    }
    if (this.gateway) {
      let gatewayResponse;
      try {
        gatewayResponse = await this.gateway.generate(
          {
            operation: "interview_agent",
            model: "text_fast",
            input: {
              text: `Research this public technical question using only official documentation: ${sanitized}. Search within: ${officialDomains.join(", ")}. Include version limitations.`,
              systemInstruction: officialResearchPolicy,
            },
            tools: ["google_search"],
          },
          { signal },
        );
      } catch (error) {
        if (signal.aborted) throw error;
        return lookupOfficialDocs(sanitized, version, signal);
      }
      const resolved = await Promise.all(
        (gatewayResponse.grounding_chunks ?? [])
          .slice(0, 8)
          .map(async (chunk) => {
            const url = await resolveOfficialCitation(
              chunk.uri ?? chunk.url ?? "",
              signal,
            );
            return url
              ? {
                  title: (chunk.title ?? new URL(url).hostname).slice(0, 200),
                  url,
                }
              : null;
          }),
      );
      const sources = resolved.filter(
        (source): source is { title: string; url: string } => source !== null,
      );
      if (!sources.length) return lookupOfficialDocs(sanitized, version, signal);
      return {
        query: sanitized,
        version,
        retrievedAt: Date.now(),
        sources,
        summary: gatewayResponse.text.slice(0, 6000),
        verifiedOfficialCitations: true,
        method: "google-search",
        warnings: [] as string[],
      };
    }
    let response: Awaited<ReturnType<Generate>>;
    try {
      response = await withTextFallback(
        model,
        signal,
        (selected, scoped) =>
          this.generate(this.key(), {
            model: selected,
            contents: `Research this public technical question using only official documentation: ${sanitized}. Search within: ${officialDomains.join(", ")}. Include version limitations.`,
            config: {
              systemInstruction: officialResearchPolicy,
              tools: [{ googleSearch: {} }],
              httpOptions: { retryOptions: { attempts: 1 } },
              maxOutputTokens: 2500,
              abortSignal: scoped,
            },
          }),
        this.fallback,
      );
    } catch (error) {
      if (signal.aborted) throw error;
      return lookupOfficialDocs(sanitized, version, signal);
    }
    const resolved = await Promise.all(
      (response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [])
        .slice(0, 8)
        .map(async (chunk) => {
          const url = await resolveOfficialCitation(
            chunk.web?.uri ?? "",
            signal,
          );
          return url
            ? {
                title: (chunk.web?.title ?? new URL(url).hostname).slice(
                  0,
                  200,
                ),
                url,
              }
            : null;
        }),
    );
    const sources = resolved.filter(
      (source): source is { title: string; url: string } => source !== null,
    );
    if (!sources.length) return lookupOfficialDocs(sanitized, version, signal);
    return {
      query: sanitized,
      version,
      retrievedAt: Date.now(),
      sources,
      summary: sources.length
        ? (response.text ?? "").slice(0, 6000)
        : "No verifiable official-domain citation returned. Narrow the query or specify a version.",
      verifiedOfficialCitations: sources.length > 0,
      method: "google-search",
      warnings: [] as string[],
    };
  }
}
