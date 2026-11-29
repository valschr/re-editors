import { describe, expect, test } from "vite-plus/test";
import { createDeck, type ApplyResult, type Deck } from "./deck.ts";
import type { Op } from "./ops.ts";

/** A deck with two slides: "cover" (title) and "numbers" (title-body, with a badge). */
function sample(): Deck {
  const deck = createDeck();
  const res = deck.apply([
    { op: "setTitle", title: "Q3" },
    {
      op: "addSlide",
      id: "cover",
      layout: "title",
      content: { title: "Q3 review", subtitle: "Finance" },
    },
    {
      op: "addSlide",
      id: "numbers",
      layout: "title-body",
      content: { title: "Highlights", body: "- Revenue **+12%**\n- Costs flat\n  - Hiring paused" },
    },
    {
      op: "addElement",
      slide: "numbers",
      type: "shape",
      id: "badge",
      shape: "rounded",
      x: 1500,
      y: 80,
      w: 320,
      h: 96,
      fill: "accent",
      text: "On track",
    },
  ]);
  if (!res.ok) throw new Error(JSON.stringify(res.errors));
  return createDeck(deck.snapshot());
}

const ok = (r: ApplyResult) => {
  if (!r.ok) throw new Error(r.errors.map((e) => e.message).join("\n"));
  return r;
};
const err = (r: ApplyResult) => {
  if (r.ok) throw new Error("expected an error");
  return r.errors.map((e) => e.message).join("\n");
};

/** Applies `op`, checks `check`, undoes, and checks the deck is back to the snapshot. */
function roundTrip(deck: Deck, op: Op | Op[], check: (d: Deck, r: ApplyResult) => void) {
  // Generated ids are never reused, so undo keeps nextId moving forward.
  const snap = () => ({ ...deck.snapshot(), nextId: 0 });
  const before = snap();
  const r = ok(deck.apply(op));
  check(deck, r);
  const after = snap();
  expect(deck.undo()).toBe(true);
  expect(snap()).toEqual(before);
  expect(deck.redo()).toBe(true);
  expect(snap()).toEqual(after);
}

const el = (d: Deck, slide: string, id: string) =>
  d.getSlide(slide)!.elements.find((e) => e.id === id)!;

describe("addSlide", () => {
  test("valid: creates placeholders filled from content", () =>
    roundTrip(
      sample(),
      {
        op: "addSlide",
        id: "two",
        layout: "two-column",
        index: 2,
        content: { left: "A", right: "B" },
      },
      (d, r) => {
        expect(d.slides.map((s) => s.id)).toEqual(["cover", "two", "numbers"]);
        expect(d.getSlide("two")!.elements.map((e) => e.id)).toEqual(["title", "left", "right"]);
        expect(d.read("two").elements[1]!.text).toBe("A");
        if (r.ok) {
          expect(r.inserted).toEqual(["two"]);
          expect(r.changed.slides).toContainEqual({ id: "two", index: 2 });
        }
      },
    ));
  test("generated id is reported", () => {
    const d = sample();
    const r = ok(d.apply({ op: "addSlide", layout: "blank" }));
    expect(r.inserted).toEqual(["s1"]);
    expect(r.changed.slides).toEqual([{ id: "s1", index: 3 }]);
  });
  test("invalid: unknown layout, role and duplicate id", () => {
    const d = sample();
    expect(err(d.apply({ op: "addSlide", layout: "titel" as never }))).toContain(
      'did you mean "title"',
    );
    expect(err(d.apply({ op: "addSlide", layout: "title", content: { body: "x" } }))).toContain(
      'layout "title" has no "body" placeholder. Placeholders: title, subtitle',
    );
    expect(err(d.apply({ op: "addSlide", layout: "title", id: "cover" }))).toContain(
      'a slide with id "cover" already exists',
    );
    expect(err(d.apply({ op: "addSlide", layout: "title", index: 9 }))).toContain(
      "index 9 is past the end; use 1-3",
    );
    expect(err(d.apply({ op: "addSlide", layout: "title", id: "Bad Id" }))).toContain(
      "lowercase letter",
    );
  });
});

describe("deleteSlide", () => {
  test("valid by id and by position", () => {
    roundTrip(sample(), { op: "deleteSlide", slide: "cover" }, (d, r) => {
      expect(d.slides.map((s) => s.id)).toEqual(["numbers"]);
      if (r.ok) expect(r.deleted).toEqual(["cover"]);
    });
    roundTrip(sample(), { op: "deleteSlide", slide: 2 }, (d) =>
      expect(d.slides.map((s) => s.id)).toEqual(["cover"]),
    );
  });
  test("invalid: unknown slide names the valid ones", () => {
    const d = sample();
    expect(err(d.apply({ op: "deleteSlide", slide: "numbrs" }))).toBe(
      'ops[0]: unknown slide "numbrs" (did you mean "numbers"?). Slides: cover, numbers',
    );
    expect(err(d.apply({ op: "deleteSlide", slide: 5 }))).toBe(
      "ops[0]: slide 5 does not exist; the deck has 2 slides",
    );
    expect(err(d.apply({ op: "deleteSlide", slide: 0 }))).toContain("1-based position");
  });
});

describe("moveSlide", () => {
  test("valid", () =>
    roundTrip(sample(), { op: "moveSlide", slide: "numbers", index: 1 }, (d, r) => {
      expect(d.slides.map((s) => s.id)).toEqual(["numbers", "cover"]);
      if (r.ok) expect(r.changed.slides.map((s) => s.id).sort()).toEqual(["cover", "numbers"]);
    }));
  test("invalid", () => {
    expect(err(sample().apply({ op: "moveSlide", slide: "cover", index: 3 }))).toContain(
      "index 3 is past the end; use 1-2",
    );
    expect(err(sample().apply({ op: "moveSlide", slide: "cover" } as never))).toContain(
      '"index" is required',
    );
  });
});

describe("duplicateSlide", () => {
  test("valid: new ids for non-placeholder elements", () =>
    roundTrip(sample(), { op: "duplicateSlide", slide: "numbers", id: "copy" }, (d) => {
      expect(d.slides.map((s) => s.id)).toEqual(["cover", "numbers", "copy"]);
      const ids = d.getSlide("copy")!.elements.map((e) => e.id);
      expect(ids.slice(0, 2)).toEqual(["title", "body"]);
      expect(ids[2]).toMatch(/^e\d+$/);
    }));
  test("invalid", () => {
    expect(err(sample().apply({ op: "duplicateSlide", slide: "nope" }))).toContain(
      'unknown slide "nope"',
    );
    expect(err(sample().apply({ op: "duplicateSlide", slide: "cover", id: "numbers" }))).toContain(
      "already exists",
    );
  });
});

describe("setLayout", () => {
  test("valid: placeholders move and keep text; lost roles become text boxes", () =>
    roundTrip(sample(), { op: "setLayout", slide: "numbers", layout: "two-column" }, (d) => {
      const s = d.getSlide("numbers")!;
      expect(s.layout).toBe("two-column");
      const title = el(d, "numbers", "title");
      expect(title.x).toBe(120);
      expect(d.read("numbers").elements.find((e) => e.id === "title")!.text).toBe("Highlights");
      // body is not in two-column: it becomes a plain text box with its content
      const moved = s.elements.find((e) => e.type === "text" && !e.placeholder)!;
      expect(moved.id).toMatch(/^e\d+$/);
      expect(
        s.elements
          .filter((e) => e.placeholder)
          .map((e) => e.id)
          .sort(),
      ).toEqual(["left", "right", "title"]);
    }));
  test("invalid", () => {
    expect(
      err(sample().apply({ op: "setLayout", slide: "numbers", layout: "two" as never })),
    ).toContain("must be one of");
  });
});

describe("setText", () => {
  test("valid: Markdown to paragraphs and back", () =>
    roundTrip(
      sample(),
      { op: "setText", slide: "numbers", element: "body", text: "1. One\n2. *Two*\n  - sub" },
      (d) => {
        const body = el(d, "numbers", "body");
        expect(body.type === "text" && body.paragraphs).toEqual([
          { runs: [{ text: "One" }], list: "number" },
          { runs: [{ text: "Two", italic: true }], list: "number" },
          { runs: [{ text: "sub" }], list: "bullet", level: 1 },
        ]);
        expect(d.read("numbers").elements[1]!.text).toBe("1. One\n2. *Two*\n  - sub");
      },
    ));
  test("valid: shape text", () =>
    roundTrip(sample(), { op: "setText", slide: "numbers", element: "badge", text: "Late" }, (d) =>
      expect(d.read("numbers").elements[2]!.text).toBe("Late"),
    ));
  test("invalid: unknown element lists the valid ones", () => {
    expect(
      err(sample().apply({ op: "setText", slide: "numbers", element: "titel", text: "x" })),
    ).toBe(
      'ops[0]: unknown element "titel" on slide "numbers" (did you mean "title"?). Elements: title, body, badge',
    );
    expect(err(sample().apply({ op: "setText", slide: "numbers", element: "body" }))).toContain(
      'give "text"',
    );
  });
});

describe("addElement", () => {
  test("valid: every type", () =>
    roundTrip(
      sample(),
      [
        {
          op: "addElement",
          slide: "cover",
          type: "text",
          id: "note",
          x: 100,
          y: 900,
          w: 600,
          h: 80,
          text: "Draft",
          style: { size: "sm", color: "muted" },
        },
        {
          op: "addElement",
          slide: "cover",
          type: "image",
          id: "logo",
          x: 0,
          y: 0,
          w: 100,
          h: 100,
          src: "https://example.com/a.png",
        },
        {
          op: "addElement",
          slide: "cover",
          type: "shape",
          id: "rule",
          shape: "line",
          x: 100,
          y: 880,
          w: 600,
          h: 0,
        },
        {
          op: "addElement",
          slide: "cover",
          type: "table",
          id: "tbl",
          x: 100,
          y: 100,
          w: 600,
          h: 200,
          cells: [
            ["A", "B"],
            ["**1**", "2"],
          ],
        },
      ],
      (d, r) => {
        expect(d.getSlide("cover")!.elements.map((e) => e.id)).toEqual([
          "title",
          "subtitle",
          "note",
          "logo",
          "rule",
          "tbl",
        ]);
        expect(d.read("cover").elements[5]!.cells).toEqual([
          ["A", "B"],
          ["**1**", "2"],
        ]);
        if (r.ok) expect(r.changed.elements).toHaveLength(4);
      },
    ));
  test("invalid: fields that do not apply, missing fields, ids", () => {
    const d = sample();
    expect(
      err(
        d.apply({
          op: "addElement",
          slide: "cover",
          type: "text",
          x: 0,
          y: 0,
          w: 10,
          h: 10,
          fill: "accent",
        }),
      ),
    ).toContain('"fill" does not apply to text elements (shape only)');
    expect(
      err(d.apply({ op: "addElement", slide: "cover", type: "image", x: 0, y: 0, w: 10, h: 10 })),
    ).toContain('an image needs "src"');
    expect(
      err(
        d.apply({
          op: "addElement",
          slide: "cover",
          type: "image",
          x: 0,
          y: 0,
          w: 10,
          h: 10,
          src: "c.png",
        }),
      ),
    ).toContain("data:image");
    expect(
      err(
        d.apply({
          op: "addElement",
          slide: "cover",
          type: "text",
          id: "badge",
          x: 0,
          y: 0,
          w: 10,
          h: 10,
        }),
      ),
    ).toContain('id "badge" is already used in the deck');
    expect(
      err(
        d.apply({
          op: "addElement",
          slide: "cover",
          type: "text",
          id: "title",
          x: 0,
          y: 0,
          w: 10,
          h: 10,
        }),
      ),
    ).toContain("placeholder role");
    expect(
      err(d.apply({ op: "addElement", slide: "cover", type: "text", x: 0, y: 0, w: 0, h: 10 })),
    ).toContain("at least 1 px");
    expect(
      err(
        d.apply({
          op: "addElement",
          slide: "cover",
          type: "table",
          x: 0,
          y: 0,
          w: 10,
          h: 10,
          cells: [["a"], ["b", "c"]],
        }),
      ),
    ).toContain("rows must all have 1 cells");
    expect(
      err(
        d.apply({
          op: "addElement",
          slide: "cover",
          type: "text",
          x: 0,
          y: 0,
          w: 10,
          h: 10,
          colour: "red",
        } as never),
      ),
    ).toContain('unknown field "colour"');
  });
});

describe("updateElement", () => {
  test("valid: box, style, fill and z-order", () =>
    roundTrip(
      sample(),
      {
        op: "updateElement",
        slide: "numbers",
        element: "badge",
        x: 10,
        y: 20,
        style: { size: "lg" },
        fill: "#ff0000",
        z: "back",
      },
      (d) => {
        const s = d.getSlide("numbers")!;
        expect(s.elements[0]!.id).toBe("badge");
        expect(s.elements[0]).toMatchObject({
          x: 10,
          y: 20,
          fill: "#ff0000",
          style: { size: "lg" },
        });
      },
    ));
  test("valid: null resets", () =>
    roundTrip(
      sample(),
      {
        op: "updateElement",
        slide: "numbers",
        element: "badge",
        fill: null,
        style: { size: null },
      },
      (d) => {
        const b = el(d, "numbers", "badge");
        expect("fill" in b).toBe(false);
      },
    ));
  test("invalid", () => {
    expect(
      err(
        sample().apply({ op: "updateElement", slide: "numbers", element: "body", fill: "accent" }),
      ),
    ).toContain('"fill" does not apply to text element "body" (shape only)');
    expect(
      err(
        sample().apply({
          op: "updateElement",
          slide: "numbers",
          element: "badge",
          z: "top" as never,
        }),
      ),
    ).toContain("must be one of");
    expect(
      err(
        sample().apply({
          op: "updateElement",
          slide: "numbers",
          element: "badge",
          style: { size: "huge" } as never,
        }),
      ),
    ).toContain(".size must be one of");
  });
});

describe("deleteElement", () => {
  test("valid", () =>
    roundTrip(sample(), { op: "deleteElement", slide: "numbers", element: "badge" }, (d) =>
      expect(d.getSlide("numbers")!.elements.map((e) => e.id)).toEqual(["title", "body"]),
    ));
  test("invalid", () => {
    expect(
      err(sample().apply({ op: "deleteElement", slide: "cover", element: "badge" })),
    ).toContain('unknown element "badge" on slide "cover"');
  });
});

describe("setNotes", () => {
  test("valid", () =>
    roundTrip(sample(), { op: "setNotes", slide: 2, text: "Mention the **pause**." }, (d) =>
      expect(d.read("numbers").notes).toBe("Mention the **pause**."),
    ));
  test("invalid", () => {
    expect(err(sample().apply({ op: "setNotes", slide: "numbers", text: 5 } as never))).toContain(
      "must be a string",
    );
  });
});

describe("setBackground", () => {
  test("valid and reset", () =>
    roundTrip(sample(), [{ op: "setBackground", slide: "cover", color: "surface" }], (d) =>
      expect(d.getSlide("cover")!.background).toBe("surface"),
    ));
  test("invalid", () => {
    expect(err(sample().apply({ op: "setBackground", slide: "cover", color: "red" }))).toContain(
      "theme colour",
    );
  });
});

describe("setTheme", () => {
  test("valid", () =>
    roundTrip(
      sample(),
      { op: "setTheme", theme: "slate", overrides: { accent: "#e11d48" } },
      (d, r) => {
        expect(d.theme).toBe("slate");
        expect(d.themeTokens().colors.accent).toBe("#e11d48");
        if (r.ok) expect(r.changed.deck).toBe(true);
      },
    ));
  test("invalid", () => {
    expect(err(sample().apply({ op: "setTheme", theme: "slat" as never }))).toContain(
      'did you mean "slate"',
    );
    expect(
      err(sample().apply({ op: "setTheme", theme: "slate", overrides: { accent: "red" } })),
    ).toContain("#rrggbb");
  });
});

describe("setTitle", () => {
  test("valid", () =>
    roundTrip(sample(), { op: "setTitle", title: "Q4" }, (d) => expect(d.title).toBe("Q4")));
  test("invalid", () => {
    expect(err(sample().apply({ op: "setTitle" } as never))).toContain('"title" is required');
  });
});

describe("hideSlide", () => {
  test("valid", () =>
    roundTrip(sample(), { op: "hideSlide", slide: "cover", hidden: true }, (d) =>
      expect(d.getSlide("cover")!.hidden).toBe(true),
    ));
  test("invalid", () => {
    expect(
      err(sample().apply({ op: "hideSlide", slide: "cover", hidden: "yes" } as never)),
    ).toContain("true or false");
  });
});

describe("batches", () => {
  test("one bad op changes nothing", () => {
    const d = sample();
    const before = d.snapshot();
    const r = d.apply([
      { op: "addSlide", id: "new", layout: "blank" },
      { op: "setText", slide: "new", element: "title", text: "x" },
    ]);
    expect(err(r)).toBe('ops[1]: unknown element "title" on slide "new". Elements: (none)');
    expect(d.snapshot()).toEqual(before);
    expect(d.canUndo()).toBe(false);
  });
  test("ids created earlier in the batch can be used later", () => {
    const d = createDeck();
    ok(
      d.apply([
        { op: "addSlide", id: "a", layout: "title-body" },
        { op: "setText", slide: "a", element: "title", text: "Hi" },
        { op: "moveSlide", slide: "a", index: 1 },
      ]),
    );
    expect(d.read().slides[0]!.title).toBe("Hi");
  });
  test("shape errors are reported for every op at once", () => {
    const r = sample().apply([{ op: "nope" }, { op: "setTitle" }] as never);
    expect(err(r)).toBe(
      'ops[0]: unknown op "nope". Ops: addSlide, deleteSlide, moveSlide, duplicateSlide, setLayout, setText, addElement, updateElement, deleteElement, setNotes, setBackground, setTheme, setTitle, hideSlide\nops[1]: setTitle: "title" is required',
    );
  });
  test("a batch is one undo step; mergeKey merges steps", () => {
    const d = sample();
    d.apply(
      { op: "updateElement", slide: "numbers", element: "badge", x: 1 },
      { mergeKey: "nudge" },
    );
    d.apply(
      { op: "updateElement", slide: "numbers", element: "badge", x: 2 },
      { mergeKey: "nudge" },
    );
    expect(el(d, "numbers", "badge").x).toBe(2);
    d.undo();
    expect(el(d, "numbers", "badge").x).toBe(1500);
    expect(d.canUndo()).toBe(false);
  });
  test("subscribers hear what changed", () => {
    const d = sample();
    const events: unknown[] = [];
    d.subscribe((e) => events.push({ source: e.source, slides: e.slides, origin: e.origin }));
    d.apply({ op: "setText", slide: "cover", element: "title", text: "x" }, { origin: "agent" });
    d.undo();
    expect(events).toEqual([
      { source: "apply", slides: ["cover"], origin: "agent" },
      { source: "undo", slides: ["cover"], origin: "agent" },
    ]);
  });
  test("non-array, non-object input", () => {
    expect(err(sample().apply(5 as never))).toContain("apply takes an op or an array of ops");
  });
  test("generated ids are not reused after a failed batch", () => {
    const d = createDeck();
    d.apply([
      { op: "addSlide", layout: "blank" },
      { op: "deleteSlide", slide: "zz" },
    ]);
    expect(ok(d.apply({ op: "addSlide", layout: "blank" })).inserted).toEqual(["s1"]);
  });
});

describe("read", () => {
  test("outline and slide view", () => {
    const d = sample();
    expect(d.read()).toMatchObject({
      title: "Q3",
      slideCount: 2,
      slides: [
        { index: 1, id: "cover", layout: "title", title: "Q3 review" },
        { index: 2, id: "numbers", layout: "title-body", title: "Highlights" },
      ],
    });
    const v = d.read("numbers");
    expect(v.elements.map((e) => [e.id, e.text])).toEqual([
      ["title", "Highlights"],
      ["body", "- Revenue **+12%**\n- Costs flat\n  - Hiring paused"],
      ["badge", "On track"],
    ]);
  });
  test("outline truncates and says so", () => {
    const d = createDeck();
    d.apply(Array.from({ length: 5 }, () => ({ op: "addSlide", layout: "blank" }) as Op));
    const o = d.read(undefined, { max: 2 });
    expect(o.slides).toHaveLength(2);
    expect("truncated" in o && o.truncated).toContain('read(undefined, { from: "s3" })');
  });
  test("long data: URLs are shortened", () => {
    const d = createDeck();
    const src = `data:image/png;base64,${"A".repeat(500)}`;
    d.apply([
      { op: "addSlide", id: "a", layout: "blank" },
      { op: "addElement", slide: "a", type: "image", x: 0, y: 0, w: 10, h: 10, src },
    ]);
    expect(d.read("a").elements[0]!.src).toMatch(/\(522 characters\)$/);
  });
});

describe("fluent API", () => {
  test("builds the same ops", () => {
    const d = createDeck();
    d.addSlide("title-body", { id: "numbers" }).setTitle("Highlights").setBody("- Revenue +12%");
    d.slide("numbers").addShape("rounded", { x: 1500, y: 80, w: 320, h: 96 }, { id: "badge" });
    d.slide("numbers").element("badge").move(1400, 60).setFill("accent");
    expect(el(d, "numbers", "badge")).toMatchObject({ x: 1400, y: 60, fill: "accent" });
    const copy = d.slide(1).duplicate();
    expect(copy.index).toBe(2);
    copy.delete();
    expect(d.slides).toHaveLength(1);
    expect(() => d.slide("nope")).toThrow('no slide "nope"');
    expect(() => d.slide("numbers").setText("x", "y")).toThrow('unknown element "x"');
  });
});

describe("snapshot", () => {
  test("round-trips and rejects bad input", () => {
    const d = sample();
    expect(createDeck(d.snapshot()).snapshot()).toEqual(d.snapshot());
    expect(() => createDeck({ version: 2 } as never)).toThrow("unsupported snapshot version");
    expect(() =>
      createDeck({ version: 1, slides: [{ id: "a", layout: "x", elements: [] }] } as never),
    ).toThrow("layout must be one of");
  });
});
