import {
  _electron as electron,
  expect,
  type ElectronApplication,
} from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

const TEST_EMAIL = "e2e@example.com";
const TEST_OTP = "123456";

async function startGateway(): Promise<{ server: Server; url: string }> {
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      const send = (status: number, value: unknown) => {
        response.writeHead(status, { "Content-Type": "application/json" });
        response.end(JSON.stringify(value));
      };
      if (request.url === "/health") return send(200, { status: "ok" });
      if (request.url === "/auth/login") return send(200, { message: "sent" });
      if (request.url === "/auth/verify") {
        return JSON.parse(body || "{}").otp === TEST_OTP
          ? send(200, { token: "legacy", user: { email: TEST_EMAIL } })
          : send(401, { code: "OTP_INVALID", error: "invalid code" });
      }
      if (request.url === "/auth/v2/installations/session") {
        if (
          request.headers.authorization !== "Bearer legacy" ||
          JSON.parse(body).product !== "interview"
        )
          return send(401, { error: "Invalid login" });
        return send(200, {
          installation_id: "interview-e2e-installation",
          product: "interview",
          access_token: "e2e-access-token",
          access_expires_in: 3600,
          refresh_token: "e2e-refresh-token-0123456789abcdef",
          user: { email: TEST_EMAIL, role: "user", plan: "free" },
        });
      }
      if (request.url === "/auth/v2/installations/refresh") {
        return send(200, {
          installation_id: "interview-e2e-installation",
          access_token: "e2e-access-token-refreshed",
          access_expires_in: 3600,
          refresh_token: "e2e-refresh-token-fedcba9876543210",
          user: { email: TEST_EMAIL, role: "user", plan: "free" },
        });
      }
      if (request.url === "/auth/v2/installations/logout") return send(204, {});
      if (request.url?.startsWith("/v1/")) {
        if (
          ![
            "Bearer e2e-access-token",
            "Bearer e2e-access-token-refreshed",
          ].includes(request.headers.authorization ?? "")
        ) {
          return send(401, { code: "UNAUTHORIZED", error: "Sign-in required" });
        }
        const path = request.url.split("?")[0];
        if (request.method === "GET") {
          if (path === "/v1/users/me") return send(200, {
            created_at: "2026-11-01", status: "active",
            limits: { max_requests_per_min: 12 }, usage: { total_requests: 42 },
          });
          if (path === "/v1/quota") return send(200, {
            used_today: 3, limit: 10, remaining: 7, reset_in_seconds: 1800,
          });
          if (path === "/v1/usage") return send(200, { overall: { avg_latency_ms: 800 } });
          if (path === "/v1/usage/services") return send(200, {
            days: 30, total_requests_today: 3, total_requests_window: 42,
            services: [{
              service: "interview", label: "Interview Copilot", requests_today: 3, requests_window: 42,
              requests_last_hour: 2, observed_tokens: 550, estimated_tokens: 8,
              succeeded: 40, failed: 2, last_used: "2026-12-01T12:00:00Z",
              hourly_limit: { min_requests: 15 },
            }],
          });
          if (path === "/v1/ai/status")
            return send(200, {
              status: "available",
              product: "interview",
              policy_version: "1",
              capabilities: { http: true, live: true },
            });
          if (path === "/v1/ai/models")
            return send(200, {
              product: "interview",
              policy_version: "1",
              operations: [
                {
                  operation: "interview_chat",
                  kind: "stream",
                  models: ["text_fast"],
                  tools: [],
                  enabled: true,
                  limits: {},
                },
              ],
            });
          if (path === "/v1/ai/usage") {
            const query = new URL(request.url!, "http://localhost").searchParams;
            const from = query.get("from") ?? "";
            const to = query.get("to") ?? "";
            const duration = Date.parse(to) - Date.parse(from);
            if (!(from.endsWith("Z") && to.endsWith("Z") && duration > 0 && duration <= 31 * 86400000))
              return send(400, { code: "INVALID_REQUEST", error: "Invalid usage window" });
            return send(200, {
              from,
              to,
              observed: { event_count: 0, counters: {} },
              estimated: { event_count: 0, counters: {} },
              missing: { event_count: 1 },
            });
          }
          if (path === "/v1/ai/usage/events")
            return send(200, {
              events: [
                {
                  event_id: "fixture-event",
                  request_id: "fixture-request",
                  operation: "interview_chat",
                  status: "SUCCEEDED",
                  occurred_at: "2026-12-01T00:00:00Z",
                  latency_ms: 100,
                  retries: 0,
                  usage: null,
                },
              ],
              next_cursor: null,
            });
        }
        if (
          path === "/v1/ai/stream" &&
          request.method === "POST" &&
          JSON.parse(body).input?.systemInstruction === "Connectivity test."
        ) {
          response.writeHead(200, { "Content-Type": "text/event-stream" });
          return response.end(
            'event: completed\ndata: {"text":"OK","model_used":"text_fast"}\n\n',
          );
        }
        if (
          ["/v1/ai/generate", "/v1/ai/stream"].includes(request.url) &&
          request.method === "POST"
        )
          return send(429, {
            code: "RATE_LIMITED",
            error: "Fixture rate limit reached.",
          });
      }
      return send(404, { code: "NOT_FOUND", error: "fixture route not found" });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    server,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
  };
}

/** Launches Electron and authenticates through the same OTP UI and APIs as production. */
export async function launchAuthenticated(
  options: NonNullable<Parameters<typeof electron.launch>[0]> = {},
): Promise<ElectronApplication> {
  const gateway = await startGateway();
  let launched: ElectronApplication | undefined;
  try {
    const application = (launched = await electron.launch({
      ...options,
      env: { ...options.env, AIMAGIC_GATEWAY_URL: gateway.url },
    }));
    const originalClose = application.close.bind(application);
    application.close = async () => {
      try {
        await originalClose();
      } finally {
        gateway.server.close();
      }
    };
    const page = await application.firstWindow();
    const email = page.getByLabel("Email address");
    const overview = page.getByRole("heading", {
      name: "Overview",
      exact: true,
    });
    await Promise.race([
      email.waitFor({ state: "visible" }),
      overview.waitFor({ state: "visible" }),
    ]);
    if (await email.isVisible()) {
      await email.fill(TEST_EMAIL);
      await page.getByRole("button", { name: "Continue with email" }).click();
      await page.getByLabel("6-digit code").fill(TEST_OTP);
      await expect(overview).toBeVisible();
    }
    return application;
  } catch (error) {
    await launched?.close().catch(() => {});
    gateway.server.close();
    throw error;
  }
}

/** Real-service tests use an explicitly configured test gateway and its OTP sign-in. */
export async function launchRealGateway(
  options: NonNullable<Parameters<typeof electron.launch>[0]>,
) {
  const url = options.env?.AIMAGIC_GATEWAY_URL;
  const mailbox = options.env?.COPILOT_E2E_LOCAL_MAILBOX;
  const email = mailbox
    ? `interview-${randomUUID()}@audit.example.test`
    : options.env?.COPILOT_E2E_EMAIL;
  if (!url || !email)
    throw new Error(
      "Set AIMAGIC_GATEWAY_URL and provide a staging email or a local test mailbox.",
    );
  if (mailbox && new URL(url).hostname !== "127.0.0.1")
    throw new Error("Local test mailboxes require a loopback gateway.");
  const env = { ...options.env };
  for (const name of [
    "COPILOT_E2E_LOCAL_MAILBOX",
    "COPILOT_E2E_OTP",
    "GEMINI_API_KEYS",
    "GEMINI_API_KEY",
  ])
    delete env[name];
  const application = await electron.launch({ ...options, env });
  try {
    const page = await application.firstWindow();
    const field = page.getByLabel("Email address");
    const overview = page.getByRole("heading", {
      name: "Overview",
      exact: true,
    });
    await Promise.race([field.waitFor(), overview.waitFor()]);
    if (await field.isVisible()) {
      await field.fill(email);
      await page.getByRole("button", { name: "Continue with email" }).click();
      // A staging OTP may be supplied, or entered directly into the Electron window.
      const code = page.getByLabel("6-digit code");
      await code.waitFor();
      if (mailbox) {
        const file = join(mailbox, email + ".otp");
        const otp = (await readFile(file, "utf8")).trim();
        if (!/^\d{6}$/.test(otp))
          throw new Error("Invalid local test mailbox response.");
        await code.fill(otp);
        await unlink(file);
      } else if (options.env?.COPILOT_E2E_OTP) {
        await code.fill(options.env.COPILOT_E2E_OTP);
      }
      await expect(overview).toBeVisible({ timeout: 60000 });
    }
    return application;
  } catch (error) {
    await application.close().catch(() => {});
    throw error;
  }
}
