// Fluent JS API: a thin layer that builds the same operations as the JSON
// interface. Every call applies one op (origin "agent" is not assumed) and
// throws with the apply error message on failure.

import type { ApplyResult, Doc } from "./document.ts";
import type { Block, BlockType } from "./model.ts";
import type { BlockSpec, Op } from "./ops.ts";

type Marks = {
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  link?: string | false | null;
};
type UpdateFields = Omit<Extract<Op, { op: "update" }>, "op" | "block">;

export interface BlockRef {
  readonly id: string;
  /** The block's current data (undefined once deleted). */
  get(): Block | undefined;
  /** Inserts Markdown after this block; returns the last inserted block. */
  after(markdown: string): BlockRef;
  /** Inserts Markdown before this block; returns the last inserted block. */
  before(markdown: string): BlockRef;
  /** Replaces this block with the Markdown's blocks (the first keeps this id). */
  replace(markdown: string): BlockRef;
  /** Sets the text as inline Markdown. */
  setText(markdown: string): BlockRef;
  /** Changes the type, keeping the text where it fits. */
  setType(type: BlockType, fields?: Omit<UpdateFields, "type">): BlockRef;
  update(fields: UpdateFields): BlockRef;
  /** Sets marks on `find` inside this block (the whole text when omitted). */
  mark(find: string | undefined, marks: Marks & { all?: boolean }): BlockRef;
  replaceText(
    find: string,
    replace: string,
    opts?: { all?: boolean; matchCase?: boolean },
  ): BlockRef;
  /** Table cell, 1-based. */
  setCell(row: number, col: number, markdown: string): BlockRef;
  moveAfter(id: string): BlockRef;
  moveBefore(id: string): BlockRef;
  delete(): void;
  /** This block as Markdown with its id comment. */
  read(): string;
}

export function createFluent(doc: Doc) {
  const run = (ops: Op | Op[]): Extract<ApplyResult, { ok: true }> => {
    const res = doc.apply(ops);
    if (!res.ok) throw new Error(res.errors.map((e) => e.message).join("\n"));
    return res;
  };
  const lastInserted = (res: Extract<ApplyResult, { ok: true }>) => {
    const id = res.inserted[res.inserted.length - 1];
    if (!id) throw new Error("nothing was inserted");
    return ref(id);
  };

  function ref(id: string): BlockRef {
    const self: BlockRef = {
      id,
      get: () => doc.getBlock(id),
      after: (markdown) => lastInserted(run({ op: "insert", after: id, markdown })),
      before: (markdown) => lastInserted(run({ op: "insert", before: id, markdown })),
      replace: (markdown) => {
        run({ op: "replace", block: id, markdown });
        return self;
      },
      setText: (markdown) => self.update({ markdown }),
      setType: (type, fields = {}) => self.update({ ...fields, type }),
      update: (fields) => {
        run({ op: "update", block: id, ...fields } as Op);
        return self;
      },
      mark: (find, marks) => {
        run({ op: "mark", block: id, ...(find !== undefined && { find }), ...marks });
        return self;
      },
      replaceText: (find, replace, opts = {}) => {
        run({ op: "replaceText", block: id, find, replace, ...opts });
        return self;
      },
      setCell: (row, col, markdown) => {
        run({ op: "setCell", block: id, row, col, markdown });
        return self;
      },
      moveAfter: (target) => {
        run({ op: "move", block: id, after: target });
        return self;
      },
      moveBefore: (target) => {
        run({ op: "move", block: id, before: target });
        return self;
      },
      delete: () => void run({ op: "delete", block: id }),
      read: () => doc.read({ from: id, to: id }),
    };
    return self;
  }

  return {
    append: (markdown: string) => lastInserted(run({ op: "insert", markdown })),
    insert: (markdown: string, at: { after?: string; before?: string } = {}) =>
      lastInserted(run({ op: "insert", markdown, ...at })),
    insertBlocks: (blocks: BlockSpec[], at: { after?: string; before?: string } = {}) =>
      lastInserted(run({ op: "insert", blocks, ...at })),
    block: (id: string) => {
      if (!doc.getBlock(id))
        throw new Error(`no block "${id}"; use doc.outline() or read() to find ids`);
      return ref(id);
    },
    replaceText(
      find: string,
      replace: string,
      opts: { block?: string; all?: boolean; matchCase?: boolean } = {},
    ) {
      run({ op: "replaceText", find, replace, ...opts });
      return doc;
    },
    setTitle(title: string) {
      run({ op: "setTitle", title });
      return doc;
    },
  };
}
