// Script-tag build. Preact and the stylesheet are bundled in, so a page needs
// only this one file (no React or Preact from a CDN).
import { h, render, type ComponentType, type Ref } from "preact";
import css from "./ui/styles.css?inline";
import chromeCss from "./ui/chrome.css?inline";
import { delegateHandle } from "./delegate.ts";
import { Spreadsheet } from "./index.ts";
import type { SpreadsheetHandle, SpreadsheetProps } from "./ui/types.ts";

export * from "./index.ts";
export { h, render };

if (typeof document !== "undefined" && !document.querySelector("style[data-resheet]")) {
  const style = document.createElement("style");
  style.setAttribute("data-resheet", "");
  style.textContent = css + chromeCss;
  document.head.append(style);
}

/** What `mount()` returns: the component's imperative handle plus `unmount()`. */
export interface MountedSpreadsheet extends SpreadsheetHandle {
  /** Removes the spreadsheet from the element. */
  unmount(): void;
}

const Inner = Spreadsheet as unknown as ComponentType<
  SpreadsheetProps & { ref?: Ref<SpreadsheetHandle> }
>;

/**
 * Mounts a spreadsheet into `el`. The result drives it like the component's
 * ref (apply, read, snapshot, undo, redo, select, focus) and has `unmount()`.
 */
export function mount(el: Element, props: SpreadsheetProps = {}): MountedSpreadsheet {
  const ref: { current: SpreadsheetHandle | null } = { current: null };
  render(h(Inner, { ...props, ref }), el);
  const mounted = delegateHandle(() => ref.current) as MountedSpreadsheet;
  mounted.unmount = () => render(null, el);
  return mounted;
}
