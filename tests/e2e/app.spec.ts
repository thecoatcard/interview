import {
  test,
  expect,
  _electron as electron,
  type ElectronApplication,
} from "@playwright/test";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resumeDocx, syntheticResume } from "../resume-fixtures";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";

test("LeetCode 3963 and its pasted Java driver error preserve the actual grid task and String[] signature", async () => {
  test.skip(
    !process.env.COPILOT_LIVE_E2E,
    "Opt-in real Gemini responses; public coding problem only.",
  );
  test.setTimeout(150000);
  const app = await electron.launch({
    args: ["."],
    env: {
      ...process.env,
      COPILOT_TEST_USER_DATA: mkdtempSync(join(tmpdir(), "copilot-grid-e2e-")),
    },
  });
  track(app);
  const page = await app.firstWindow();
  await expect(
    page.getByRole("heading", { name: "Overview", exact: true }),
  ).toBeVisible();
  await page.evaluate(async () => {
    const s = await window.copilot.state();
    await window.copilot.command({
      type: "settings",
      value: {
        ...s.settings,
        defaultCodeLanguage: "Java",
        codeExecutionEnabled: false,
      },
    });
  });
  await page.getByRole("button", { name: "Manual chat", exact: true }).click();
  await page.getByLabel("Chat message").fill("3963 on leetcode");
  await page.getByRole("button", { name: "Send ↑", exact: true }).click();
  await expect(page.locator(".message.model .code").last()).toContainText(
    "createGrid",
    { timeout: 60000 },
  );
  let state = await page.evaluate(() => window.copilot.state());
  expect(state.error).toBeNull();
  expect(state.floatingHistory?.at(-1)?.answer?.code).not.toContain("twoSum");
  await page
    .getByLabel("Chat message")
    .fill(
      "Line 7: error: cannot find symbol [in __Driver__.java] String[] ret = new Solution().createGrid(param_1, param_2); ^ symbol: method createGrid(int,int) location: class Solution",
    );
  await page.getByRole("button", { name: "Send ↑", exact: true }).click();
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const s = await window.copilot.state();
          return !s.chatBusy && s.floatingHistory?.at(-1)?.status === "complete"
            ? (s.floatingHistory.at(-1)?.answer?.code ?? "")
            : "";
        }),
      { timeout: 60000 },
    )
    .toMatch(
      /public\s+String\[\]\s+createGrid\s*\(\s*int\s+\w+\s*,\s*int\s+\w+\s*\)/,
    );
  state = await page.evaluate(() => window.copilot.state());
  const answer = state.floatingHistory!.at(-1)!.answer!;
  expect(state.error).toBeNull();
  expect(answer.language?.toLowerCase()).toBe("java");
  expect(answer.code).not.toMatch(/twoSum|public\s+int\[\]\[\]\s+createGrid/);
  // Compile against the same driver contract; do not run generated Java on the host.
  const compile = mkdtempSync(join(tmpdir(), "copilot-grid-compile-"));
  writeFileSync(join(compile, "Solution.java"), answer.code!);
  writeFileSync(
    join(compile, "Driver.java"),
    "class Driver { String[] check() { return new Solution().createGrid(3, 4); } }",
  );
  execFileSync(
    "javac",
    [
      "-proc:none",
      "-J-Xmx128m",
      "-encoding",
      "UTF-8",
      "Solution.java",
      "Driver.java",
    ],
    {
      cwd: compile,
      timeout: 20000,
      env: { ...process.env, GEMINI_API_KEY: "" },
      stdio: "pipe",
      windowsHide: true,
    },
  );
  await page.screenshot({
    path: "test-results/leetcode-driver-repair.png",
    animations: "disabled",
  });
});

test("AI tutor sees a synthetic screen, talks back, displays code and creates requested notes through real tools", async () => {
  test.skip(
    !process.env.COPILOT_LIVE_E2E,
    "Opt-in real Gemini Live; synthetic screen/audio and a temporary notes folder only.",
  );
  test.setTimeout(180000);
  const application = await electron.launch({
    args: ["."],
    env: {
      ...process.env,
      COPILOT_TEST_USER_DATA: mkdtempSync(join(tmpdir(), "copilot-tutor-e2e-")),
    },
  });
  track(application);
  const page = await application.firstWindow();
  await expect(
    page.getByRole("heading", { name: "Overview", exact: true }),
  ).toBeVisible();
  const image = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1280;
    canvas.height = 720;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "white";
    context.fillRect(0, 0, 1280, 720);
    context.fillStyle = "black";
    context.font = "bold 80px Arial";
    context.fillText("Synthetic learning board", 60, 160);
    context.fillText("alpha = 7", 60, 320);
    Object.assign(window, { tutorAudioBytes: 0 });
    window.copilot.onTutorAudio((audio) => {
      if (audio.data)
        (window as unknown as { tutorAudioBytes: number }).tutorAudioBytes +=
          audio.data.length;
    });
    return canvas.toDataURL("image/png");
  });
  const notes = mkdtempSync(join(tmpdir(), "copilot-tutor-notes-"));
  await application.evaluate(
    ({ desktopCapturer, nativeImage, dialog }, { image, notes }) => {
      desktopCapturer.getSources = async () => [
        {
          id: "screen:synthetic-tutor",
          name: "Synthetic learning board",
          display_id: "synthetic",
          appIcon: nativeImage.createEmpty(),
          thumbnail: nativeImage.createFromDataURL(image),
        },
      ];
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [notes],
      });
    },
    { image, notes },
  );
  await page.getByRole("button", { name: "AI Tutor", exact: true }).click();
  await page.evaluate(async () => {
    const state = await window.copilot.state();
    await window.copilot.command({
      type: "settings",
      value: {
        ...state.settings,
        liveModel: "gemini-live-unavailable-fallback-fixture",
      },
    });
  });
  await page.getByRole("button", { name: "Speaker on", exact: true }).click(); // Receive audio without playing it into the user's speakers.
  await page
    .getByLabel("What would you like to learn?")
    .fill("Learn programming from the shared synthetic board.");
  await page
    .getByRole("button", { name: "Choose notes folder", exact: true })
    .click();
  await page.getByRole("button", { name: "Start tutor", exact: true }).click();
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const tutor = (await window.copilot.state()).tutor!;
          return tutor.status === "ERROR" ? tutor.error : tutor.status;
        }),
      { timeout: 20000 },
    )
    .toBe("CONNECTED");
  expect(
    (await page.evaluate(() => window.copilot.state())).tutor?.activeModel,
  ).toBe("gemini-3.8-live-extended-thinking");
  await expect(
    page.getByRole("button", { name: "Stop tutor", exact: true }),
  ).toBeVisible({ timeout: 25000 });
  await page
    .getByRole("button", { name: "Choose screen or window", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Share selected source", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(
        async () => (await window.copilot.state()).tutor?.frames ?? 0,
      ),
    )
    .toBeGreaterThan(0);
  await page
    .getByLabel("Ask your tutor")
    .fill(
      "Read alpha's value from my shared board. Use show_code to display a JavaScript add(a,b) function with an explanation, run_code_tests to test add(2,3) equals 5, then write_file to create lesson.md containing the board's value and what we learned. Use the actual tools, not just a spoken promise.",
    );
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  try {
    await page.waitForFunction(
      async () => {
        const tutor = (await window.copilot.state()).tutor!;
        if (tutor.error) throw new Error(tutor.error);
        const completed = tutor.activity
          .filter((activity) => activity.status === "success")
          .map((activity) => activity.name);
        return ["show_code", "run_code_tests", "write_file"].every((name) =>
          completed.includes(name),
        );
      },
      undefined,
      { timeout: 100000 },
    );
  } catch (error) {
    await test.info().attach("fallback-workspace-state", {
      body: JSON.stringify(
        await page
          .evaluate(async () => (await window.copilot.state()).tutor)
          .catch(() => ({ pageClosed: true })),
      ),
      contentType: "application/json",
    });
    throw error;
  }
  expect(readFileSync(join(notes, "lesson.md"), "utf8")).toMatch(/7|seven/i);
  await expect(page.locator(".tutor-message .code")).toContainText(/add/);
  await expect
    .poll(() =>
      application.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().some(
          (w) =>
            w.webContents.getURL().endsWith("#tutor-code") && w.isVisible(),
        ),
      ),
    )
    .toBe(true);
  const popup = application
    .windows()
    .find((w) => w.url().endsWith("#tutor-code"))!;
  await expect(popup.locator(".tutor-code-body .code")).toContainText(/add/);
  expect(
    await application.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => w.webContents.getURL().endsWith("#tutor-code"))!
        .isContentProtected(),
    ),
  ).toBe(true);
  expect(
    await application.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getFocusedWindow()?.webContents.getURL(),
    ),
  ).not.toContain("#tutor-code");
  await popup.getByRole("button", { name: "Copy code", exact: true }).click();
  expect(
    await application.evaluate(({ clipboard }) => clipboard.readText()),
  ).toMatch(/add/);
  await popup
    .getByRole("button", { name: "Hide code popup", exact: true })
    .click();
  const priorFrames = (await page.evaluate(() => window.copilot.state())).tutor!
    .frames;
  await expect
    .poll(() =>
      page.evaluate(async () => (await window.copilot.state()).tutor!.frames),
    )
    .toBeGreaterThan(priorFrames + 1);
  expect(
    await application.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => w.webContents.getURL().endsWith("#tutor-code"))!
        .isVisible(),
    ),
  ).toBe(false);
  await page
    .getByRole("button", { name: "Show latest code", exact: true })
    .click();
  await expect
    .poll(() =>
      application.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .find((w) => w.webContents.getURL().endsWith("#tutor-code"))!
          .isVisible(),
      ),
    )
    .toBe(true);
  await popup.keyboard.press("Escape");
  await expect(page.locator(".tutor-message .code")).toContainText(/add/);
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            (window as unknown as { tutorAudioBytes: number }).tutorAudioBytes,
        ),
      { timeout: 30000 },
    )
    .toBeGreaterThan(0);
  // Real microphone permission/capture code, fed a synthetic stream instead of a device.
  const bytes = Array.from(readFileSync("tests/fixtures/live-two-sum.wav"));
  await page.evaluate((audioBytes) => {
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext({ sampleRate: 16000 }),
        destination = context.createMediaStreamDestination(),
        source = context.createBufferSource();
      source.buffer = await context.decodeAudioData(
        new Uint8Array(audioBytes).buffer,
      );
      source.connect(destination);
      await context.resume();
      source.start(context.currentTime + 1);
      Object.assign(window, {
        tutorSyntheticAudio: context,
        tutorSyntheticStream: destination.stream,
      });
      return destination.stream;
    };
  }, bytes);
  await page
    .getByRole("button", { name: "Enable microphone", exact: true })
    .click();
  await expect
    .poll(
      () =>
        page.evaluate(
          async () =>
            (await window.copilot.state()).tutor?.messages
              .filter((m) => m.role === "user")
              .map((m) => m.text)
              .join(" ") ?? "",
        ),
      { timeout: 45000 },
    )
    .toMatch(/two.?sum|2.?sum/i);
  await page
    .getByRole("button", { name: "Mute microphone", exact: true })
    .click();
  await page.getByRole("button", { name: "Stop sharing", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(async () => (await window.copilot.state()).tutor?.sharing),
    )
    .toBe(false);
  const lessonServer = createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html");
    response.end(
      '<title>Synthetic computer lesson</title><input aria-label="Lesson name"><p>Practice lesson</p>',
    );
  });
  await new Promise<void>((resolve) =>
    lessonServer.listen(0, "127.0.0.1", resolve),
  );
  lessonServer.unref();
  try {
    const url = `http://127.0.0.1:${(lessonServer.address() as { port: number }).port}`;
    await page.getByLabel("Tutor browser URL").fill(url);
    await page
      .getByRole("button", { name: "Open tutor browser", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Enable computer control", exact: true })
      .click();
    await page
      .getByLabel("Ask your tutor")
      .fill(
        "Use get_screen_state to inspect the tutor-controlled browser, then fill_element to set Lesson name to Graphs, using its observed frame and target IDs. Verify the result from the tool. Do not save any file or use the OS clipboard.",
      );
    await page.getByRole("button", { name: "Ask", exact: true }).click();
    const browser = application.windows().find((w) => w.url().startsWith(url))!;
    try {
      await expect(browser.getByLabel("Lesson name")).toHaveValue("Graphs", {
        timeout: 45000,
      });
    } catch (error) {
      await test.info().attach("synthetic-tutor-state", {
        body: JSON.stringify(
          (await page.evaluate(() => window.copilot.state())).tutor,
        ),
        contentType: "application/json",
      });
      throw error;
    }
    await expect
      .poll(() =>
        page.evaluate(async () =>
          (await window.copilot.state()).tutor?.activity
            .filter((a) => a.status === "success")
            .map((a) => a.name),
        ),
      )
      .toEqual(expect.arrayContaining(["get_screen_state", "fill_element"]));
    await page
      .getByRole("button", { name: "Stop control", exact: true })
      .click();
    expect(
      (await page.evaluate(() => window.copilot.state())).tutor!.computer!
        .enabled,
    ).toBe(false);
  } finally {
    lessonServer.close();
  }
  await page.screenshot({
    path: "test-results/ai-tutor.png",
    animations: "disabled",
  });
  await page.getByRole("button", { name: "Stop tutor", exact: true }).click();
  const stopped = await page.evaluate(() => window.copilot.state());
  expect(stopped.tutor?.status).toBe("STOPPED");
  expect(stopped.tutor?.microphone).toBe(false);
  expect(stopped.tutor?.messages.length).toBeGreaterThan(2);
  await page.evaluate(() =>
    (
      window as unknown as { tutorSyntheticAudio: AudioContext }
    ).tutorSyntheticAudio.close(),
  );
});

test("resume-shaped headers become natural spoken introductions in REST chat and the Live answer path", async () => {
  test.skip(
    !process.env.COPILOT_LIVE_E2E,
    "Opt-in real Gemini requests; synthetic profile only.",
  );
  test.setTimeout(120000);
  const application = await electron.launch({
    args: ["."],
    env: {
      ...process.env,
      COPILOT_TEST_USER_DATA: mkdtempSync(
        join(tmpdir(), "copilot-spoken-intro-"),
      ),
    },
  });
  track(application);
  const page = await application.firstWindow();
  await expect(
    page.getByRole("heading", { name: "Overview", exact: true }),
  ).toBeVisible();
  await page.evaluate(async () => {
    const s = await window.copilot.state();
    const resume =
      "ALEX EXAMPLE BACKEND DEVELOPER | JAVA | SPRING BOOT City | example@example.test | GitHub: https://example.test PROFESSIONAL SUMMARY Backend Developer at Example Labs. Hands-on experience developing RESTful APIs using Java and Spring Boot. Contributed to a Travel Booking platform by implementing booking requests and document submission.";
    return window.copilot.command({
      type: "profile",
      value: {
        ...s.profile,
        name: "Alex Example",
        role: "Backend Developer",
        company: "Example Labs",
        resume,
        summary:
          "Backend Developer at Example Labs. Hands-on experience developing RESTful APIs using Java and Spring Boot.",
        projects:
          "Contributed to a Travel Booking platform by implementing booking requests and document submission.",
        skills: "Java, Spring Boot",
        length: "Balanced",
      },
    });
  });
  await page.getByRole("button", { name: "Manual chat", exact: true }).click();
  await page.getByLabel("Chat message").fill("hi");
  await page.getByRole("button", { name: "Send ↑", exact: true }).click();
  await expect(page.locator(".message.model").last()).toHaveText(/Hi!/);
  await page.getByLabel("Chat message").fill("tell me about yourself");
  await page.getByRole("button", { name: "Send ↑", exact: true }).click();
  await expect(page.locator(".message.model").last()).toContainText(
    /Alex Example/i,
    {
      timeout: 60000,
    },
  );
  const rest = await page.evaluate(
    async () => (await window.copilot.state()).chat.at(-1)?.text ?? "",
  );
  expect(rest).toMatch(
    /I'm Alex Example|I am Alex Example|My name is Alex Example/i,
  );
  expect(rest).toMatch(/booking|Travel/i);
  expect(rest).not.toMatch(
    /\[contact|https?:|documented experience|PROFESSIONAL SUMMARY|resume states|\||\?/i,
  );
  await page.getByRole("button", { name: "Interview", exact: true }).click();
  await page.evaluate(async () =>
    window.copilot.command({
      type: "answer",
      value: { question: "tell me about yourself" },
    }),
  );
  const state = await page.evaluate(() => window.copilot.state());
  expect(state.error).toBeNull();
  expect(state.answer?.answer).toMatch(
    /I'm Alex Example|I am Alex Example|My name is Alex Example/i,
  );
  expect(state.answer?.answer).toMatch(/booking|Travel/i);
  expect(state.answer?.responseRole).toBe("candidate");
  expect(state.answer?.answer).not.toMatch(
    /\[contact|https?:|documented experience|PROFESSIONAL SUMMARY|resume states|\||\?/i,
  );
  const details = page.locator(".answer-review-details");
  await expect(details).not.toHaveAttribute("open");
  await expect(
    page.getByText("Supporting evidence IDs", { exact: true }),
  ).not.toBeVisible();
  await page.screenshot({
    path: "test-results/spoken-introduction.png",
    animations: "disabled",
  });
  await page.evaluate(async () =>
    window.copilot.command({
      type: "answer",
      value: {
        question:
          "Explain dependency injection with a concrete example and its tradeoff.",
      },
    }),
  );
  const technical = await page.evaluate(() => window.copilot.state());
  expect(technical.error).toBeNull();
  expect(technical.answer?.responseRole).toBe("technical");
  expect(technical.answer?.answer).toMatch(/dependenc|inject/i);
  expect(technical.answer?.answer).not.toMatch(
    /Alex Example|Example Labs|Travel Booking|my documented|my (?:company|project)|\?/i,
  );
  await page.screenshot({
    path: "test-results/technical-without-persona.png",
    animations: "disabled",
  });
});

test("resume upload fills separate profile blocks and preserves the existing job description", async () => {
  test.skip(
    !process.env.COPILOT_LIVE_E2E,
    "Opt-in Gemini extraction with synthetic resume only.",
  );
  test.setTimeout(90000);
  const userData = mkdtempSync(join(tmpdir(), "copilot-autofill-e2e-"));
  const source =
    "Alex Example. Senior Backend Engineer. Example Labs. 8 years of experience. Skills: Java, Spring Boot, SQL, Redis. Project: Orders Platform. Built Spring Boot APIs at Example Labs. Achievement: Reduced query latency by 35%. Education: Bachelor of Technology, Example University, 2018. Certification: Oracle Certified Java Programmer. Additional background: Banking domain experience.";
  const file = join(userData, "structured-resume.docx");
  writeFileSync(file, await resumeDocx(source));
  const env = { ...process.env, COPILOT_TEST_USER_DATA: userData };
  let application = await electron.launch({ args: ["."], env });
  track(application);
  let page = await application.firstWindow();
  await expect(
    page.getByRole("heading", { name: "Overview", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Profile", exact: true }).click();
  const jobDescription =
    "A separate target job description. Leave this EXACTLY as written.";
  await page
    .getByLabel("Job description", { exact: true })
    .fill(jobDescription);
  await page.getByLabel("Answer language", { exact: true }).fill("Hindi");
  await page.getByRole("button", { name: "Save profile", exact: true }).click();
  await expect(
    page.getByText("Profile saved locally", { exact: true }),
  ).toBeVisible();
  await application.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [file],
    });
  }, file);
  await page
    .getByRole("button", { name: "Import resume", exact: true })
    .click();
  await expect
    .poll(
      () =>
        page.evaluate(
          async () => (await window.copilot.state()).profile.resumeExtractedAt,
        ),
      { timeout: 60000 },
    )
    .toBeTruthy();
  await expect(page.getByLabel("Your name", { exact: true })).toHaveValue(
    "Alex Example",
  );
  await expect(page.getByLabel("Target role", { exact: true })).toHaveValue(
    "Senior Backend Engineer",
  );
  await expect(page.getByLabel("Company", { exact: true })).toHaveValue(
    "Example Labs",
  );
  await expect(
    page.getByLabel("Experience level", { exact: true }),
  ).toHaveValue(/8 years/);
  await expect(
    page.getByLabel("Technical skills", { exact: true }),
  ).toHaveValue(/Spring Boot/);
  await expect(
    page.getByLabel("Professional summary", { exact: true }),
  ).not.toHaveValue("");
  await expect(
    page.getByLabel("Important projects", { exact: true }),
  ).toHaveValue(/Orders Platform/);
  await expect(
    page.getByLabel("Professional achievements", { exact: true }),
  ).toHaveValue(/35%/);
  await expect(page.getByLabel("Education", { exact: true })).toHaveValue(
    /Example University/,
  );
  await expect(page.getByLabel("Certifications", { exact: true })).toHaveValue(
    /Oracle/,
  );
  await expect(
    page.getByLabel("Custom instructions", { exact: true }),
  ).not.toHaveValue("");
  await expect(
    page.getByLabel("Additional experience and notes", { exact: true }),
  ).not.toHaveValue("");
  await expect(page.getByLabel("Job description", { exact: true })).toHaveValue(
    jobDescription,
  );
  await expect(page.getByLabel("Answer language", { exact: true })).toHaveValue(
    "Hindi",
  );
  await expect(
    page.getByLabel("Resume source text", { exact: true }),
  ).toBeHidden();
  await page.screenshot({
    path: "test-results/resume-structured-autofill.png",
  });
  const saved = await page.evaluate(
    async () => (await window.copilot.state()).profile,
  );
  expect(saved.resume).toContain("Alex Example");
  expect(saved.projects).not.toContain("Bachelor of Technology");
  await closeApplication(application);
  application = await electron.launch({ args: ["."], env });
  track(application);
  page = await application.firstWindow();
  await expect(
    page.getByRole("heading", { name: "Overview", exact: true }),
  ).toBeVisible();
  const restored = await page.evaluate(
    async () => (await window.copilot.state()).profile,
  );
  expect(restored).toEqual(saved);
});

test("the reported two-sum chat request and a spoken Live coding request both return implementations", async () => {
  test.skip(
    !process.env.COPILOT_LIVE_E2E,
    "Opt-in real Gemini calls; synthetic speech only.",
  );
  test.setTimeout(180000);
  const application = await electron.launch({
    args: ["."],
    env: {
      ...process.env,
      COPILOT_TEST_USER_DATA: mkdtempSync(
        join(tmpdir(), "copilot-two-sum-e2e-"),
      ),
    },
  });
  track(application);
  const page = await application.firstWindow();
  await expect(
    page.getByRole("heading", { name: "Overview", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Manual chat", exact: true }).click();
  await page.getByLabel("Chat message").fill("give two sum code");
  await page.getByRole("button", { name: "Send ↑", exact: true }).click();
  await expect(page.locator(".message.model .code")).toContainText(/twoSum/, {
    timeout: 45000,
  });
  await expect(page.locator(".message.model")).not.toContainText(
    "could not be verified against the current constraints",
  );
  await page.screenshot({ path: "test-results/two-sum-chat.png" });
  const bytes = Array.from(readFileSync("tests/fixtures/live-two-sum.wav"));
  await page.evaluate((audioBytes) => {
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext({ sampleRate: 16000 });
      const destination = context.createMediaStreamDestination();
      const source = context.createBufferSource();
      source.buffer = await context.decodeAudioData(
        new Uint8Array(audioBytes).buffer,
      );
      source.connect(destination);
      await context.resume();
      source.start(context.currentTime + 1);
      Object.assign(window, {
        testContext: context,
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
        page.evaluate(async () => (await window.copilot.state()).liveStatus),
      { timeout: 25000 },
    )
    .toBe("CONNECTED");
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const state = await window.copilot.state();
          return /(?:two|2).?sum/i.test(state.question) && !!state.answer?.code;
        }),
      { timeout: 115000 },
    )
    .toBe(true);
  const state = await page.evaluate(() => window.copilot.state());
  expect(state.error).toBeNull();
  expect(state.answer?.code).toContain("twoSum");
  expect(state.answer?.codeExplanation?.length).toBeGreaterThan(40);
  expect(
    state.floatingHistory!.find((turn) => turn.source === "chat")?.answer
      ?.codeExplanation?.length,
  ).toBeGreaterThan(40);
  expect(
    state.floatingHistory!.filter((turn) => turn.answer?.code).length,
  ).toBeGreaterThanOrEqual(2);
  await page.getByRole("button", { name: "Floating panel" }).click();
  await expect.poll(() => application.windows().length).toBe(2);
  const floating = application.windows()[1];
  await expect(
    floating.locator(".float-turn").last().locator(".float-focus-code"),
  ).toContainText("twoSum");
  await expect(
    floating.locator(".float-turn").last().locator(".float-code-walkthrough"),
  ).toContainText(/twoSum|map|seen|complement/i);
  await floating.screenshot({ path: "test-results/two-sum-live-floating.png" });
  await page.getByRole("button", { name: "Stop capture" }).click();
  await page.evaluate(() =>
    (window as unknown as { testContext: AudioContext }).testContext.close(),
  );
});

test("solid workspace passes automated accessibility checks and records local frame timing", async () => {
  test.setTimeout(90000);
  const application = await electron.launch({
    args: ["."],
    env: {
      ...process.env,
      GEMINI_API_KEY: "",
      COPILOT_TEST_USER_DATA: mkdtempSync(join(tmpdir(), "copilot-a11y-e2e-")),
    },
  });
  track(application);
  const page = await application.firstWindow();
  await expect(
    page.getByRole("heading", { name: "Overview", exact: true }),
  ).toBeVisible();
  await page.evaluate(async () => {
    await window.copilot.command({ type: "dismissError" });
    await window.copilot.command({
      type: "appearance",
      value: { mode: "solid", surfaceStrength: 1, reduceMotion: true },
    });
  });
  const checks: Record<string, unknown> = {};
  for (const name of [
    "Overview",
    "Interview",
    "Manual chat",
    "Profile",
    "Agent tools",
    "History",
    "Settings",
  ]) {
    await page.getByRole("button", { name, exact: true }).click();
    // Electron does not support Target.createTarget; the app also blocks all foreign frames.
    const result = await new AxeBuilder({ page })
      .setLegacyMode()
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    checks[name] = result.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      targets: v.nodes.map((n) => n.target),
    }));
  }
  const frames = await page.evaluate(async () => {
    const samples: number[] = [];
    let previous = performance.now();
    for (let i = 0; i < 60; i++) {
      const now = await new Promise<number>((resolve) =>
        requestAnimationFrame(resolve),
      );
      if (i > 0) samples.push(now - previous);
      previous = now;
    }
    samples.sort((a, b) => a - b);
    return {
      sampleCount: samples.length,
      medianMs: samples[Math.floor(samples.length / 2)],
      p95Ms: samples[Math.floor(samples.length * 0.95)],
      note: "One local synthetic idle-frame sample; not a universal frame-rate guarantee or an AI latency benchmark.",
    };
  });
  mkdirSync("verification", { recursive: true });
  writeFileSync(
    "verification/design-accessibility-check.json",
    JSON.stringify(
      { syntheticOnly: true, automatedChecks: checks, idleFrames: frames },
      null,
      2,
    ),
  );
  for (const [name, violations] of Object.entries(checks))
    expect(violations, name).toEqual([]);
});

test("glass layouts preserve drafts, respect reduced motion and keep compact floating controls reachable", async () => {
  const application = await electron.launch({
    args: ["."],
    env: {
      ...process.env,
      GEMINI_API_KEY: "",
      COPILOT_TEST_USER_DATA: mkdtempSync(
        join(tmpdir(), "copilot-design-e2e-"),
      ),
    },
  });
  track(application);
  const page = await application.firstWindow();
  await expect(
    page.getByRole("heading", { name: "Overview", exact: true }),
  ).toBeVisible();
  if (await page.getByRole("button", { name: "Dismiss error" }).count())
    await page.getByRole("button", { name: "Dismiss error" }).click();
  await page.getByRole("button", { name: "Profile", exact: true }).click();
  await page.getByLabel("Target role").fill("Unfinished designer draft");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByLabel("Text model").fill("gemini-draft-model");
  await page.getByRole("button", { name: "Profile", exact: true }).click();
  await expect(page.getByLabel("Target role")).toHaveValue(
    "Unfinished designer draft",
  );
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(page.getByLabel("Text model")).toHaveValue("gemini-draft-model");
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await page.getByRole("tab", { name: "Connection", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(
    page.getByRole("tab", { name: "Answer behavior" }),
  ).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowRight");
  await expect(
    page.getByRole("tab", { name: "Appearance", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await page.getByRole("radio", { name: "Solid", exact: true }).check();
  await page
    .getByRole("checkbox", { name: "Reduce motion", exact: true })
    .check();
  await page.getByRole("button", { name: "Apply appearance" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.dataset.appearance),
    )
    .toBe("solid");
  expect(
    await page.evaluate(
      () =>
        getComputedStyle(document.querySelector("nav button")!)
          .transitionDuration,
    ),
  ).toBe("0s");
  expect(
    await application.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].getBackgroundColor().toLowerCase(),
    ),
  ).toBe("#0b1018");
  await page.getByRole("radio", { name: "Glass", exact: true }).check();
  await page
    .getByRole("checkbox", { name: "Reduce motion", exact: true })
    .uncheck();
  await page.getByRole("button", { name: "Apply appearance" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.dataset.appearance),
    )
    .toBe("glass");
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(
    await page.evaluate(
      () =>
        getComputedStyle(document.querySelector("nav button")!)
          .transitionDuration,
    ),
  ).toBe("0s");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  for (const name of [
    "Overview",
    "Interview",
    "Manual chat",
    "Profile",
    "Agent tools",
    "History",
    "Settings",
  ]) {
    await page.getByRole("button", { name, exact: true }).click();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: `test-results/design-${name.toLowerCase().replaceAll(" ", "-")}.png`,
    });
  }
  await application.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setSize(800, 600),
  );
  await expect(
    page.getByRole("button", { name: "Overview", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        document.querySelector(".main-content")!.scrollWidth <=
        document.querySelector(".main-content")!.clientWidth,
    ),
  ).toBe(true);
  await page.screenshot({ path: "test-results/design-workspace-compact.png" });
  await page.getByRole("button", { name: "Floating panel" }).click();
  await expect.poll(() => application.windows().length).toBe(2);
  const floating = application.windows()[1];
  const state = await page.evaluate(() => window.copilot.state());
  const question =
    "Explain the approach, implementation and tradeoffs for the following long interview question. ".repeat(
      5,
    );
  await application.evaluate(
    ({ BrowserWindow }, { state, question }) => {
      const window = BrowserWindow.getAllWindows().find((window) =>
        window.webContents.getURL().includes("floating"),
      )!;
      window.setSize(380, 320);
      window.webContents.send("copilot:state", {
        ...state,
        question,
        answer: {
          question,
          answer: "- A direct answer.\n- An example and a tradeoff.\n".repeat(
            8,
          ),
          code: "function example() { return 42; }",
          language: "JavaScript",
          status: "success",
          category: "coding",
          keyPoints: [],
          edgeCases: [],
          timeComplexity: null,
          spaceComplexity: null,
          clarifyingNotes: null,
        },
      });
    },
    { state, question },
  );
  await expect(floating.getByLabel("Chat follow-up")).toBeVisible();
  await floating
    .getByLabel("Chat follow-up")
    .fill("A follow-up draft\n".repeat(10));
  const bounds = await floating.evaluate(() => {
    const input = document
      .querySelector(".float-chat")!
      .getBoundingClientRect();
    return {
      bottom: input.bottom,
      viewport: innerHeight,
      answerHeight: document.querySelector(".float-focus-content")!
        .clientHeight,
      overflow: document.documentElement.scrollWidth > innerWidth,
    };
  });
  expect(bounds.bottom).toBeLessThanOrEqual(bounds.viewport);
  expect(bounds.answerHeight).toBeGreaterThan(35);
  expect(bounds.overflow).toBe(false);
  await floating.screenshot({
    path: "test-results/design-floating-minimum.png",
  });
  await application.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((window) => window.webContents.getURL().includes("floating"))!
      .setSize(520, 680),
  );
  await floating.screenshot({ path: "test-results/design-floating-glass.png" });
  expect(
    await application.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().every((window) =>
        window.isContentProtected(),
      ),
    ),
  ).toBe(true);
});
const launched: ElectronApplication[] = [];
const closedApplications = new WeakSet<ElectronApplication>();
const track = (application: ElectronApplication) => {
  launched.push(application);
  application.on("close", () => closedApplications.add(application));
};

const closeApplication = async (application: ElectronApplication) => {
  closedApplications.add(application);
  await application.close();
};

test("agent tools execute local calculations/code, review corrections and retain selected materials", async () => {
  const userData = mkdtempSync(join(tmpdir(), "copilot-agent-e2e-"));
  const env = {
    ...process.env,
    GEMINI_API_KEY: "",
    COPILOT_TEST_USER_DATA: userData,
  };
  let app = await electron.launch({ args: ["."], env });
  track(app);
  let page = await app.firstWindow();
  await page.getByRole("button", { name: "Agent tools", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Agent tools" }),
  ).toBeVisible();
  await page.getByLabel("New note").fill("Use Java 17 only");
  await page.getByRole("button", { name: "Add confirmed note" }).click();
  await expect(
    page.getByText("Use Java 17 only", { exact: true }),
  ).toBeVisible();
  const noteId = await page.evaluate(
    async () => (await window.copilot.state()).agent!.notes[0].id,
  );
  // Repeated manual calls must not exhaust the Live model's six-call turn budget.
  for (let i = 0; i < 8; i++) {
    await page
      .getByRole("button", { name: "Read interview context", exact: true })
      .click();
    await expect(page.getByLabel("Tool result")).toContainText(
      "Use Java 17 only",
    );
    await expect(
      page.getByRole("button", { name: "Read interview context", exact: true }),
    ).toBeEnabled();
  }
  await page
    .getByRole("button", { name: "Propose correction", exact: true })
    .click();
  await page.getByLabel("Replacement note").fill("Use Java 21 only");
  await page
    .getByRole("button", { name: "Submit correction for review" })
    .click();
  await expect(
    page.getByRole("button", { name: "Review and activate" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      async (id) =>
        (await window.copilot.state()).agent!.notes.find((n) => n.id === id)
          ?.active,
      noteId,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "Review and activate" }).click();
  expect(
    await page.evaluate(
      async (id) =>
        (await window.copilot.state()).agent!.notes.find((n) => n.id === id)
          ?.active,
      noteId,
    ),
  ).toBe(false);
  await page.getByRole("tab", { name: "Capacity", exact: true }).click();
  await page.getByRole("button", { name: "Calculate", exact: true }).click();
  await expect(page.locator(".tool-result")).toContainText('"value": 200');
  await expect(page.locator(".tool-readable")).toContainText("200");
  await page.getByLabel("Calculation", { exact: true }).selectOption("storage");
  await page.getByRole("button", { name: "Calculate", exact: true }).click();
  await expect(page.locator(".tool-result")).toContainText(
    '"decimalGB": 88.4736',
  );
  await page.getByRole("tab", { name: "Code", exact: true }).click();
  await page.getByRole("button", { name: "Run isolated tests" }).click();
  await expect(page.locator(".tool-result")).toContainText('"passed": true');
  await expect(page.locator(".tool-readable")).toContainText("Yes");
  await page.getByRole("tab", { name: "Tool library", exact: true }).click();
  await expect(
    page.getByLabel("Available tools").locator("article"),
  ).toHaveCount(14);
  await page.screenshot({
    path: "test-results/agent-tool-library.png",
    fullPage: true,
    animations: "disabled",
  });
  await page
    .getByRole("button", { name: "Open compare approaches", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Compare approaches", exact: true }),
  ).toBeDisabled();
  await expect(
    page
      .locator(".agent-workspace > section.card")
      .getByText("Add a Gemini API key in Settings → Connection.", {
        exact: true,
      }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Materials", exact: true }).click();
  await page.getByLabel("Document name").fill("Deployment study");
  await page
    .getByLabel("Text", { exact: true })
    .fill(
      "Kubernetes deployment strategy uses rolling updates for this synthetic study document.",
    );
  await page.getByRole("button", { name: "Save selected material" }).click();
  await page.getByLabel("Search material").fill("deployment");
  await page.getByRole("button", { name: "Retrieve excerpts" }).click();
  await expect(page.locator(".tool-result")).toContainText("rolling updates");
  await page.evaluate(async () => {
    const state = await window.copilot.state();
    return window.copilot.command({
      type: "settings",
      value: { ...state.settings, retainHistory: true },
    });
  });
  await page.screenshot({
    path: "test-results/agent-tools.png",
    fullPage: true,
  });
  await closeApplication(app);
  app = await electron.launch({ args: ["."], env });
  track(app);
  page = await app.firstWindow();
  const restored = await page.evaluate(
    async () => (await window.copilot.state()).agent!,
  );
  expect(
    restored.notes.some(
      (n) => n.text === "Use Java 21 only" && n.active && n.reviewed,
    ),
  ).toBe(true);
  expect(restored.materials[0].name).toBe("Deployment study");
  await page.evaluate(async () => {
    const state = await window.copilot.state();
    return window.copilot.command({
      type: "settings",
      value: { ...state.settings, retainHistory: false },
    });
  });
  await closeApplication(app);
  app = await electron.launch({ args: ["."], env });
  track(app);
  page = await app.firstWindow();
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  const cleared = await page.evaluate(
    async () => (await window.copilot.state()).agent!,
  );
  expect(cleared.notes).toHaveLength(0);
  expect(cleared.materials).toHaveLength(1);
});
test.afterEach(async () => {
  for (const application of launched.splice(0)) {
    if (closedApplications.has(application)) continue;
    await closeApplication(application).catch(() => {});
  }
});
test("desktop startup, validation, profile persistence, chat errors and floating controls", async () => {
  const userData = mkdtempSync(join(tmpdir(), "copilot-e2e-"));
  const env = {
    ...process.env,
    GEMINI_API_KEY: "",
    COPILOT_TEST_USER_DATA: userData,
  };
  let app = await electron.launch({ args: ["."], env });
  track(app);
  let page = await app.firstWindow();
  expect(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().every((window) =>
        window.isContentProtected(),
      ),
    ),
  ).toBe(true);
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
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
  await page.getByRole("tab", { name: "Capture & privacy" }).click();
  await page
    .getByLabel("Question finalization debounce (milliseconds)")
    .fill("900");
  await page.getByRole("tab", { name: "Answer behavior" }).click();
  await page.getByLabel("Default code language").fill("Python");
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
  await expect(floating.getByLabel("Chat follow-up")).toBeVisible();
  await expect(floating.getByLabel("Capture stopped")).toBeVisible();
  await expect(
    floating.getByRole("region", { name: "Question and answer" }),
  ).toBeVisible();
  await expect(
    floating.getByRole("textbox", { name: "Manual question" }),
  ).toHaveCount(0);
  await floating.getByRole("button", { name: "Close window" }).click();
  await closeApplication(app);
  app = await electron.launch({ args: ["."], env });
  track(app);
  page = await app.firstWindow();
  await expect(
    page.getByText("Backend Engineer", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Profile", exact: true }).click();
  await expect(page.getByLabel("Your name")).toHaveValue("Practice Candidate");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "Capture & privacy" }).click();
  await expect(
    page.getByLabel("Question finalization debounce (milliseconds)"),
  ).toHaveValue("900");
  await page.getByRole("tab", { name: "Answer behavior" }).click();
  await expect(page.getByLabel("Default code language")).toHaveValue("Python");
  await page.screenshot({ path: "test-results/settings.png", fullPage: true });
  await closeApplication(app);
});

test("floating panel shows only the focused question, answer, inline code and working copy controls", async () => {
  const app = await electron.launch({
    args: ["."],
    env: {
      ...process.env,
      GEMINI_API_KEY: "",
      COPILOT_TEST_USER_DATA: mkdtempSync(
        join(tmpdir(), "copilot-float-focused-"),
      ),
    },
  });
  track(app);
  const main = await app.firstWindow();
  await main.getByRole("button", { name: "Floating panel" }).click();
  await expect.poll(() => app.windows().length).toBe(2);
  const floating = app.windows()[1];
  await expect
    .poll(() =>
      main.evaluate(() =>
        window.copilot.state().then((s) => s.floatingVisible),
      ),
    )
    .toBe(true);
  const base = await main.evaluate(() => window.copilot.state());
  expect(base.floatingVisible).toBe(true);
  const answer = {
    question: "How does a hash map handle collisions?",
    answer:
      "- Store colliding keys in the same bucket.\n- Compare keys inside that bucket before returning a value.\n- Lookup is usually O(1); many collisions can make it O(n).",
    code: "function get(bucket, key) {\n  return bucket.find(([k]) => k === key)?.[1];\n}",
    language: "JavaScript",
    keyPoints: ["Hidden coaching point"],
    category: "technical" as const,
    timeComplexity: "O(1)",
    spaceComplexity: "O(n)",
    edgeCases: ["Hidden edge case"],
    clarifyingNotes: "Hidden internal explanation",
    status: "success" as const,
  };
  await app.evaluate(
    ({ BrowserWindow }, state) => {
      const window = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().includes("floating"),
      );
      window!.webContents.send("copilot:state", state);
    },
    { ...base, question: answer.question, answer, error: null },
  );
  await expect(
    floating.getByRole("heading", { name: answer.question }),
  ).toBeVisible();
  await expect(
    floating.getByText("Store colliding keys in the same bucket.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(floating.locator(".float-focus-code")).toContainText(
    "function get",
  );
  await expect(floating.getByLabel("Code language")).toHaveValue("JavaScript");
  await expect(floating.getByLabel("Chat follow-up")).toBeVisible();
  await expect(floating.getByText("Hidden coaching point")).toHaveCount(0);
  await expect(floating.getByText("Hidden internal explanation")).toHaveCount(
    0,
  );
  await expect(
    floating.locator(".tabs, .answer-actions, .composer"),
  ).toHaveCount(0);
  await floating.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(
    floating.getByRole("button", { name: "Copied", exact: true }),
  ).toBeVisible();
  expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe(
    [answer.question, answer.answer, answer.code].join("\n\n"),
  );
  await floating
    .getByRole("button", { name: "Copy code", exact: true })
    .click();
  expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe(
    answer.code,
  );
  await floating.screenshot({ path: "test-results/floating-focused.png" });
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()
      .find((w) => w.webContents.getURL().includes("floating"))!
      .setSize(400, 560);
  });
  expect(
    await floating.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await floating.screenshot({
    path: "test-results/floating-focused-compact.png",
  });
});

test("resume upload extracts and saves facts; floating REST chat uses the default language and rewrites code", async () => {
  test.skip(
    !process.env.COPILOT_LIVE_E2E,
    "Opt-in real Gemini requests with synthetic resume only.",
  );
  test.setTimeout(150000);
  const userData = mkdtempSync(join(tmpdir(), "copilot-resume-e2e-"));
  const file = join(userData, "synthetic-resume.docx");
  writeFileSync(file, await resumeDocx());
  const env = { ...process.env, COPILOT_TEST_USER_DATA: userData };
  let app = await electron.launch({ args: ["."], env });
  track(app);
  let page = await app.firstWindow();
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  await page.getByRole("button", { name: "Profile", exact: true }).click();
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [file],
    });
  }, file);
  await page
    .getByRole("button", { name: "Import resume", exact: true })
    .click();
  await expect
    .poll(
      () =>
        page.evaluate(
          async () => (await window.copilot.state()).profile.resumeFacts.length,
        ),
      { timeout: 60000 },
    )
    .toBeGreaterThan(0);
  const extracted = await page.evaluate(() => window.copilot.state());
  expect(extracted.profile.resume).toContain(syntheticResume);
  for (const fact of extracted.profile.resumeFacts)
    expect(syntheticResume).toContain(fact.sourceQuote);
  expect(extracted.settings.retainHistory).toBe(false);
  await expect(page.getByText(/saved resume facts/)).toBeVisible();
  await page.evaluate(async () => {
    const s = await window.copilot.state();
    await window.copilot.command({
      type: "settings",
      value: { ...s.settings, defaultCodeLanguage: "Python" },
    });
  });
  await page.getByRole("button", { name: "Floating panel" }).click();
  await expect.poll(() => app.windows().length).toBe(2);
  const floating = app.windows()[1];
  await floating
    .getByLabel("Chat follow-up")
    .fill("Implement a function add(a,b) that adds two numbers.");
  await floating.getByRole("button", { name: "Send", exact: true }).click();
  await expect(floating.getByLabel("Code language").last()).toHaveValue(
    "Python",
    {
      timeout: 45000,
    },
  );
  await expect(floating.locator(".float-focus-code").last()).toContainText(
    "def add",
  );
  await floating.getByLabel("Code language").last().selectOption("JavaScript");
  await expect(floating.getByLabel("Code language").last()).toHaveValue(
    "JavaScript",
    {
      timeout: 45000,
    },
  );
  await expect(floating.getByLabel("Code language").last()).toBeEnabled({
    timeout: 45000,
  });
  await expect(floating.locator(".float-focus-code").last()).toContainText(
    "return",
  );
  await floating
    .getByLabel("Chat follow-up")
    .fill(
      "Briefly describe my documented Spring Boot project and its measured result.",
    );
  await floating.getByRole("button", { name: "Send", exact: true }).click();
  await expect
    .poll(
      () =>
        page.evaluate(
          async () =>
            (await window.copilot.state()).floatingReply?.answer ?? "",
        ),
      { timeout: 45000 },
    )
    .toMatch(/35%/);
  const state = await page.evaluate(() => window.copilot.state());
  expect(state.error).toBeNull();
  expect(state.floatingReply?.grounding?.status).toBe("evidence-linked");
  await floating.screenshot({ path: "test-results/floating-resume-chat.png" });
  await floating
    .getByLabel("Chat follow-up")
    .fill(
      "Who are you? Give a short interview introduction in first person, including your name and one relevant documented project.",
    );
  await floating.getByRole("button", { name: "Send", exact: true }).click();
  await expect
    .poll(
      () =>
        page.evaluate(
          async () =>
            (await window.copilot.state()).floatingReply?.answer ?? "",
        ),
      { timeout: 45000 },
    )
    .toMatch(/Alex Example/i);
  const introduction = (await page.evaluate(() => window.copilot.state()))
    .floatingReply!;
  expect(introduction.answer).toMatch(/\bI(?:'m|’m| am)|\bMy\b/i);
  expect(introduction.answer).not.toMatch(
    /\?|AI assistant|Gemini|Which project/i,
  );
  expect(introduction.answer).toMatch(/Spring Boot|APIs/i);
  await floating.screenshot({
    path: "test-results/floating-candidate-introduction.png",
  });
  const retained = await page.evaluate(() => window.copilot.state());
  expect(retained.floatingHistory).toHaveLength(4);
  expect(retained.floatingHistory![0].answer?.language?.toLowerCase()).toBe(
    "python",
  );
  await expect(floating.locator(".float-turn")).toHaveCount(4);
  await expect(
    floating.locator(".float-turn").last().getByRole("heading"),
  ).toBeInViewport();
  await floating
    .locator(".float-turn")
    .first()
    .getByRole("heading")
    .scrollIntoViewIfNeeded();
  await expect(
    floating.locator(".float-turn").first().getByRole("heading"),
  ).toBeInViewport();
  await floating.getByRole("button", { name: "Close window" }).click();
  await page.getByRole("button", { name: "Floating panel" }).click();
  await expect.poll(() => app.windows().length).toBe(2);
  const reopened = app.windows()[1];
  await expect(reopened.locator(".float-turn")).toHaveCount(4);
  await reopened.getByRole("button", { name: "Clear conversation" }).click();
  await expect(reopened.locator(".float-turn")).toHaveCount(0);
  expect(
    (await page.evaluate(() => window.copilot.state())).profile.resumeFacts
      .length,
  ).toBeGreaterThan(0);
  await closeApplication(app);
  app = await electron.launch({ args: ["."], env });
  track(app);
  page = await app.firstWindow();
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
  const restored = await page.evaluate(() => window.copilot.state());
  expect(restored.profile.resumeFacts).toEqual(extracted.profile.resumeFacts);
  expect(restored.settings.defaultCodeLanguage).toBe("Python");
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
  track(application);
  const page = await application.firstWindow();
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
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
  await closeApplication(application);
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
  track(application);
  const page = await application.firstWindow();
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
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
  await closeApplication(application);
});

test("known synthetic speech goes through actual Live audio, question detection and the displayed SDK answer", async () => {
  test.setTimeout(240000);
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
  track(application);
  const page = await application.firstWindow();
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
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
      { timeout: 115000 },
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
      { timeout: 65000 },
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
  await closeApplication(application);
  const reopened = await electron.launch({
    args: ["."],
    env: {
      ...process.env,
      GEMINI_API_KEY: process.env.GEMINI_API_KEY || "",
      COPILOT_TEST_USER_DATA: userData,
    },
  });
  track(reopened);
  const restored = await reopened.firstWindow();
  await expect(
    restored.getByRole("heading", { name: "Overview" }),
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
  await closeApplication(reopened);
});
