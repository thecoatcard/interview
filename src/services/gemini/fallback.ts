import {
  Behavior,
  ThinkingLevel,
  type LiveConnectConfig,
  type Tool,
  type Schema,
} from "@google/genai";
import {
  LIVE_FALLBACK_MODEL,
  TEXT_FALLBACK_MODEL,
} from "../../shared/model-fallback";
import type { LiveConnector } from "./live-transport";
import { GeminiError } from "./errors";
export type FallbackNotice = (from: string, to: string) => void;
function liveSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(liveSchema);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        key === "type" && typeof item === "string"
          ? item.toUpperCase()
          : liveSchema(item),
      ]),
    );
  return value;
}
export function extendedConfig(
  model: string,
  config: LiveConnectConfig,
): LiveConnectConfig {
  if (model !== LIVE_FALLBACK_MODEL) return config;
  return {
    ...config,
    thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
    tools: config.tools?.map((entry) => {
      const tool = entry as Tool;
      return {
        ...tool,
        functionDeclarations: tool.functionDeclarations?.map(
          ({ parametersJsonSchema, ...declaration }) => ({
            ...declaration,
            ...(parametersJsonSchema
              ? { parameters: liveSchema(parametersJsonSchema) as Schema }
              : {}),
            behavior: Behavior.NON_BLOCKING,
          }),
        ),
      };
    }),
  };
}
export function withLiveFallback(connect: LiveConnector): LiveConnector {
  return async (model, key, config, callbacks, signal) => {
    const models =
      model === LIVE_FALLBACK_MODEL ? [model] : [model, LIVE_FALLBACK_MODEL];
    let primaryError: unknown;
    for (const selected of models) {
      signal.throwIfAborted();
      try {
        const connection = await connect(
          selected,
          key,
          extendedConfig(
            selected,
            selected !== model ? { ...config, sessionResumption: {} } : config,
          ),
          callbacks,
          signal,
        );
        if (signal.aborted) {
          connection.close();
          signal.throwIfAborted();
        }
        connection.model = selected;
        callbacks.model?.(selected);
        return connection;
      } catch (error) {
        if (signal.aborted) throw error;
        if (selected === model) {
          if (model === LIVE_FALLBACK_MODEL) throw error;
          primaryError = error;
          if (error instanceof GeminiError && !error.allowFallback)
            throw error;
          continue;
        }
        if (primaryError !== undefined) {
          const describe = (value: unknown) =>
            value instanceof GeminiError
              ? `${value.code}: ${value.message}`
              : value instanceof Error && value.message
                ? `NETWORK: ${value.message.slice(0, 300)}`
                : "NETWORK: Live connection failed during setup.";
          const last =
            error instanceof GeminiError
              ? error
              : new GeminiError(
                  "NETWORK",
                  "Live connection failed during setup.",
                  true,
                );
          throw new GeminiError(
            last.code,
            `Could not connect with ${model} (${describe(primaryError)}). Fallback ${selected} also failed (${describe(error)}).`,
            last.retryable,
            false,
          );
        }
        throw error;
      }
    }
    throw new Error("Live models unavailable.");
  };
}
export async function withTextFallback<T>(
  model: string,
  signal: AbortSignal,
  operation: (model: string, scoped: AbortSignal) => Promise<T>,
  notice: FallbackNotice = () => {},
): Promise<T> {
  const overall = AbortSignal.any([signal, AbortSignal.timeout(60000)]);
  overall.throwIfAborted();
  try {
    return await operation(
      model,
      AbortSignal.any([
        overall,
        AbortSignal.timeout(model === TEXT_FALLBACK_MODEL ? 60000 : 50000),
      ]),
    );
  } catch (error) {
    overall.throwIfAborted();
    if (signal.aborted) throw error;
    if (
      model === TEXT_FALLBACK_MODEL ||
      (error instanceof GeminiError &&
        (error.code === "MISSING_KEY" || !error.allowFallback))
    )
      throw error;
    notice(model, TEXT_FALLBACK_MODEL);
    return operation(TEXT_FALLBACK_MODEL, overall);
  }
}
