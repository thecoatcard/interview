import { parentPort, workerData } from "node:worker_threads";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { extname, dirname, resolve } from "node:path";
import mammoth from "mammoth";
import yauzl from "yauzl";

async function checkDocx(buffer: Buffer) {
  await new Promise<void>((resolve, reject) => {
    yauzl.fromBuffer(
      buffer,
      { lazyEntries: true, validateEntrySizes: true },
      (error, zip) => {
        if (error || !zip) return reject(new Error("Invalid DOCX file."));
        let entries = 0,
          expanded = 0;
        zip.on("error", () => reject(new Error("Invalid DOCX archive.")));
        zip.on("end", resolve);
        zip.on("entry", (entry: yauzl.Entry) => {
          expanded += entry.uncompressedSize;
          if (++entries > 3000 || expanded > 30 * 1024 * 1024) {
            zip.close();
            reject(new Error("DOCX document is too large to extract."));
            return;
          }
          zip.readEntry();
        });
        zip.readEntry();
      },
    );
  });
}
async function run() {
  const buffer = await readFile(workerData.path as string);
  if (buffer.length > 10 * 1024 * 1024)
    throw new Error("Resume must be under 10 MB.");
  const extension = extname(workerData.path as string).toLowerCase();
  let text: string;
  if (extension === ".pdf") {
    const require = createRequire(__filename);
    const pdf = await import(
      pathToFileURL(require.resolve("pdfjs-dist/legacy/build/pdf.mjs")).href
    );
    pdf.GlobalWorkerOptions.workerSrc = pathToFileURL(
      require.resolve("pdfjs-dist/legacy/build/pdf.worker.mjs"),
    ).href;
    const assets = resolve(
      dirname(require.resolve("pdfjs-dist/legacy/build/pdf.mjs")),
      "../..",
    );
    const task = pdf.getDocument({
      data: new Uint8Array(buffer),
      isEvalSupported: false,
      useSystemFonts: false,
      disableFontFace: true,
      standardFontDataUrl: resolve(assets, "standard_fonts") + "/",
      cMapUrl: resolve(assets, "cmaps") + "/",
      cMapPacked: true,
      verbosity: 0,
    });
    const document = await task.promise;
    try {
      if (document.numPages > 50)
        throw new Error("Resume PDF must have at most 50 pages.");
      const pages: string[] = [];
      for (let page = 1; page <= document.numPages; page++) {
        const content = await (await document.getPage(page)).getTextContent();
        pages.push(
          content.items
            .map(
              (item: { str?: string; hasEOL?: boolean }) =>
                (item.str ?? "") + (item.hasEOL ? "\n" : " "),
            )
            .join(""),
        );
        if (pages.join("\n").length > 30000)
          throw new Error("Resume text exceeds 30,000 characters.");
      }
      text = pages.join("\n\n");
    } finally {
      await task.destroy();
    }
  } else if (extension === ".docx") {
    await checkDocx(buffer);
    text = (await mammoth.extractRawText({ buffer })).value;
  } else if ([".txt", ".md"].includes(extension))
    text = buffer.toString("utf8");
  else throw new Error("Choose a PDF, DOCX, TXT or Markdown resume.");
  if (text.length > 30000)
    throw new Error("Resume text exceeds 30,000 characters.");
  if (text.trim().length < 20)
    throw new Error(
      "No readable resume text found. For a scanned PDF, export a searchable PDF or use DOCX/TXT.",
    );
  return text.trim();
}
void run()
  .then((text) => parentPort?.postMessage({ text }))
  .catch((error: unknown) => {
    const message =
      error instanceof Error ? error.message : "Unable to read resume.";
    parentPort?.postMessage({
      error: /Resume |resume|DOCX|readable|Choose/.test(message)
        ? message
        : "Unable to read resume. Check the file is readable and not password protected.",
    });
  });
