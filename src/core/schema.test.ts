import { expect, test } from "vite-plus/test";
import { TAG_COLORS } from "./model.ts";
import { opsSchema, opsToolSchema } from "./schema.ts";

const OPS = [
  "set",
  "clear",
  "format",
  "insertRows",
  "deleteRows",
  "insertCols",
  "deleteCols",
  "setColWidth",
  "addTab",
  "renameTab",
  "deleteTab",
  "moveTab",
  "filter",
  "clearFilter",
  "sort",
  "setTagColor",
  "freeze",
];

interface Branch {
  properties: Record<string, unknown> & { op: { const: string } };
  required: string[];
  additionalProperties: boolean;
  oneOf?: { required: string[] }[];
}
const json = JSON.parse(JSON.stringify(opsSchema)) as {
  $schema: string;
  items: { oneOf: Branch[] };
};
const branches = json.items.oneOf;
const byName = new Map(branches.map((b) => [b.properties.op.const, b]));

test("schema is plain JSON with draft 2020-12", () => {
  expect(json.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
  expect(JSON.parse(JSON.stringify(opsToolSchema))).toMatchObject({
    type: "object",
    required: ["ops"],
    properties: { ops: { type: "array" } },
  });
});

test("one strict branch per op, each with optional tab", () => {
  expect([...byName.keys()].toSorted((a, b) => a.localeCompare(b))).toEqual(
    [...OPS].toSorted((a, b) => a.localeCompare(b)),
  );
  for (const b of branches) {
    expect(b.additionalProperties).toBe(false);
    expect(b.required).toContain("op");
    expect(b.properties).toHaveProperty("tab");
    for (const r of b.required) expect(b.properties).toHaveProperty(r);
  }
  expect(byName.get("renameTab")!.required).toContain("tab");
});

test("filter needs exactly one criterion; enums", () => {
  const f = byName.get("filter")!;
  expect(f.required).toEqual(["op", "column"]);
  expect(f.oneOf!.map((o) => o.required[0]!).toSorted((a, b) => a.localeCompare(b))).toEqual([
    "contains",
    "equals",
    "gt",
    "hasTag",
    "in",
    "lt",
  ]);
  expect(byName.get("setTagColor")!.properties.color).toEqual({ enum: [...TAG_COLORS] });
  expect(byName.get("sort")!.properties.dir).toEqual({ enum: ["asc", "desc"] });
});

test("plan example ops carry all required fields and only known fields", () => {
  const example = [
    { op: "addTab", name: "Budget" },
    {
      op: "set",
      range: "A1",
      values: [
        ["Item", "Cost", "Status"],
        ["Rent", 1200, { tags: ["paid"] }],
        ["Food", 450, { tags: ["open", "urgent"] }],
      ],
    },
    { op: "set", range: "B4", values: [["=SUM(B2:B3)"]] },
    { op: "format", range: "A1:C1", bold: true },
    { op: "filter", column: "C", hasTag: "open" },
  ];
  for (const o of example) {
    const b = byName.get(o.op)!;
    for (const r of b.required) expect(o).toHaveProperty(r);
    for (const k of Object.keys(o)) expect(b.properties).toHaveProperty(k);
  }
});
