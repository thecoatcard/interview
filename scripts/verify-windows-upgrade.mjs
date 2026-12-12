import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { _electron as electron } from "playwright";

assert.equal(process.platform, "win32");
const baseline = "0.8.6";
const candidate = JSON.parse(await readFile("package.json", "utf8")).version;
const baselineName = "Interview-Copilot-Setup-0.8.6-x64.exe";
const baselineSha256 = "f8387b570c6b27e353d1f0c9daafb1b9d76e1ff972cca49401413e840901e489";
assert.match(candidate, /^\d+\.\d+\.\d+$/);
assert.notEqual(candidate, baseline);
const candidateName = "Interview-Copilot-Setup-" + candidate + "-x64.exe";
const root = await mkdtemp(join(tmpdir(), "interview-upgrade-"));
const installDir = join(root, "app");
const exe = join(installDir, "Interview Copilot.exe");
const markerName = "ci-upgrade-profile-marker";
const feedConfig = join(installDir, "resources", "app-update.yml");
let activeApp;
const files = new Map([
  ["latest.yml", resolve("release/latest.yml")],
  [candidateName, resolve("release", candidateName)],
  [candidateName + ".blockmap", resolve("release", candidateName + ".blockmap")],
]);
const seen = new Set();

async function downloadBaseline() {
  const url = "https://github.com/thecoatcard/interview/releases/download/v" + baseline + "/" + baselineName;
  const dest = join(root, baselineName);
  const args = ["--fail", "--location", "--silent", "--show-error", "--retry", "2", "--max-time", "120", "--output", dest, url];
  await run("curl.exe", args);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(dest)) hash.update(chunk);
  assert.equal(hash.digest("hex"), baselineSha256, "baseline installer digest");
  return dest;
}

function run(file, args) {
  return new Promise((ok, fail) => {
    const p = spawn(file, args, { windowsHide: true, stdio: "inherit", timeout: 130_000 });
    p.once("error", fail);
    p.once("exit", (code) => code === 0 ? ok() : fail(new Error(basename(file) + " exit " + code)));
  });
}

async function until(check, description, timeout = 90_000) {
  const stop = Date.now() + timeout;
  while (Date.now() < stop) {
    if (await check()) return;
    await sleep(500);
  }
  throw new Error("Timed out: " + description);
}

const server = createServer(async (req, res) => {
  const name = new URL(req.url, "http://localhost").pathname.slice(1);
  const file = files.get(name);
  if (!file || !["GET", "HEAD"].includes(req.method)) {
    res.writeHead(404).end();
    return;
  }
  try {
    const { size } = await stat(file);
    seen.add(name);
    const match = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || "");
    const start = match ? Number(match[1]) : 0;
    const end = match && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
    if (start > end || end >= size || (req.headers.range && !match)) {
      res.writeHead(416, { "Content-Range": "bytes */" + size }).end();
      return;
    }
    const status = match ? 206 : 200;
    if (status === 200) console.log(req.method + " /" + name + " -> 200");
    const headers = { "Content-Length": end - start + 1, "Content-Type": "application/octet-stream", "Accept-Ranges": "bytes" };
    if (match) headers["Content-Range"] = "bytes " + start + "-" + end + "/" + size;
    res.writeHead(status, headers);
    if (req.method === "HEAD") res.end();
    else createReadStream(file, { start, end }).on("error", () => res.destroy()).pipe(res);
  } catch {
    res.writeHead(500).end();
  }
});

try {
  const installer = await downloadBaseline();
  assert.ok(!installDir.includes(" "), "NSIS /D argument requires an unquoted test path");
  await run(installer, ["/S", "/currentuser", "/D=" + installDir]);
  await stat(exe);
  assert.match(await readFile(feedConfig, "utf8"), /provider:\s*github/);
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const feed = "http://127.0.0.1:" + server.address().port;
  await writeFile(feedConfig, "provider: generic\nurl: " + feed + "\nuseMultipleRangeRequest: false\nupdaterCacheDirName: interview-copilot-upgrade-ci\n");
  activeApp = await electron.launch({ executablePath: exe, timeout: 35_000 });
  const page = await activeApp.firstWindow({ timeout: 35_000 });
  await page.waitForFunction(() => Boolean(globalThis.copilot?.updates));
  const identity = await activeApp.evaluate(({ app }) => ({ version: app.getVersion(), path: app.getPath("userData"), packaged: app.isPackaged }));
  assert.equal(identity.version, baseline);
  assert.equal(identity.packaged, true, "baseline must be packaged");
  const marker = join(identity.path, markerName);
  await writeFile(marker, "retained");
  const checkResult = await page.evaluate(() => globalThis.copilot.updates.check());
  assert.ok(checkResult.ok, checkResult.error);
  const checked = checkResult.value;
  console.log("Check returned:", checked.state, checked.version, checked.latest ?? "(no latest)");
  let last = "";
  try {
    await until(async () => {
      const result = await page.evaluate(() => globalThis.copilot.updates.status());
      assert.ok(result.ok, result.error);
      const status = result.value;
      const summary = JSON.stringify({ state: status.state, version: status.version, latest: status.latest, message: status.message });
      if (summary !== last) console.log("Updater:", summary);
      last = summary;
      if (["error", "unavailable", "uptodate"].includes(status.state)) throw new Error("Unexpected baseline updater reply: " + summary);
      return status.state === "ready" && status.latest === candidate;
    }, "0.8.7 update download", 150_000);
  } finally {
    console.log("Loopback files requested:", [...seen].join(", ") || "(none)");
  }
  assert.ok(seen.has("latest.yml") && seen.has(candidateName), "loopback feed served manifest and installer");
  console.log("0.8.6 updater downloaded and verified exact " + candidate + " bytes.");
  // A normal quit exercises the shipping autoInstallOnAppQuit path in silent mode.
  const closing = activeApp.waitForEvent("close", { timeout: 30_000 });
  await activeApp.evaluate(({ app }) => { setTimeout(() => app.quit(), 100); });
  await closing;
  activeApp = undefined;
  await until(async () => /provider:\s*github/.test(await readFile(feedConfig, "utf8").catch(() => "")), "upgraded package restoring its GitHub provider", 150_000);
  await sleep(3_000);
  activeApp = await electron.launch({ executablePath: exe, timeout: 35_000 });
  const upgraded = await activeApp.firstWindow({ timeout: 35_000 });
  await upgraded.waitForFunction(() => Boolean(globalThis.copilot?.updates));
  const after = await activeApp.evaluate(({ app }) => ({ version: app.getVersion(), path: app.getPath("userData") }));
  assert.deepEqual(after, { version: candidate, path: identity.path });
  assert.equal(await readFile(marker, "utf8"), "retained");
  console.log("Installed upgrade verified: " + baseline + " → " + candidate + "; profile directory retained.");
} finally {
  await activeApp?.close().catch(() => {});
  server.closeAllConnections();
  server.close();
}
