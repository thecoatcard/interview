import { describe, expect, it, vi } from "vitest";
import {
  GatewaySessionManager,
  normalizeGatewayUrl,
  type SessionVault,
  type StoredGatewaySession,
} from "../src/main/gateway-session";
import { Controller } from "../src/main/controller";
import type { LocalStore } from "../src/main/storage";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

const stored: StoredGatewaySession = {
  gatewayUrl: "https://api.example.com",
  installationId: "inst-12345678",
  accessToken: "old-access",
  refreshToken: "old-refresh-token-0123456789abcdef0123456789",
  email: "a@example.com",
};

function makeVault(initial: StoredGatewaySession | null = null) {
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

function makeManager(
  fetchImpl: typeof fetch,
  vault = makeVault(),
  now?: () => number,
) {
  return new GatewaySessionManager({
    vault,
    defaultGatewayUrl: "https://api.example.com",
    fetch: fetchImpl,
    version: "1.0.0",
    now,
  });
}

describe("gateway sign-in gate", () => {
  it("blocks AI and usage calls before any network request when signed out", async () => {
    const fetchMock = vi.fn();
    const manager = makeManager(fetchMock as unknown as typeof fetch);
    await manager.init();
    expect(manager.isSignedIn()).toBe(false);
    await expect(
      manager.client.generate({
        operation: "interview_chat",
        input: { text: "hi" },
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(() => manager.assertSignedIn()).toThrow(/Sign in/);
    await expect(manager.usageSummary()).rejects.toThrow(/Sign in/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects non-https gateway URLs except localhost", () => {
    expect(normalizeGatewayUrl("https://api.example.com/x")).toBe(
      "https://api.example.com",
    );
    expect(normalizeGatewayUrl("http://localhost:3000")).toBe(
      "http://localhost:3000",
    );
    expect(() => normalizeGatewayUrl("http://evil.example.com")).toThrow();
  });

  it("controller refuses AI commands and start while signed out, allows them after sign-in", async () => {
    let signedIn = false;
    const c = new Controller(
      { get: () => undefined, set: vi.fn() } as unknown as LocalStore,
      () => "",
      "none",
      vi.fn(),
    );
    c.attachSession({
      isSignedIn: () => signedIn,
      snapshot: () => ({
        loggedIn: signedIn,
        gatewayUrl: "https://api.example.com",
        email: null,
        role: null,
        plan: null,
        installationId: null,
        secureStorageAvailable: true,
      }),
    });
    expect(c.state.hasKey).toBe(false);
    await expect(c.start()).rejects.toThrow(/Sign in/);
    await expect(
      c.command({ type: "chat", value: { message: "hello" } }),
    ).rejects.toThrow(/Sign in/);
    signedIn = true;
    c.syncSession();
    expect(c.state.hasKey).toBe(true);
    expect(c.state.gatewaySession?.loggedIn).toBe(true);
  });
});

describe("gateway session lifecycle", () => {
  it("sends restored credentials only to the selected gateway for status and streamed chat", async () => {
    const gatewayUrl = "http://127.0.0.1:3456";
    const calls: string[] = [];
    const manager = makeManager(async (url, init) => {
      calls.push(String(url));
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer old-access");
      if (String(url).endsWith("/status")) return json({ status: "available" });
      expect(JSON.parse(String(init?.body))).toMatchObject({ operation: "interview_chat", input: { text: "Hi" } });
      return new Response('event: delta\ndata: {"text":"hello"}\n\nevent: completed\ndata: {}\n\n', {
        headers: { "Content-Type": "text/event-stream" },
      });
    }, makeVault({ ...stored, gatewayUrl }));
    await manager.init();
    await manager.client.status();
    const result = await manager.client.stream({ operation: "interview_chat", input: { text: "Hi" } });
    expect(result.text).toBe("hello");
    expect(calls).toEqual([gatewayUrl + "/v1/ai/status", gatewayUrl + "/v1/ai/stream"]);
  });

  it("reuses one rotation when an older status request returns a late 401", async () => {
    const pending = Promise.withResolvers<Response>();
    const started = Promise.withResolvers<void>();
    let rotations = 0;
    const manager = makeManager(async (url, init) => {
      if (String(url).endsWith("/refresh")) {
        rotations++;
        return json({ access_token: "rotated", refresh_token: "next" });
      }
      if (new Headers(init?.headers).get("Authorization") === "Bearer old-access") {
        started.resolve();
        return pending.promise;
      }
      return json({ status: "available" });
    }, makeVault(stored));
    await manager.init();
    const status = manager.client.status();
    await started.promise;
    await manager.refreshNow();
    pending.resolve(json({ error: "expired" }, 401));
    expect(await status).toMatchObject({ status: "available" });
    expect(rotations).toBe(1);
  });

  it("discards an in-flight rotation completed after logout", async () => {
    const pending = Promise.withResolvers<Response>();
    const started = Promise.withResolvers<void>();
    const manager = makeManager(async (url) => {
      if (String(url).endsWith("/logout")) return json({ logged_out: true });
      started.resolve();
      return pending.promise;
    }, makeVault(stored));
    await manager.init();
    const rotation = manager.refreshNow();
    await started.promise;
    await manager.logout();
    pending.resolve(json({ access_token: "stale", refresh_token: "stale" }));
    await expect(rotation).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(manager.client.resolveAccessToken()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("logs in with OTP, stores the session only through the vault, and never returns tokens", async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method} ${new URL(url).pathname}`);
      if (url.endsWith("/auth/verify")) {
        expect(JSON.parse(String(init?.body)).client).toBe("interview");
        return json({ token: "legacy-token", user: { email: "a@example.com" } });
      }
      if (url.endsWith("/auth/v2/installations/session")) {
        expect(
          (init?.headers as Record<string, string>).Authorization,
        ).toBe("Bearer legacy-token");
        expect(JSON.parse(String(init?.body)).product).toBe("interview");
        return json({
          installation_id: "inst-12345678",
          product: "interview",
          access_token: "access-1",
          access_expires_in: 900,
          refresh_token: "refresh-1",
          user: { email: "a@example.com", role: "user", plan: "free" },
        });
      }
      throw new Error("unexpected " + url);
    });
    const vault = makeVault();
    const manager = makeManager(fetchMock as unknown as typeof fetch, vault);
    const status = await manager.verifyOtp(
      "https://api.example.com",
      "a@example.com",
      "123456",
    );
    expect(calls).toEqual([
      "POST /auth/verify",
      "POST /auth/v2/installations/session",
    ]);
    expect(status.loggedIn).toBe(true);
    expect(JSON.stringify(status)).not.toMatch(/access-1|refresh-1/);
    expect(vault.value()?.refreshToken).toBe("refresh-1");
    manager.assertSignedIn();
  });

  it("refuses to sign in when OS secure storage is unavailable", async () => {
    const fetchMock = vi.fn();
    const vault = { ...makeVault(), available: async () => false };
    const manager = makeManager(fetchMock as unknown as typeof fetch, vault);
    await expect(
      manager.verifyOtp("https://api.example.com", "a@example.com", "1"),
    ).rejects.toThrow(/secure key storage/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refreshes on 401, retries once with the rotated token, and persists the rotation", async () => {
    const seen: string[] = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/auth/v2/installations/refresh")) {
        expect(JSON.parse(String(init?.body)).refresh_token).toBe(
          stored.refreshToken,
        );
        return json({
          installation_id: stored.installationId,
          access_token: "new-access",
          access_expires_in: 900,
          refresh_token: "new-refresh",
        });
      }
      const auth = (init?.headers as Record<string, string>).Authorization;
      seen.push(auth);
      return auth === "Bearer old-access"
        ? json({ error: "expired" }, 401)
        : json({
            from: "a",
            to: "b",
            observed: { event_count: 2, counters: { total_tokens: 10 } },
            estimated: { event_count: 0, counters: {} },
            missing: { event_count: 0 },
          });
    });
    const vault = makeVault(stored);
    const manager = makeManager(fetchMock as unknown as typeof fetch, vault);
    await manager.init();
    const usage = await manager.usageSummary();
    expect(usage.observed.event_count).toBe(2);
    expect(seen).toEqual(["Bearer old-access", "Bearer new-access"]);
    expect(vault.value()?.accessToken).toBe("new-access");
    expect(vault.value()?.refreshToken).toBe("new-refresh");
  });

  it("refreshes proactively before the access token expires", async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi.fn(async () =>
        json({
          installation_id: stored.installationId,
          access_token: "fresh",
          access_expires_in: 900,
          refresh_token: "fresh-refresh",
        }),
      );
      const vault = makeVault({
        ...stored,
        accessExpiresAt: Date.now() + 100_000,
      });
      const manager = makeManager(fetchMock as unknown as typeof fetch, vault);
      await manager.init();
      await vi.advanceTimersByTimeAsync(81_000);
      expect(fetchMock).toHaveBeenCalledOnce();
      expect(vault.value()?.accessToken).toBe("fresh");
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops the session when refresh is rejected", async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url.endsWith("/refresh")
        ? json({ error: "revoked" }, 401)
        : json({ error: "expired" }, 401),
    );
    const vault = makeVault(stored);
    const manager = makeManager(fetchMock as unknown as typeof fetch, vault);
    await manager.init();
    const changed = vi.fn();
    manager.onChange(changed);
    await expect(manager.usageSummary()).rejects.toBeTruthy();
    expect(manager.isSignedIn()).toBe(false);
    expect(vault.value()).toBeNull();
    expect(changed).toHaveBeenCalled();
  });

  it("logout revokes server side and clears local credentials even if the server fails", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url.endsWith("/auth/v2/installations/logout")).toBe(true);
      expect(JSON.parse(String(init?.body))).toEqual({
        refresh_token: stored.refreshToken,
        installation_id: stored.installationId,
      });
      return json({ error: "boom" }, 500);
    });
    const vault = makeVault(stored);
    const manager = makeManager(fetchMock as unknown as typeof fetch, vault);
    await manager.init();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const status = await manager.logout();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(status.loggedIn).toBe(false);
    expect(vault.value()).toBeNull();
    await expect(manager.usageSummary()).rejects.toThrow(/Sign in/);
  });
});
