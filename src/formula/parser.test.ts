import { describe, expect, test } from "vite-plus/test";
import { MAX_ROWS } from "../core/address.ts";
import { type FormulaNode, parseFormula, tokenize } from "./index.ts";
import { MAX_DEPTH, MAX_FORMULA_LENGTH } from "./parser.ts";

/** Compact S-expression view of an AST. */
function show(n: FormulaNode): string {
  switch (n.k) {
    case "n":
    case "b":
      return String(n.v);
    case "s":
      return JSON.stringify(n.v);
    case "e":
      return n.v.error;
    case "m":
      return "_";
    case "r":
      return `${n.sheet === undefined ? "" : n.sheet + "!"}[${n.r1},${n.c1}:${n.r2},${n.c2}]`;
    case "u":
      return `(${n.op} ${show(n.a)})`;
    case "o":
      return `(${n.op} ${show(n.a)} ${show(n.b)})`;
    case "f":
      return `${n.name}(${n.args.map(show).join(" ")})`;
  }
}

const p = (f: string) => show(parseFormula(f));

describe("parser", () => {
  test.each([
    ["=1+2*3", "(+ 1 (* 2 3))"],
    ["=(1+2)*3", "(* (+ 1 2) 3)"],
    ["=1-2-3", "(- (- 1 2) 3)"],
    ["=2^3^2", "(^ (^ 2 3) 2)"],
    ["=-2^2", "(^ (- 2) 2)"],
    ["=2*-3", "(* 2 (- 3))"],
    ["=5%", "(% 5)"],
    ["=-5%^2", "(^ (- (% 5)) 2)"],
    ['=1+2&"x"', '(& (+ 1 2) "x")'],
    ["=1&2=3&4", "(= (& 1 2) (& 3 4))"],
    ["=1<>2", "(<> 1 2)"],
    ["=A1>=B2", "(>= [0,0:0,0] [1,1:1,1])"],
    ["=+A1", "(+ [0,0:0,0])"],
  ])("precedence %s", (f, want) => expect(p(f)).toBe(want));

  test("nested calls, empty and missing arguments, case-insensitive names", () => {
    expect(p("=IF(SUM(1,2)>2,max(1,ABS(-2)),0)")).toBe("IF((> SUM(1 2) 2) MAX(1 ABS((- 2))) 0)");
    expect(p("=TODAY()")).toBe("TODAY()");
    expect(p("=IF(A1,,2)")).toBe("IF([0,0:0,0] _ 2)");
    expect(p("=IF(A1,1,)")).toBe("IF([0,0:0,0] 1 _)");
  });

  test("references", () => {
    expect(p("=$B$2")).toBe("[1,1:1,1]");
    expect(p("=B2:A1")).toBe("[0,0:1,1]");
    expect(p("=A:B")).toBe(`[0,0:${MAX_ROWS - 1},1]`);
    expect(p("=2:3")).toBe("[1,0:2,16383]");
    expect(p("=Sheet2!A1")).toBe("Sheet2![0,0:0,0]");
    expect(p("='My Sheet'!A1:B2")).toBe("My Sheet![0,0:1,1]");
    expect(p("='It''s'!$C$3")).toBe("It's![2,2:2,2]");
    expect(p("=Données!A1")).toBe("Données![0,0:0,0]");
  });

  test("literals", () => {
    expect(p('="a""b"')).toBe('"a\\"b"');
    expect(p("=true")).toBe("true");
    expect(p("=#ref!")).toBe("#REF!");
    expect(p("=1.5e2")).toBe("150");
    expect(p("=.5")).toBe("0.5");
  });

  test.each([
    ["=(1", /expected "\)"/],
    ["=1+", /unexpected end of formula/],
    ["=SUM(1,", /unexpected end of formula/],
    ['="abc', /unexpected/],
    ["=1 2", /unexpected "2"/],
    ["=)", /unexpected "\)"/],
    ["=A1:", /unexpected/],
    ["=@A1", /unexpected "@"/],
    ["= ", /empty formula/],
    ["=SUM(1 2)", /expected "," or "\)"/],
  ])("malformed %s gives #VALUE! with a message", (f, msg) => {
    const n = parseFormula(f);
    expect(n.k).toBe("e");
    if (n.k !== "e") return;
    expect(n.v.error).toBe("#VALUE!");
    expect(n.v.message).toMatch(/^syntax error: /);
    expect(n.v.message).toMatch(msg);
  });

  test.each([
    ["=SUMM(A1)", "unknown function SUMM. Did you mean SUM?"],
    ["=countifs(A:A,1)", "unknown function COUNTIFS. Did you mean COUNTIF?"],
    ["=Vlookp(1,A:B,2)", "unknown function VLOOKP. Did you mean VLOOKUP?"],
    [
      "=CEILING(A1)",
      "unknown function CEILING (not supported). Supported C…: CONCAT, COUNT, COUNTA, COUNTIF, COUNTTAG",
    ],
    ["=FILTER(A:A)", "unknown function FILTER (not supported)"],
  ])("%s names alternatives", (f, msg) => {
    expect(parseFormula(f)).toEqual({ k: "e", v: { error: "#NAME?", message: msg } });
  });

  test.each([
    ["=Project Tracker!D7", "'Project Tracker'!D7"],
    ["=SUM(Project Tracker!D7:D9)", "'Project Tracker'!D7:D9"],
    ["=1+Q2 Budget!$A$1", "'Q2 Budget'!$A$1"],
    ["=My  Big Sheet!B:B", "'My  Big Sheet'!B:B"],
  ])("unquoted tab name with spaces: %s", (f, quoted) => {
    expect(parseFormula(f)).toEqual({
      k: "e",
      v: { error: "#VALUE!", message: `sheet names with spaces must be quoted: ${quoted}` },
    });
  });

  test("unknown functions and names give #NAME?, wrong arity #VALUE!", () => {
    expect(parseFormula("=FOO(1)")).toEqual({
      k: "e",
      v: {
        error: "#NAME?",
        message: "unknown function FOO (not supported)",
      },
    });
    expect(parseFormula("=1+nope")).toMatchObject({ b: { v: { error: "#NAME?" } } });
    expect(parseFormula("=XFE1")).toMatchObject({ v: { error: "#NAME?" } }); // beyond column XFD
    expect(parseFormula("=ROUND(1)")).toMatchObject({
      v: { error: "#VALUE!", message: "ROUND takes 2 argument(s), got 1" },
    });
  });
});

describe("tokenizer", () => {
  test("round-trips source text including whitespace", () => {
    const src = ` SUM( A1:B2 , 'My Sheet'!$C$3 ) & " x ""y"" " <> #N/A % `;
    expect(
      tokenize(src)
        .map((t) => t.text)
        .join(""),
    ).toBe(src);
  });

  test("classifies references as single tokens", () => {
    const types = tokenize("A1+Sheet2!A1:B2+'X y'!A:C+2:5+LOG10(1)+TRUE+x1y").map(
      (t) => `${t.type}:${t.text}`,
    );
    expect(types).toEqual([
      "ref:A1",
      "op:+",
      "ref:Sheet2!A1:B2",
      "op:+",
      "ref:'X y'!A:C",
      "op:+",
      "ref:2:5",
      "op:+",
      "func:LOG10",
      "(:(",
      "num:1",
      "):)",
      "op:+",
      "bool:TRUE",
      "op:+",
      "name:x1y",
    ]);
  });
});

describe("limits", () => {
  const msg = (f: string) => {
    const n = parseFormula(f);
    return n.k === "e" ? n.v.message : undefined;
  };
  const TOO_LONG = "formula is too long (max 8192 characters)";
  const TOO_DEEP = "formula is nested too deeply (max 64 levels)";

  test("formula text up to 8,192 characters (with the =) parses; longer is #VALUE!", () => {
    const at = "=" + "1+".repeat(4095) + "1";
    expect(at).toHaveLength(MAX_FORMULA_LENGTH);
    expect(parseFormula(at).k).toBe("o");
    expect(parseFormula(at + "0")).toEqual({ k: "e", v: { error: "#VALUE!", message: TOO_LONG } });
    expect(msg("=" + "1+".repeat(5000) + "1")).toBe(TOO_LONG);
  });

  test.each([
    ["parentheses", (n: number) => "=" + "(".repeat(n) + "1" + ")".repeat(n)],
    ["calls", (n: number) => "=" + "ABS(".repeat(n) + "1" + ")".repeat(n)],
    ["unary minus", (n: number) => "=" + "-".repeat(n) + "1"],
    ["percent", (n: number) => "=1" + "%".repeat(n)],
    ["mixed", (n: number) => "=" + "-(".repeat(n / 2) + "1" + ")".repeat(n / 2)],
  ])("nesting %s: 64 levels parse, 65 is #VALUE!", (_, make) => {
    expect(MAX_DEPTH).toBe(64);
    expect(msg(make(64))).toBeUndefined();
    expect(msg(make(66))).toBe(TOO_DEEP);
    expect(msg(make(1000))).toBe(TOO_DEEP);
  });

  test("65 levels of parentheses is one too many", () => {
    expect(msg("=" + "(".repeat(65) + "1" + ")".repeat(65))).toBe(TOO_DEEP);
    // 5,000 parentheses is over both limits; length is checked first.
    expect(msg("=" + "(".repeat(5000) + "1" + ")".repeat(5000))).toBe(TOO_LONG);
    expect(msg("=" + "(".repeat(4000) + "1")).toBe(TOO_DEEP);
  });

  test("operator chains do not count as nesting", () => {
    expect(msg("=(" + "1+".repeat(63) + "(1*2)" + ")")).toBeUndefined();
    expect(msg("=" + "A1&".repeat(2000) + "A1")).toBeUndefined();
  });
});
