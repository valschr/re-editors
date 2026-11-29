// JSON Schema (draft 2020-12) for the operations array, usable as a tool
// input_schema. It describes the agent interface: text as Markdown or plain
// text. The `runs` fields the UI uses are accepted by apply but left out here.

import { BLOCK_TYPES } from "./model.ts";

const id = {
  type: "string",
  pattern: "^[a-z][a-z0-9-]{0,31}$",
  description: 'Block id, as shown in read() output ("<!-- b4 -->") or chosen by you.',
} as const;
const markdownInline = {
  type: "string",
  description:
    "Inline Markdown: **bold**, *italic*, ~~strike~~, `code`, [link](url). For code blocks, the raw code.",
} as const;

const blockSpec = {
  type: "object",
  description: "A block. Fields that do not apply to the type are rejected.",
  properties: {
    id: { ...id, description: "Optional stable id you choose; generated (b12) when omitted." },
    type: { enum: BLOCK_TYPES },
    level: {
      type: "integer",
      minimum: 0,
      maximum: 3,
      description: "heading: 1-3; bullet/number/todo: indent 0-3.",
    },
    checked: { type: "boolean", description: "todo only." },
    language: { type: "string", description: "code only." },
    markdown: markdownInline,
    text: { type: "string", description: "Plain text (no Markdown parsing)." },
    header: { type: "boolean", description: "table only: first row is a header (default true)." },
    rows: {
      type: "array",
      description: "table only: rows of cells, each inline Markdown.",
      items: { type: "array", items: { type: "string" }, minItems: 1 },
      minItems: 1,
    },
    src: { type: "string", description: "image only: data:image/... or http(s) URL." },
    alt: { type: "string", description: "image only." },
    caption: { type: "string", description: "image only: inline Markdown." },
  },
  required: ["type"],
  additionalProperties: false,
} as const;

function op<
  const N extends string,
  const P extends Record<string, object>,
  const R extends readonly string[],
>(name: N, description: string, props: P, required: R) {
  return {
    type: "object",
    description,
    properties: { op: { const: name }, ...props },
    required: ["op", ...required] as ["op", ...R],
    additionalProperties: false,
  } as const;
}

const content = {
  markdown: {
    type: "string",
    description: "Block Markdown; may hold many blocks (headings, lists, tables, code...).",
  },
  blocks: {
    type: "array",
    items: blockSpec,
    minItems: 1,
    description: "Block objects (use to choose ids).",
  },
} as const;
const place = {
  after: { ...id, description: "Insert after this block." },
  before: { ...id, description: "Insert before this block." },
} as const;
const range = {
  block: id,
  from: { ...id, description: "First block of a range (inclusive)." },
  to: { ...id, description: "Last block of a range (inclusive)." },
} as const;
const search = {
  block: { ...id, description: "Search only this block; default: the whole document." },
  all: { type: "boolean", description: "Every match; without it, find must match exactly once." },
  matchCase: { type: "boolean", description: "Default false." },
} as const;
const tableEdit = {
  block: id,
  action: { enum: ["insert", "delete"] },
  at: {
    type: "integer",
    minimum: 1,
    description: "1-based; insert puts new ones before this position (count+1 appends).",
  },
  count: { type: "integer", minimum: 1, description: "Default 1." },
} as const;

const opsArray = {
  type: "array",
  description: "Document operations, applied in order as one atomic batch.",
  items: {
    oneOf: [
      {
        ...op(
          "insert",
          "Insert blocks after/before a block, or at the end.",
          { ...place, ...content },
          [],
        ),
        oneOf: [{ required: ["markdown"] }, { required: ["blocks"] }],
      },
      {
        ...op(
          "replace",
          "Replace one block with one or more blocks; the first keeps the id.",
          { block: id, ...content },
          ["block"],
        ),
        oneOf: [{ required: ["markdown"] }, { required: ["blocks"] }],
      },
      op(
        "update",
        "Change a block's type or attributes, or its text; the text is kept where it fits.",
        {
          block: id,
          type: { enum: BLOCK_TYPES },
          level: blockSpec.properties.level,
          checked: blockSpec.properties.checked,
          language: blockSpec.properties.language,
          markdown: markdownInline,
          text: blockSpec.properties.text,
          header: blockSpec.properties.header,
          src: blockSpec.properties.src,
          alt: blockSpec.properties.alt,
          caption: blockSpec.properties.caption,
        },
        ["block"],
      ),
      op("delete", 'Delete a block, or a range with "from" and "to".', range, []),
      op(
        "move",
        'Move a block (or "from"-"to" range) after or before another block.',
        { ...range, ...place },
        [],
      ),
      op(
        "replaceText",
        "Replace text inside blocks (plain text; keeps the marks of the found text). Fails if not found and suggests near matches.",
        { find: { type: "string", minLength: 1 }, replace: { type: "string" }, ...search },
        ["find", "replace"],
      ),
      op(
        "mark",
        "Set or remove marks on text found in a block (whole block text when find is omitted).",
        {
          ...search,
          block: id,
          find: { type: "string", minLength: 1 },
          bold: { type: "boolean" },
          italic: { type: "boolean" },
          strike: { type: "boolean" },
          code: { type: "boolean" },
          link: {
            anyOf: [{ type: "string", minLength: 1 }, { const: false }, { type: "null" }],
            description: "URL, or false to remove.",
          },
        },
        ["block"],
      ),
      op(
        "setCell",
        "Set a table cell (1-based row and col).",
        {
          block: id,
          row: { type: "integer", minimum: 1 },
          col: { type: "integer", minimum: 1 },
          markdown: markdownInline,
        },
        ["block", "row", "col", "markdown"],
      ),
      op("tableRows", "Insert or delete table rows.", tableEdit, ["block", "action", "at"]),
      op("tableCols", "Insert or delete table columns.", tableEdit, ["block", "action", "at"]),
      op("setTitle", "Set the document title.", { title: { type: "string" } }, ["title"]),
    ],
  },
} as const;

/** JSON Schema for the operations array. */
export const opsSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  ...opsArray,
} as const;

/** Tool input schema: `{ ops: [...] }` (no nested `$schema`). */
export const opsToolSchema = {
  type: "object",
  properties: { ops: opsArray },
  required: ["ops"],
} as const;
