// `@valschr/redoc/react`: React 18+ wrapper. Preact and the UI are bundled into this
// entry; the component renders a <div> and mounts the Preact Redoc into
// it. Written without JSX so it compiles with neither JSX runtime configured.
import {
  createElement,
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type ForwardRefExoticComponent,
  type RefAttributes,
} from "react";
import { h, render, type ComponentType, type Ref } from "preact";
import { delegateHandle } from "../delegate.ts";
import { Redoc as PreactRedoc } from "../ui/Redoc.tsx";
import type { RedocHandle, RedocProps as PreactProps } from "../ui/types.ts";

export * from "../core/index.ts";
export type { RedocHandle } from "../ui/types.ts";

/** Same props as the Preact component, with `className` instead of `class`. */
export interface RedocProps extends Omit<PreactProps, "class"> {
  /** Extra class on the editor root element. */
  className?: string;
}

// The Preact component takes the contract props and exposes the handle via `ref`.
const Inner = PreactRedoc as unknown as ComponentType<PreactProps & { ref?: Ref<RedocHandle> }>;

/**
 * Redoc for React. The ref gives the imperative `RedocHandle`
 * (apply, snapshot, read, outline, undo, redo, flash, select, focus) of the mounted editor.
 * Import "@valschr/redoc/styles.css" once in the app.
 */
export const Redoc: ForwardRefExoticComponent<RedocProps & RefAttributes<RedocHandle>> = forwardRef<
  RedocHandle,
  RedocProps
>(function Redoc(props, ref) {
  const host = useRef<HTMLDivElement>(null);
  const inner = useRef<{ current: RedocHandle | null }>({ current: null });

  // Delegates lazily, so the handle works even when React attaches it before
  // the Preact tree is rendered.
  useImperativeHandle(ref, () => delegateHandle(() => inner.current.current), []);

  // Re-render the Preact tree after every React render (props may have changed).
  useLayoutEffect(() => {
    const { className, ...rest } = props;
    const preactProps: PreactProps = className === undefined ? rest : { ...rest, class: className };
    render(h(Inner, { ...preactProps, ref: inner.current }), host.current!);
  });

  // Unmount the Preact tree with the React component.
  useLayoutEffect(() => {
    const el = host.current!;
    return () => render(null, el);
  }, []);

  return createElement("div", { ref: host, "data-redoc-react": "" });
});
