// Writes dist/artifact.html: examples/umd.html with dist/reslide.umd.js inlined
// into a <script> tag, so the page is one self-contained file. This is the
// "inline the UMD into an HTML artifact" path from plan.md (before the package
// is on npm). Run after `vp run build`.
import { readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const TAG = '<script src="../dist/reslide.umd.js"></script>';
const page = readFileSync("examples/umd.html", "utf8");
if (!page.includes(TAG)) throw new Error(`examples/umd.html must contain ${TAG}`);

// "</script" inside the bundle would end the inline script early.
const umd = readFileSync("dist/reslide.umd.js", "utf8").replaceAll("</script", "<\\/script");
const html = page
  .replace(/\s*<!--[\s\S]*?-->/, "")
  .replace(TAG, () => `<script>\n${umd}\n</script>`);

// The page must not fetch anything: no remote scripts, styles, fonts or images.
// Checked on the page around the bundle (the bundle's own HTML templates, used
// for copying, contain href="${...}").
const remote = page.replace(TAG, "").match(/\b(?:src|href)\s*=\s*["'](?!#|data:)[^"']+/g);
if (remote) throw new Error(`artifact page references external resources: ${remote.join(", ")}`);

writeFileSync("dist/artifact.html", html);
const kb = (n: number) => `${(n / 1024).toFixed(1)} kB`;
console.log(
  `wrote dist/artifact.html (${kb(html.length)}, ${kb(gzipSync(html).length)} gzip); open it from file:// or paste it into an HTML artifact`,
);
