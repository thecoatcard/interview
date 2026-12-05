import { expect, test } from "@playwright/test";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launchAuthenticated } from "./gateway-fixture";

// Manual visual audit: COPILOT_SHOTS=<dir> npx playwright test tests/e2e/shots.spec.ts
const out = process.env.COPILOT_SHOTS;
const themes = (process.env.COPILOT_THEMES ?? "default,coatcard-light").split(",");
const pages = ["Overview", "Interview", "Manual chat", "Profile", "Agent tools", "History", "Usage", "Settings"];

test("capture screens per theme", async () => {
  test.skip(!out, "Opt-in visual audit");
  test.setTimeout(300000);
  mkdirSync(out!, { recursive: true });
  const app = await launchAuthenticated({
    args: ["."],
    env: { ...process.env, GEMINI_API_KEYS: "", COPILOT_TEST_USER_DATA: mkdtempSync(join(tmpdir(), "copilot-shots-")) },
  });
  const page = await app.firstWindow();
  await page.setViewportSize({ width: 1280, height: 800 }).catch(() => {});
  for (const theme of themes) {
    await page.evaluate(async (id) => {
      const s = await window.copilot.state();
      await window.copilot.command({ type: "appearance", value: { ...s.settings.appearance, theme: id as never } });
    }, theme);
    await page.waitForTimeout(400);
    for (const name of pages) {
      await page.getByRole("navigation", { name: "Main navigation" }).getByRole("button", { name, exact: true }).click();
      await expect(page.getByRole("heading", { name, exact: true, level: 1 })).toBeVisible();
      if (name === "Usage") {
        await expect(page.getByLabel("Usage summary")).toBeVisible();
        const services = page.getByRole("region", { name: "Usage by service" });
        await expect(services).toContainText("3 requests across services");
        await services.getByRole("button", { name: "Last 30 days" }).click();
        await expect(services).toContainText("42 requests across services");
      }
      await page.waitForTimeout(350);
      await page.screenshot({ path: join(out!, `${theme}-${name.replace(/\W+/g, "_")}.png`) });
    }
  }
  const maximize = page.getByRole("button", { name: "Maximize or restore window" });
  const isMaximized = () => app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes("#floating"))!.isMaximized());
  const initial = await isMaximized();
  await maximize.click();
  await expect.poll(isMaximized).toBe(!initial);
  await expect(maximize).toHaveAttribute("title", initial ? "Maximize" : "Restore down");
  await expect(page.getByText("Invalid input. Check the field values and try again.")).toHaveCount(0);
  await maximize.click();
  await expect.poll(isMaximized).toBe(initial);
  await page.getByRole("tab", { name: "Appearance" }).click();
  const hideTitle = page.getByLabel("Hide workspace title bar");
  await hideTitle.check();
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(maximize).toBeHidden();
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeVisible();
  await expect(page.getByText("Settings saved", { exact: true })).toBeVisible();
  await page.screenshot({ path: join(out!, "settings-toast.png") });
  await page.getByLabel("Dismiss notification").click();
  await hideTitle.uncheck();
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(maximize).toBeVisible();
  await page.getByRole("button", { name: "Floating panel", exact: true }).click();
  await expect.poll(() => app.windows().length).toBeGreaterThan(1);
  const floating = app.windows().find((w) => w.url().includes("#floating"))!;
  await expect(floating.getByLabel("Open workspace")).toBeVisible();
  await floating.screenshot({ path: join(out!, "floating.png") });
  await app.close();
});
