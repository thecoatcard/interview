// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { RichText } from "../src/renderer/components";
import { parseChartSpec, renderChartHtml } from "../src/shared/chat-rich";
import { GeminiTextService } from "../src/services/gemini/rest";
import { GatewayError, type GatewayClient } from "../src/services/gateway/gateway-client";

afterEach(cleanup);

it("rejects bad chart specs and escapes chart text", () => {
  expect(parseChartSpec("nope")).toBeNull();
  expect(parseChartSpec('{"type":"bar","series":[{"data":["x"]}]}')).toBeNull();
  const html = renderChartHtml(
    parseChartSpec(
      JSON.stringify({ type: "bar", title: "<img src=x>", labels: ["a"], series: [{ name: "s", data: [1] }] }),
    ),
  );
  expect(html).toContain("<svg");
  expect(html).not.toContain("<img");
});

it("draws a chart block, shows a placeholder while streaming, and renders GFM tables", () => {
  const chart = '```chart\n{"type":"pie","labels":["a","b"],"series":[{"data":[1,2]}]}\n```';
  const done = render(<RichText text={chart} />);
  expect(done.container.querySelector("figure.rich-chart")).toBeTruthy();
  cleanup();
  const live = render(<RichText text={chart} streaming />);
  expect(live.container.querySelector(".rich-pending")).toBeTruthy();
  expect(live.container.querySelector("figure")).toBeNull();
  cleanup();
  const table = render(<RichText text={"| a | b |\n|---|---|\n| 1 | 2 |"} />);
  expect(table.container.querySelector(".md-table table")).toBeTruthy();
});

it("resends the chat once when the first outcome is unknown and nothing streamed", async () => {
  const stream = vi
    .fn()
    .mockRejectedValueOnce(new GatewayError("OUTCOME_UNKNOWN", "unknown"))
    .mockResolvedValueOnce({ request_id: "r", model_used: "m", text: "hello", usage: null });
  const service = new GeminiTextService(() => "", fetch, () => {}, { stream } as unknown as GatewayClient);
  const text = await service.chat("m", [{ role: "user", text: "hi" }], "sys", new AbortController().signal, () => {});
  expect(text).toBe("hello");
  expect(stream).toHaveBeenCalledTimes(2);
});

it("does not resend a second time", async () => {
  const stream = vi.fn().mockRejectedValue(new GatewayError("OUTCOME_UNKNOWN", "unknown"));
  const service = new GeminiTextService(() => "", fetch, () => {}, { stream } as unknown as GatewayClient);
  await expect(
    service.chat("m", [{ role: "user", text: "hi" }], "sys", new AbortController().signal, () => {}),
  ).rejects.toBeTruthy();
  expect(stream).toHaveBeenCalledTimes(2);
});
