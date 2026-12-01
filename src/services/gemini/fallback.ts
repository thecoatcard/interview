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
/** Per-attempt visibility control when two models race. */
export type AttemptClaim = {
  /** Take ownership of visible output; aborts the other attempt. False if it lost. */
  claim(): boolean;
  /** True when this attempt owns visible output. */
  owns(): boolean;
};
const SOLO: AttemptClaim = { claim: () => true, owns: () => true };
export async function withTextFallback<T>(
  model: string,
  signal: AbortSignal,
  operation: (
    model: string,
    scoped: AbortSignal,
    attempt: AttemptClaim,
  ) => Promise<T>,
  notice: FallbackNotice = () => {},
  hedgeMs?: number,
): Promise<T> {
  const overall = AbortSignal.any([signal, AbortSignal.timeout(60000)]);
  overall.throwIfAborted();
  const hedged = hedgeMs !== undefined && model !== TEXT_FALLBACK_MODEL;
  const primaryAbort = new AbortController();
  const hedgeAbort = new AbortController();
  let owner: "primary" | "hedge" | undefined;
  const attempt = (who: "primary" | "hedge"): AttemptClaim =>
    hedged
      ? {
          claim() {
            if (owner && owner !== who) return false;
            if (!owner) {
              owner = who;
              (who === "primary" ? hedgeAbort : primaryAbort).abort(
                new Error("Lost model race"),
              );
            }
            return true;
          },
          owns: () => owner === who,
        }
      : SOLO;
  const primary = operation(
    model,
    AbortSignal.any([
      overall,
      primaryAbort.signal,
      AbortSignal.timeout(model === TEXT_FALLBACK_MODEL ? 60000 : 50000),
    ]),
    attempt("primary"),
  );
  // A racing fallback is announced only if its answer is the one used.
  const runFallback = (
    scoped: AbortSignal,
    who: "primary" | "hedge",
    announce = true,
  ) => {
    if (announce) notice(model, TEXT_FALLBACK_MODEL);
    return operation(TEXT_FALLBACK_MODEL, scoped, attempt(who));
  };
  if (!hedged) {
    try {
      return await primary;
    } catch (error) {
      overall.throwIfAborted();
      if (!canFallback(model, signal, error)) throw error;
      return runFallback(overall, "primary");
    }
  }
  // Racing: the fallback starts after hedgeMs without a settled primary.
  type Settled = { ok: true; value: T } | { ok: false; error: unknown };
  const settle = (p: Promise<T>): Promise<Settled> =>
    p.then(
      (value) => ({ ok: true as const, value }),
      (error) => ({ ok: false as const, error }),
    );
  const primarySettled = settle(primary);
  const early = await Promise.race([
    primarySettled,
    new Promise<undefined>((resolve) => {
      const timer = setTimeout(resolve, hedgeMs);
      overall.addEventListener("abort", () => resolve(undefined), {
        once: true,
      });
      void primarySettled.then(() => clearTimeout(timer));
    }),
  ]);
  // A primary that is already producing output needs no hedge.
  const settled = early ?? (owner === "primary" ? await primarySettled : undefined);
  if (settled?.ok) return settled.value;
  if (settled) {
    overall.throwIfAborted();
    if (!canFallback(model, signal, settled.error)) throw settled.error;
    return runFallback(overall, "primary");
  }
  overall.throwIfAborted();
  const hedge = settle(
    runFallback(AbortSignal.any([overall, hedgeAbort.signal]), "hedge", false),
  );
  const first = await Promise.race([
    primarySettled.then((r) => ({ who: "primary" as const, r })),
    hedge.then((r) => ({ who: "hedge" as const, r })),
  ]);
  if (first.r.ok) {
    (first.who === "primary" ? hedgeAbort : primaryAbort).abort(
      new Error("Lost model race"),
    );
    if (first.who === "hedge") notice(model, TEXT_FALLBACK_MODEL);
    return first.r.value;
  }
  // First to settle failed; the other may still succeed.
  const other = await (first.who === "primary" ? hedge : primarySettled);
  overall.throwIfAborted();
  if (other.ok) {
    if (first.who === "primary") notice(model, TEXT_FALLBACK_MODEL);
    return other.value;
  }
  throw first.who === "primary" ? other.error : first.r.error;
}
function canFallback(model: string, signal: AbortSignal, error: unknown) {
  return !(
    signal.aborted ||
    model === TEXT_FALLBACK_MODEL ||
    (error instanceof GeminiError &&
      (error.code === "MISSING_KEY" || !error.allowFallback))
  );
}
