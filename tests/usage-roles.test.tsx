// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { UsagePanel } from "../src/renderer/GatewayPanel";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderUsage(role: string, gateway: Record<string, unknown>) {
  vi.stubGlobal("copilot", { gateway: {
    usageSummary: async () => ({ ok: false }),
    usageEvents: async () => ({ ok: true, value: { events: [] } }),
    ...gateway,
  } });
  render(<UsagePanel session={{ loggedIn: true, role, plan: "free", email: "test@example.com",
    gatewayUrl: "", installationId: "test", secureStorageAvailable: true }} />);
}

it.each(["owner", "admin"])("keeps %s policy and request history visible with an older bridge", async (role) => {
  renderUsage(role, {});
  expect(await screen.findByText("No requests yet.")).toBeTruthy();
  expect(screen.getByText("Unlimited")).toBeTruthy();
  expect(screen.getByText("Exempt")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toContain("Restart the desktop app");
});

it("shows a user's exhausted quota even when request history fails", async () => {
  renderUsage("user", {
    accountUsage: async () => ({ ok: true, value: {
      quota: { limit: 5, remaining: 0, used_today: 5, reset_in_seconds: 3600 },
      account: { limits: { max_requests_per_min: 12 } }, activity: null, breakdown: null,
    } }),
    usageEvents: async () => { throw new Error("IPC unavailable"); },
  });
  expect(await screen.findByText("5 used of 5")).toBeTruthy();
  expect(screen.getByText("12 / min")).toBeTruthy();
  expect(screen.getByText("Request history unavailable.")).toBeTruthy();
  expect(screen.queryByText("No requests yet.")).toBeNull();
  expect(screen.queryByText("Unlimited")).toBeNull();
});
