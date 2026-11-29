import { expect, test } from "vite-plus/test";
import { DOCX_TYPE, DocxError, decodeBase64, imageInfo, toDOCX } from "./docx.ts";
import { type Block, type Run, listNumbers } from "./model.ts";
import { assertWellFormed, makePng, toBase64, unzip } from "./zip.testutil.ts";

const t = (text: string, marks: Omit<Run, "text"> = {}): Run => ({ text, ...marks });
const p = (id: string, text: string): Block => ({ id, type: "paragraph", runs: [t(text)] });
const num = (id: string, level: 0 | 1 | 2 | 3, text = id): Block => ({
  id,
  type: "number",
  level,
  runs: [t(text)],
});
const bul = (id: string, level: 0 | 1 | 2 | 3, text = id): Block => ({
  id,
  type: "bullet",
  level,
  runs: [t(text)],
});

const dec = new TextDecoder();

async function exportDoc(blocks: Block[], title = "Doc", opts = {}) {
  const bytes = await toDOCX({ title, blocks }, opts);
  const entries = unzip(bytes);
  const text = (name: string) => {
    const e = entries.get(name);
    if (!e) throw new Error(`missing part ${name}`);
    return dec.decode(e.data);
  };
  return { bytes, entries, text, doc: text("word/document.xml") };
}

/** Top-level paragraphs of document.xml (ours always open with a bare <w:p>). */
const paragraphs = (doc: string) => [...doc.matchAll(/<w:p>(.*?)<\/w:p>/g)].map((m) => m[1]!);
const paraText = (p: string) =>
  [...p.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1]).join("");

const PNG_3x2 = makePng(3, 2);
const dataUrl = (b: Uint8Array, mime = "image/png") => `data:${mime};base64,${toBase64(b)}`;

const everything: Block[] = [
  { id: "h1", type: "heading", level: 1, runs: [t("Heading one")] },
  { id: "h2", type: "heading", level: 2, runs: [t("Heading two")] },
  { id: "h3", type: "heading", level: 3, runs: [t("Heading three")] },
  {
    id: "p1",
    type: "paragraph",
    runs: [
      t("plain "),
      t("bold", { bold: true }),
      t(" "),
      t("italic", { italic: true }),
      t(" "),
      t("strike", { strike: true }),
      t(" "),
      t("code", { code: true }),
      t(" "),
      t("link ", { link: "https://example.com/?a=1&b=2" }),
      t("code link", { link: "https://example.com/?a=1&b=2", code: true }),
      t(" line\nbreak"),
    ],
  },
  bul("b1", 0),
  bul("b2", 1),
  num("n1", 0),
  num("n2", 0),
  { id: "t1", type: "todo", level: 0, checked: false, runs: [t("open")] },
  { id: "t2", type: "todo", level: 1, checked: true, runs: [t("done")] },
  { id: "q1", type: "quote", runs: [t("A quote")] },
  { id: "c1", type: "code", language: "ts", text: "function f() {\n  \treturn 1;  \n}" },
  { id: "d1", type: "divider" },
  {
    id: "tb",
    type: "table",
    header: true,
    rows: [[[t("A")], [t("B")]], [[t("1")], [t("2", { italic: true })]], [[t("only one cell")]]],
  },
  {
    id: "im",
    type: "image",
    src: dataUrl(PNG_3x2),
    alt: 'Alt "text" & <more>',
    caption: [t("A caption")],
  },
];

test("every part is well-formed, typed and related", async () => {
  const { entries, text } = await exportDoc(everything, "Title & <stuff>");
  const names = [...entries.keys()];
  for (const name of names) if (/\.(xml|rels)$/.test(name)) assertWellFormed(text(name), name);

  // Content types: every part has an Override or a Default for its extension.
  const types = text("[Content_Types].xml");
  const defaults = new Set([...types.matchAll(/Default Extension="(\w+)"/g)].map((m) => m[1]));
  const overrides = new Set([...types.matchAll(/Override PartName="([^"]+)"/g)].map((m) => m[1]));
  for (const name of names) {
    if (name === "[Content_Types].xml") continue;
    const ext = name.split(".").pop()!;
    expect(overrides.has(`/${name}`) || defaults.has(ext), name).toBe(true);
  }
  for (const part of overrides) expect(entries.has(part!.slice(1)), part).toBe(true);
  for (const part of [
    "word/document.xml",
    "word/styles.xml",
    "word/numbering.xml",
    "word/settings.xml",
    "docProps/core.xml",
    "docProps/app.xml",
  ])
    expect(overrides.has(`/${part}`), part).toBe(true);

  // Internal relationships resolve to parts; every r:id used in the body is declared.
  const resolve = (base: string, target: string) => (base ? `${base}/${target}` : target);
  for (const [relsName, base] of [
    ["_rels/.rels", ""],
    ["word/_rels/document.xml.rels", "word"],
  ] as const) {
    for (const m of text(relsName).matchAll(/<Relationship ([^>]*)\/>/g)) {
      if (/TargetMode="External"/.test(m[1]!)) continue;
      const target = /Target="([^"]+)"/.exec(m[1]!)![1]!;
      expect(entries.has(resolve(base, target)), target).toBe(true);
    }
  }
  const rels = text("word/_rels/document.xml.rels");
  const relIds = new Set([...rels.matchAll(/Id="(rId\d+)"/g)].map((m) => m[1]));
  const doc = text("word/document.xml");
  for (const m of doc.matchAll(/r:(?:id|embed)="([^"]+)"/g))
    expect(relIds.has(m[1]), m[1]).toBe(true);

  expect(text("docProps/core.xml")).toContain("<dc:title>Title &amp; &lt;stuff&gt;</dc:title>");
  expect(DOCX_TYPE).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
});

test("title, headings and block styles use Word's built-in style ids", async () => {
  const { doc, text } = await exportDoc(everything, "My doc");
  const ps = paragraphs(doc);
  expect(ps[0]).toContain('<w:pStyle w:val="Title"/>');
  expect(paraText(ps[0]!)).toBe("My doc");
  for (const l of [1, 2, 3]) {
    expect(doc).toContain(
      `<w:pStyle w:val="Heading${l}"/></w:pPr><w:r><w:t xml:space="preserve">Heading`,
    );
  }
  const styles = text("word/styles.xml");
  for (const l of [1, 2, 3]) {
    expect(styles).toMatch(
      new RegExp(
        `w:styleId="Heading${l}"><w:name w:val="heading ${l}"/>.*?<w:outlineLvl w:val="${l - 1}"/>`,
      ),
    );
  }
  for (const id of [
    "Normal",
    "Title",
    "Quote",
    "Code",
    "Caption",
    "Hyperlink",
    "CodeChar",
    "ListParagraph",
  ]) {
    expect(styles).toContain(`w:styleId="${id}"`);
    if (id !== "Normal") expect(doc).toContain(`w:val="${id}"`);
  }
  // A4 with 1 inch margins.
  expect(doc).toContain('<w:pgSz w:w="11906" w:h="16838"/>');
  expect(doc).toMatch(/<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/);
  // No title, no Title paragraph.
  expect((await exportDoc([p("a", "x")], "")).doc).not.toContain("Title");
});

test("inline marks map to run properties in schema order", async () => {
  const { doc, text } = await exportDoc(everything);
  expect(doc).toContain(
    '<w:r><w:rPr><w:b/><w:bCs/></w:rPr><w:t xml:space="preserve">bold</w:t></w:r>',
  );
  expect(doc).toContain('<w:rPr><w:i/><w:iCs/></w:rPr><w:t xml:space="preserve">italic</w:t>');
  expect(doc).toContain('<w:rPr><w:strike/></w:rPr><w:t xml:space="preserve">strike</w:t>');
  expect(doc).toContain(
    '<w:rPr><w:rStyle w:val="CodeChar"/></w:rPr><w:t xml:space="preserve">code</w:t>',
  );
  // Hyperlinks: one relationship per URL, External, Hyperlink character style.
  const links = [
    ...doc.matchAll(/<w:hyperlink r:id="(rId\d+)" w:history="1">(.*?)<\/w:hyperlink>/g),
  ];
  expect(links).toHaveLength(1); // the two adjacent runs with the same URL share one hyperlink
  expect(links[0]![2]).toContain('<w:rStyle w:val="Hyperlink"/>');
  expect(links[0]![2]).toContain('<w:rStyle w:val="Hyperlink"/><w:rFonts w:ascii="Consolas"');
  const rels = text("word/_rels/document.xml.rels");
  expect(rels).toContain(
    `<Relationship Id="${links[0]![1]}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/?a=1&amp;b=2" TargetMode="External"/>`,
  );
  expect(doc).toContain(
    '<w:t xml:space="preserve"> line</w:t><w:br/><w:t xml:space="preserve">break</w:t>',
  );
});

test("XML special characters are escaped and invalid characters stripped", async () => {
  const { doc } = await exportDoc([p("a", `a<b & c>"d' \u0001\u0008\u000b￾\ud800e`)]);
  assertWellFormed(doc);
  expect(doc).toContain('<w:t xml:space="preserve">a&lt;b &amp; c&gt;&quot;d&apos; e</w:t>');
});

test("code blocks keep whitespace, tabs and line breaks in one paragraph", async () => {
  const { doc } = await exportDoc(everything);
  const code = paragraphs(doc).find((x) => x.includes('w:val="Code"'))!;
  expect(code).toBe(
    '<w:pPr><w:pStyle w:val="Code"/></w:pPr><w:r>' +
      '<w:t xml:space="preserve">function f() {</w:t><w:br/>' +
      '<w:t xml:space="preserve">  </w:t><w:tab/><w:t xml:space="preserve">return 1;  </w:t><w:br/>' +
      '<w:t xml:space="preserve">}</w:t></w:r>',
  );
  expect((await exportDoc([{ id: "c", type: "code", text: "" }])).doc).toContain(
    '<w:p><w:pPr><w:pStyle w:val="Code"/></w:pPr></w:p>',
  );
});

test("to-dos, quote, divider and table", async () => {
  const { doc } = await exportDoc(everything);
  const ps = paragraphs(doc);
  const open = ps.find((x) => paraText(x).startsWith("☐"))!;
  expect(paraText(open)).toBe("☐ open");
  expect(open).toContain('<w:ind w:left="720" w:hanging="360"/>');
  expect(open).not.toContain("<w:strike/>");
  const done = ps.find((x) => paraText(x).startsWith("☑"))!;
  expect(done).toContain('<w:ind w:left="1440" w:hanging="360"/>');
  expect(done).toContain('<w:rPr><w:strike/></w:rPr><w:t xml:space="preserve">done</w:t>');
  expect(ps.find((x) => paraText(x) === "A quote")).toContain('<w:pStyle w:val="Quote"/>');
  expect(doc).toContain('<w:p><w:pPr><w:pBdr><w:bottom w:val="single"');

  const tbl = /<w:tbl>(.*?)<\/w:tbl>/.exec(doc)![1]!;
  expect(tbl).toContain('<w:tblW w:w="5000" w:type="pct"/>');
  expect(tbl).toContain('<w:tblGrid><w:gridCol w:w="4513"/><w:gridCol w:w="4513"/></w:tblGrid>');
  const rows = [...tbl.matchAll(/<w:tr>(.*?)<\/w:tr>/g)].map((m) => m[1]!);
  expect(rows).toHaveLength(3);
  expect(rows[0]).toMatch(/^<w:trPr><w:tblHeader\/><\/w:trPr>/);
  expect(rows[0]).toContain('<w:rPr><w:b/><w:bCs/></w:rPr><w:t xml:space="preserve">A</w:t>');
  expect(rows[1]).not.toContain("tblHeader");
  // Ragged rows are padded so every row has a cell per grid column.
  expect(rows[2]!.match(/<w:tc>/g)).toHaveLength(2);
  for (const r of rows)
    for (const m of r.matchAll(/<w:tc>(.*?)<\/w:tc>/g)) expect(m[1]).toContain("<w:p>");

  // A table at the end still gets a paragraph before sectPr.
  const last = (await exportDoc([everything.find((b) => b.id === "tb")!])).doc;
  expect(last).toMatch(/<\/w:tbl><w:p><\/w:p><w:sectPr>/);
});

test("numbering restarts exactly where the model's listNumbers does", async () => {
  const blocks: Block[] = [
    num("a", 0),
    num("a1", 1),
    num("a2", 1),
    num("b", 0),
    num("b1", 1), // restarts under a new parent
    bul("bb", 1),
    num("b2", 1), // a bullet at the same level broke the sublist
    num("c", 0),
    p("x", "breaks every list"),
    num("d", 0), // a new list
    num("e", 0),
    bul("f", 0),
    num("g", 0), // a bullet at level 0 broke it
    num("g1", 1),
    num("g2", 2),
    num("g3", 2),
    num("g4", 1),
    num("g5", 2), // restarts after a level-1 item
    bul("h", 0),
    num("h1", 1), // nested list under a bullet
    num("h2", 1),
    bul("i", 0),
    num("i1", 1), // restarts: a level-0 item came between
    { id: "td", type: "todo", level: 1, checked: false, runs: [t("todo")] },
    num("i2", 1), // a to-do at the same level broke it
  ];
  const expected = listNumbers(blocks);
  const { doc, text } = await exportDoc(blocks);

  // Parse numbering.xml: numId -> abstractNumId and per-level start overrides.
  const numbering = text("word/numbering.xml");
  const defs = new Map<string, { abstract: string; starts: Map<number, number> }>();
  for (const m of numbering.matchAll(
    /<w:num w:numId="(\d+)"><w:abstractNumId w:val="(\d+)"\/>(.*?)<\/w:num>/g,
  )) {
    const starts = new Map<number, number>();
    for (const o of m[3]!.matchAll(
      /<w:lvlOverride w:ilvl="(\d)"><w:startOverride w:val="(\d+)"\/>/g,
    ))
      starts.set(Number(o[1]), Number(o[2]));
    defs.set(m[1]!, { abstract: m[2]!, starts });
  }
  const decimalAbstract =
    /<w:abstractNum w:abstractNumId="(\d+)">(?:(?!<\/w:abstractNum>).)*?decimal/.exec(
      numbering,
    )![1];

  // Simulate Word: counters per list instance (w:num); a level restarts at its
  // start override on first use and when a higher level of the same num appears.
  const counters = new Map<string, (number | undefined)[]>();
  const shown: number[] = [];
  for (const para of paragraphs(doc)) {
    const m = /<w:numPr><w:ilvl w:val="(\d)"\/><w:numId w:val="(\d+)"\/><\/w:numPr>/.exec(para);
    if (!m || defs.get(m[2]!)!.abstract !== decimalAbstract) continue;
    const lvl = Number(m[1]);
    const c = counters.get(m[2]!) ?? [];
    c[lvl] = c[lvl] === undefined ? (defs.get(m[2]!)!.starts.get(lvl) ?? 1) : c[lvl]! + 1;
    for (let l = lvl + 1; l < 9; l++) c[l] = undefined;
    counters.set(m[2]!, c);
    shown.push(c[lvl]!);
  }
  expect(shown).toEqual(expected.filter((_, i) => blocks[i]!.type === "number"));
  expect(shown).toEqual([1, 1, 2, 2, 1, 1, 3, 1, 2, 1, 1, 1, 2, 2, 1, 1, 2, 1, 1]);
  // Bullets share one num that is not the decimal list.
  const bulletIds = new Set(
    paragraphs(doc)
      .filter((x) => ["bb", "f", "h", "i"].includes(paraText(x)))
      .map((x) => /<w:numId w:val="(\d+)"/.exec(x)![1]),
  );
  expect(bulletIds.size).toBe(1);
  expect(defs.get([...bulletIds][0]!)!.abstract).not.toBe(decimalAbstract);
  // Abstract definitions have 9 levels with the expected glyphs and formats.
  expect(numbering.match(/<w:lvl /g)).toHaveLength(18);
  expect(numbering).toContain(
    '<w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="◦"/>',
  );
  expect(numbering).toContain(
    '<w:lvl w:ilvl="2"><w:start w:val="1"/><w:numFmt w:val="lowerRoman"/><w:lvlText w:val="%3."/>',
  );
});

test("data: images embed with their pixel size, alt text and caption", async () => {
  const { doc, entries, text } = await exportDoc(everything);
  const media = entries.get("word/media/image1.png")!;
  expect([...media.data]).toEqual([...PNG_3x2]);
  expect(doc).toContain('<wp:extent cx="28575" cy="19050"/>'); // 3x2 px at 96 dpi
  expect(doc).toContain('<a:ext cx="28575" cy="19050"/>');
  expect(doc).toContain('descr="Alt &quot;text&quot; &amp; &lt;more&gt;"');
  expect(doc).toMatch(
    /<w:document [^>]*xmlns:wp="[^"]+"[^>]*xmlns:a="[^"]+"[^>]*xmlns:pic="[^"]+"/,
  );
  const rid = /<a:blip r:embed="(rId\d+)"\/>/.exec(doc)![1];
  expect(text("word/_rels/document.xml.rels")).toContain(
    `Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"`,
  );
  const ps = paragraphs(doc);
  const imgIdx = ps.findIndex((x) => x.includes("<w:drawing>"));
  expect(ps[imgIdx + 1]).toContain('<w:pStyle w:val="Caption"/>');
  expect(paraText(ps[imgIdx + 1]!)).toBe("A caption");
});

test("wide images scale to the text width", async () => {
  const wide = makePng(2000, 500);
  const { doc } = await exportDoc([{ id: "w", type: "image", src: dataUrl(wide) }]);
  // A4 minus two 1 in margins = 9026 twips = 5731510 EMU; aspect ratio kept.
  expect(doc).toContain('<wp:extent cx="5731510" cy="1432878"/>');
});

test("http(s) images need loadImage; it embeds what it returns", async () => {
  const blocks: Block[] = [
    p("a", "x"),
    { id: "b7", type: "image", src: "https://example.com/cat.png" },
  ];
  const err = await toDOCX({ title: "", blocks }).catch((e: unknown) => e);
  expect(err).toBeInstanceOf(DocxError);
  expect((err as DocxError).block).toBe("b7");
  expect((err as DocxError).message).toBe(
    "image b7 is an http(s) URL; pass opts.loadImage to embed it",
  );

  const seen: string[] = [];
  const { entries, doc } = await exportDoc(blocks, "", {
    loadImage: async (url: string) => (seen.push(url), PNG_3x2.buffer.slice(0)),
  });
  expect(seen).toEqual(["https://example.com/cat.png"]);
  expect(entries.has("word/media/image1.png")).toBe(true);
  expect(doc).toContain('<wp:extent cx="28575" cy="19050"/>');

  const failing = await toDOCX(
    { title: "", blocks },
    { loadImage: () => Promise.reject(new Error("404")) },
  ).catch((e: unknown) => e);
  expect(failing).toBeInstanceOf(DocxError);
  expect((failing as DocxError).message).toMatch(/^image b7: loadImage failed .*404/);
});

test("unsupported image formats throw a DocxError naming the block", async () => {
  const svg = "data:image/svg+xml;base64," + toBase64(new TextEncoder().encode("<svg/>"));
  const err = await toDOCX({ title: "", blocks: [{ id: "s1", type: "image", src: svg }] }).catch(
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DocxError);
  expect((err as DocxError).block).toBe("s1");
  expect((err as DocxError).message).toMatch(/s1 has an unsupported format \(image\/svg\+xml\)/);
  // webp bytes behind a png label are still rejected: the bytes decide.
  const webp = new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 ");
  const err2 = await toDOCX({
    title: "",
    blocks: [{ id: "w1", type: "image", src: dataUrl(webp) }],
  }).catch((e: unknown) => e);
  expect((err2 as DocxError).block).toBe("w1");
  const broken = await toDOCX({
    title: "",
    blocks: [{ id: "x", type: "image", src: "data:image/png;base64,@@" }],
  }).catch((e: unknown) => e);
  expect((broken as DocxError).message).toMatch(/malformed/);
});

test("decodeBase64 and imageInfo", () => {
  const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253]);
  expect([...decodeBase64(toBase64(bytes))!]).toEqual([...bytes]);
  expect([...decodeBase64("AAEC+vv8/Q")!]).toEqual([...bytes]); // no padding
  expect([...decodeBase64("AAEC-vv8_Q==")!]).toEqual([...bytes]); // url-safe
  expect([...decodeBase64("AA EC\n+vv8/Q==")!]).toEqual([...bytes]);
  expect(decodeBase64("A*")).toBeNull();

  expect(imageInfo(makePng(7, 5))).toEqual({ format: "png", width: 7, height: 5 });
  // GIF89a 4x3 header.
  const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 4, 0, 3, 0, 0, 0, 0]);
  expect(imageInfo(gif)).toEqual({ format: "gif", width: 4, height: 3 });
  // JPEG: SOI, an APP0 segment, then SOF0 with height 6 and width 9.
  const jpeg = new Uint8Array([
    0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 6, 0, 9, 1, 1, 0x11, 0, 0xff, 0xd9,
  ]);
  expect(imageInfo(jpeg)).toEqual({ format: "jpeg", width: 9, height: 6 });
  expect(imageInfo(new TextEncoder().encode("<svg></svg>"))).toBeNull();
});

test("an empty document is still a valid package", async () => {
  const { doc } = await exportDoc([], "");
  assertWellFormed(doc);
  expect(doc).toContain("<w:body><w:p></w:p><w:sectPr>");
});
