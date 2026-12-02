import { test, expect, _electron as electron } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

// A tiny fake AiMagicBackend: only the three auth calls the login flow makes.
function startGateway(): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const send = (status: number, value: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(value));
      };
      if (req.url === "/auth/login") return send(200, { message: "sent" });
      if (req.url === "/auth/verify")
        return JSON.parse(body || "{}").otp === "123456"
          ? send(200, { token: "legacy", user: { email: "e2e@example.com" } })
          : send(401, { code: "OTP_INVALID", error: "bad" });
      if (req.url === "/auth/v2/installations/session")
        return send(200, {
          installation_id: "inst-e2e-0001",
          product: "interview",
          access_token: "access-e2e",
          access_expires_in: 900,
          refresh_token: "refresh-e2e-0123456789abcdef0123456789",
          user: { email: "e2e@example.com", role: "user", plan: "free" },
        });
      send(404, { error: "not found" });
    });
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () =>
      resolve({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }),
    ),
  );
}

test("signed out shows only the login screen, sign-in opens the app, and the session is restored on relaunch", async () => {
  const { server, url } = await startGateway();
  const env = {
    ...process.env,
    GEMINI_API_KEYS: "",
    AIMAGIC_GATEWAY_URL: url,
    COPILOT_TEST_USER_DATA: mkdtempSync(join(tmpdir(), "copilot-login-e2e-")),
  };
  let app = await electron.launch({ args: ["."], env });
  try {
    let page = await app.firstWindow();
    await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Overview", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Settings" })).toHaveCount(0);

    await page.getByLabel("Email address").fill("e2e@example.com");
    await page.getByRole("button", { name: "Continue with email" }).click();
    const code = page.getByLabel("6-digit code");
    await expect(code).toBeFocused();
    await code.fill("000000");
    await expect(page.getByRole("alert")).toContainText("invalid or has expired");
    await expect(page.getByRole("alert")).not.toContainText("OTP_INVALID");
    await code.fill("123456");
    await expect(page.getByRole("heading", { name: "Overview", exact: true })).toBeVisible();

    await app.close();
    app = await electron.launch({ args: ["."], env });
    page = await app.firstWindow();
    await expect(page.getByRole("heading", { name: "Overview", exact: true })).toBeVisible();
    await expect(page.getByLabel("Email address")).toHaveCount(0);
  } finally {
    await app.close().catch(() => {});
    server.close();
    rmSync(env.COPILOT_TEST_USER_DATA, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
