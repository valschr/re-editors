// Script-tag build. Preact and the stylesheet are bundled in, so a page needs
// only this one file (no React or Preact from a CDN).
import { h, render, type ComponentType, type Ref } from "preact";
import css from "./ui/styles.css?inline";
import { delegateHandle } from "./delegate.ts";
import { Reslide } from "./index.ts";
import type { ReslideHandle, ReslideProps } from "./ui/types.ts";

export * from "./index.ts";
export { h, render };

if (typeof document !== "undefined" && !document.querySelector("style[data-reslide]")) {
  const style = document.createElement("style");
  style.setAttribute("data-reslide", "");
  style.textContent = css;
  document.head.append(style);
}

/** What `mount()` returns: the component's imperative handle plus `unmount()`. */
export interface MountedReslide extends ReslideHandle {
  /** Removes the editor from the element. */
  unmount(): void;
}

const Inner = Reslide as unknown as ComponentType<ReslideProps & { ref?: Ref<ReslideHandle> }>;

/**
 * Mounts a slide editor into `el`. The result drives it like the
 * component's ref (apply, read, lint, snapshot, present, undo, redo, flash,
 * select, focus) and has `unmount()`.
 */
export function mount(el: Element, props: ReslideProps = {}): MountedReslide {
  const ref: { current: ReslideHandle | null } = { current: null };
  render(h(Inner, { ...props, ref }), el);
  const mounted = delegateHandle(() => ref.current) as MountedReslide;
  mounted.unmount = () => render(null, el);
  return mounted;
}
