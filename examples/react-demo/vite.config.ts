import { defineConfig } from "vite-plus";

// `vp dev examples/react-demo` loads this file (Vite looks for the config in
// the served root). The library source (src/ui) is Preact JSX, so Preact stays
// the default runtime; main.tsx switches to React with its @jsxImportSource pragma.
export default defineConfig({
  oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
  // Own optimizer cache, so it can run next to the Preact demo.
  cacheDir: "../../node_modules/.vite-react-demo",
});
