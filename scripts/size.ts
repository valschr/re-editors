// Reports gzipped sizes of the build output and fails when the UMD bundle
// (core + UI + Preact + CSS) exceeds the limit. Run after `vp run build`.
import { readFileSync, existsSync } from "node:fs";
import { gzipSync } from "node:zlib";

const LIMIT_BYTES = 40 * 1024;
const FILES = ["dist/resheet.umd.js", "dist/index.js", "dist/core.js", "dist/styles.css"];

const kb = (n: number) => `${(n / 1024).toFixed(2)} kB`;
let umdGzip = 0;

for (const file of FILES) {
  if (!existsSync(file)) {
    console.error(`missing ${file}; run \`vp run build\` first`);
    process.exit(1);
  }
  const raw = readFileSync(file);
  const gz = gzipSync(raw, { level: 9 }).length;
  if (file.endsWith(".umd.js")) umdGzip = gz;
  console.log(`${file.padEnd(24)} ${kb(raw.length).padStart(10)} raw ${kb(gz).padStart(10)} gzip`);
}

console.log(`\nUMD gzip ${kb(umdGzip)} of ${kb(LIMIT_BYTES)} limit`);
if (umdGzip > LIMIT_BYTES) {
  console.error("size limit exceeded");
  process.exit(1);
}
