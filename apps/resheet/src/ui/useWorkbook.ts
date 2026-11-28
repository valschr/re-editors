// oxlint-disable react/immutability -- latest-callback ref
// Subscribes a component to a workbook and re-renders it after every change.

import { useLayoutEffect, useReducer, useRef } from "preact/hooks";
import type { ChangeEvent, Workbook } from "../core/index.ts";

/** Returns `wb.version`; `onEvent` (latest closure) runs before each re-render. */
export function useWorkbook(wb: Workbook, onEvent?: (e: ChangeEvent) => void): number {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const cb = useRef(onEvent);
  cb.current = onEvent;
  useLayoutEffect(
    () =>
      wb.subscribe((e) => {
        cb.current?.(e);
        bump(0);
      }),
    [wb],
  );
  return wb.version;
}
