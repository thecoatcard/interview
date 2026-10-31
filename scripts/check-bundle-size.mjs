/**
 * Bundle-size guard (Q5 quick win).
 *
 * Measures the gzipped size of every renderer asset emitted by `vite build`
 * and fails if the total (or any single asset) exceeds the Plan.md budget.
 * Success metric (Plan.md §9): "Bundle size (renderer) <5 MB gzipped".
 *
 * Usage:
 *   node scripts/check-bundle-size.mjs [distDir] [budgetMb]
 *
 * Exits non-zero on regression so CI can block the merge.
 */
import { createReadStream } from "node:fs";
import { createGzip } from "node:zlib";
import { pipeline } from "node:stream/promises";
import { Writable } from "node:stream";
import { readdir } from "node:fs/promises";
import { join } from "node:path";

const DIST_DIR = process.argv[2] ?? "dist/renderer";
const BUDGET_MB = Number(process.argv[3] ?? 5);
const BUDGET_BYTES = BUDGET_MB * 1024 * 1024;

async function gzipSize(filePath) {
  const chunks = [];
  await pipeline(
    createReadStream(filePath),
    createGzip(),
    new Writable({
      write(chunk, encoding, callback) {
        chunks.push(chunk);
        callback();
      },
    }),
  );
  return Buffer.concat(chunks).byteLength;
}

async function collectAssetFiles(dir, out = []) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) await collectAssetFiles(full, out);
    else if (/\.(js|css)$/i.test(entry.name)) out.push(full);
  }
  return out;
}

async function main() {
  const files = await collectAssetFiles(DIST_DIR);
  if (!files.length) {
    console.error(`No renderer assets found in ${DIST_DIR}. Run \`vite build\` first.`);
    process.exit(1);
  }

  let total = 0;
  const failures = [];
  for (const file of files) {
    const size = await gzipSize(file);
    total += size;
    const label = `${(size / 1024 / 1024).toFixed(2)} MB`;
    const relative = file.slice(DIST_DIR.length + 1);
    if (size > BUDGET_BYTES) failures.push(`  ${relative}: ${label} (over ${BUDGET_MB} MB budget)`);
    else console.log(`  ${relative}: ${label}`);
  }

  console.log(`\nTotal renderer bundle (gzipped): ${(total / 1024 / 1024).toFixed(2)} MB`);
  console.log(`Budget: ${BUDGET_MB} MB`);

  if (total > BUDGET_BYTES) {
    failures.unshift(`TOTAL: ${(total / 1024 / 1024).toFixed(2)} MB exceeds ${BUDGET_MB} MB budget.`);
    console.error("\nBundle-size regression detected:\n" + failures.join("\n"));
    process.exit(1);
  }

  console.log("\nBundle size within budget.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
