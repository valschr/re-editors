import { useLayoutEffect, useReducer, useRef } from "preact/hooks";
import type { Editor, UiState } from "./editor.ts";

/** Subscribes a component to a slice of the editor's UI state; re-renders only when the slice changes. */
export function useUi<T>(
  editor: Editor,
  select: (ui: UiState) => T,
  eq: (a: T, b: T) => boolean = Object.is,
): T {
  const [, force] = useReducer((n: number) => n + 1, 0);
  const value = select(editor.ui);
  const last = useRef(value);
  last.current = value;
  const sel = useRef(select);
  sel.current = select;
  useLayoutEffect(
    () =>
      editor.subscribe(() => {
        const next = sel.current(editor.ui);
        if (!eq(last.current, next)) force(0);
      }),
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- eq is stable per call site
    [editor],
  );
  return value;
}
