// Packs the package as npm would publish it, extracts the tarball into a temp
// dir and checks its contents: expected files, every `exports` target present
// (with `types` listed first), and that the headless entry loads in Node.
// Run after `vp run build`.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "resheet-pack-"));
const errors: string[] = [];
const check = (ok: unknown, msg: string) => void (ok || errors.push(msg));

try {
  execFileSync("pnpm", ["pack", "--pack-destination", dir], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  const tarball = readdirSync(dir).find((f) => f.endsWith(".tgz"));
  if (!tarball) throw new Error("pnpm pack produced no tarball");
  execFileSync("tar", ["-xzf", join(dir, tarball), "-C", dir]);
  const root = join(dir, "package");
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
    exports: Record<string, string | Record<string, string>>;
    dependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
    peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  };

  for (const file of [
    "package.json",
    "README.md",
    "LICENSE",
    "dist/index.js",
    "dist/index.d.ts",
    "dist/core.js",
    "dist/core.d.ts",
    "dist/react.js",
    "dist/react.d.ts",
    "dist/styles.css",
    "styles.css.d.ts",
    "dist/resheet.umd.js",
  ])
    check(existsSync(join(root, file)), `missing ${file}`);
  check(!existsSync(join(root, "dist/artifact.html")), "dist/artifact.html must not be published");
  check(!existsSync(join(root, "src")), "src/ must not be published");

  for (const [entry, target] of Object.entries(pkg.exports)) {
    const targets = typeof target === "string" ? { default: target } : target;
    if (typeof target !== "string")
      check(Object.keys(target)[0] === "types", `exports["${entry}"]: "types" must come first`);
    for (const [cond, path] of Object.entries(targets))
      check(existsSync(join(root, path)), `exports["${entry}"].${cond} -> ${path} does not exist`);
  }

  check(
    !pkg.dependencies || !Object.keys(pkg.dependencies).length,
    "runtime dependencies must be empty",
  );
  for (const peer of ["preact", "react"]) {
    check(pkg.peerDependencies?.[peer], `peerDependencies.${peer} missing`);
    check(
      pkg.peerDependenciesMeta?.[peer]?.optional,
      `peerDependenciesMeta.${peer} must be optional`,
    );
  }

  const styles = readFileSync(join(root, "dist/styles.css"), "utf8");
  check(styles.includes(".ss-root"), "styles.css lacks the grid styles");

  // The headless entry has no peer dependencies, so it must load in plain Node.
  const core = (await import(pathToFileURL(join(root, "dist/core.js")).href)) as {
    createWorkbook?: () => { apply(ops: unknown[]): { ok: boolean } };
  };
  check(typeof core.createWorkbook === "function", "dist/core.js does not export createWorkbook");
  check(
    core.createWorkbook?.().apply([{ op: "set", range: "A1", values: [[1]] }]).ok,
    "dist/core.js createWorkbook().apply failed",
  );

  for (const bundle of ["dist/react.js", "dist/core.js"]) {
    const src = readFileSync(join(root, bundle), "utf8");
    check(
      !/from\s*"preact/.test(src),
      `${bundle} must not import preact (it is bundled or unused)`,
    );
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

if (errors.length) {
  for (const e of errors) console.error(`pack check: ${e}`);
  process.exit(1);
}
console.log("pack check: ok");
