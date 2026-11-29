import { expect, test } from "vite-plus/test";
import { createDeck, type Deck } from "./deck.ts";
import { assertWellFormed, makePng, toBase64, unzip } from "./zip.testutil.ts";

const PNG = `data:image/png;base64,${toBase64(makePng(40, 20))}`;

function sample(): Deck {
  const d = createDeck();
  const r = d.apply([
    { op: "setTitle", title: "Q3 & <more>" },
    { op: "setTheme", theme: "warm" },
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
      content: {
        title: "Highlights",
        body: "- Revenue **+12%**\n- Costs *flat*\n  - [Hiring](https://x.dev) paused\n1. one\n2. two",
      },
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
    {
      op: "addElement",
      slide: "numbers",
      type: "shape",
      id: "rule",
      shape: "line",
      x: 120,
      y: 240,
      w: 400,
      h: 0,
    },
    {
      op: "addElement",
      slide: "numbers",
      type: "table",
      id: "tbl",
      x: 120,
      y: 700,
      w: 800,
      h: 200,
      cells: [
        ["Region", "Sales"],
        ["North", "**12**"],
      ],
    },
    { op: "setNotes", slide: "numbers", text: "Mention the hiring pause." },
    {
      op: "addSlide",
      id: "pic",
      layout: "image-text",
      content: { title: "Photo", body: "Caption", image: PNG },
    },
    {
      op: "addElement",
      slide: "pic",
      type: "image",
      id: "logo",
      x: 1700,
      y: 900,
      w: 100,
      h: 100,
      src: PNG,
      fit: "contain",
    },
    { op: "addSlide", id: "empty", layout: "image-text" },
    { op: "hideSlide", slide: "empty", hidden: true },
    { op: "setBackground", slide: "empty", color: "#112233" },
  ]);
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return d;
}

const text = (entries: ReturnType<typeof unzip>, name: string) => {
  const e = entries.get(name);
  if (!e) throw new Error(`missing ${name}`);
  return new TextDecoder().decode(e.data);
};

test("writes a consistent package: well-formed XML, resolvable rels, content types", async () => {
  const entries = unzip(await sample().toPPTX());
  const names = [...entries.keys()];
  expect(names[0]).toBe("[Content_Types].xml");
  const ct = text(entries, "[Content_Types].xml");
  for (const name of names) {
    if (/\.(xml|rels)$/.test(name)) assertWellFormed(text(entries, name), name);
    if (name.endsWith(".rels") || name === "[Content_Types].xml") continue;
    const ext = name.split(".").pop()!;
    expect(ct.includes(`PartName="/${name}"`) || ct.includes(`Extension="${ext}"`), name).toBe(
      true,
    );
  }
  // Every override names an existing part; every internal relationship resolves.
  for (const m of ct.matchAll(/PartName="\/([^"]+)"/g)) expect(entries.has(m[1]!), m[1]).toBe(true);
  for (const name of names.filter((n) => n.endsWith(".rels"))) {
    const dir = name.replace(/_rels\/[^/]*\.rels$/, "");
    for (const m of text(entries, name).matchAll(/<Relationship ([^>]*)\/>/g)) {
      if (m[1]!.includes('TargetMode="External"')) continue;
      const target = /Target="([^"]+)"/.exec(m[1]!)![1]!;
      const parts = (dir + target).split("/");
      const out: string[] = [];
      for (const p of parts)
        if (p === "..") out.pop();
        else if (p && p !== ".") out.push(p);
      expect(entries.has(out.join("/")), `${name} -> ${target}`).toBe(true);
    }
  }
  // Every r:id used in a part is defined in its rels.
  for (const name of names.filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))) {
    const rels = text(entries, name.replace("slides/", "slides/_rels/") + ".rels");
    for (const m of text(entries, name).matchAll(/r:(?:id|embed)="([^"]+)"/g))
      expect(rels).toContain(`Id="${m[1]}"`);
  }
});

test("presentation, slides and content", async () => {
  const entries = unzip(await sample().toPPTX());
  const pres = text(entries, "ppt/presentation.xml");
  expect(pres).toContain('<p:sldSz cx="12192000" cy="6858000"/>');
  expect(pres.match(/<p:sldId /g)).toHaveLength(4);
  const s1 = text(entries, "ppt/slides/slide1.xml");
  expect(s1).toContain('<p:ph type="ctrTitle"/>');
  expect(s1).toContain("<a:t>Q3 review</a:t>");
  expect(s1).toContain('<a:latin typeface="Georgia"/>'); // warm theme: serif headings
  const s2 = text(entries, "ppt/slides/slide2.xml");
  expect(s2).toContain('b="1"');
  expect(s2).toContain('<a:buChar char="•"/>');
  expect(s2).toContain('<a:buChar char="–"/>');
  expect(s2).toContain('<a:buAutoNum type="arabicPeriod"/>');
  expect(s2).toContain('<a:prstGeom prst="roundRect">');
  expect(s2).toContain("<p:cxnSp>");
  expect(s2).toContain("<a:tbl>");
  expect(s2).toContain("<a:hlinkClick r:id=");
  expect(text(entries, "ppt/slides/_rels/slide2.xml.rels")).toContain(
    'Target="https://x.dev" TargetMode="External"',
  );
  // Notes
  expect(text(entries, "ppt/notesSlides/notesSlide2.xml")).toContain("Mention the hiring pause.");
  expect(entries.has("ppt/notesSlides/notesSlide1.xml")).toBe(false);
  // Images: one media file shared by both pictures; cover crops, contain shrinks the frame.
  expect([...entries.keys()].filter((n) => n.startsWith("ppt/media/"))).toEqual([
    "ppt/media/image1.png",
  ]);
  const s3 = text(entries, "ppt/slides/slide3.xml");
  expect(s3).toContain('<p:ph type="pic" idx="1"/>');
  expect(s3).toMatch(/<a:srcRect l="\d+" r="\d+"\/>/);
  // contain: 40x20 picture in a 100x100 box -> 100x50, centred
  expect(s3).toContain(
    `<a:off x="${1700 * 6350}" y="${925 * 6350}"/><a:ext cx="${100 * 6350}" cy="${50 * 6350}"/>`,
  );
  // Hidden slide, background, empty image placeholder
  const s4 = text(entries, "ppt/slides/slide4.xml");
  expect(s4).toContain('show="0"');
  expect(s4).toContain('<a:srgbClr val="112233"/>');
  expect(text(entries, "docProps/core.xml")).toContain(
    "<dc:title>Q3 &amp; &lt;more&gt;</dc:title>",
  );
});

test("http images need loadImage; bad images fail with the slide and element", async () => {
  const d = createDeck();
  d.apply([
    { op: "addSlide", id: "a", layout: "blank" },
    {
      op: "addElement",
      slide: "a",
      type: "image",
      id: "chart",
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      src: "https://example.com/c.png",
    },
  ]);
  await expect(d.toPPTX()).rejects.toThrow(
    'slide "a" (1), image "chart" is an http(s) URL; pass toPPTX({ loadImage })',
  );
  const bytes = await d.toPPTX({ loadImage: async () => makePng(2, 2) });
  expect(unzip(bytes).has("ppt/media/image1.png")).toBe(true);
  await expect(d.toPPTX({ loadImage: async () => new Uint8Array([1, 2, 3]) })).rejects.toThrow(
    'image "chart" is not a PNG, JPEG or GIF image',
  );
});

test("an empty deck exports", async () => {
  const entries = unzip(await createDeck().toPPTX());
  expect(text(entries, "ppt/presentation.xml")).not.toContain("sldIdLst");
});
