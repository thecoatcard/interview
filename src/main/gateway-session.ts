import {
  GatewayClient,
  GatewayError,
  detectGatewayPlatform,
  logoutSession,
  requestOtp,
  verifyOtpAndLogin,
  type GatewayUsageEventsResponse,
  type GatewayUsageSummary,
} from "../services/gateway/gateway-client";
import type { GatewaySessionStatus } from "../shared/contracts";

/** Everything stored for a signed-in device. Only ever written through an encrypting vault. */
export interface StoredGatewaySession {
  gatewayUrl: string;
  installationId: string;
  accessToken: string;
  refreshToken: string;
  accessExpiresAt?: number;
  email: string;
  role?: string;
  plan?: string;
}

export interface SessionVault {
  /** True only when the OS can encrypt; tokens are never stored without it. */
  available(): Promise<boolean>;
  load(): Promise<StoredGatewaySession | null>;
  save(session: StoredGatewaySession): Promise<void>;
  clear(): Promise<void>;
}

export const SIGN_IN_REQUIRED_MESSAGE =
  "Sign in to AiMagicBackend to use AI features.";

export function normalizeGatewayUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error("Invalid gateway URL.");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local))
    throw new Error("Invalid gateway URL. Use https.");
  return url.origin;
}

const REFRESH_MIN_MS = 5_000;
const STARTUP_SKEW_MS = 60_000;
const STARTUP_REFRESH_WAIT_MS = 8_000;

/** What the app should do at launch, decided only from the restored session and the clock. */
export type StartupDecision = "app" | "refresh" | "login";

export function decideStartup(
  session: Pick<StoredGatewaySession, "accessExpiresAt"> | null,
  now: number,
): StartupDecision {
  if (!session) return "login";
  if (session.accessExpiresAt && session.accessExpiresAt - now > STARTUP_SKEW_MS)
    return "app";
  return "refresh";
}

/** Turns gateway and network failures into short, safe sentences. Never includes raw bodies or tokens. */
export function friendlyAuthError(error: unknown): string {
  if (error instanceof GatewayError) {
    if (error.code === "NOT_WHITELISTED") return "This email is not approved yet.";
    if (error.code === "REGISTRATION_DISABLED")
      return "Sign-ins are paused by the administrator.";
    if (
      error.status === 429 ||
      error.code === "RATE_LIMITED" ||
      error.code === "QUOTA_EXCEEDED"
    )
      return "Too many attempts. Try again in a minute.";
    if (error.code === "OTP_INVALID" || error.status === 401)
      return "That code is invalid or has expired. Check it or request a new one.";
    if (error.code === "EMAIL_ERROR")
      return "We could not send the email. Try again shortly.";
    if (error.status === 400) return "Check the email address and try again.";
    if (
      error.status === 502 ||
      error.status === 503 ||
      error.status === 504 ||
      error.code === "GATEWAY_UNAVAILABLE"
    )
      return "The AiMagic service is waking up. Wait a few seconds and try again.";
    if (error.status && error.status >= 500)
      return "The sign-in service is having trouble. Try again shortly.";
    return "Sign-in failed. Try again.";
  }
  if (
    error instanceof Error &&
    !(error instanceof TypeError) &&
    error.name !== "AbortError"
  )
    return error.message;
  return "You appear to be offline. Check your connection and try again.";
}

export class GatewaySessionManager {
  readonly client: GatewayClient;
  private session: StoredGatewaySession | null = null;
  private timer?: ReturnType<typeof setTimeout>;
  private listeners = new Set<() => void>();

  constructor(
    private readonly options: {
      vault: SessionVault;
      defaultGatewayUrl: string;
      fetch: typeof fetch;
      version: string;
      now?: () => number;
    },
  ) {
    const current = () => this.session;
    const fallbackUrl = options.defaultGatewayUrl;
    this.client = new GatewayClient({
      get gatewayUrl() {
        return current()?.gatewayUrl ?? fallbackUrl;
      },
      get installationId() {
        return current()?.installationId ?? "";
      },
      accessToken: () => current()?.accessToken ?? "",
      refreshToken: () => current()?.refreshToken ?? "",
      fetch: options.fetch,
      onTokensRefreshed: (tokens) => this.applyRotation(tokens),
      onSessionInvalid: () => this.drop(),
    });
  }

  private now() {
    return this.options.now?.() ?? Date.now();
  }
  onChange(listener: () => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  private changed() {
    this.listeners.forEach((l) => l());
  }

  isSignedIn() {
    return !!this.session;
  }

  /** Message used by every AI entry point when no session exists. */
  assertSignedIn() {
    if (!this.session) throw new GatewayError("UNAUTHORIZED", SIGN_IN_REQUIRED_MESSAGE, { status: 401 });
  }

  async init() {
    try {
      this.session = (await this.options.vault.available())
        ? await this.options.vault.load()
        : null;
    } catch {
      this.session = null;
    }
    this.client.resetTokens();
    this.schedule();
    this.changed();
  }

  async status(): Promise<GatewaySessionStatus> {
    return this.snapshot(await this.options.vault.available().catch(() => false));
  }
  /** Synchronous variant for state snapshots; secure storage flag is filled by the caller. */
  snapshot(secureStorageAvailable = true): GatewaySessionStatus {
    const s = this.session;
    return {
      loggedIn: !!s,
      gatewayUrl: s?.gatewayUrl ?? this.options.defaultGatewayUrl,
      email: s?.email ?? null,
      role: s?.role ?? null,
      plan: s?.plan ?? null,
      installationId: s?.installationId ?? null,
      secureStorageAvailable,
    };
  }

  /**
   * Startup: load the encrypted session, then refresh it silently when it is expired or unknown.
   * Only a server 401/403 signs the user out (done by the client). Network errors keep the session.
   */
  async restore(): Promise<StartupDecision> {
    await this.init();
    const decision = decideStartup(this.session, this.now());
    if (decision === "refresh") {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const wait = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, STARTUP_REFRESH_WAIT_MS);
        timer.unref?.();
      });
      await Promise.race([this.refreshNow().catch(() => {}), wait]);
      clearTimeout(timer);
    }
    return decision;
  }

  async requestOtp(gatewayUrl: string, email: string) {
    const url = normalizeGatewayUrl(gatewayUrl);
    try {
      return await requestOtp(url, email, { fetch: this.options.fetch });
    } catch (error) {
      throw new Error(friendlyAuthError(error));
    }
  }

  async verifyOtp(
    gatewayUrl: string,
    email: string,
    otp: string,
    referralCode?: string,
  ) {
    const url = normalizeGatewayUrl(gatewayUrl);
    if (!(await this.options.vault.available()))
      throw new Error(
        "Operating system secure key storage is unavailable. Cannot save credentials without OS encryption.",
      );
    let created;
    try {
      created = await verifyOtpAndLogin(url, email, otp, {
        fetch: this.options.fetch,
        platform: detectGatewayPlatform(),
        version: this.options.version,
        referralCode: referralCode?.trim() || undefined,
      });
    } catch (error) {
      throw new Error(friendlyAuthError(error));
    }
    const next: StoredGatewaySession = {
      gatewayUrl: url,
      installationId: created.installation_id,
      accessToken: created.access_token,
      refreshToken: created.refresh_token,
      accessExpiresAt: created.access_expires_in
        ? this.now() + created.access_expires_in * 1000
        : undefined,
      email: created.user.email,
      role: created.user.role,
      plan: created.user.plan,
    };
    await this.options.vault.save(next);
    this.session = next;
    this.client.resetTokens();
    this.schedule();
    this.changed();
    return this.snapshot();
  }

  private async applyRotation(tokens: {
    accessToken: string;
    refreshToken: string;
    installationId: string;
    user?: { email: string; role?: string; plan?: string };
    accessExpiresIn?: number;
  }) {
    if (!this.session) return;
    this.session = {
      ...this.session,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      installationId: tokens.installationId || this.session.installationId,
      email: tokens.user?.email ?? this.session.email,
      role: tokens.user?.role ?? this.session.role,
      plan: tokens.user?.plan ?? this.session.plan,
      accessExpiresAt: tokens.accessExpiresIn
        ? this.now() + tokens.accessExpiresIn * 1000
        : this.session.accessExpiresAt,
    };
    await this.options.vault.save(this.session);
    this.schedule();
    this.changed();
  }

  /** Refresh just before the access token expires so no request has to hit a 401 first. */
  private schedule() {
    clearTimeout(this.timer);
    const s = this.session;
    if (!s?.accessExpiresAt) return;
    const delay = Math.max(
      REFRESH_MIN_MS,
      (s.accessExpiresAt - this.now()) * 0.8,
    );
    this.timer = setTimeout(() => void this.refreshNow().catch(() => {}), delay);
    this.timer.unref?.();
  }

  async refreshNow() {
    if (!this.session) return;
    await this.client.refreshAccessToken();
  }

  /** Local sign-out without a server call (revoked or expired session). */
  private async drop() {
    clearTimeout(this.timer);
    this.session = null;
    this.client.resetTokens();
    await this.options.vault.clear().catch(() => {});
    this.changed();
  }

  /** Revokes the session on the server, then always clears local credentials. */
  async logout() {
    const s = this.session;
    let revokeError: unknown;
    if (s) {
      try {
        await logoutSession(s.gatewayUrl, s.refreshToken, s.installationId, {
          fetch: this.options.fetch,
        });
      } catch (error) {
        revokeError = error;
      }
    }
    await this.drop();
    if (revokeError)
      console.warn("Gateway logout could not reach the server; local session cleared.");
    return this.snapshot();
  }

  async usageSummary(params?: { from?: string; to?: string }): Promise<GatewayUsageSummary> {
    this.assertSignedIn();
    return this.client.getUsageSummary(params);
  }
  async usageEvents(params?: {
    limit?: number;
    cursor?: string;
  }): Promise<GatewayUsageEventsResponse> {
    this.assertSignedIn();
    return this.client.getUsageEvents(params);
  }
}
