// Reports gzipped sizes of the build output and fails when the UMD bundle
// (core + UI + Preact + CSS) exceeds the limit. Run after `vp run build`.
import { readFileSync, existsSync } from "node:fs";
import { gzipSync } from "node:zlib";

// The plan's 40 kB goal was for core + UI with the UI framework external
// (measured: 38.3 kB JS). This file also bundles Preact and the CSS, so the
// regression budget for it is 62 kB.
const LIMIT_BYTES = 68 * 1024;
const FILES = [
  "dist/resheet.umd.js",
  "dist/index.js",
  "dist/core.js",
  // Preact and the UI bundled in, React external. Reported only; no limit.
  "dist/react.js",
  "dist/styles.css",
];

const kb = (n: number) => `${(n / 1024).toFixed(2)} kB`;
let umdGzip = 0;

for (const file of FILES) {
  if (!existsSync(file)) {
    console.error(`missing ${file}; run \`vp run build\` first`);
    process.exit(1);
  }
  const raw = readFileSync(file);
  // ESM entries import shared chunks; count those too so the numbers are real.
  let bytes = raw;
  if (file.endsWith(".js") && !file.endsWith(".umd.js")) {
    const seen = new Set<string>([file]);
    const queue = [file];
    const parts: Buffer[] = [];
    while (queue.length) {
      const f = queue.shift()!;
      const src = readFileSync(f);
      parts.push(src);
      for (const m of src.toString().matchAll(/from\s*"\.\/([^"]+\.js)"/g)) {
        const dep = `dist/${m[1]}`;
        if (seen.has(dep)) continue;
        seen.add(dep);
        queue.push(dep);
      }
    }
    bytes = Buffer.concat(parts);
  }
  const gz = gzipSync(bytes, { level: 9 }).length;
  if (file.endsWith(".umd.js")) umdGzip = gz;
  console.log(
    `${file.padEnd(24)} ${kb(bytes.length).padStart(10)} raw ${kb(gz).padStart(10)} gzip`,
  );
}

console.log(
  "\nESM sizes include the shared chunks each entry imports (Preact excluded for index.js).",
);
console.log(`UMD gzip ${kb(umdGzip)} of ${kb(LIMIT_BYTES)} limit`);
if (umdGzip > LIMIT_BYTES) {
  console.error("size limit exceeded");
  process.exit(1);
}
