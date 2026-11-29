import { defineConfig } from "vite-plus";

// Workspace-wide settings: staged checks, lint and format for every app.
// App-specific build and test config lives in apps/<name>/vite.config.ts.
export default defineConfig({
  staged: {
    "*": "vp check --fix",
  },

  lint: {
    ignorePatterns: ["**/dist/**", "**/site/**"],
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
        files: [
          "apps/resheet/src/core/**",
          "apps/resheet/src/formula/**",
          "apps/redoc/src/core/**",
          "apps/reslide/src/core/**",
        ],
        rules: {
          "no-restricted-imports": [
            "error",
            {
              patterns: [
                {
                  group: ["preact", "preact/*", "**/ui/**", "../ui", "../../ui"],
                  message:
                    "core/ (and resheet's formula/) must not import UI code (see the app's AGENTS.md).",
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
    ignorePatterns: [
      "**/dist/**",
      "**/site/**",
      "pnpm-lock.yaml",
      "apps/resheet/plan.md",
      "apps/*/plan.md",
    ],
  },
});
