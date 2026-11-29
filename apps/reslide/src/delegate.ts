import type { ReslideHandle } from "./ui/types.ts";

const METHODS = [
  "apply",
  "snapshot",
  "read",
  "lint",
  "present",
  "undo",
  "redo",
  "select",
  "flash",
  "focus",
] as const;

/**
 * A ReslideHandle that forwards every call to `get()` at call time, so it can
 * be handed out before the component has rendered and attached its ref.
 * Copied from redoc's delegate.ts (a kit candidate, plan.md open question 3).
 */
export function delegateHandle(get: () => ReslideHandle | null | undefined): ReslideHandle {
  const target = (): ReslideHandle => {
    const handle = get();
    if (!handle) throw new Error("reslide: Reslide is not mounted");
    return handle;
  };
  const handle: Record<string, unknown> = {};
  for (const m of METHODS)
    handle[m] = (...args: unknown[]) => {
      const t = target();
      return (t[m] as (...a: unknown[]) => unknown).apply(t, args);
    };
  // Non-throwing: dev tools enumerate refs before mount.
  Object.defineProperty(handle, "deck", { get: () => get()?.deck });
  return handle as unknown as ReslideHandle;
}
