import { describe, expect, test } from "vite-plus/test";
import { referencedRanges, rewriteFormula, shiftFormula, type StructuralEdit } from "./index.ts";

const S = "Sheet1";
type Row = [formula: string, expected: string];

function run(edit: StructuralEdit, rows: Row[], host = S) {
  for (const [f, want] of rows) expect(rewriteFormula(f, host, edit), f).toBe(want);
}

describe("rewriteFormula", () => {
  test("insertRows shifts endpoints at or after the insert point", () => {
    // Insert 2 rows before row 3 (0-based at = 2).
    run({ kind: "insertRows", sheet: "sheet1", at: 2, count: 2 }, [
      ["=A1+A3", "=A1+A5"],
      ["=$A$3*B$4", "=$A$5*B$6"],
      ["=SUM(A1:A10)", "=SUM(A1:A12)"],
      ["=SUM(A3:B4)", "=SUM(A5:B6)"],
      ["=SUM(A1:A2)", "=SUM(A1:A2)"],
      ["=SUM(B:B)", "=SUM(B:B)"],
      ["=SUM(3:4)", "=SUM(5:6)"],
      ["=SUM(1:2)", "=SUM(1:2)"],
      ['="A3"&A3', '="A3"&A5'],
      ["= A3  +  1 ", "= A5  +  1 "],
      ["=A1048576", "=#REF!"],
      ["plain A3", "plain A3"],
    ]);
  });

  test("deleteRows: deleted refs become #REF!, overlapping ranges shrink", () => {
    // Delete rows 3-4 (0-based at = 2, count = 2).
    run({ kind: "deleteRows", sheet: S, at: 2, count: 2 }, [
      ["=A3", "=#REF!"],
      ["=A4+A5", "=#REF!+A3"],
      ["=A1+A2", "=A1+A2"],
      ["=SUM(A1:A10)", "=SUM(A1:A8)"],
      ["=SUM(A3:A4)", "=SUM(#REF!)"],
      ["=SUM(A4:A6)", "=SUM(A3:A4)"],
      ["=SUM(A1:A3)", "=SUM(A1:A2)"],
      ["=SUM($A$5:$A$9)", "=SUM($A$3:$A$7)"],
      ["=SUM(C:C)", "=SUM(C:C)"],
      ["=SUM(2:5)", "=SUM(2:3)"],
      ["=SUM(3:4)", "=SUM(#REF!)"],
      ["=IFERROR( A3 , 0 )", "=IFERROR( #REF! , 0 )"],
    ]);
  });

  test("insertCols and deleteCols", () => {
    run({ kind: "insertCols", sheet: S, at: 1, count: 1 }, [
      ["=A1+B1+C1", "=A1+C1+D1"],
      ["=SUM(A:C)", "=SUM(A:D)"],
      ["=SUM(1:1)", "=SUM(1:1)"],
      ["=$B$2", "=$C$2"],
      ["=SUM(A1:A5)", "=SUM(A1:A5)"],
    ]);
    run({ kind: "deleteCols", sheet: S, at: 1, count: 1 }, [
      ["=B1", "=#REF!"],
      ["=C1+A1", "=B1+A1"],
      ["=SUM(A1:C1)", "=SUM(A1:B1)"],
      ["=SUM(B:B)", "=SUM(#REF!)"],
      ["=SUM(A:D)", "=SUM(A:C)"],
      ["=SUM(2:2)", "=SUM(2:2)"],
    ]);
  });

  test("only references to the edited sheet move", () => {
    const edit: StructuralEdit = { kind: "insertRows", sheet: "Sheet2", at: 0, count: 1 };
    // Host Sheet1: unqualified refs stay, Sheet2 refs shift.
    run(edit, [["=A5+Sheet2!A5+sheet2!B1:B2+Other!A5", "=A5+Sheet2!A6+sheet2!B2:B3+Other!A5"]]);
    // Host Sheet2: unqualified refs shift, Sheet1 refs stay.
    run(edit, [["=A5+Sheet1!A5", "=A6+Sheet1!A5"]], "Sheet2");
    run({ kind: "insertRows", sheet: "my sheet", at: 0, count: 1 }, [
      ["='My Sheet'!A1:B2", "='My Sheet'!A2:B3"],
    ]);
  });

  test("renameSheet requotes qualified references", () => {
    run({ kind: "renameSheet", from: "sheet1", to: "My Data" }, [
      ["=Sheet1!A1+'Sheet1'!B2:C3+A1", "='My Data'!A1+'My Data'!B2:C3+A1"],
      ["=Sheet10!A1", "=Sheet10!A1"],
    ]);
    run({ kind: "renameSheet", from: "My Data", to: "Budget" }, [
      ["='My Data'!$A$1", "=Budget!$A$1"],
    ]);
    run({ kind: "renameSheet", from: "Budget", to: "It's" }, [["=Budget!A:A", "='It''s'!A:A"]]);
    run({ kind: "renameSheet", from: "Budget", to: "Q2" }, [["=Budget!A1", "='Q2'!A1"]]);
  });

  test("deleteSheet turns its references into #REF!", () => {
    run({ kind: "deleteSheet", sheet: "Sheet2" }, [
      ["=Sheet2!A1+A1", "=#REF!+A1"],
      ["=SUM('sheet2'!A1:A3, Sheet3!A1)", "=SUM(#REF!, Sheet3!A1)"],
    ]);
  });
});

describe("shiftFormula", () => {
  test.each([
    ["=A1+$B$2+B$3+$C4", 1, 1, "=B2+$B$2+C$3+$C5"],
    ["=SUM(A1:B2)", 2, 0, "=SUM(A3:B4)"],
    ["=SUM($A$1:A1)", 4, 0, "=SUM($A$1:A5)"],
    ["=SUM(A:A)", 5, 1, "=SUM(B:B)"],
    ["=SUM($A:A)", 0, 2, "=SUM($A:C)"],
    ["=SUM(1:2)", 1, 3, "=SUM(2:3)"],
    ["=Sheet2!A1 + 'My Sheet'!A1:B2", 1, 1, "=Sheet2!B2 + 'My Sheet'!B2:C3"],
    ["=A1", -1, 0, "=#REF!"],
    ["=B2+A1", 0, -1, "=A2+#REF!"],
    ["=$A$1", -5, -5, "=$A$1"],
    ["=XFD1", 0, 1, "=#REF!"],
    ['="A1"&A1', 1, 0, '="A1"&A2'],
  ])("%s shifted by (%i, %i)", (f, dr, dc, want) => expect(shiftFormula(f, dr, dc)).toBe(want));
});

describe("referencedRanges", () => {
  test("returns references with spans", () => {
    const f = "=SUM(A1:B2, 'My Sheet'!$C$3)";
    const refs = referencedRanges(f);
    expect(refs.map((r) => f.slice(r.start, r.end))).toEqual(["A1:B2", "'My Sheet'!$C$3"]);
    expect(refs[1]!.range).toEqual({
      sheet: "My Sheet",
      start: { row: 2, col: 2 },
      end: { row: 2, col: 2 },
    });
    expect(referencedRanges("text")).toEqual([]);
  });
});
