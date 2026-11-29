import type { RedocHandle } from "./ui/types.ts";

const METHODS = [
  "apply",
  "snapshot",
  "read",
  "outline",
  "undo",
  "redo",
  "flash",
  "select",
  "focus",
] as const;

/**
 * A RedocHandle that forwards every call to `get()` at call time, so it can
 * be handed out before the component has rendered and attached its ref.
 */
export function delegateHandle(get: () => RedocHandle | null | undefined): RedocHandle {
  const target = (): RedocHandle => {
    const handle = get();
    if (!handle) throw new Error("redoc: Redoc is not mounted");
    return handle;
  };
  const handle: Record<string, unknown> = {};
  for (const m of METHODS)
    handle[m] = (...args: unknown[]) => {
      const t = target();
      return (t[m] as (...a: unknown[]) => unknown).apply(t, args);
    };
  // Non-throwing: dev tools enumerate refs before mount.
  Object.defineProperty(handle, "doc", { get: () => get()?.doc });
  return handle as unknown as RedocHandle;
}
