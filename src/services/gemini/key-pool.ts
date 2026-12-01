// Several Gemini API keys share the load. Keys are handed out round-robin so their quotas add up,
// and a key that is rate limited or rejected sits out for a while instead of failing requests.

export const RATE_LIMIT_COOLDOWN_MS = 60_000;
export const REJECTED_COOLDOWN_MS = 15 * 60_000;

// "k1,k2", "k1 k2" and one-per-line lists all work; quotes are stripped and duplicates dropped.
export function parseKeys(raw: string | undefined | null): string[] {
  const keys = (raw ?? "")
    .split(/[\s,;]+/)
    .map((key) => key.replace(/^["']+|["']+$/g, "").trim())
    .filter(Boolean);
  return [...new Set(keys)];
}

// GEMINI_API_KEYS is the setting. The old single GEMINI_API_KEY is honored only when it is unset.
export function configuredKeys(
  env: Record<string, string | undefined> = process.env,
): string[] {
  return parseKeys(env.GEMINI_API_KEYS ?? env.GEMINI_API_KEY);
}

type Cooldown = { until: number };

export class KeyPool {
  private cooldowns = new Map<string, Cooldown>();
  private cursor = 0;
  constructor(
    private keys: () => string[],
    private now: () => number = Date.now,
  ) {}

  get size() {
    return this.keys().length;
  }

  // The next usable key, rotating through the healthy ones. When every key is cooling down the one
  // that recovers first is returned, so a request is still attempted rather than failing locally.
  next(): string {
    const all = this.keys();
    if (!all.length) return "";
    const now = this.now();
    const usable = all.filter((key) => (this.cooldowns.get(key)?.until ?? 0) <= now);
    if (usable.length) return usable[this.cursor++ % usable.length];
    return all.reduce((best, key) =>
      (this.cooldowns.get(key)?.until ?? 0) < (this.cooldowns.get(best)?.until ?? 0)
        ? key
        : best,
    );
  }

  // Called with the raw error of a failed request made with `key`.
  penalize(key: string, error: unknown) {
    const kind = classifyKeyFailure(error);
    if (!kind) return;
    const until =
      this.now() + (kind === "rate-limit" ? RATE_LIMIT_COOLDOWN_MS : REJECTED_COOLDOWN_MS);
    const current = this.cooldowns.get(key)?.until ?? 0;
    this.cooldowns.set(key, { until: Math.max(current, until) });
  }

  // Keys currently usable, for diagnostics and tests.
  get healthy(): number {
    const now = this.now();
    return this.keys().filter((key) => (this.cooldowns.get(key)?.until ?? 0) <= now).length;
  }
}

// Only failures that are about the key itself count; a bad request or a 5xx says nothing about it.
export function classifyKeyFailure(error: unknown): "rate-limit" | "rejected" | undefined {
  const status = (error as { status?: unknown } | null)?.status;
  const message = String((error as { message?: unknown } | null)?.message ?? "");
  if (status === 429 || /RESOURCE_EXHAUSTED|rate limit|quota/i.test(message)) return "rate-limit";
  if (
    status === 401 ||
    status === 403 ||
    /API[ _]KEY[ _](?:INVALID|NOT VALID|EXPIRED)|API key (?:not valid|expired)|PERMISSION_DENIED|UNAUTHENTICATED/i.test(
      message,
    )
  )
    return "rejected";
}

// A key provider is a plain function, so services need no knowledge of the pool beyond reporting.
export type KeySource = (() => string) & {
  penalize?: (key: string, error: unknown) => void;
};
export function keySource(pool: KeyPool): KeySource {
  return Object.assign(() => pool.next(), {
    penalize: (key: string, error: unknown) => pool.penalize(key, error),
  });
}
export function reportKeyFailure(source: () => string, key: string, error: unknown) {
  (source as KeySource).penalize?.(key, error);
}
