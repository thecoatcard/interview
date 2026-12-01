import { describe, expect, it, vi } from "vitest";
import {
  GatewaySessionManager,
  decideStartup,
  friendlyAuthError,
  type SessionVault,
  type StoredGatewaySession,
} from "../src/main/gateway-session";
import { GatewayError } from "../src/services/gateway/gateway-client";
import { otpDigits } from "../src/renderer/LoginScreen";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

const NOW = 1_800_000_000_000;
const stored: StoredGatewaySession = {
  gatewayUrl: "https://api.example.com",
  installationId: "inst-12345678",
  accessToken: "old-access",
  refreshToken: "old-refresh-token-0123456789abcdef0123456789",
  email: "a@example.com",
};

function makeVault(initial: StoredGatewaySession | null) {
  let value = initial;
  const vault: SessionVault & { value: () => StoredGatewaySession | null } = {
    available: async () => true,
    load: async () => value,
    save: vi.fn(async (s) => {
      value = s;
    }),
    clear: vi.fn(async () => {
      value = null;
    }),
    value: () => value,
  };
  return vault;
}

const makeManager = (fetchImpl: unknown, vault: SessionVault) =>
  new GatewaySessionManager({
    vault,
    defaultGatewayUrl: "https://aimagicbackend.onrender.com",
    fetch: fetchImpl as typeof fetch,
    version: "1.0.0",
    now: () => NOW,
  });

describe("startup decision", () => {
  it("valid session goes straight into the app", () => {
    expect(decideStartup({ accessExpiresAt: NOW + 600_000 }, NOW)).toBe("app");
  });
  it("expired or unknown expiry refreshes first", () => {
    expect(decideStartup({ accessExpiresAt: NOW - 1 }, NOW)).toBe("refresh");
    expect(decideStartup({ accessExpiresAt: NOW + 10_000 }, NOW)).toBe("refresh");
    expect(decideStartup({}, NOW)).toBe("refresh");
  });
  it("no session shows the login screen only", () => {
    expect(decideStartup(null, NOW)).toBe("login");
  });
});

describe("startup restore", () => {
  it("valid session: no network call, signed in", async () => {
    const fetchMock = vi.fn();
    const vault = makeVault({ ...stored, accessExpiresAt: NOW + 600_000 });
    const manager = makeManager(fetchMock, vault);
    expect(await manager.restore()).toBe("app");
    expect(manager.isSignedIn()).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    manager.assertSignedIn();
  });

  it("expired session: refreshes silently and keeps the rotated tokens", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url.endsWith("/auth/v2/installations/refresh")).toBe(true);
      return json({
        access_token: "new-access",
        refresh_token: "new-refresh-token-0123456789abcdef0123456789",
        access_expires_in: 900,
        installation_id: stored.installationId,
      });
    });
    const vault = makeVault({ ...stored, accessExpiresAt: NOW - 5_000 });
    const manager = makeManager(fetchMock, vault);
    expect(await manager.restore()).toBe("refresh");
    expect(manager.isSignedIn()).toBe(true);
    expect(vault.value()?.accessToken).toBe("new-access");
  });

  it("no session: login only, no network call, AI is blocked", async () => {
    const fetchMock = vi.fn();
    const manager = makeManager(fetchMock, makeVault(null));
    expect(await manager.restore()).toBe("login");
    expect(manager.isSignedIn()).toBe(false);
    expect(manager.snapshot().loggedIn).toBe(false);
    expect(manager.snapshot().gatewayUrl).toBe("https://aimagicbackend.onrender.com");
    expect(() => manager.assertSignedIn()).toThrow(/Sign in/);
    await expect(
      manager.client.generate({ operation: "interview_chat", input: {} } as never),
    ).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("network error during silent refresh keeps the session", async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    const vault = makeVault({ ...stored, accessExpiresAt: NOW - 5_000 });
    const manager = makeManager(fetchMock, vault);
    await manager.restore();
    expect(manager.isSignedIn()).toBe(true);
    expect(vault.clear).not.toHaveBeenCalled();
    expect(vault.value()).not.toBeNull();
  });

  it("a server 5xx during silent refresh keeps the session", async () => {
    const fetchMock = vi.fn(async () => json({ error: "down" }, 503));
    const vault = makeVault({ ...stored, accessExpiresAt: NOW - 5_000 });
    const manager = makeManager(fetchMock, vault);
    await manager.restore();
    expect(manager.isSignedIn()).toBe(true);
    expect(vault.clear).not.toHaveBeenCalled();
  });

  it("a revoked refresh token (401) signs out and clears the vault", async () => {
    const fetchMock = vi.fn(async () =>
      json({ error: "Invalid refresh token", code: "UNAUTHORIZED" }, 401),
    );
    const vault = makeVault({ ...stored, accessExpiresAt: NOW - 5_000 });
    const manager = makeManager(fetchMock, vault);
    await manager.restore();
    expect(manager.isSignedIn()).toBe(false);
    expect(vault.value()).toBeNull();
  });
});

describe("login errors and referral", () => {
  it("sends referralCode on verify and omits it when empty", async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/auth/verify")) {
        bodies.push(JSON.parse(String(init?.body)));
        return json({ token: "legacy-token", user: { email: "a@example.com" } });
      }
      return json({
        installation_id: "inst-12345678",
        access_token: "access-1",
        access_expires_in: 900,
        refresh_token: "refresh-1-0123456789abcdef0123456789",
        user: { email: "a@example.com" },
      });
    });
    const manager = makeManager(fetchMock, makeVault(null));
    await manager.verifyOtp("https://api.example.com", "a@example.com", "123456", " FRIEND1 ");
    await manager.verifyOtp("https://api.example.com", "a@example.com", "123456", "  ");
    expect(bodies[0].referralCode).toBe("FRIEND1");
    expect("referralCode" in bodies[1]).toBe(false);
  });

  it("maps backend codes to friendly messages without raw JSON or tokens", async () => {
    const cases: [number, Record<string, unknown>, RegExp][] = [
      [403, { code: "NOT_WHITELISTED", error: "raw" }, /not approved yet/],
      [503, { code: "REGISTRATION_DISABLED", error: "raw" }, /paused by the administrator/],
      [429, { code: "RATE_LIMITED", error: "raw" }, /Too many attempts\. Try again in a minute\./],
      [401, { code: "OTP_INVALID", error: "raw" }, /invalid or has expired/],
    ];
    for (const [status, body, expected] of cases) {
      const manager = makeManager(vi.fn(async () => json(body, status)), makeVault(null));
      const error = await manager
        .verifyOtp("https://api.example.com", "a@example.com", "000000")
        .catch((e: Error) => e);
      expect((error as Error).message).toMatch(expected);
      expect((error as Error).message).not.toMatch(/raw|\{|token/i);
    }
    const manager = makeManager(vi.fn(async () => json({ code: "NOT_WHITELISTED" }, 403)), makeVault(null));
    await expect(manager.requestOtp("https://api.example.com", "a@example.com")).rejects.toThrow(
      /not approved yet/,
    );
  });

  it("reports offline for network failures", () => {
    expect(friendlyAuthError(new TypeError("fetch failed"))).toMatch(/offline/i);
    expect(friendlyAuthError(new GatewayError("GATEWAY_ERROR", "x", { status: 500 }))).toMatch(
      /having trouble/,
    );
  });

  it("keeps only six digits from typed or pasted codes", () => {
    expect(otpDigits("12 34-56")).toBe("123456");
    expect(otpDigits("1234567890")).toBe("123456");
    expect(otpDigits("abc")).toBe("");
  });
});
