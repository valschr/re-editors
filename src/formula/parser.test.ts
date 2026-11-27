import { describe, expect, test } from "vite-plus/test";
import { MAX_ROWS } from "../core/address.ts";
import { type FormulaNode, parseFormula, tokenize } from "./index.ts";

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

  test("unknown functions and names give #NAME?, wrong arity #VALUE!", () => {
    expect(parseFormula("=FOO(1)")).toEqual({
      k: "e",
      v: { error: "#NAME?", message: "unknown function FOO" },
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
