import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { build } from "esbuild";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { readResume } from "../src/services/interview/resume-file";
import { resumeDocx, resumePdf, syntheticResume } from "./resume-fixtures";
describe("bounded local resume parsing", () => {
  let folder: string;
  const worker = resolve("dist/test-resume-worker.cjs");
  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), "copilot-resume-parser-"));
    await build({
      entryPoints: ["src/services/interview/resume-worker.ts"],
      bundle: true,
      platform: "node",
      format: "cjs",
      outfile: worker,
      external: ["pdfjs-dist"],
    });
  });
  afterAll(async () => {
    if (folder) await rm(folder, { recursive: true, force: true });
  });
  it.each(["txt", "md", "docx", "pdf"])(
    "extracts synthetic %s documents",
    async (extension) => {
      const file = join(folder, "resume." + extension);
      await writeFile(
        file,
        extension === "pdf"
          ? resumePdf()
          : extension === "docx"
            ? await resumeDocx()
            : syntheticResume,
      );
      expect((await readResume(file, worker)).replace(/\s+/g, " ")).toContain(
        syntheticResume,
      );
    },
  );
  it("rejects unreadable PDFs and empty files with safe errors", async () => {
    const file = join(folder, "broken.pdf");
    await writeFile(file, "not a valid PDF");
    await expect(readResume(file, worker)).rejects.toThrow(
      /read resume|parsing failed/i,
    );
    await writeFile(join(folder, "empty.txt"), " ");
    await expect(readResume(join(folder, "empty.txt"), worker)).rejects.toThrow(
      "No readable resume text",
    );
  });
  it("rejects oversized and unsupported documents", async () => {
    const file = join(folder, "large.txt");
    await writeFile(file, Buffer.alloc(10 * 1024 * 1024 + 1));
    await expect(readResume(file, worker)).rejects.toThrow("under 10 MB");
    const other = join(folder, "resume.html");
    await writeFile(other, syntheticResume);
    await expect(readResume(other, worker)).rejects.toThrow("Choose a PDF");
  });
});
