// Script-tag build. Preact and the stylesheet are bundled in, so a page needs
// only this one file (no React or Preact from a CDN).
import { h, render } from "preact";
import css from "./ui/styles.css?inline";
import { Spreadsheet, type SpreadsheetProps } from "./index.ts";

export * from "./index.ts";
export { h, render };

if (typeof document !== "undefined" && !document.querySelector("style[data-resheet]")) {
  const style = document.createElement("style");
  style.setAttribute("data-resheet", "");
  style.textContent = css;
  document.head.append(style);
}

/** Mounts a spreadsheet into `el`. Returns a function that unmounts it. */
export function mount(el: Element, props: SpreadsheetProps = {}): () => void {
  render(h(Spreadsheet, props), el);
  return () => render(null, el);
}
