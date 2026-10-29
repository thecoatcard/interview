import { test, expect, _electron as electron } from "@playwright/test";
import { build } from "esbuild";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "node:http";
import { spawn, type ChildProcess } from "node:child_process";
import type { ComputerBroker } from "../../src/main/computer/broker";
type Host = typeof globalThis & {
  computer: ComputerBroker;
  pendingAction: Promise<unknown>;
  imageBytes: number;
};

test("computer broker performs real browser actions, checks state, gates sensitive actions and stops", async () => {
  test.setTimeout(90000);
  const server = createServer((_req, res) => {
    res.setHeader("Content-Type", "text/html");
    res.end(
      `<title>Synthetic tutor fixture</title><label>Name <input aria-label="Lesson name"></label><input type="password" aria-label="Password"><select aria-label="Language"><option value="js">JavaScript</option><option value="java">Java</option></select><button onclick="document.querySelector('output').textContent='Lesson opened'">Open lesson</button><button onclick="document.querySelector('output').textContent='Submitted'">Submit lesson</button><output>Ready</output>`,
    );
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  const folder = mkdtempSync(join(tmpdir(), "copilot-computer-fixture-"));
  const main = join(folder, "main.cjs");
  await build({
    entryPoints: ["tests/fixtures/computer-main.ts"],
    outfile: main,
    bundle: true,
    platform: "node",
    format: "cjs",
    external: ["electron"],
  });
  const app = await electron.launch({
    args: [main],
    env: {
      ...process.env,
      COMPUTER_FIXTURE_DATA: folder,
      COMPUTER_FIXTURE_HELPER: resolve("src/main/computer/windows-helper.ps1"),
      COMPUTER_FIXTURE_URL: `http://127.0.0.1:${port}`,
    },
  });
  let nativeFixture: ChildProcess | undefined;
  try {
    const page = await app.firstWindow();
    await expect(
      page.getByRole("button", { name: "Open lesson", exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => typeof (window as unknown as { copilot?: unknown }).copilot,
      ),
    ).toBe("undefined");
    const run = (name: string, args = {}) =>
      app.evaluate(
        async (_electron, { name, args }) => {
          try {
            return {
              ok: true,
              data: await (globalThis as Host).computer.execute(
                name,
                args,
                new AbortController().signal,
              ),
            };
          } catch (error) {
            return { ok: false, error: String(error) };
          }
        },
        { name, args },
      );
    expect((await run("get_screen_state")).ok).toBe(false);
    await app.evaluate(() => (globalThis as Host).computer.enable(true));
    const observe = async () => {
      const result = await run("get_screen_state");
      expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
      return result.data as {
        frameId: string;
        targets: { id: string; name: string; role: string }[];
      };
    };
    let state = await observe();
    const imageBytes = await app.evaluate(
      () => (globalThis as Host).imageBytes,
    );
    expect(imageBytes).toBeGreaterThan(100);
    if (!imageBytes)
      expect(state).toMatchObject({
        screenshotAvailable: false,
        screenshotError: expect.stringContaining("DOM state only"),
      });
    const input = state.targets.find((t) => t.name === "Lesson name")!;
    expect(
      (
        await run("fill_element", {
          frameId: state.frameId,
          targetId: input.id,
          text: "Arrays",
          expectedText: "Arrays",
        })
      ).data,
    ).toMatchObject({ executed: true, verified: true });
    await expect(page.getByLabel("Lesson name")).toHaveValue("Arrays");
    expect(
      (await run("click", { frameId: state.frameId, targetId: input.id }))
        .error,
    ).toMatch(/stale/i);
    state = await observe();
    expect(
      (
        await run("fill_element", {
          frameId: state.frameId,
          targetId: state.targets.find((t) => t.name === "Password")!.id,
          text: "ignored",
        })
      ).error,
    ).toMatch(/protected/i);
    expect(
      (
        await run("select_option", {
          frameId: state.frameId,
          targetId: state.targets.find((t) => t.name === "Language")!.id,
          value: "java",
          expectedText: "java",
        })
      ).ok,
    ).toBe(true);
    await expect(page.getByLabel("Language")).toHaveValue("java");
    state = await observe();
    expect(
      (
        await run("click_element", {
          frameId: state.frameId,
          targetId: state.targets.find((t) => t.name === "Open lesson")!.id,
          expectedText: "Lesson opened",
        })
      ).data,
    ).toMatchObject({ verified: true });
    await expect(page.locator("output")).toHaveText("Lesson opened");
    state = await observe();
    await app.evaluate(
      (_electron, args) => {
        const host = globalThis as Host;
        host.pendingAction = host.computer
          .execute("click_element", args, new AbortController().signal)
          .catch((error) => ({ error: String(error) }));
      },
      {
        frameId: state.frameId,
        targetId: state.targets.find((t) => t.name === "Submit lesson")!.id,
        expectedText: "Submitted",
      },
    );
    await expect
      .poll(() =>
        app.evaluate(
          () => (globalThis as Host).computer.state.approval?.description,
        ),
      )
      .toContain("Submit lesson");
    await expect(page.locator("output")).toHaveText("Lesson opened");
    await app.evaluate(() => {
      const b = (globalThis as Host).computer;
      b.approve(b.state.approval!.id, true);
    });
    expect(
      await app.evaluate(() => (globalThis as Host).pendingAction),
    ).toMatchObject({ verified: true });
    await expect(page.locator("output")).toHaveText("Submitted");
    expect(
      (await run("open_url", { url: "file:///C:/Windows/win.ini" })).ok,
    ).toBe(false);
    expect((await run("hotkey", { keys: ["CTRL", "R", "WIN"] })).ok).toBe(
      false,
    );
    if (process.platform === "win32") {
      const inventory = await app.evaluate(() =>
        (globalThis as Host).computer.windows(),
      );
      expect(Array.isArray(inventory)).toBe(true);
      await expect(
        app.evaluate(() => (globalThis as Host).computer.select("0")),
      ).rejects.toThrow(/no longer available/i);
      nativeFixture = spawn(
        join(
          process.env.SystemRoot ?? "C:/Windows",
          "System32/WindowsPowerShell/v1.0/powershell.exe",
        ),
        [
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-STA",
          "-File",
          resolve("tests/fixtures/native-tutor-form.ps1"),
        ],
        { windowsHide: true, stdio: "pipe" },
      );
      let fixtureError = "";
      nativeFixture.stderr?.on("data", (data) => {
        fixtureError += String(data);
      });
      await expect
        .poll(
          async () => {
            if (fixtureError) throw new Error(fixtureError);
            return app.evaluate(async () =>
              (await (globalThis as Host).computer.windows()).some(
                (w) => w.title === "Copilot synthetic native lesson fixture",
              ),
            );
          },
          { timeout: 15000 },
        )
        .toBe(true);
      await app.evaluate(async () => {
        const b = (globalThis as Host).computer;
        const w = (await b.windows()).find(
          (w) => w.title === "Copilot synthetic native lesson fixture",
        )!;
        await b.select(w.id);
        b.enable(true);
      });
      state = await observe();
      const edit = state.targets.find((t) => t.role === "Edit")!;
      expect(edit, JSON.stringify(state)).toBeDefined();
      const typed = await run("type_text", {
        frameId: state.frameId,
        targetId: edit.id,
        text: "Recursion",
        expectedText: "Recursion",
      });
      expect(typed, JSON.stringify(typed)).toMatchObject({
        ok: true,
        data: { executed: true, verified: true },
      });
      state = await observe();
      expect(
        (
          await run("click", {
            frameId: state.frameId,
            targetId: state.targets.find((t) => t.name === "Check lesson")!.id,
            expectedText: "Native lesson checked: Recursion",
          })
        ).data,
      ).toMatchObject({ verified: true });
      expect(
        (await run("open_url", { url: `http://127.0.0.1:${port}` })).ok,
      ).toBe(false);
    }
    await run("stop_agent");
    expect((await run("get_screen_state")).ok).toBe(false);
    expect((await run("get_action_log")).data).toMatchObject({
      enabled: false,
    });
  } finally {
    nativeFixture?.kill();
    await app
      .evaluate(() => (globalThis as Host).computer.dispose())
      .catch(() => {});
    await app.close().catch(() => {});
    server.close();
  }
});
