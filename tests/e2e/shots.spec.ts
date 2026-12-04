import { test } from "@playwright/test";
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
      await page.getByRole("button", { name, exact: true }).first().click().catch(() => {});
      await page.waitForTimeout(350);
      await page.screenshot({ path: join(out!, `${theme}-${name.replace(/\W+/g, "_")}.png`) });
    }
  }
  await app.close();
});
