// Packs the package as npm would publish it, extracts the tarball into a temp
// dir and checks its contents: expected files, every `exports` target present
// (with `types` listed first), and that the headless entry loads in Node.
// Run after `vp run build`.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "reslide-pack-"));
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
    "dist/reslide.umd.js",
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
  check(styles.includes(".sl-root"), "styles.css lacks the editor styles");

  // The headless entry has no peer dependencies, so it must load in plain Node.
  const core = (await import(pathToFileURL(join(root, "dist/core.js")).href)) as {
    createDeck?: () => { apply(ops: unknown[]): { ok: boolean }; toPPTX(): Promise<Uint8Array> };
  };
  check(typeof core.createDeck === "function", "dist/core.js does not export createDeck");
  const deck = core.createDeck?.();
  check(
    deck?.apply([{ op: "addSlide", layout: "title-body", content: { title: "Hi", body: "- one" } }])
      .ok,
    "dist/core.js createDeck().apply failed",
  );
  const pptx = deck ? await deck.toPPTX() : new Uint8Array();
  check(pptx[0] === 0x50 && pptx[1] === 0x4b, "dist/core.js toPPTX() did not return a zip");

  // The private workspace kit (STACK.md) must be inlined, never imported.
  for (const f of readdirSync(join(root, "dist")).filter((f) => f.endsWith(".js")))
    check(
      !readFileSync(join(root, "dist", f), "utf8").includes("@valschr/kit"),
      `dist/${f} imports @valschr/kit`,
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
