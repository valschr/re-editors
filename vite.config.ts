import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { defineConfig } from "vite-plus";

/**
 * Whitespace-level CSS minifier for the inlined UMD stylesheet: drops comments,
 * collapses whitespace, removes it around `{ } ; ,` and after a declaration's
 * `:`, and drops the last `;` in a block. Safe for our stylesheets: they have
 * no strings or selectors where that whitespace is significant (a space after
 * `:` only ever follows a property name).
 */
function minifyCss(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*([{};,])\s*/g, "$1")
    .replace(/:\s+/g, ":")
    .replace(/;}/g, "}")
    .trim();
}

/**
 * Rolldown plugin for the UMD build. `import css from "./x.css?inline"` yields
 * the minified stylesheet as a string (src/umd.ts injects it); a plain
 * `import "./x.css"` becomes an empty module, so the build emits no CSS file.
 *
 * Injection lives in src/umd.ts rather than here because the package.json
 * `sideEffects` field would otherwise tree-shake a side-effect-only module.
 */
function inlineCss() {
  // Virtual ids must not mention "css", or the built-in CSS pipeline claims them.
  const PREFIX = "\0resheet-style:";
  return {
    name: "resheet:inline-css",
    resolveId(source: string, importer?: string) {
      if (!importer || !/\.css(\?inline)?$/.test(source)) return null;
      const inline = source.endsWith("?inline");
      const path = resolve(dirname(importer), source.replace(/\?inline$/, ""));
      return `${PREFIX}${inline ? "inline" : "plain"}:${Buffer.from(path).toString("base64url")}`;
    },
    async load(id: string) {
      if (!id.startsWith(PREFIX)) return null;
      const [mode, encoded] = id.slice(PREFIX.length).replace(/\?.*$/, "").split(":");
      if (mode !== "inline") return { code: "export {};", moduleType: "js" as const };
      const css = minifyCss(await readFile(Buffer.from(encoded!, "base64url").toString(), "utf8"));
      return { code: `export default ${JSON.stringify(css)};`, moduleType: "js" as const };
    },
  };
}

export default defineConfig({
  staged: {
    "*": "vp check --fix",
  },

  // `vp dev` serves examples/demo; JSX is compiled by Oxc using tsconfig's jsxImportSource.
  oxc: {
    jsx: { runtime: "automatic", importSource: "preact" },
  },

  pack: [
    // ESM for bundlers: `@valschr/resheet`, `@valschr/resheet/core`, `@valschr/resheet/styles.css`.
    {
      entry: { index: "src/index.ts", core: "src/core/index.ts" },
      format: "esm",
      platform: "neutral",
      target: "es2022",
      dts: { generator: "tsgo" },
      deps: { neverBundle: [/^preact(\/|$)/] },
      css: { fileName: "styles.css", minify: true },
      clean: true,
    },
    // UMD for script tags and artifacts: Preact and CSS are bundled in.
    {
      entry: { resheet: "src/umd.ts" },
      format: "umd",
      globalName: "Resheet",
      platform: "browser",
      // es2022 keeps class fields native (no helper calls); dropping comments
      // removes the ~280 /* @__PURE__ */ annotations the JSX output carries.
      target: "es2022",
      minify: true,
      outputOptions: { comments: false },
      clean: false,
      deps: { alwaysBundle: [/^preact(\/|$)/], onlyBundle: [/^preact(\/|$)/] },
      outExtensions: () => ({ js: ".js" }),
      plugins: [inlineCss()],
    },
    // `@valschr/resheet/react`: Preact and the UI bundled in, React external. Styles come
    // from `@valschr/resheet/styles.css`; any CSS import becomes an empty module here.
    {
      entry: { react: "src/react/index.tsx" },
      format: "esm",
      platform: "neutral",
      target: "es2022",
      clean: false,
      dts: { generator: "tsgo" },
      deps: {
        alwaysBundle: [/^preact(\/|$)/],
        onlyBundle: [/^preact(\/|$)/],
        neverBundle: [/^react(\/|$)/, /^react-dom(\/|$)/],
      },
      plugins: [inlineCss()],
    },
  ],

  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "core",
          include: ["src/core/**/*.test.ts", "src/formula/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        extends: true,
        test: {
          name: "ui",
          include: ["src/ui/**/*.test.{ts,tsx}", "src/react/**/*.test.tsx", "src/*.test.{ts,tsx}"],
          environment: "happy-dom",
        },
      },
    ],
  },

  lint: {
    ignorePatterns: ["dist/**"],
    plugins: ["typescript", "unicorn", "oxc", "import", "react"],
    options: {
      typeAware: true,
      typeCheck: true,
    },
    rules: {
      "no-eval": "error",
      "no-new-func": "error",
      "react/react-in-jsx-scope": "off",
    },
    overrides: [
      {
        // Architecture rule: the headless core and formula engine stay free of UI code.
        files: ["src/core/**", "src/formula/**"],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              patterns: [
                {
                  group: ["preact", "preact/*", "**/ui/**", "../ui", "../../ui"],
                  message: "core/ and formula/ must not import UI code (see AGENTS.md).",
                },
              ],
            },
          ],
          "no-restricted-globals": ["error", "window", "document", "navigator", "HTMLElement"],
        },
      },
    ],
  },

  fmt: {
    ignorePatterns: ["dist/**", "pnpm-lock.yaml", "plan.md"],
  },
});
