import type { ApplyOptions, ApplyResult, Doc, OutlineItem, ReadOptions } from "../core/document.ts";
import type { Op } from "../core/ops.ts";
import type { DocSnapshot } from "../core/snapshot.ts";

/**
 * Imperative handle exposed through the Redoc `ref` (the agent's and host's
 * channel). It is not limited by `readOnly`: apply, undo and redo here change
 * the document even when people cannot edit it.
 */
export interface RedocHandle {
  readonly doc: Doc;
  /** Applies ops; pass `{ origin: "agent" }` so change events can tell agent edits apart. */
  apply(ops: Op[] | Op, opts?: ApplyOptions): ApplyResult;
  snapshot(): DocSnapshot;
  /** Markdown with block ids as comments (see Doc.read). */
  read(opts?: ReadOptions): string;
  outline(): OutlineItem[];
  undo(): boolean;
  redo(): boolean;
  /** Briefly highlights blocks, e.g. what an agent just changed: `flash(result.changed)`. Default 1500 ms. */
  flash(ids: string | readonly string[], opts?: { duration?: number }): void;
  /** Scrolls to a block and puts the caret at its end (or selects it, for dividers and images). */
  select(id: string): void;
  focus(): void;
}

export interface RedocProps {
  /** A document created with createDoc(); takes precedence over initialSnapshot. */
  doc?: Doc;
  /** Used to create a document when `doc` is not given. */
  initialSnapshot?: DocSnapshot;
  /**
   * Called after every change (apply, undo, redo) with a fresh snapshot, the
   * ops applied (if any), and what caused it: `origin` is "user" for edits made
   * in the UI, or the origin passed to `apply`.
   */
  onChange?: (
    snapshot: DocSnapshot,
    ops: Op[] | undefined,
    info: { source: "apply" | "undo" | "redo" | "load"; origin?: string },
  ) => void;
  /**
   * Blocks editing by people (typing, paste, toolbar). It does not restrict
   * the handle or the document: agents and host code can still apply ops.
   */
  readOnly?: boolean;
  /** Pixel height (number), any CSS length, or "auto" to grow with the content (default). */
  height?: number | string;
  /** Extra class on the root element. */
  class?: string;
  /** Show the toolbar (default true; hidden when readOnly). */
  toolbar?: boolean;
  /** Placeholder of the title field. */
  titlePlaceholder?: string;
}
