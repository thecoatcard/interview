// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { accountUsageSchemas } from "../src/shared/contracts";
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


it.each([true, false])("distinguishes request totals from attempt evidence (new API: %s)", async (newApi) => {
  renderUsage("user", {
    usageSummary: async () => ({ ok: true, value: {
      from: "2026-12-01T00:00:00Z", to: "2026-12-16T00:00:00Z",
      observed: { event_count: 2, counters: {} },
      estimated: { event_count: 1, counters: {} },
      missing: { event_count: 1 },
      ...(newApi ? {
        request_count: 1, attempt_count: 4,
        request_outcomes: { succeeded: 1, failed: 0, cancelled: 0, unresolved: 0 },
      } : {}),
    } }),
  });
  expect((await screen.findByText("Attempts with observed usage")).nextElementSibling?.textContent).toBe("2");
  if (newApi) {
    expect(screen.getByText("Requests").nextElementSibling?.textContent).toBe("1");
    expect(screen.getByText("Provider attempts").nextElementSibling?.textContent).toBe("4");
    expect(screen.getByText("1 succeeded, 0 failed, 0 cancelled, 0 unresolved")).toBeTruthy();
  } else {
    expect(screen.queryByText("Requests")).toBeNull();
    expect(screen.queryByText("Provider attempts")).toBeNull();
  }
});

it("follows the server cursor and preserves the first page", async () => {
  const cursor = "opaque/page+2";
  const event = (event_id: string) => ({
    event_id, occurred_at: "2026-12-01T00:00:00Z", operation: event_id, status: "SUCCEEDED",
  });
  const usageEvents = vi.fn(async () => ({ ok: true, value: { events: [event("Newest")], next_cursor: cursor as string | null } }))
    .mockResolvedValueOnce({ ok: true, value: { events: [event("Newest")], next_cursor: cursor } })
    .mockResolvedValueOnce({ ok: true, value: { events: [event("Older")], next_cursor: null } });
  renderUsage("user", { usageEvents });
  fireEvent.click(await screen.findByRole("button", { name: "Load more requests" }));
  expect(await screen.findByText("Older")).toBeTruthy();
  expect(screen.getByText("Newest")).toBeTruthy();
  expect(usageEvents).toHaveBeenNthCalledWith(2, { limit: 20, cursor });
  expect(screen.queryByRole("button", { name: "Load more requests" })).toBeNull();
});
it.each([true, false])("does not show 30-day outcomes in the 24-hour view (additive fields: %s)", async (hasToday) => {
  const breakdown = accountUsageSchemas.breakdown.parse({
    days: 30, total_requests_today: 3, total_requests_window: 50, services: [{
      service: "interview", label: "Interview", requests_today: 3, requests_window: 50,
      requests_last_hour: 2, observed_tokens: 40, estimated_tokens: 5, succeeded: 45, failed: 5,
      ...(hasToday ? { today_succeeded: 2, today_failed: 1 } : {}),
    }],
  });
  renderUsage("user", { accountUsage: async () => ({ ok: true, value: { breakdown } }) });
  await screen.findByText("Interview", { exact: true });
  expect(screen.getByText(hasToday ? /2 succeeded.*1 failed/ : "Last 24 hours: outcomes unavailable")).toBeTruthy();
  expect(screen.queryByText(/45 succeeded/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Last 30 days" }));
  expect(screen.getByText(/45 succeeded.*5 failed/)).toBeTruthy();
});