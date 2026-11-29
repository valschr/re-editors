// docx export: the document as a WordprocessingML package. String based, no
// DOM, no dependencies. Word is strict about element order inside property
// elements (pPr, rPr, tblPr, style, lvl ...), so every builder below emits
// children in the order the OOXML schema (ECMA-376) lists them; a wrong order
// makes Word offer to "repair" the file.

import { type Block, type DocState, type Run, listNumbers } from "./model.ts";
import { zip } from "./zip.ts";

export interface DocxOptions {
  /**
   * Fetches images whose `src` is not a `data:` URL (http(s), and relative or
   * blob URLs if the host can resolve them); return their bytes. Without it,
   * such images make export fail with a DocxError naming the block.
   */
  loadImage?: (url: string) => Promise<Uint8Array | ArrayBuffer>;
  /** Document creator for docProps/core.xml. */
  author?: string;
}

export const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** Export failed because of one block (an image that cannot be embedded). */
export class DocxError extends Error {
  block?: string;
  constructor(message: string, block?: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "DocxError";
    if (block !== undefined) this.block = block;
  }
}

// ------------------------------------------------------------ namespaces

const NS_W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const NS_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_WP = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const NS_A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const NS_PIC = "http://schemas.openxmlformats.org/drawingml/2006/picture";
const NS_PKG_REL = "http://schemas.openxmlformats.org/package/2006/relationships";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

// ---------------------------------------------------------------- layout

/** A4 in twentieths of a point, with 1 inch margins. */
const PAGE_W = 11906;
const PAGE_H = 16838;
const MARGIN = 1440;
const TEXT_W = PAGE_W - 2 * MARGIN; // 9026 twips, about 6.27 in
const EMU_PER_TWIP = 635;
/** Images are assumed to be 96 dpi: 914400 EMU per inch / 96. */
const EMU_PER_PX = 9525;
const MAX_IMAGE_W = TEXT_W * EMU_PER_TWIP;

// --------------------------------------------------------------- escaping

// Characters XML 1.0 forbids (C0 controls except tab/newline/CR, U+FFFE/U+FFFF,
// lone surrogates); Word refuses the whole file if one slips through.
const INVALID_XML =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

const clean = (s: string): string => s.replace(INVALID_XML, "").replace(/\r\n?/g, "\n");

export function escapeXml(s: string): string {
  return clean(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// ----------------------------------------------------------------- styles

const FONT = "Calibri";
const MONO = "Consolas";
const CODE_FILL = "F2F2F2";

function stylesXml(): string {
  const style = (type: string, id: string, name: string, body: string, extra = "") =>
    `<w:style w:type="${type}"${extra} w:styleId="${id}"><w:name w:val="${name}"/>${body}</w:style>`;
  const heading = (level: 1 | 2 | 3, size: number, before: number, after: number) =>
    style(
      "paragraph",
      `Heading${level}`,
      `heading ${level}`,
      '<w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/>' +
        `<w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="${before}" w:after="${after}"/><w:outlineLvl w:val="${level - 1}"/></w:pPr>` +
        `<w:rPr><w:b/><w:bCs/><w:color w:val="1F1F1F"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr>`,
    );
  return (
    DECL +
    `<w:styles xmlns:w="${NS_W}">` +
    `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:eastAsia="${FONT}" w:cs="${FONT}"/>` +
    '<w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US" w:eastAsia="en-US" w:bidi="ar-SA"/></w:rPr></w:rPrDefault>' +
    '<w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
    style("paragraph", "Normal", "Normal", "<w:qFormat/>", ' w:default="1"') +
    style(
      "paragraph",
      "Title",
      "Title",
      '<w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="10"/><w:qFormat/>' +
        '<w:pPr><w:spacing w:after="240" w:line="240" w:lineRule="auto"/><w:contextualSpacing/></w:pPr>' +
        '<w:rPr><w:b/><w:bCs/><w:kern w:val="28"/><w:sz w:val="52"/><w:szCs w:val="52"/></w:rPr>',
    ) +
    heading(1, 36, 360, 120) +
    heading(2, 30, 280, 100) +
    heading(3, 26, 240, 80) +
    style(
      "paragraph",
      "Quote",
      "Quote",
      '<w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="29"/><w:qFormat/>' +
        '<w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="BFBFBF"/></w:pBdr><w:ind w:left="284" w:right="284"/></w:pPr>' +
        '<w:rPr><w:i/><w:iCs/><w:color w:val="404040"/></w:rPr>',
    ) +
    style(
      "paragraph",
      "Code",
      "Code",
      '<w:basedOn w:val="Normal"/><w:uiPriority w:val="99"/><w:qFormat/>' +
        `<w:pPr><w:shd w:val="clear" w:color="auto" w:fill="${CODE_FILL}"/><w:spacing w:after="160" w:line="240" w:lineRule="auto"/><w:ind w:left="113" w:right="113"/></w:pPr>` +
        `<w:rPr><w:rFonts w:ascii="${MONO}" w:hAnsi="${MONO}" w:eastAsia="${MONO}" w:cs="Courier New"/><w:noProof/><w:sz w:val="19"/><w:szCs w:val="19"/></w:rPr>`,
    ) +
    style(
      "paragraph",
      "Caption",
      "caption",
      '<w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="35"/><w:unhideWhenUsed/><w:qFormat/>' +
        '<w:pPr><w:spacing w:after="200" w:line="240" w:lineRule="auto"/></w:pPr>' +
        '<w:rPr><w:i/><w:iCs/><w:color w:val="595959"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr>',
    ) +
    style(
      "paragraph",
      "ListParagraph",
      "List Paragraph",
      '<w:basedOn w:val="Normal"/><w:uiPriority w:val="34"/><w:qFormat/>' +
        '<w:pPr><w:ind w:left="720"/><w:contextualSpacing/></w:pPr>',
    ) +
    style(
      "character",
      "DefaultParagraphFont",
      "Default Paragraph Font",
      '<w:uiPriority w:val="1"/><w:semiHidden/><w:unhideWhenUsed/>',
      ' w:default="1"',
    ) +
    style(
      "character",
      "Hyperlink",
      "Hyperlink",
      '<w:basedOn w:val="DefaultParagraphFont"/><w:uiPriority w:val="99"/><w:unhideWhenUsed/>' +
        '<w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr>',
    ) +
    style(
      "character",
      "CodeChar",
      "Inline Code",
      '<w:basedOn w:val="DefaultParagraphFont"/><w:uiPriority w:val="99"/><w:qFormat/>' +
        `<w:rPr><w:rFonts w:ascii="${MONO}" w:hAnsi="${MONO}" w:eastAsia="${MONO}" w:cs="Courier New"/><w:noProof/><w:sz w:val="20"/><w:szCs w:val="20"/>` +
        `<w:shd w:val="clear" w:color="auto" w:fill="${CODE_FILL}"/></w:rPr>`,
    ) +
    style(
      "table",
      "TableNormal",
      "Normal Table",
      '<w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/>' +
        '<w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/>' +
        '<w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr>',
      ' w:default="1"',
    ) +
    style(
      "numbering",
      "NoList",
      "No List",
      '<w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/>',
      ' w:default="1"',
    ) +
    "</w:styles>"
  );
}

// -------------------------------------------------------------- numbering

const BULLET_ABSTRACT = 0;
const DECIMAL_ABSTRACT = 1;
/** All bullet items share one list instance: bullets show no counter to restart. */
const BULLET_NUM = 1;
const BULLETS = ["•", "◦", "▪"];
const NUM_FORMATS = ["decimal", "lowerLetter", "lowerRoman"];
/** Indent step per list level, and the hanging indent the bullet or number sits in. */
const LIST_STEP = 720;
const HANGING = 360;

function numberingXml(numbered: { numId: number; level: number }[]): string {
  const levels = (kind: "bullet" | "decimal") =>
    Array.from({ length: 9 }, (_, l) => {
      const fmt = kind === "bullet" ? "bullet" : NUM_FORMATS[l % 3]!;
      const text = kind === "bullet" ? BULLETS[l % 3]! : `%${l + 1}.`;
      return (
        `<w:lvl w:ilvl="${l}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/>` +
        `<w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/>` +
        `<w:pPr><w:ind w:left="${LIST_STEP * (l + 1)}" w:hanging="${HANGING}"/></w:pPr>` +
        // Bullet glyphs in the body font: ◦ and ▪ exist in Calibri-like fonts everywhere,
        // unlike Word's default Symbol/Wingdings code points that other apps mis-render.
        (kind === "bullet"
          ? `<w:rPr><w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}"/></w:rPr>`
          : "") +
        "</w:lvl>"
      );
    }).join("");
  const abstract = (id: number, kind: "bullet" | "decimal") =>
    `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="hybridMultilevel"/>${levels(kind)}</w:abstractNum>`;
  return (
    DECL +
    `<w:numbering xmlns:w="${NS_W}">` +
    abstract(BULLET_ABSTRACT, "bullet") +
    abstract(DECIMAL_ABSTRACT, "decimal") +
    `<w:num w:numId="${BULLET_NUM}"><w:abstractNumId w:val="${BULLET_ABSTRACT}"/></w:num>` +
    numbered
      .map(
        ({ numId, level }) =>
          `<w:num w:numId="${numId}"><w:abstractNumId w:val="${DECIMAL_ABSTRACT}"/>` +
          `<w:lvlOverride w:ilvl="${level}"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`,
      )
      .join("") +
    "</w:numbering>"
  );
}

// ----------------------------------------------------------------- images

type ImageFormat = "png" | "jpeg" | "gif";

interface ImageInfo {
  format: ImageFormat;
  width: number;
  height: number;
}

const B64 = new Int16Array(128).fill(-1);
"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
  .split("")
  .forEach((c, i) => (B64[c.charCodeAt(0)] = i));
B64["-".charCodeAt(0)] = 62; // base64url
B64["_".charCodeAt(0)] = 63;

/**
 * Decodes base64 (standard or url-safe, whitespace and padding tolerated).
 * Self-written so it behaves the same in Node and browsers without Buffer or
 * atob's Latin-1 string round trip. Returns null on an invalid character.
 */
export function decodeBase64(s: string): Uint8Array | null {
  const out = new Uint8Array(Math.floor((s.length * 3) / 4) + 3);
  let n = 0;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 61) break; // "=": padding ends the data
    if (c === 32 || c === 9 || c === 10 || c === 13) continue;
    const v = c < 128 ? B64[c]! : -1;
    if (v < 0) return null;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[n++] = (acc >> bits) & 0xff;
    }
  }
  return out.slice(0, n);
}

/** Format and pixel size from the file header; null for anything but PNG, JPEG and GIF. */
export function imageInfo(b: Uint8Array): ImageInfo | null {
  const u16be = (i: number) => (b[i]! << 8) | b[i + 1]!;
  const u32be = (i: number) =>
    ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    // PNG: signature, then the IHDR chunk with width and height.
    return { format: "png", width: u32be(16), height: u32be(20) };
  }
  if (b.length >= 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) {
    // GIF87a/GIF89a: logical screen size, little-endian.
    return { format: "gif", width: b[6]! | (b[7]! << 8), height: b[8]! | (b[9]! << 8) };
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    // JPEG: walk the segments to the first SOFn frame header.
    let p = 2;
    while (p + 9 < b.length) {
      if (b[p] !== 0xff) return null;
      const marker = b[p + 1]!;
      if (marker === 0xff) {
        p++; // fill byte
        continue;
      }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        p += 2; // markers without a length
        continue;
      }
      const isSof =
        marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSof) return { format: "jpeg", height: u16be(p + 5), width: u16be(p + 7) };
      if (marker === 0xd9 || marker === 0xda) return null; // end or scan before any frame
      p += 2 + u16be(p + 2);
    }
  }
  return null;
}

/** Bytes of a `data:` URL (base64 or percent-encoded); null if malformed. */
function dataUrlBytes(src: string): { mime: string; bytes: Uint8Array | null } {
  const comma = src.indexOf(",");
  const meta = comma < 0 ? src.slice(5) : src.slice(5, comma);
  const mime = (meta.split(";")[0] ?? "").trim().toLowerCase();
  if (comma < 0) return { mime, bytes: null };
  const body = src.slice(comma + 1);
  if (/;base64$/i.test(meta)) return { mime, bytes: decodeBase64(body) };
  try {
    // Percent-encoded data: each char after decoding is one byte for binary formats.
    const text = decodeURIComponent(body);
    return { mime, bytes: Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff) };
  } catch {
    return { mime, bytes: null };
  }
}

const shortSrc = (src: string) => (src.length > 60 ? src.slice(0, 57) + "..." : src);

async function loadImageBlock(
  block: Extract<Block, { type: "image" }>,
  opts: DocxOptions,
): Promise<{ bytes: Uint8Array; info: ImageInfo }> {
  const src = block.src.trim();
  let bytes: Uint8Array | null;
  let declared = "";
  if (!src) throw new DocxError(`image ${block.id} has no src`, block.id);
  if (/^data:/i.test(src)) {
    const parsed = dataUrlBytes(src);
    declared = parsed.mime;
    bytes = parsed.bytes;
    if (!bytes) throw new DocxError(`image ${block.id} has a malformed data: URL`, block.id);
  } else {
    if (!opts.loadImage) {
      const what = /^https?:/i.test(src) ? "an http(s) URL" : `a non-data URL (${shortSrc(src)})`;
      throw new DocxError(
        `image ${block.id} is ${what}; pass opts.loadImage to embed it`,
        block.id,
      );
    }
    try {
      const got = await opts.loadImage(src);
      bytes = got instanceof Uint8Array ? got : new Uint8Array(got);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new DocxError(
        `image ${block.id}: loadImage failed for ${shortSrc(src)}: ${msg}`,
        block.id,
        {
          cause: e,
        },
      );
    }
  }
  // The bytes decide the format, not the declared MIME type, which is often wrong.
  const info = imageInfo(bytes);
  if (!info) {
    const kind = declared || "unknown";
    throw new DocxError(
      `image ${block.id} has an unsupported format (${kind}); docx export embeds PNG, JPEG and GIF`,
      block.id,
    );
  }
  if (!info.width || !info.height)
    throw new DocxError(`image ${block.id} has no pixel size in its header`, block.id);
  return { bytes, info };
}

// --------------------------------------------------------------- document

/** Collects relationships and media while the body is written. */
class Package {
  rels: string[] = [];
  media: [string, Uint8Array][] = [];
  private links = new Map<string, string>();
  private next = 4; // rId1..3: styles, numbering, settings
  drawings = 0;

  link(url: string): string {
    let id = this.links.get(url);
    if (!id) {
      id = `rId${this.next++}`;
      this.links.set(url, id);
      // Spaces are not allowed in a URI; everything else is the author's URL as given.
      const target = escapeXml(url.trim().replace(/ /g, "%20"));
      this.rels.push(
        `<Relationship Id="${id}" Type="${REL}/hyperlink" Target="${target}" TargetMode="External"/>`,
      );
    }
    return id;
  }

  image(bytes: Uint8Array, format: ImageFormat): string {
    const id = `rId${this.next++}`;
    const name = `image${this.media.length + 1}.${format === "jpeg" ? "jpeg" : format}`;
    this.media.push([`word/media/${name}`, bytes]);
    this.rels.push(`<Relationship Id="${id}" Type="${REL}/image" Target="media/${name}"/>`);
    return id;
  }
}

/** Run content: text with "\n" as line breaks and "\t" as tabs. */
function runContent(text: string): string {
  let out = "";
  for (const part of clean(text).split(/(\n|\t)/)) {
    if (part === "\n") out += "<w:br/>";
    else if (part === "\t") out += "<w:tab/>";
    else if (part) out += `<w:t xml:space="preserve">${escapeXml(part)}</w:t>`;
  }
  return out;
}

interface RunExtras {
  bold?: boolean;
  strike?: boolean;
}

function runXml(r: Run, extra: RunExtras): string {
  const content = runContent(r.text);
  if (!content) return "";
  // Hyperlink and CodeChar are both character styles and a run has one rStyle;
  // a linked code run keeps the link style and gets the code font directly.
  const rStyle = r.link ? "Hyperlink" : r.code ? "CodeChar" : "";
  const props =
    (rStyle ? `<w:rStyle w:val="${rStyle}"/>` : "") +
    (r.link && r.code
      ? `<w:rFonts w:ascii="${MONO}" w:hAnsi="${MONO}" w:eastAsia="${MONO}" w:cs="Courier New"/>`
      : "") +
    (r.bold || extra.bold ? "<w:b/><w:bCs/>" : "") +
    (r.italic ? "<w:i/><w:iCs/>" : "") +
    (r.strike || extra.strike ? "<w:strike/>" : "") +
    (r.link && r.code ? `<w:shd w:val="clear" w:color="auto" w:fill="${CODE_FILL}"/>` : "");
  return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}${content}</w:r>`;
}

/** Runs as paragraph content; consecutive runs with the same link share one w:hyperlink. */
function runsXml(runs: readonly Run[], pkg: Package, extra: RunExtras = {}): string {
  let out = "";
  for (let i = 0; i < runs.length;) {
    const link = runs[i]!.link;
    if (!link) {
      out += runXml(runs[i++]!, extra);
      continue;
    }
    let inner = "";
    while (i < runs.length && runs[i]!.link === link) inner += runXml(runs[i++]!, extra);
    if (inner) out += `<w:hyperlink r:id="${pkg.link(link)}" w:history="1">${inner}</w:hyperlink>`;
  }
  return out;
}

const para = (pPr: string, content = "") =>
  `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}${content}</w:p>`;
const pStyle = (id: string) => `<w:pStyle w:val="${id}"/>`;

function codeXml(text: string): string {
  // One paragraph per block, lines joined by w:br, so the shading stays one box
  // and the block copies back out of Word as one piece.
  const lines = clean(text).split("\n");
  const content = lines
    .map((line) =>
      line
        .split("\t")
        .map((seg) => (seg ? `<w:t xml:space="preserve">${escapeXml(seg)}</w:t>` : ""))
        .join("<w:tab/>"),
    )
    .join("<w:br/>");
  return para(pStyle("Code"), content ? `<w:r>${content}</w:r>` : "");
}

function tableXml(block: Extract<Block, { type: "table" }>, pkg: Package): string {
  const cols = Math.max(1, ...block.rows.map((r) => r.length));
  const colW = Math.floor(TEXT_W / cols);
  const border = (side: string) =>
    `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>`;
  const tblPr =
    '<w:tblPr><w:tblW w:w="5000" w:type="pct"/>' +
    `<w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map(border).join("")}</w:tblBorders>` +
    '<w:tblLayout w:type="fixed"/>' +
    '<w:tblCellMar><w:top w:w="57" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="57" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar>' +
    '<w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr>';
  const grid = `<w:tblGrid>${`<w:gridCol w:w="${colW}"/>`.repeat(cols)}</w:tblGrid>`;
  const rows = block.rows
    .map((row, r) => {
      const header = block.header && r === 0;
      const cells = Array.from({ length: cols }, (_, c) => {
        const runs = row[c] ?? [];
        const tcPr =
          `<w:tcPr><w:tcW w:w="${colW}" w:type="dxa"/>` +
          (header ? '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>' : "") +
          "</w:tcPr>";
        // Cell paragraphs drop the Normal space-after so rows stay compact.
        return `<w:tc>${tcPr}${para('<w:spacing w:after="0"/>', runsXml(runs, pkg, header ? { bold: true } : {}))}</w:tc>`;
      }).join("");
      // tblHeader repeats the header row on every page the table spans.
      return `<w:tr>${header ? "<w:trPr><w:tblHeader/></w:trPr>" : ""}${cells}</w:tr>`;
    })
    .join("");
  return `<w:tbl>${tblPr}${grid}${rows}</w:tbl>`;
}

function imageXml(
  block: Extract<Block, { type: "image" }>,
  img: { bytes: Uint8Array; info: ImageInfo },
  pkg: Package,
): string {
  const rid = pkg.image(img.bytes, img.info.format);
  let cx = img.info.width * EMU_PER_PX;
  let cy = img.info.height * EMU_PER_PX;
  if (cx > MAX_IMAGE_W) {
    cy = Math.round((cy * MAX_IMAGE_W) / cx);
    cx = MAX_IMAGE_W;
  }
  const id = ++pkg.drawings;
  const name = `Picture ${id}`;
  const descr = block.alt ? ` descr="${escapeXml(block.alt)}"` : "";
  const drawing =
    `<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">` +
    `<wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>` +
    `<wp:docPr id="${id}" name="${name}"${descr}/>` +
    `<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
    `<a:graphic><a:graphicData uri="${NS_PIC}"><pic:pic>` +
    `<pic:nvPicPr><pic:cNvPr id="${id}" name="${name}"${descr}/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>`;
  const caption = block.caption && block.caption.some((r) => r.text) ? block.caption : null;
  return (
    para(caption ? "<w:keepNext/>" : "", `<w:r>${drawing}</w:r>`) +
    (caption ? para(pStyle("Caption"), runsXml(caption, pkg)) : "")
  );
}

/**
 * Which w:num each numbered item uses. Word restarts a level only when a
 * higher level of the same w:num appears, while the model (listNumbers) also
 * restarts when a list is broken by any other block or by a bullet/to-do at
 * the same level. So every list instance (an item numbered 1) gets its own
 * w:num with a startOverride, and later items of that instance reuse it. A
 * w:num is then only ever used at one level and never across a restart,
 * which makes Word, Google Docs and Pages all show the model's numbers.
 */
function assignNums(blocks: readonly Block[]): {
  ids: number[];
  nums: { numId: number; level: number }[];
} {
  const numbers = listNumbers(blocks);
  const ids: number[] = [];
  const nums: { numId: number; level: number }[] = [];
  const open: number[] = []; // numId of the list instance open at each level
  blocks.forEach((b, i) => {
    if (b.type !== "number") return;
    if (numbers[i] === 1 || open[b.level] === undefined) {
      const numId = BULLET_NUM + 1 + nums.length;
      nums.push({ numId, level: b.level });
      open[b.level] = numId;
    }
    ids[i] = open[b.level]!;
  });
  return { ids, nums };
}

function documentXml(body: string): string {
  return (
    DECL +
    `<w:document xmlns:w="${NS_W}" xmlns:r="${NS_R}" xmlns:wp="${NS_WP}" xmlns:a="${NS_A}" xmlns:pic="${NS_PIC}">` +
    `<w:body>${body}` +
    `<w:sectPr><w:pgSz w:w="${PAGE_W}" w:h="${PAGE_H}"/>` +
    `<w:pgMar w:top="${MARGIN}" w:right="${MARGIN}" w:bottom="${MARGIN}" w:left="${MARGIN}" w:header="708" w:footer="708" w:gutter="0"/>` +
    '<w:cols w:space="708"/><w:docGrid w:linePitch="360"/></w:sectPr>' +
    "</w:body></w:document>"
  );
}

/**
 * The document as a .docx file (Word 2007+), with Word's built-in styles so
 * headings drive the navigation pane and lists stay real lists. Rejects with
 * a DocxError naming the block when an image cannot be embedded.
 */
export async function toDOCX(
  state: Pick<DocState, "title" | "blocks">,
  opts: DocxOptions = {},
): Promise<Uint8Array> {
  const { blocks } = state;
  // Load all images first (in parallel) so failures surface before any work.
  const images = new Map<string, { bytes: Uint8Array; info: ImageInfo }>();
  await Promise.all(
    blocks.map(async (b) => {
      if (b.type === "image") images.set(b.id, await loadImageBlock(b, opts));
    }),
  );

  const pkg = new Package();
  const { ids: numIds, nums } = assignNums(blocks);
  const parts: string[] = [];
  const title = clean(state.title).trim();
  if (title)
    parts.push(para(pStyle("Title"), runContent(title) && `<w:r>${runContent(title)}</w:r>`));

  blocks.forEach((b, i) => {
    switch (b.type) {
      case "heading":
        parts.push(para(pStyle(`Heading${b.level}`), runsXml(b.runs, pkg)));
        break;
      case "paragraph":
        parts.push(para("", runsXml(b.runs, pkg)));
        break;
      case "quote":
        parts.push(para(pStyle("Quote"), runsXml(b.runs, pkg)));
        break;
      case "bullet":
      case "number": {
        const numId = b.type === "bullet" ? BULLET_NUM : numIds[i]!;
        const numPr = `<w:numPr><w:ilvl w:val="${b.level}"/><w:numId w:val="${numId}"/></w:numPr>`;
        parts.push(para(pStyle("ListParagraph") + numPr, runsXml(b.runs, pkg)));
        break;
      }
      case "todo": {
        // No checkbox content control: Pages and Google Docs drop those, the
        // glyphs survive everywhere.
        const ind = `<w:ind w:left="${LIST_STEP * (b.level + 1)}" w:hanging="${HANGING}"/>`;
        const box = `<w:r><w:t xml:space="preserve">${b.checked ? "☑" : "☐"} </w:t></w:r>`;
        parts.push(
          para(
            pStyle("ListParagraph") + ind,
            box + runsXml(b.runs, pkg, b.checked ? { strike: true } : {}),
          ),
        );
        break;
      }
      case "code":
        parts.push(codeXml(b.text));
        break;
      case "divider":
        parts.push(
          para('<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="BFBFBF"/></w:pBdr>'),
        );
        break;
      case "table":
        parts.push(tableXml(b, pkg));
        break;
      case "image":
        parts.push(imageXml(b, images.get(b.id)!, pkg));
        break;
    }
  });
  // Word expects a paragraph before sectPr (after a final table it adds one
  // itself and may prompt); an empty body also needs one.
  if (parts.length === 0 || blocks.at(-1)?.type === "table") parts.push(para(""));

  const docRels =
    DECL +
    `<Relationships xmlns="${NS_PKG_REL}">` +
    `<Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/>` +
    `<Relationship Id="rId2" Type="${REL}/numbering" Target="numbering.xml"/>` +
    `<Relationship Id="rId3" Type="${REL}/settings" Target="settings.xml"/>` +
    pkg.rels.join("") +
    "</Relationships>";

  const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  const author = escapeXml(opts.author ?? "");
  const core =
    DECL +
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
    'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ' +
    'xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    `<dc:title>${escapeXml(title)}</dc:title>` +
    (author
      ? `<dc:creator>${author}</dc:creator><cp:lastModifiedBy>${author}</cp:lastModifiedBy>`
      : "") +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created>` +
    `<dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified>` +
    "</cp:coreProperties>";
  const app =
    DECL +
    '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" ' +
    'xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">' +
    "<Application>re/doc</Application><DocSecurity>0</DocSecurity></Properties>";
  const settings =
    DECL +
    `<w:settings xmlns:w="${NS_W}"><w:defaultTabStop w:val="720"/><w:characterSpacingControl w:val="doNotCompress"/>` +
    '<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat>' +
    "</w:settings>";
  const ct = "application/vnd.openxmlformats-officedocument";
  const contentTypes =
    DECL +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Default Extension="png" ContentType="image/png"/>' +
    '<Default Extension="jpeg" ContentType="image/jpeg"/>' +
    '<Default Extension="gif" ContentType="image/gif"/>' +
    `<Override PartName="/word/document.xml" ContentType="${ct}.wordprocessingml.document.main+xml"/>` +
    `<Override PartName="/word/styles.xml" ContentType="${ct}.wordprocessingml.styles+xml"/>` +
    `<Override PartName="/word/numbering.xml" ContentType="${ct}.wordprocessingml.numbering+xml"/>` +
    `<Override PartName="/word/settings.xml" ContentType="${ct}.wordprocessingml.settings+xml"/>` +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    `<Override PartName="/docProps/app.xml" ContentType="${ct}.extended-properties+xml"/>` +
    "</Types>";
  const rootRels =
    DECL +
    `<Relationships xmlns="${NS_PKG_REL}">` +
    `<Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/>` +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
    `<Relationship Id="rId3" Type="${REL}/extended-properties" Target="docProps/app.xml"/>` +
    "</Relationships>";

  return zip([
    ["[Content_Types].xml", contentTypes],
    ["_rels/.rels", rootRels],
    ["docProps/core.xml", core],
    ["docProps/app.xml", app],
    ["word/document.xml", documentXml(parts.join(""))],
    ["word/styles.xml", stylesXml()],
    ["word/numbering.xml", numberingXml(nums)],
    ["word/settings.xml", settings],
    ["word/_rels/document.xml.rels", docRels],
    ...pkg.media,
  ]);
}
