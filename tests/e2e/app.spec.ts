import {
  test,
  expect,
  _electron as electron,
  type ElectronApplication,
} from "@playwright/test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const launched: ElectronApplication[] = [];
test.afterEach(async () => {
  for (const application of launched.splice(0))
    await application.close().catch(() => {});
});
test("desktop startup, validation, profile persistence, chat errors and floating controls", async () => {
  const userData = mkdtempSync(join(tmpdir(), "copilot-e2e-"));
  const env = {
    ...process.env,
    GEMINI_API_KEY: "",
    COPILOT_TEST_USER_DATA: userData,
  };
  let app = await electron.launch({ args: ["."], env });
  launched.push(app);
  let page = await app.firstWindow();
  expect(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().every((window) =>
        window.isContentProtected(),
      ),
    ),
  ).toBe(true);
  await expect(
    page.getByRole("heading", { name: "A little more prepared." }),
  ).toBeVisible();
  await expect(page.getByText("Setup needed")).toBeVisible();
  await page.screenshot({ path: "test-results/dashboard.png", fullPage: true });
  await page.getByRole("button", { name: "Profile", exact: true }).click();
  await page.getByLabel("Your name").fill("Practice Candidate");
  await page.getByLabel("Target role").fill("Backend Engineer");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Profile saved locally")).toBeVisible();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(
    page.getByRole("main").getByText("API key required", { exact: true }),
  ).toBeVisible();
  await page
    .getByLabel("Question finalization debounce (milliseconds)")
    .fill("900");
  await page.getByRole("button", { name: "Save settings" }).click();
  await page.getByRole("button", { name: "Manual chat", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Chat message" })
    .fill("Explain a hash map.");
  await page.getByRole("button", { name: "Send ↑" }).click();
  await expect(page.getByRole("alert")).toContainText("Add a Gemini API key");
  await page.getByRole("button", { name: "Interview", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Start capture" }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Floating panel" }).click();
  await expect.poll(() => app.windows().length).toBe(2);
  expect(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().every((window) =>
        window.isContentProtected(),
      ),
    ),
  ).toBe(true);
  const floating = app.windows()[1];
  await expect(floating.getByText("stopped · Live disconnected")).toBeVisible();
  await floating
    .getByRole("textbox", { name: "Manual question" })
    .fill("What is a tree?");
  await floating.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(floating.getByRole("alert")).toContainText(
    "Add a Gemini API key",
  );
  await floating.getByRole("button", { name: "Compact or expand" }).click();
  await floating.getByRole("button", { name: "Close window" }).click();
  await app.close();
  app = await electron.launch({ args: ["."], env });
  launched.push(app);
  page = await app.firstWindow();
  await expect(
    page.getByText("Backend Engineer", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Profile", exact: true }).click();
  await expect(page.getByLabel("Your name")).toHaveValue("Practice Candidate");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(
    page.getByLabel("Question finalization debounce (milliseconds)"),
  ).toHaveValue("900");
  await page.screenshot({ path: "test-results/settings.png", fullPage: true });
  await app.close();
});

test("capture start, pause, resume and stop release a synthetic microphone stream", async () => {
  test.skip(
    !process.env.COPILOT_LIVE_E2E,
    "Opt-in real Live connection required. No microphone is recorded.",
  );
  const application = await electron.launch({
    args: ["."],
    env: {
      ...process.env,
      GEMINI_API_KEY: process.env.GEMINI_API_KEY || "",
      COPILOT_TEST_USER_DATA: mkdtempSync(
        join(tmpdir(), "copilot-capture-e2e-"),
      ),
    },
  });
  launched.push(application);
  const page = await application.firstWindow();
  await expect(
    page.getByRole("heading", { name: "A little more prepared." }),
  ).toBeVisible();
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext();
      const destination = ctx.createMediaStreamDestination();
      const oscillator = ctx.createOscillator();
      const silence = ctx.createGain();
      silence.gain.value = 0;
      oscillator.connect(silence).connect(destination);
      oscillator.start();
      Object.assign(window, {
        testStream: destination.stream,
        testContext: ctx,
      });
      return destination.stream;
    };
  });
  await page.getByRole("button", { name: "Interview", exact: true }).click();
  await page.getByLabel("Capture input").selectOption("microphone");
  await page.getByRole("button", { name: "Start capture" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.copilot.state().then((s) => s.capture)),
    )
    .toBe("CAPTURING");
  await page.screenshot({
    path: "test-results/interview-synthetic.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as unknown as { testStream: MediaStream }
          ).testStream.getAudioTracks()[0].enabled,
      ),
    )
    .toBe(false);
  await page.getByRole("button", { name: "Resume", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as unknown as { testStream: MediaStream }
          ).testStream.getAudioTracks()[0].enabled,
      ),
    )
    .toBe(true);
  await page.getByRole("button", { name: "Stop capture" }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as unknown as { testStream: MediaStream }
          ).testStream.getAudioTracks()[0].readyState,
      ),
    )
    .toBe("ended");
  await expect
    .poll(() =>
      page.evaluate(() => window.copilot.state().then((s) => s.capture)),
    )
    .toBe("STOPPED");
  await page.evaluate(() =>
    (window as unknown as { testContext: AudioContext }).testContext.close(),
  );
  await application.close();
});

test("native Chromium test microphone is granted after Start without a confirmation checkbox", async () => {
  test.skip(
    !process.env.COPILOT_LIVE_E2E,
    "Opt-in Live connection; fake device only, no physical microphone.",
  );
  const application = await electron.launch({
    args: [".", "--use-fake-device-for-media-stream"],
    env: {
      ...process.env,
      GEMINI_API_KEY: process.env.GEMINI_API_KEY || "",
      COPILOT_TEST_USER_DATA: mkdtempSync(
        join(tmpdir(), "copilot-permission-e2e-"),
      ),
    },
  });
  launched.push(application);
  const page = await application.firstWindow();
  await expect(
    page.getByRole("heading", { name: "A little more prepared." }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Interview", exact: true }).click();
  await page.getByLabel("Capture input").selectOption("microphone");
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await page.getByRole("button", { name: "Start capture" }).click();
  await expect
    .poll(
      () => page.evaluate(() => window.copilot.state().then((s) => s.capture)),
      { timeout: 25000 },
    )
    .toBe("CAPTURING");
  await page.getByRole("button", { name: "Stop capture" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.copilot.state().then((s) => s.liveStatus)),
    )
    .toBe("DISCONNECTED");
  await application.close();
});

test("known synthetic speech goes through actual Live audio, question detection and the displayed SDK answer", async () => {
  test.skip(
    !process.env.COPILOT_LIVE_E2E,
    "Opt-in real Gemini calls required. No physical device audio is recorded.",
  );
  const application = await electron.launch({
    args: ["."],
    env: {
      ...process.env,
      GEMINI_API_KEY: process.env.GEMINI_API_KEY || "",
      COPILOT_TEST_USER_DATA: mkdtempSync(
        join(tmpdir(), "copilot-live-answer-e2e-"),
      ),
    },
  });
  launched.push(application);
  const page = await application.firstWindow();
  await expect(
    page.getByRole("heading", { name: "A little more prepared." }),
  ).toBeVisible();
  const bytes = Array.from(readFileSync("tests/fixtures/live-question.wav"));
  await page.evaluate(async (audioBytes) => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext({ sampleRate: 16000 });
      const destination = ctx.createMediaStreamDestination();
      const source = ctx.createBufferSource();
      source.buffer = await ctx.decodeAudioData(
        new Uint8Array(audioBytes).buffer,
      );
      source.connect(destination);
      await ctx.resume();
      source.start(ctx.currentTime + 1);
      Object.assign(window, {
        testContext: ctx,
        testStream: destination.stream,
      });
      return destination.stream;
    };
  }, bytes);
  await page.getByRole("button", { name: "Interview", exact: true }).click();
  await page.getByLabel("Capture input").selectOption("microphone");
  await page.getByRole("button", { name: "Start capture" }).click();
  await expect
    .poll(
      () =>
        page.evaluate(() => window.copilot.state().then((s) => s.liveStatus)),
      { timeout: 20000 },
    )
    .toBe("CONNECTED");
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          window.copilot
            .state()
            .then((s) =>
              s.transcripts.some((t) => t.final && /hash\s*map/i.test(t.text)),
            ),
        ),
      { timeout: 25000 },
    )
    .toBe(true);
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          window.copilot
            .state()
            .then(
              (s) =>
                Boolean(s.answer?.answer.trim()) &&
                /hash\s*map/i.test(s.answer?.question || ""),
            ),
        ),
      { timeout: 30000 },
    )
    .toBe(true);
  await expect(
    page.getByRole("heading", { name: /hash\s*map/i }),
  ).toBeVisible();
  await page.screenshot({
    path: "test-results/live-answer.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Stop capture" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.copilot.state().then((s) => s.liveStatus)),
    )
    .toBe("DISCONNECTED");
  await page.evaluate(() =>
    (window as unknown as { testContext: AudioContext }).testContext.close(),
  );
  await page.getByRole("button", { name: "Manual chat", exact: true }).click();
  await expect(
    page.getByRole("checkbox", {
      name: "Use remembered question and interview context",
    }),
  ).toBeChecked();
  await expect(page.getByRole("note")).toContainText(/hash\s*map/i);
  await page
    .getByRole("textbox", { name: "Chat message" })
    .fill(
      "What data structure was the last interview question about? Reply only with its name.",
    );
  await page.getByRole("button", { name: "Send ↑" }).click();
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          window.copilot
            .state()
            .then(
              (s) =>
                !s.chatBusy &&
                /hash\s*(map|table)/i.test(s.chat.at(-1)?.text || ""),
            ),
        ),
      { timeout: 20000 },
    )
    .toBe(true);
  const saved = await page.evaluate(async () => {
    const s = await window.copilot.state();
    return window.copilot.command({
      type: "settings",
      value: { ...s.settings, retainHistory: true },
    });
  });
  expect(saved.ok).toBe(true);
  const userData = await application.evaluate(({ app }) =>
    app.getPath("userData"),
  );
  await application.close();
  const reopened = await electron.launch({
    args: ["."],
    env: {
      ...process.env,
      GEMINI_API_KEY: process.env.GEMINI_API_KEY || "",
      COPILOT_TEST_USER_DATA: userData,
    },
  });
  launched.push(reopened);
  const restored = await reopened.firstWindow();
  await expect(
    restored.getByRole("heading", { name: "A little more prepared." }),
  ).toBeVisible();
  await expect
    .poll(() =>
      restored.evaluate(() =>
        window.copilot
          .state()
          .then((s) => /hash\s*map/i.test(s.question) && !!s.answer?.answer),
      ),
    )
    .toBe(true);
  expect(
    await restored.evaluate(() =>
      window.copilot.state().then((s) => s.capture),
    ),
  ).toBe("STOPPED");
  await restored
    .getByRole("button", { name: "Manual chat", exact: true })
    .click();
  await expect(restored.getByRole("note")).toContainText(
    "Saved locally across restarts.",
  );
  await restored.screenshot({
    path: "test-results/restored-context.png",
    fullPage: true,
  });
  await restored
    .getByRole("button", { name: "Clear remembered context" })
    .click();
  await expect
    .poll(() =>
      restored.evaluate(() =>
        window.copilot
          .state()
          .then((s) => s.conversationContext.exchanges.length),
      ),
    )
    .toBe(0);
  await reopened.close();
});
