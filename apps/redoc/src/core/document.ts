// Public headless API: apply, undo/redo, subscribe, read, outline, snapshot,
// Markdown and docx. The same surface as resheet's workbook.

import { type DocxOptions, toDOCX } from "./docx.ts";
import { createFluent, type BlockRef } from "./fluent.ts";
import { createTx, History, type Inverse, revert, type Tx } from "./history.ts";
import { blocksToMarkdown, parseMarkdown } from "./markdown.ts";
import { type Block, type DocState, type HeadingLevel, plainText } from "./model.ts";
import { type ApplyError, executeOp, type Op, OpFailure, validateOps } from "./ops.ts";
import { type DocSnapshot, fromSnapshot, newDocId, toSnapshot } from "./snapshot.ts";

export type ApplyResult =
  | {
      ok: true;
      /** Ids of blocks whose content changed or that were inserted, in document order. */
      changed: string[];
      /** Ids of inserted blocks, in the order the batch created them. */
      inserted: string[];
      /** Ids of blocks that no longer exist. */
      deleted: string[];
    }
  | { ok: false; errors: ApplyError[] };

export interface ApplyOptions {
  /**
   * Who is making the change, e.g. "agent" or "user" (the built-in UI uses
   * "user"). Reported on change events and kept by undo and redo.
   */
  origin?: string;
  /**
   * Merges this batch into the previous undo step when that step has the same
   * key and was recorded less than `mergeMs` ago (the UI groups typing this way).
   */
  mergeKey?: string;
  /** Merge window for `mergeKey`, in ms (default 1000). */
  mergeMs?: number;
  /**
   * Opaque data stored with the undo step (the UI stores the selection before
   * and after). Undo reports the first step's `before`, redo the last `after`.
   */
  meta?: { before?: unknown; after?: unknown };
}

export interface ChangeEvent {
  source: "apply" | "undo" | "redo" | "load";
  /** Ids of blocks that changed or were inserted and still exist. */
  changed: string[];
  inserted: string[];
  deleted: string[];
  /** The title changed. */
  title: boolean;
  /** The ops of the batch (apply only). */
  ops?: Op[];
  origin?: string;
  /** apply: the batch's meta.after; undo: the step's meta.before; redo: its meta.after. */
  selection?: unknown;
}

export type Listener = (event: ChangeEvent) => void;

export interface ReadOptions {
  /** First block id (inclusive); defaults to the first block. */
  from?: string;
  /** Last block id (inclusive); defaults to the last block. */
  to?: string;
  /** Most blocks returned (default 200); the output says when it truncated. */
  max?: number;
}

export interface OutlineItem {
  id: string;
  level: HeadingLevel;
  text: string;
}

export interface DocOptions {
  /** Undo steps kept (default 200). */
  historyLimit?: number;
}

export interface Doc {
  readonly id: string;
  readonly title: string;
  /** The current blocks (do not mutate; use apply). */
  readonly blocks: readonly Block[];
  getBlock(id: string): Block | undefined;
  /** Applies a batch atomically: all ops or none. Each batch is one undo step. */
  apply(ops: readonly Op[] | Op, opts?: ApplyOptions): ApplyResult;
  undo(): boolean;
  redo(): boolean;
  canUndo(): boolean;
  canRedo(): boolean;
  subscribe(listener: Listener): () => void;
  /** Markdown with each block's id as a trailing comment ("## Next steps <!-- b4 -->"). */
  read(opts?: ReadOptions): string;
  /** Headings only: the cheap way to find your place. */
  outline(): OutlineItem[];
  snapshot(): DocSnapshot;
  /** Replaces the document (and clears history) without going through apply. */
  load(snapshot: DocSnapshot): void;
  /** The document as Markdown (no ids). */
  toMarkdown(): string;
  /** Replaces all blocks with the Markdown's blocks through apply (one undo step). */
  fromMarkdown(markdown: string, opts?: ApplyOptions): ApplyResult;
  toDOCX(opts?: DocxOptions): Promise<Uint8Array>;

  // Fluent API: builds the same operations and throws with the error message.
  /** Appends Markdown at the end; returns the last inserted block. */
  append(markdown: string): BlockRef;
  /** Inserts Markdown after or before a block (or at the end). Returns the last inserted block. */
  insert(markdown: string, at?: { after?: string; before?: string }): BlockRef;
  block(id: string): BlockRef;
  replaceText(
    find: string,
    replace: string,
    opts?: { block?: string; all?: boolean; matchCase?: boolean },
  ): Doc;
  setTitle(title: string): Doc;
}

interface Step {
  log: Inverse[];
  ops: Op[];
  origin?: string;
  mergeKey?: string;
  at: number;
  before?: unknown;
  after?: unknown;
}

export function createDoc(snapshot?: DocSnapshot | null, opts: DocOptions = {}): Doc {
  let state: DocState = snapshot
    ? fromSnapshot(snapshot)
    : { id: newDocId(), title: "", blocks: [], nextId: 1 };
  let history = new History<Step>(opts.historyLimit ?? 200);
  const listeners = new Set<Listener>();

  const emit = (e: ChangeEvent) => {
    for (const l of listeners) l(e);
  };

  function summary(tx: Tx) {
    const present = new Set(state.blocks.map((b) => b.id));
    const changed = state.blocks.filter((b) => tx.touched.has(b.id)).map((b) => b.id);
    const inserted = tx.inserted.filter((id) => present.has(id));
    const deleted = [...tx.removed].filter((id) => !present.has(id));
    return { changed, inserted, deleted };
  }

  function apply(input: readonly Op[] | Op, o: ApplyOptions = {}): ApplyResult {
    const ops = (Array.isArray(input) ? input : [input]) as Op[];
    if (!Array.isArray(input) && (typeof input !== "object" || input === null))
      return {
        ok: false,
        errors: [
          {
            index: -1,
            op: input,
            code: "invalid_batch",
            message: "apply takes an op or an array of ops",
          },
        ],
      };
    const errors = validateOps(ops);
    if (errors.length) return { ok: false, errors };
    const nextIdBefore = state.nextId;
    const tx = createTx(state);
    for (let i = 0; i < ops.length; i++) {
      try {
        executeOp(tx, ops[i]!);
      } catch (e) {
        revert(state, tx.log);
        // Generated ids stay consumed only by successful batches.
        state.nextId = nextIdBefore;
        const failure =
          e instanceof OpFailure
            ? e
            : new OpFailure("internal", `unexpected error: ${(e as Error)?.message ?? e}`);
        return {
          ok: false,
          errors: [
            { index: i, op: ops[i], code: failure.code, message: `ops[${i}]: ${failure.message}` },
          ],
        };
      }
    }
    const result = summary(tx);
    if (tx.log.length) {
      const now = Date.now();
      const top = history.undoStack[history.undoStack.length - 1];
      if (
        o.mergeKey !== undefined &&
        top &&
        top.mergeKey === o.mergeKey &&
        top.origin === o.origin &&
        now - top.at < (o.mergeMs ?? 1000) &&
        !history.redoStack.length
      ) {
        top.log.push(...tx.log);
        top.ops.push(...ops);
        top.at = now;
        if (o.meta && "after" in o.meta) top.after = o.meta.after;
      } else
        history.record({
          log: tx.log,
          ops,
          ...(o.origin !== undefined && { origin: o.origin }),
          ...(o.mergeKey !== undefined && { mergeKey: o.mergeKey }),
          at: now,
          ...(o.meta && "before" in o.meta && { before: o.meta.before }),
          ...(o.meta && "after" in o.meta && { after: o.meta.after }),
        });
      emit({
        source: "apply",
        ...result,
        title: tx.titleChanged,
        ops,
        ...(o.origin !== undefined && { origin: o.origin }),
        ...(o.meta && "after" in o.meta && { selection: o.meta.after }),
      });
    }
    return { ok: true, ...result };
  }

  function step(from: Step[], to: Step[], source: "undo" | "redo"): boolean {
    const s = from.pop();
    if (!s) return false;
    const tx = revert(state, s.log);
    to.push({ ...s, log: tx.log, at: 0 });
    const selection = source === "undo" ? s.before : s.after;
    emit({
      source,
      ...summary(tx),
      title: tx.titleChanged,
      ...(s.origin !== undefined && { origin: s.origin }),
      ...(selection !== undefined && { selection }),
    });
    return true;
  }

  function read(o: ReadOptions = {}): string {
    const blocks = state.blocks;
    const index = (id: string, what: string) => {
      const i = blocks.findIndex((b) => b.id === id);
      if (i < 0) throw new Error(`read: no block "${id}" (${what}); use outline() to find ids`);
      return i;
    };
    const a = o.from === undefined ? 0 : index(o.from, "from");
    const b = o.to === undefined ? blocks.length - 1 : index(o.to, "to");
    const max = o.max ?? 200;
    const end = Math.min(b, a + max - 1);
    const parts: string[] = [];
    if (o.from === undefined && o.to === undefined && state.title)
      parts.push(`<!-- title: ${state.title.replace(/-->/g, "-- >")} -->`);
    const body = blocksToMarkdown(blocks.slice(a, end + 1), { ids: true });
    if (body) parts.push(body);
    if (end < b)
      parts.push(
        `<!-- truncated: showed blocks ${a + 1}-${end + 1} of ${b - a + 1} in range (${blocks.length} in document); continue with read({ from: "${blocks[end + 1]!.id}" }) -->`,
      );
    if (!blocks.length) parts.push("<!-- the document is empty -->");
    return parts.join("\n\n");
  }

  const doc = {
    get id() {
      return state.id;
    },
    get title() {
      return state.title;
    },
    get blocks(): readonly Block[] {
      return state.blocks;
    },
    getBlock: (id: string) => state.blocks.find((b) => b.id === id),
    apply,
    undo: () => step(history.undoStack, history.redoStack, "undo"),
    redo: () => step(history.redoStack, history.undoStack, "redo"),
    canUndo: () => history.undoStack.length > 0,
    canRedo: () => history.redoStack.length > 0,
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    read,
    outline: () =>
      state.blocks.flatMap((b) =>
        b.type === "heading" ? [{ id: b.id, level: b.level, text: plainText(b.runs) }] : [],
      ),
    snapshot: () => toSnapshot(state),
    load(snap: DocSnapshot) {
      const before = state.blocks.map((b) => b.id);
      state = fromSnapshot(snap);
      history = new History<Step>(opts.historyLimit ?? 200);
      const now = new Set(state.blocks.map((b) => b.id));
      emit({
        source: "load",
        changed: state.blocks.map((b) => b.id),
        inserted: [],
        deleted: before.filter((id) => !now.has(id)),
        title: true,
      });
    },
    toMarkdown: () => {
      const body = blocksToMarkdown(state.blocks);
      return state.title ? `# ${state.title}\n\n${body}` : body;
    },
    fromMarkdown(markdown: string, o?: ApplyOptions): ApplyResult {
      const parsed = parseMarkdown(markdown);
      const ops: Op[] = [];
      const first = state.blocks[0];
      const last = state.blocks[state.blocks.length - 1];
      if (first && last) ops.push({ op: "delete", from: first.id, to: last.id });
      if (parsed.blocks.length)
        ops.push({ op: "insert", markdown: markdown.replace(/<!--[\s\S]*?-->/g, "") });
      if (parsed.title !== undefined) ops.push({ op: "setTitle", title: parsed.title });
      return ops.length ? apply(ops, o) : { ok: true, changed: [], inserted: [], deleted: [] };
    },
    toDOCX: (o?: DocxOptions) => toDOCX(state, o),
  } as Doc;

  Object.assign(doc, createFluent(doc));
  return doc;
}
