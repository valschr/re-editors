// JSON Schema (draft 2020-12) for the operations array, usable as a tool input_schema.

import { NUM_FMT_KINDS, TAG_COLORS } from "./model.ts";

const tab = { type: "string", description: "Sheet name; defaults to the active sheet." } as const;
const range = {
  type: "string",
  description: 'A1 range, e.g. "A1", "B2:D10", "A:C", "Budget!A1", "\'My Sheet\'!A1".',
} as const;
const column = {
  type: "string",
  pattern: "^[A-Za-z]{1,3}$",
  description: 'Column letter, e.g. "C".',
} as const;
const count = { type: "integer", minimum: 1, description: "How many; default 1." } as const;
const scalar = { type: ["string", "number", "boolean"] } as const;
const cellInput = {
  description:
    'Cell input: text, number, boolean, null (clears), or {"tags":[...]}. Text starting with "=" is a formula; a leading apostrophe forces text.',
  anyOf: [
    { type: ["string", "number", "boolean", "null"] },
    {
      type: "object",
      properties: { tags: { type: "array", items: { type: "string" } } },
      required: ["tags"],
      additionalProperties: false,
    },
  ],
} as const;

function op<
  const N extends string,
  const P extends Record<string, object>,
  const R extends readonly string[],
>(name: N, description: string, props: P, required: R) {
  return {
    type: "object",
    description,
    properties: { op: { const: name }, tab, ...props },
    required: ["op", ...required] as ["op", ...R],
    additionalProperties: false,
  } as const;
}

const criteria = {
  equals: { ...scalar, description: "Equal value (text case-insensitive)." },
  contains: { type: "string", description: "Case-insensitive substring of the shown text." },
  gt: { type: "number", description: "Greater than (numbers only)." },
  lt: { type: "number", description: "Less than (numbers only)." },
  hasTag: { type: "string", description: "Tag cell contains this tag." },
  in: { type: "array", items: scalar, minItems: 1, description: "Equals any of these." },
} as const;

const opsArray = {
  type: "array",
  description: "Spreadsheet operations, applied in order as one atomic batch.",
  items: {
    oneOf: [
      op(
        "set",
        "Write a 2D block of values starting at the top-left cell of range.",
        {
          range,
          values: {
            type: "array",
            description: "Rows of cell inputs.",
            items: { type: "array", items: cellInput },
          },
        },
        ["range", "values"],
      ),
      op("clear", "Remove values and styles in range.", { range }, ["range"]),
      op(
        "format",
        "Set style flags (false removes one) and the number format on range.",
        {
          range,
          bold: { type: "boolean" },
          italic: { type: "boolean" },
          strike: { type: "boolean" },
          numberFormat: {
            enum: ["general", ...NUM_FMT_KINDS],
            description:
              'How numbers display; "general" removes the format. Dates and times are serial numbers.',
          },
          decimals: {
            type: "integer",
            minimum: 0,
            maximum: 10,
            description:
              "Decimals for number (default 2), percent (0) and currency (2). Without numberFormat it adjusts the current format.",
          },
          currency: {
            type: "string",
            pattern: "^[A-Z]{3}$",
            description: 'ISO 4217 code, e.g. "EUR"; default "USD". Implies currency.',
          },
        },
        ["range"],
      ),
      op(
        "insertRows",
        "Insert rows before row `at`.",
        { at: { type: "integer", minimum: 1, description: "1-based row number." }, count },
        ["at"],
      ),
      op(
        "deleteRows",
        "Delete rows starting at row `at`.",
        { at: { type: "integer", minimum: 1, description: "1-based row number." }, count },
        ["at"],
      ),
      op("insertCols", "Insert columns before column `at`.", { at: column, count }, ["at"]),
      op("deleteCols", "Delete columns starting at column `at`.", { at: column, count }, ["at"]),
      op(
        "setColWidth",
        "Set a column's width.",
        { col: column, width: { type: "number", minimum: 1, description: "Pixels." } },
        ["col", "width"],
      ),
      op(
        "addTab",
        "Add a sheet; it becomes the active sheet.",
        {
          name: { type: "string", minLength: 1 },
          index: { type: "integer", minimum: 0, description: "0-based tab position." },
        },
        ["name"],
      ),
      op(
        "renameTab",
        "Rename sheet `tab`; formulas are updated.",
        { name: { type: "string", minLength: 1 } },
        ["tab", "name"],
      ),
      op("deleteTab", "Delete sheet `tab`; references to it become #REF!.", {}, ["tab"]),
      op(
        "moveTab",
        "Move sheet `tab` to a position.",
        { index: { type: "integer", minimum: 0, description: "0-based tab position." } },
        ["tab", "index"],
      ),
      {
        ...op(
          "filter",
          "Show only rows whose cell in `column` matches; replaces that column's filter. Row 1 is the header. Give exactly one criterion.",
          { column, ...criteria },
          ["column"],
        ),
        oneOf: Object.keys(criteria).map((k) => ({ required: [k] })),
      },
      op(
        "clearFilter",
        "Remove the filter on `column`, or all filters when omitted.",
        { column },
        [],
      ),
      op(
        "sort",
        "Sort the view by `column` (row 1 stays on top; stored rows do not move). `column: null` removes the sort.",
        { column: { anyOf: [column, { type: "null" }] }, dir: { enum: ["asc", "desc"] } },
        ["column"],
      ),
      op(
        "setTagColor",
        "Set a tag's chip color.",
        { tag: { type: "string" }, color: { enum: TAG_COLORS } },
        ["tag", "color"],
      ),
      {
        ...op(
          "freeze",
          "Freeze rows at the top and/or columns at the left of the sheet; 0 unfreezes, an omitted field is unchanged.",
          {
            rows: { type: "integer", minimum: 0, maximum: 1000, description: "Rows frozen." },
            cols: { type: "integer", minimum: 0, maximum: 50, description: "Columns frozen." },
          },
          [],
        ),
        anyOf: [{ required: ["rows"] }, { required: ["cols"] }],
      },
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
