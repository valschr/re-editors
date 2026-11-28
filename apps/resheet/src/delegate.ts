import type { SpreadsheetHandle } from "./ui/types.ts";

const METHODS = [
  "apply",
  "snapshot",
  "read",
  "undo",
  "redo",
  "select",
  "focus",
  "flash",
  "applyAsync",
] as const;

/**
 * A SpreadsheetHandle that forwards every call to `get()` at call time, so it
 * can be handed out before the component has rendered and attached its ref.
 */
export function delegateHandle(get: () => SpreadsheetHandle | null | undefined): SpreadsheetHandle {
  const target = (): SpreadsheetHandle => {
    const handle = get();
    if (!handle) throw new Error("resheet: Spreadsheet is not mounted");
    return handle;
  };
  const handle: Record<string, unknown> = {};
  for (const m of METHODS)
    handle[m] = (...args: unknown[]) => {
      const t = target();
      return (t[m] as (...a: unknown[]) => unknown).apply(t, args);
    };
  // Non-enumerable and non-throwing: dev tools enumerate refs before mount.
  Object.defineProperty(handle, "workbook", { get: () => get()?.workbook });
  return handle as unknown as SpreadsheetHandle;
}
