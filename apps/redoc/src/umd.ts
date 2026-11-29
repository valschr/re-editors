// Script-tag build. Preact and the stylesheet are bundled in, so a page needs
// only this one file (no React or Preact from a CDN).
import { h, render, type ComponentType, type Ref } from "preact";
import css from "./ui/styles.css?inline";
import { delegateHandle } from "./delegate.ts";
import { Redoc } from "./index.ts";
import type { RedocHandle, RedocProps } from "./ui/types.ts";

export * from "./index.ts";
export { h, render };

if (typeof document !== "undefined" && !document.querySelector("style[data-redoc]")) {
  const style = document.createElement("style");
  style.setAttribute("data-redoc", "");
  style.textContent = css;
  document.head.append(style);
}

/** What `mount()` returns: the component's imperative handle plus `unmount()`. */
export interface MountedRedoc extends RedocHandle {
  /** Removes the editor from the element. */
  unmount(): void;
}

const Inner = Redoc as unknown as ComponentType<RedocProps & { ref?: Ref<RedocHandle> }>;

/**
 * Mounts a document editor into `el`. The result drives it like the
 * component's ref (apply, read, outline, snapshot, undo, redo, flash, select,
 * focus) and has `unmount()`.
 */
export function mount(el: Element, props: RedocProps = {}): MountedRedoc {
  const ref: { current: RedocHandle | null } = { current: null };
  render(h(Inner, { ...props, ref }), el);
  const mounted = delegateHandle(() => ref.current) as MountedRedoc;
  mounted.unmount = () => render(null, el);
  return mounted;
}
