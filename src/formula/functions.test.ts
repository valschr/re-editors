import { describe, expect, test } from "vite-plus/test";
import { ERROR_CODES, type Computed, isError } from "../core/model.ts";
import { createEngine, FUNCTION_NAMES } from "./index.ts";
import { book, set, value } from "./test-utils.ts";

const NOW = new Date(2024, 0, 15, 12, 0, 0); // local time; serial 45306.5

const DATA = {
  A1: 1,
  A2: 2,
  A3: 3,
  A4: 4,
  A5: 5,
  B1: "apple",
  B2: "Banana",
  B3: "cherry",
  B4: "date",
  B5: true,
  C1: "10",
  C3: "=1/0",
  D1: { tags: ["urgent", "bug"] },
  D2: { tags: ["Bug"] },
  D3: "plain bug",
  D4: { tags: [] },
  E1: "a",
  F1: 10,
  E2: "b",
  F2: 20,
  E3: "c",
  F3: 30,
  G1: 0,
  H1: "F",
  G2: 10,
  H2: "D",
  G3: 20,
  H3: "C",
  G4: 30,
  H4: "A",
  I1: 30,
  I2: 20,
  I3: 10,
};

/** Evaluates a formula in cell Z99 of Sheet1 (with DATA) and returns its value. */
function calc(formula: string): Computed | undefined {
  const state = book({ Sheet1: DATA, "My Sheet": { A1: 100 } });
  const sheet = state.sheets[0]!;
  set(sheet, "Z99", formula);
  createEngine(state, { now: () => NOW }).rebuild();
  return value(sheet, "Z99") as Computed;
}

type Case = [formula: string, expected: Computed];

/** Expected strings that are error codes mean "this error". */
function check([formula, expected]: Case) {
  const got = calc(formula);
  if (typeof expected === "string" && (ERROR_CODES as readonly string[]).includes(expected)) {
    expect(isError(got) ? got.error : got, formula).toBe(expected);
  } else if (typeof expected === "number") {
    expect(got, formula).toBeTypeOf("number");
    expect(got as number, formula).toBeCloseTo(expected, 10);
  } else expect(got, formula).toEqual(expected);
}

const CASES: Record<string, Case[]> = {
  SUM: [
    ["=SUM(A1:A5)", 15],
    ['=SUM(1,"2",TRUE)', 4],
    ["=SUM(B1:B5)", 0],
    ["=SUM(A:A)", 15],
    ["=SUM(A1,C3)", "#DIV/0!"],
    ['=SUM("x")', "#VALUE!"],
  ],
  AVERAGE: [
    ["=AVERAGE(A1:A5)", 3],
    ["=AVERAGE(A1:A5,9)", 4],
    ["=AVERAGE(A1:B5)", 3],
    ["=AVERAGE(B1:B4)", "#DIV/0!"],
  ],
  AVG: [
    ["=AVG(A1:A5)", 3],
    ["=avg(A1:A5,9)", 4],
    ["=AVG(B1:B4)", "#DIV/0!"],
  ],
  MIN: [
    ["=MIN(A1:A5)", 1],
    ["=MIN(A1:A5,-2)", -2],
    ["=MIN(B1:B4)", 0],
    ["=MIN(A1,C3)", "#DIV/0!"],
  ],
  MAX: [
    ["=MAX(A1:A5)", 5],
    ['=MAX(A1:A5,"7")', 7],
    ["=MAX(B1:B4)", 0],
    ["=MAX(C1:C3)", "#DIV/0!"],
  ],
  COUNT: [
    ["=COUNT(A1:A5)", 5],
    ["=COUNT(A1:C5)", 5],
    ['=COUNT(1,"2","x",TRUE)', 3],
    ["=COUNT()", "#VALUE!"],
  ],
  COUNTA: [
    ["=COUNTA(A1:B5)", 10],
    ["=COUNTA(C1:C4)", 2],
    ['=COUNTA(1,"",TRUE)', 3],
    ["=COUNTA()", "#VALUE!"],
  ],
  ROUND: [
    ["=ROUND(2.5,0)", 3],
    ["=ROUND(-2.5,0)", -3],
    ["=ROUND(1.005,2)", 1.01],
    ["=ROUND(1234,-2)", 1200],
    ['=ROUND("x",1)', "#VALUE!"],
  ],
  ROUNDUP: [
    ["=ROUNDUP(1.21,1)", 1.3],
    ["=ROUNDUP(-1.21,1)", -1.3],
    ["=ROUNDUP(5,-1)", 10],
    ["=ROUNDUP(1)", "#VALUE!"],
  ],
  ROUNDDOWN: [
    ["=ROUNDDOWN(1.29,1)", 1.2],
    ["=ROUNDDOWN(-1.29,1)", -1.2],
    ["=ROUNDDOWN(1299,-2)", 1200],
    ["=ROUNDDOWN(C3,1)", "#DIV/0!"],
  ],
  ABS: [
    ["=ABS(-3)", 3],
    ['=ABS("-2")', 2],
    ["=ABS(A2)", 2],
    ['=ABS("x")', "#VALUE!"],
  ],
  INT: [
    ["=INT(2.7)", 2],
    ["=INT(-2.3)", -3],
    ["=INT(TRUE)", 1],
    ["=INT(B1)", "#VALUE!"],
  ],
  MOD: [
    ["=MOD(10,3)", 1],
    ["=MOD(-3,2)", 1],
    ["=MOD(3,-2)", -1],
    ["=MOD(1,0)", "#DIV/0!"],
  ],
  POWER: [
    ["=POWER(2,10)", 1024],
    ["=POWER(4,0.5)", 2],
    ["=POWER(2,-1)", 0.5],
    ["=POWER(-8,1/3)", "#NUM!"],
    ["=POWER(0,0)", "#NUM!"],
  ],
  SQRT: [
    ["=SQRT(16)", 4],
    ["=SQRT(2)", Math.SQRT2],
    ["=SQRT(0)", 0],
    ["=SQRT(-1)", "#NUM!"],
  ],
  IF: [
    ["=IF(TRUE,1,2)", 1],
    ['=IF(A1>3,"big","small")', "small"],
    ["=IF(FALSE,1)", false],
    ["=IF(FALSE,1,)", 0],
    ["=IF(1/0,1,2)", "#DIV/0!"],
    ['=IF("x",1,2)', "#VALUE!"],
  ],
  IFS: [
    ['=IFS(A1=1,"one",TRUE,"other")', "one"],
    ["=IFS(FALSE,1,TRUE,2)", 2],
    ["=IFS(FALSE,1)", "#N/A"],
    ["=IFS(TRUE)", "#VALUE!"],
  ],
  AND: [
    ["=AND(TRUE,1)", true],
    ["=AND(A1:A5)", true],
    ["=AND(TRUE,FALSE)", false],
    ["=AND(B1:B4)", "#VALUE!"],
    ['=AND("x")', "#VALUE!"],
  ],
  OR: [
    ["=OR(FALSE,0)", false],
    ["=OR(FALSE,A1)", true],
    ["=OR(B1:B5)", true],
    ["=OR(C3)", "#DIV/0!"],
  ],
  NOT: [
    ["=NOT(TRUE)", false],
    ["=NOT(0)", true],
    ['=NOT("false")', true],
    ['=NOT("x")', "#VALUE!"],
  ],
  IFERROR: [
    ['=IFERROR(1/0,"oops")', "oops"],
    ["=IFERROR(5,0)", 5],
    ["=IFERROR(FOO(1),1)", 1],
    ["=IFERROR(C3,A2)", 2],
    ["=IFERROR(1/0,1/0)", "#DIV/0!"],
  ],
  SUMIF: [
    ['=SUMIF(A1:A5,">2")', 12],
    ['=SUMIF(B1:B4,"*an*",A1:A4)', 2],
    ["=SUMIF(A1:A5,3)", 3],
    ['=SUMIF(A1:A5,"<>3")', 12],
    ['=SUMIF(B1:B5,"APPLE",A1:A5)', 1],
    ['=SUMIF(E1:E3,"?",F1)', 60],
    ['=SUMIF(1,">2")', "#VALUE!"],
  ],
  COUNTIF: [
    ['=COUNTIF(A1:A5,">=4")', 2],
    ['=COUNTIF(B1:B4,"?????")', 1],
    ['=COUNTIF(C1:C4,"")', 2],
    ["=COUNTIF(C1:C4,10)", 1],
    ['=COUNTIF(B1:B5,"<>apple")', 4],
    ['=COUNTIF(B1:B5,"TRUE")', 1],
    ["=COUNTIF(A1:A5)", "#VALUE!"],
  ],
  AVERAGEIF: [
    ['=AVERAGEIF(A1:A5,">2")', 4],
    ['=AVERAGEIF(B1:B4,"<c",A1:A4)', 1.5],
    ['=AVERAGEIF(E1:E3,"<>b",F1:F3)', 20],
    ['=AVERAGEIF(A1:A5,">10")', "#DIV/0!"],
  ],
  VLOOKUP: [
    ['=VLOOKUP("b",E1:F3,2,FALSE)', 20],
    ['=VLOOKUP("B",E1:F3,2,FALSE)', 20],
    ['=VLOOKUP("c*",E1:F3,2,FALSE)', 30],
    ["=VLOOKUP(25,G1:H4,2)", "C"],
    ["=VLOOKUP(30,G1:H4,2,TRUE)", "A"],
    ["=VLOOKUP(-1,G1:H4,2)", "#N/A"],
    ['=VLOOKUP("z",E1:F3,2,FALSE)', "#N/A"],
    ['=VLOOKUP("a",E1:F3,3,FALSE)', "#REF!"],
    ['=VLOOKUP("a",E1:F3,0)', "#VALUE!"],
  ],
  INDEX: [
    ["=INDEX(E1:F3,2,2)", 20],
    ["=INDEX(A1:A5,3)", 3],
    ["=INDEX(E1:G1,3)", 0],
    ["=SUM(INDEX(E1:F3,0,2))", 60],
    ["=INDEX(A1:A5,9)", "#REF!"],
  ],
  MATCH: [
    ["=MATCH(3,A1:A5,0)", 3],
    ["=MATCH(3.5,A1:A5)", 3],
    ['=MATCH("ch*",B1:B4,0)', 3],
    ["=MATCH(15,I1:I3,-1)", 2],
    ["=MATCH(9,A1:A5,0)", "#N/A"],
    ["=MATCH(1,A1:B5,0)", "#N/A"],
  ],
  CONCAT: [
    ['=CONCAT("a",1,TRUE)', "a1TRUE"],
    ["=CONCAT(A1:A3)", "123"],
    ["=CONCAT(E1:F1,0.5)", "a100.5"],
    ["=CONCAT(C3)", "#DIV/0!"],
  ],
  LEFT: [
    ['=LEFT("hello",2)', "he"],
    ['=LEFT("hello")', "h"],
    ["=LEFT(12345,2)", "12"],
    ['=LEFT("x",-1)', "#VALUE!"],
  ],
  RIGHT: [
    ['=RIGHT("hello",3)', "llo"],
    ['=RIGHT("hi",5)', "hi"],
    ['=RIGHT("hello")', "o"],
    ['=RIGHT("x",-1)', "#VALUE!"],
  ],
  MID: [
    ['=MID("hello",2,3)', "ell"],
    ['=MID("hello",5,10)', "o"],
    ['=MID("hello",9,2)', ""],
    ['=MID("hello",0,1)', "#VALUE!"],
  ],
  LEN: [
    ['=LEN("hello")', 5],
    ["=LEN(123.5)", 5],
    ['=LEN("")', 0],
    ["=LEN(C3)", "#DIV/0!"],
  ],
  TRIM: [
    ['=TRIM("  a   b  ")', "a b"],
    ['=TRIM("x")', "x"],
    ["=TRIM(A1)", "1"],
    ["=TRIM(1/0)", "#DIV/0!"],
  ],
  UPPER: [
    ['=UPPER("abc")', "ABC"],
    ["=UPPER(TRUE)", "TRUE"],
    ["=UPPER(B2)", "BANANA"],
    ["=UPPER(1/0)", "#DIV/0!"],
  ],
  LOWER: [
    ['=LOWER("ABC")', "abc"],
    ["=LOWER(B2)", "banana"],
    ["=LOWER(1.5)", "1.5"],
    ["=LOWER(C3)", "#DIV/0!"],
  ],
  TEXTJOIN: [
    ['=TEXTJOIN("-",TRUE,"a","","b")', "a-b"],
    ['=TEXTJOIN(",",FALSE,C1:C2)', "10,"],
    ['=TEXTJOIN(", ",TRUE,A1:A3)', "1, 2, 3"],
    ['=TEXTJOIN(",",TRUE,C3)', "#DIV/0!"],
  ],
  SUBSTITUTE: [
    ['=SUBSTITUTE("a-b-c","-","+")', "a+b+c"],
    ['=SUBSTITUTE("a-b-c","-","+",2)', "a-b+c"],
    ['=SUBSTITUTE("abc","x","y")', "abc"],
    ['=SUBSTITUTE("a","a","b",0)', "#VALUE!"],
  ],
  TODAY: [
    ["=TODAY()", 45306],
    ["=TODAY()+1", 45307],
    ["=DAY(TODAY())", 15],
    ["=TODAY(1)", "#VALUE!"],
  ],
  NOW: [
    ["=NOW()", 45306.5],
    ["=INT(NOW())", 45306],
    ["=NOW()-TODAY()", 0.5],
    ["=NOW(1)", "#VALUE!"],
  ],
  DATE: [
    ["=DATE(2024,1,15)", 45306],
    ["=DATE(1900,1,1)", 1],
    ["=DATE(1900,2,28)", 59],
    ["=DATE(1900,2,29)", 60],
    ["=DATE(1900,3,1)", 61],
    ["=DATE(2023,13,1)", 45292],
    ["=DATE(2024,1,0)", 45291],
    ["=DATE(124,1,15)", 45306],
    ["=DATE(-1,1,1)", "#NUM!"],
    ['=DATE("x",1,1)', "#VALUE!"],
  ],
  YEAR: [
    ["=YEAR(45306)", 2024],
    ["=YEAR(60)", 1900],
    ["=YEAR(2958465)", 9999],
    ["=YEAR(-1)", "#NUM!"],
    ['=YEAR("x")', "#VALUE!"],
  ],
  MONTH: [
    ["=MONTH(45306)", 1],
    ["=MONTH(60)", 2],
    ["=MONTH(61)", 3],
    ["=MONTH(-1)", "#NUM!"],
  ],
  DAY: [
    ["=DAY(45306)", 15],
    ["=DAY(60)", 29],
    ["=DAY(59)", 28],
    ["=DAY(45306.9)", 15],
    ["=DAY(-1)", "#NUM!"],
  ],
  HASTAG: [
    ['=HASTAG(D1,"bug")', true],
    ['=HASTAG(D2,"BUG")', true],
    ['=HASTAG(D3,"bug")', false],
    ['=HASTAG(D1,"x")', false],
    ['=HASTAG("x","bug")', "#VALUE!"],
    ['=HASTAG(D1:D2,"bug")', "#VALUE!"],
  ],
  COUNTTAG: [
    ['=COUNTTAG(D1:D4,"bug")', 2],
    ['=COUNTTAG(D1:D4,"URGENT")', 1],
    ['=COUNTTAG(D:D,"none")', 0],
    ['=COUNTTAG(1,"x")', "#VALUE!"],
  ],
};

describe("functions", () => {
  test("every function has at least 3 cases including an error case", () => {
    expect(Object.keys(CASES).sort()).toEqual([...FUNCTION_NAMES]);
    expect(FUNCTION_NAMES).toHaveLength(45);
    for (const [name, cases] of Object.entries(CASES)) {
      expect(cases.length, name).toBeGreaterThanOrEqual(3);
      expect(
        cases.some(([, e]) => typeof e === "string" && e.startsWith("#")),
        name,
      ).toBe(true);
    }
  });
  for (const [name, cases] of Object.entries(CASES))
    test.each(cases)(`${name}: %s`, (formula, expected) => check([formula, expected]));
});

describe("operators and semantics", () => {
  test.each<Case>([
    ["=-2^2", 4],
    ["=2^3^2", 64],
    ["=1+2*3", 7],
    ["=(1+2)*3", 9],
    ["=2*-3^2", 18],
    ["=5%", 0.05],
    ["=50%*A2", 1],
    ['="a"&1+1', "a2"],
    ["=1+1=2", true],
    ['="abc"="ABC"', true],
    ['=1<"a"', true],
    ['="z"<TRUE', true],
    ["=FALSE<TRUE", true],
    ["=0.1+0.2=0.3", true],
    ["=C2", 0],
    ['=C2=""', true],
    ["=C2=0", true],
    ["=C2+1", 1],
    ['="1"+1', 2],
    ['="a"+1', "#VALUE!"],
    ["=TRUE+TRUE", 2],
    ["=A1&B1", "1apple"],
    ['=1/3&""', "0.333333333333333"],
    ["=A1:A3", "#VALUE!"],
    ["=A1:A3+1", "#VALUE!"],
    ["=#N/A", "#N/A"],
    ["=1/0", "#DIV/0!"],
    ["=C3+1", "#DIV/0!"],
    ["=(1/0)&#N/A", "#DIV/0!"],
    ["='My Sheet'!A1*2", 200],
    ["='MY SHEET'!A1", 100],
    ["=SUM('My Sheet'!A1:A2)", 100],
    ["=Nope!A1", "#REF!"],
    ["=FOO(1)", "#NAME?"],
    ["=foo", "#NAME?"],
    ["=1+", "#VALUE!"],
    ["=sum(a1:a2)", 3],
    ['="He said ""hi"""', 'He said "hi"'],
    ["=1e3", 1000],
    ["=10^400", "#NUM!"],
    ["=ROUND(2.5)", "#VALUE!"],
  ])("%s", (f, e) => check([f, e]));

  test("error messages for agents", () => {
    const msg = (f: string) => {
      const v = calc(f);
      return isError(v) ? `${v.error} ${v.message}` : v;
    };
    expect(msg("=FOO(1)")).toBe("#NAME? unknown function FOO (not supported)");
    expect(msg("=1+")).toMatch(/syntax error/);
    // Unknown tabs list the tabs, and suggest a close one.
    expect(msg("=Nope!A1")).toBe('#REF! unknown tab "Nope". Tabs: Sheet1, My Sheet.');
    expect(msg("=Sheet2!A1")).toBe(
      '#REF! unknown tab "Sheet2". Tabs: Sheet1, My Sheet. Did you mean "Sheet1"?',
    );
    expect(msg("=SUM('My Shet'!A1)")).toMatch(/Did you mean "My Sheet"\?$/);
    // Unquoted tab names with spaces get the quoted form back.
    expect(msg("=My Sheet!A1*2")).toBe(
      "#VALUE! sheet names with spaces must be quoted: 'My Sheet'!A1",
    );
    expect(msg("=SUM(My Sheet!A1:A3)")).toBe(
      "#VALUE! sheet names with spaces must be quoted: 'My Sheet'!A1:A3",
    );
    expect(msg("='My Sheet'!A1*2")).toBe(200);
  });
});
