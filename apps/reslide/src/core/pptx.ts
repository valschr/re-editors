// pptx writer: PresentationML + DrawingML in a zip, no dependencies.
//
// One slide master, one slide layout per re/slide layout (with matching
// placeholders), the theme's colours and fonts, and per slide: text boxes with
// runs and lists, shapes, tables, pictures and a notes slide. Every element is
// written with explicit position and formatting, so the file looks the same in
// PowerPoint, Keynote and Google Slides whatever they do with inheritance.

import { LAYOUTS } from "./layouts.ts";
import { TEXT_LAYOUT } from "./lint.ts";
import { listNumbers } from "./markdown.ts";
import {
  CANVAS,
  type DeckState,
  type Element,
  type ImageEl,
  type LayoutName,
  type Paragraph,
  type PlaceholderRole,
  type ShapeEl,
  type Slide,
  type TableEl,
} from "./model.ts";
import { type ResolvedText, shapeLook, slideBackground, textLook } from "./style.ts";
import { themeOf, type ThemeTokens } from "./themes.ts";
import { zip } from "./zip.ts";

export const PPTX_TYPE =
  "application/vnd.openxmlformats-officedocument.presentationml.presentation";

export interface PptxOptions {
  /**
   * Loads an http(s) image for embedding. Without it, a deck with http(s)
   * images fails to export with an error naming the slide and element.
   */
  loadImage?: (url: string) => Promise<Uint8Array | ArrayBuffer>;
}

export class PptxError extends Error {}

// ------------------------------------------------------------------ units and XML

/** EMU per px: 1920 px = 12,192,000 EMU (13.333 in). */
const EMU = 6350;
const emu = (px: number) => Math.round(px * EMU);
/** Font size in hundredths of a point (1 pt = 2 px on the canvas). */
const pt100 = (px: number) => Math.round(px * 50);

const esc = (s: string) =>
  s
    // Characters XML 1.0 cannot hold.
    // oxlint-disable-next-line no-control-regex -- XML 1.0 forbids these characters
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const hex = (c: string) => c.replace("#", "").toUpperCase();
const solid = (c: string) => `<a:solidFill><a:srgbClr val="${hex(c)}"/></a:solidFill>`;

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS_A = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
const NS_R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const NS_P = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const NS = `${NS_A} ${NS_R} ${NS_P}`;
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const CT = "application/vnd.openxmlformats-officedocument.presentationml";

class Rels {
  items: string[] = [];
  add(type: string, target: string, external = false): string {
    const id = `rId${this.items.length + 1}`;
    this.items.push(
      `<Relationship Id="${id}" Type="${REL}/${type}" Target="${esc(target)}"${external ? ' TargetMode="External"' : ""}/>`,
    );
    return id;
  }
  xml(): string {
    return `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${this.items.join("")}</Relationships>`;
  }
}

const xfrm = (x: number, y: number, w: number, h: number, tag = "a:xfrm") =>
  `<${tag}><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(Math.max(0, w))}" cy="${emu(Math.max(0, h))}"/></${tag}>`;

const GROUP_ROOT =
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

// ------------------------------------------------------------------ placeholders

/** How each layout's placeholders appear in PresentationML (type and idx). */
function phAttrs(layout: LayoutName, role: PlaceholderRole): string {
  switch (role) {
    case "title":
      return layout === "title" ? ' type="ctrTitle"' : ' type="title"';
    case "subtitle":
      if (layout === "title") return ' type="subTitle" idx="1"';
      return layout === "quote" ? ' type="body" idx="2"' : ' type="body" idx="1"';
    case "body":
      return layout === "image-text" ? ' idx="2"' : ' idx="1"';
    case "left":
      return ' sz="half" idx="1"';
    case "right":
      return ' sz="half" idx="2"';
    case "image":
      return ' type="pic" idx="1"';
  }
}

const LAYOUT_TYPE: Record<LayoutName, string | undefined> = {
  title: "title",
  "title-body": "obj",
  "two-column": "twoObj",
  section: "secHead",
  "image-text": "picTx",
  quote: undefined,
  blank: "blank",
};

// ------------------------------------------------------------------ text

interface TextCtx {
  rels: Rels;
  theme: ThemeTokens;
}

function runXml(
  r: Paragraph["runs"][number],
  look: ResolvedText,
  ctx: TextCtx,
  bold: boolean,
): string {
  const attrs = [
    'lang="en-US"',
    `sz="${pt100(look.size)}"`,
    r.bold || bold ? 'b="1"' : "",
    r.italic ? 'i="1"' : "",
    r.strike ? 'strike="sngStrike"' : "",
    r.link ? 'u="sng"' : "",
    'dirty="0"',
  ]
    .filter(Boolean)
    .join(" ");
  const face = r.code ? "Courier New" : look.font.pptx;
  const color = r.link ? ctx.theme.colors.accent : look.color;
  let link = "";
  if (r.link && /^(https?:|mailto:|tel:)/i.test(r.link))
    link = `<a:hlinkClick r:id="${ctx.rels.add("hyperlink", r.link, true)}"/>`;
  return `<a:r><a:rPr ${attrs}>${solid(color)}<a:latin typeface="${esc(face)}"/><a:cs typeface="${esc(face)}"/>${link}</a:rPr><a:t>${esc(r.text)}</a:t></a:r>`;
}

function paragraphsXml(
  ps: readonly Paragraph[],
  look: ResolvedText,
  ctx: TextCtx,
  bold = false,
): string {
  const L = TEXT_LAYOUT;
  const algn = { left: "l", center: "ctr", right: "r" }[look.align];
  const end = `<a:endParaRPr lang="en-US" sz="${pt100(look.size)}" dirty="0"/>`;
  if (!ps.length) return `<a:p><a:pPr algn="${algn}"/>${end}</a:p>`;
  const numbers = listNumbers(ps);
  return ps
    .map((p, i) => {
      const spc = `<a:lnSpc><a:spcPct val="100000"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="${Math.round(L.paraGap * look.size * 50)}"/></a:spcAft>`;
      let pPr: string;
      if (p.list) {
        const level = p.level ?? 0;
        const step = L.listIndent * look.size;
        const bullet =
          p.list === "bullet"
            ? `<a:buFont typeface="Arial"/><a:buChar char="${level % 2 ? "–" : "•"}"/>`
            : `<a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod"${numbers[i]! > 1 && !(ps[i - 1]?.list === "number" && (ps[i - 1]!.level ?? 0) === level) ? ` startAt="${numbers[i]}"` : ""}/>`;
        pPr = `<a:pPr marL="${emu((level + 1) * step)}" indent="${-emu(step)}" lvl="${level}" algn="${algn}">${spc}${bullet}</a:pPr>`;
      } else pPr = `<a:pPr marL="0" indent="0" algn="${algn}">${spc}<a:buNone/></a:pPr>`;
      return `<a:p>${pPr}${p.runs.map((r) => runXml(r, look, ctx, bold)).join("")}${end}</a:p>`;
    })
    .join("");
}

function bodyPr(look: ResolvedText | undefined, padX: number, padY: number): string {
  const anchor = look ? { top: "t", middle: "ctr", bottom: "b" }[look.valign] : "t";
  return `<a:bodyPr wrap="square" lIns="${emu(padX)}" tIns="${emu(padY)}" rIns="${emu(padX)}" bIns="${emu(padY)}" rtlCol="0" anchor="${anchor}"><a:noAutofit/></a:bodyPr>`;
}

// ------------------------------------------------------------------ images

interface Media {
  data: Uint8Array;
  ext: "png" | "jpeg" | "gif";
  width: number;
  height: number;
}

function sniff(data: Uint8Array): Media | undefined {
  const d = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (
    data.length > 24 &&
    data[0] === 0x89 &&
    data[1] === 0x50 &&
    data[2] === 0x4e &&
    data[3] === 0x47
  )
    return { data, ext: "png", width: d.getUint32(16), height: d.getUint32(20) };
  if (data.length > 10 && data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46)
    return { data, ext: "gif", width: d.getUint16(6, true), height: d.getUint16(8, true) };
  if (data.length > 4 && data[0] === 0xff && data[1] === 0xd8) {
    // Walk the JPEG segments to the first start-of-frame for the size.
    let p = 2;
    while (p + 9 < data.length) {
      if (data[p] !== 0xff) return { data, ext: "jpeg", width: 0, height: 0 };
      const marker = data[p + 1]!;
      const len = d.getUint16(p + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
        return { data, ext: "jpeg", width: d.getUint16(p + 7), height: d.getUint16(p + 5) };
      p += 2 + len;
    }
    return { data, ext: "jpeg", width: 0, height: 0 };
  }
  return undefined;
}

function decodeDataUrl(src: string): Uint8Array | undefined {
  const m = /^data:([^,]*?)(;base64)?,(.*)$/s.exec(src);
  if (!m) return undefined;
  if (m[2]) {
    const bin = atob(m[3]!.replace(/\s+/g, ""));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new TextEncoder().encode(decodeURIComponent(m[3]!));
}

// ------------------------------------------------------------------ elements

interface SlideCtx extends TextCtx {
  slide: Slide;
  index: number;
  nextShapeId: number;
  media: Map<string, { name: string }>;
  files: [string, string | Uint8Array][];
  images: Map<Element, Media>;
}

function spTextBox(
  el: Element,
  ps: readonly Paragraph[] | undefined,
  geom: string,
  spExtra: string,
  ctx: SlideCtx,
): string {
  const id = ctx.nextShapeId++;
  const look = textLook(el, ctx.theme);
  const ph = el.placeholder ? `<p:ph${phAttrs(ctx.slide.layout, el.placeholder)}/>` : "";
  const nvSp = `<p:nvSpPr><p:cNvPr id="${id}" name="${esc(el.id)}"/><p:cNvSpPr${el.type === "text" && !el.placeholder ? ' txBox="1"' : ""}/><p:nvPr>${ph}</p:nvPr></p:nvSpPr>`;
  const spPr = `<p:spPr>${xfrm(el.x, el.y, el.w, el.h)}<a:prstGeom prst="${geom}"><a:avLst/></a:prstGeom>${spExtra}</p:spPr>`;
  const L = TEXT_LAYOUT;
  const tx = `<p:txBody>${bodyPr(look, L.padX, L.padY)}<a:lstStyle/>${paragraphsXml(ps ?? [], look, ctx)}</p:txBody>`;
  return `<p:sp>${nvSp}${spPr}${tx}</p:sp>`;
}

function shapeXml(el: ShapeEl, ctx: SlideCtx): string {
  const look = shapeLook(el, ctx.theme);
  const geom = { rect: "rect", rounded: "roundRect", ellipse: "ellipse", line: "line" }[el.shape];
  const fill = look.fill ? solid(look.fill) : "<a:noFill/>";
  const ln = look.stroke
    ? `<a:ln w="${emu(look.strokeWidth)}">${solid(look.stroke)}</a:ln>`
    : "<a:ln><a:noFill/></a:ln>";
  if (el.shape === "line") {
    const id = ctx.nextShapeId++;
    return `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id}" name="${esc(el.id)}"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>${xfrm(el.x, el.y, el.w, el.h)}<a:prstGeom prst="line"><a:avLst/></a:prstGeom><a:noFill/>${ln}</p:spPr></p:cxnSp>`;
  }
  const geomXml = el.shape === "rounded" ? "roundRect" : geom;
  return spTextBox(el, el.text, geomXml, fill + ln, ctx);
}

function tableXml(el: TableEl, ctx: SlideCtx): string {
  const id = ctx.nextShapeId++;
  const look = textLook(el, ctx.theme);
  const L = TEXT_LAYOUT;
  const cols = el.cells[0]?.length ?? 1;
  const rows = el.cells.length;
  const colW = Math.floor(emu(el.w) / cols);
  const rowH = Math.floor(emu(el.h) / rows);
  const header = el.header !== false;
  const border = (side: string) =>
    `<a:${side} w="${emu(1.5)}" cap="flat" cmpd="sng" algn="ctr">${solid(ctx.theme.colors.muted)}<a:prstDash val="solid"/></a:${side}>`;
  const none = (side: string) => `<a:${side} w="0"><a:noFill/></a:${side}>`;
  const anchor = { top: "t", middle: "ctr", bottom: "b" }[look.valign];
  const trs = el.cells
    .map((row, r) => {
      const isHead = header && r === 0;
      const tcs = row
        .map((cell) => {
          const fill = isHead ? solid(ctx.theme.colors.surface) : "<a:noFill/>";
          const tcPr = `<a:tcPr marL="${emu(L.cellPadX)}" marR="${emu(L.cellPadX)}" marT="${emu(L.cellPadY)}" marB="${emu(L.cellPadY)}" anchor="${anchor}">${none("lnL")}${none("lnR")}${r === 0 ? none("lnT") : border("lnT")}${r === rows - 1 ? none("lnB") : border("lnB")}${fill}</a:tcPr>`;
          return `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${paragraphsXml(cell, look, ctx, isHead)}</a:txBody>${tcPr}</a:tc>`;
        })
        .join("");
      return `<a:tr h="${rowH}">${tcs}</a:tr>`;
    })
    .join("");
  const grid = `<a:tblGrid>${`<a:gridCol w="${colW}"/>`.repeat(cols)}</a:tblGrid>`;
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="${esc(el.id)}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>${xfrm(el.x, el.y, el.w, el.h, "p:xfrm")}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="${header ? 1 : 0}" bandRow="0"/>${grid}${trs}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
}

function imageXml(el: ImageEl, ctx: SlideCtx): string {
  const id = ctx.nextShapeId++;
  const ph = el.placeholder ? `<p:ph${phAttrs(ctx.slide.layout, el.placeholder)}/>` : "";
  if (!el.src)
    // An empty image placeholder: PowerPoint shows its "insert picture" prompt.
    return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${esc(el.id)}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:spPr>${xfrm(el.x, el.y, el.w, el.h)}</p:spPr></p:sp>`;
  const media = ctx.images.get(el)!;
  let entry = ctx.media.get(el.src);
  if (!entry) {
    entry = { name: `image${ctx.media.size + 1}.${media.ext}` };
    ctx.media.set(el.src, entry);
    ctx.files.push([`ppt/media/${entry.name}`, media.data]);
  }
  const rid = ctx.rels.add("image", `../media/${entry.name}`);
  let { x, y, w, h } = el;
  let crop = "";
  if (media.width && media.height && w > 0 && h > 0) {
    const ir = media.width / media.height;
    const br = w / h;
    if (el.fit === "contain") {
      // Shrink the frame to the picture's aspect ratio, centred in the box.
      if (ir > br) {
        const nh = w / ir;
        y += (h - nh) / 2;
        h = nh;
      } else {
        const nw = h * ir;
        x += (w - nw) / 2;
        w = nw;
      }
    } else if (Math.abs(ir - br) > 0.001) {
      // Cover: crop the picture to the frame (1/1000 of a percent per side).
      if (ir > br) {
        const side = Math.round(((1 - br / ir) / 2) * 100000);
        crop = `<a:srcRect l="${side}" r="${side}"/>`;
      } else {
        const side = Math.round(((1 - ir / br) / 2) * 100000);
        crop = `<a:srcRect t="${side}" b="${side}"/>`;
      }
    }
  }
  return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${esc(el.id)}" descr="${esc(el.alt ?? "")}"/><p:cNvPicPr><a:picLocks noGrp="1" noChangeAspect="1"/></p:cNvPicPr><p:nvPr>${ph}</p:nvPr></p:nvPicPr><p:blipFill><a:blip r:embed="${rid}"/>${crop}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(x, y, w, h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
}

function elementXml(el: Element, ctx: SlideCtx): string {
  switch (el.type) {
    case "text":
      return spTextBox(el, el.paragraphs, "rect", "<a:noFill/>", ctx);
    case "shape":
      return shapeXml(el, ctx);
    case "table":
      return tableXml(el, ctx);
    case "image":
      return imageXml(el, ctx);
  }
}

// ------------------------------------------------------------------ parts

function themeXml(theme: ThemeTokens, name: string): string {
  const c = theme.colors;
  const clr = (tag: string, v: string) => `<a:${tag}><a:srgbClr val="${hex(v)}"/></a:${tag}>`;
  const font = (tag: string, face: string) =>
    `<a:${tag}><a:latin typeface="${esc(face)}"/><a:ea typeface=""/><a:cs typeface=""/></a:${tag}>`;
  const fill3 = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'.repeat(3);
  const ln = (w: number) =>
    `<a:ln w="${w}" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/><a:miter lim="800000"/></a:ln>`;
  return `${XML}<a:theme ${NS_A} name="${esc(name)}"><a:themeElements><a:clrScheme name="${esc(theme.label)}">${clr("dk1", c.text)}${clr("lt1", c.background)}${clr("dk2", c.muted)}${clr("lt2", c.surface)}${clr("accent1", c.accent)}${clr("accent2", "#ED7D31")}${clr("accent3", "#A5A5A5")}${clr("accent4", "#FFC000")}${clr("accent5", "#5B9BD5")}${clr("accent6", "#70AD47")}${clr("hlink", c.accent)}${clr("folHlink", c.muted)}</a:clrScheme><a:fontScheme name="${esc(theme.label)}">${font("majorFont", theme.heading.pptx)}${font("minorFont", theme.body.pptx)}</a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst>${fill3}</a:fillStyleLst><a:lnStyleLst>${ln(6350)}${ln(12700)}${ln(19050)}</a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst>${fill3}</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`;
}

const CLR_MAP =
  'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"';

/** A placeholder shape for the master and layouts (position only; slides carry the formatting). */
function phShape(
  id: number,
  name: string,
  ph: string,
  x: number,
  y: number,
  w: number,
  h: number,
): string {
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${esc(name)}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph${ph}/></p:nvPr></p:nvSpPr><p:spPr>${xfrm(x, y, w, h)}</p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US" dirty="0"/></a:p></p:txBody></p:sp>`;
}

function masterXml(theme: ThemeTokens, layoutCount: number): string {
  const lvl = (font: string, size: number, color: string) =>
    `<a:lvl1pPr marL="0" indent="0" algn="l" rtl="0"><a:lnSpc><a:spcPct val="100000"/></a:lnSpc><a:buNone/><a:defRPr sz="${pt100(size)}" kern="1200">${solid(color)}<a:latin typeface="${esc(font)}"/><a:ea typeface=""/><a:cs typeface=""/></a:defRPr></a:lvl1pPr>`;
  const bg = `<p:bg><p:bgPr>${solid(theme.colors.background)}<a:effectLst/></p:bgPr></p:bg>`;
  const ids = Array.from(
    { length: layoutCount },
    (_, i) => `<p:sldLayoutId id="${2147483649 + i}" r:id="rId${i + 1}"/>`,
  ).join("");
  const tree = `<p:spTree>${GROUP_ROOT}${phShape(2, "Title", ' type="title"', 120, 60, 1680, 160)}${phShape(3, "Body", ' type="body" idx="1"', 120, 250, 1680, 760)}</p:spTree>`;
  return `${XML}<p:sldMaster ${NS}><p:cSld>${bg}${tree}</p:cSld><p:clrMap ${CLR_MAP}/><p:sldLayoutIdLst>${ids}</p:sldLayoutIdLst><p:txStyles><p:titleStyle>${lvl(theme.heading.pptx, theme.sizes.xl, theme.colors.text)}</p:titleStyle><p:bodyStyle>${lvl(theme.body.pptx, theme.sizes.md, theme.colors.text)}</p:bodyStyle><p:otherStyle>${lvl(theme.body.pptx, theme.sizes.md, theme.colors.text)}</p:otherStyle></p:txStyles></p:sldMaster>`;
}

function layoutXml(name: LayoutName): string {
  const def = LAYOUTS[name];
  const type = LAYOUT_TYPE[name];
  const shapes = def.placeholders
    .map((p, i) =>
      phShape(i + 2, p.role, phAttrs(name, p.role), p.box.x, p.box.y, p.box.w, p.box.h),
    )
    .join("");
  return `${XML}<p:sldLayout ${NS}${type ? ` type="${type}"` : ""} preserve="1"><p:cSld name="${esc(def.label)}"><p:spTree>${GROUP_ROOT}${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
}

function notesMasterXml(): string {
  const tree = `<p:spTree>${GROUP_ROOT}${phShape(2, "Slide Image", ' type="sldImg" idx="2"', 60, 60, 960, 540)}${phShape(3, "Notes", ' type="body" idx="3"', 60, 640, 960, 700)}</p:spTree>`;
  return `${XML}<p:notesMaster ${NS}><p:cSld>${tree}</p:cSld><p:clrMap ${CLR_MAP}/></p:notesMaster>`;
}

function notesSlideXml(notes: readonly Paragraph[], ctx: TextCtx): string {
  const look: ResolvedText = {
    size: 24,
    color: "#000000",
    font: ctx.theme.body,
    align: "left",
    valign: "top",
  };
  const img = `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>`;
  const body = `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${paragraphsXml(notes, look, ctx)}</p:txBody></p:sp>`;
  return `${XML}<p:notes ${NS}><p:cSld><p:spTree>${GROUP_ROOT}${img}${body}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`;
}

// ------------------------------------------------------------------ package

async function loadImages(state: DeckState, opts: PptxOptions): Promise<Map<Element, Media>> {
  const out = new Map<Element, Media>();
  const cache = new Map<string, Media>();
  for (const [i, slide] of state.slides.entries())
    for (const el of slide.elements) {
      if (el.type !== "image" || !el.src) continue;
      const where = `slide "${slide.id}" (${i + 1}), image "${el.id}"`;
      let media = cache.get(el.src);
      if (!media) {
        let data: Uint8Array | undefined;
        if (el.src.startsWith("data:")) data = decodeDataUrl(el.src);
        else if (/^https?:/i.test(el.src)) {
          if (!opts.loadImage)
            throw new PptxError(
              `pptx export: ${where} is an http(s) URL; pass toPPTX({ loadImage }) to embed it, or use a data: URL`,
            );
          try {
            const got = await opts.loadImage(el.src);
            data = got instanceof Uint8Array ? got : new Uint8Array(got);
          } catch (e) {
            throw new PptxError(
              `pptx export: ${where} could not be loaded (${(e as Error)?.message ?? e})`,
            );
          }
        }
        media = data && sniff(data);
        if (!media)
          throw new PptxError(
            `pptx export: ${where} is not a PNG, JPEG or GIF image (SVG and WebP are not supported in pptx)`,
          );
        cache.set(el.src, media);
      }
      out.set(el, media);
    }
  return out;
}

/** The deck as a .pptx file. */
export async function toPPTX(state: DeckState, opts: PptxOptions = {}): Promise<Uint8Array> {
  const theme = themeOf(state);
  const images = await loadImages(state, opts);
  const files: [string, string | Uint8Array][] = [];
  const media = new Map<string, { name: string }>();
  const layoutNames = Object.keys(LAYOUTS) as LayoutName[];
  const overrides: string[] = [];
  const over = (part: string, type: string) =>
    overrides.push(`<Override PartName="/${part}" ContentType="${type}"/>`);

  // Presentation-level relationships.
  const presRels = new Rels();
  presRels.add("slideMaster", "slideMasters/slideMaster1.xml");
  const slideRids = state.slides.map((_, i) => presRels.add("slide", `slides/slide${i + 1}.xml`));
  const notesMasterRid = presRels.add("notesMaster", "notesMasters/notesMaster1.xml");
  presRels.add("presProps", "presProps.xml");
  presRels.add("viewProps", "viewProps.xml");
  presRels.add("theme", "theme/theme1.xml");
  presRels.add("tableStyles", "tableStyles.xml");

  const sldIds = state.slides
    .map((_, i) => `<p:sldId id="${256 + i}" r:id="${slideRids[i]}"/>`)
    .join("");
  files.push([
    "ppt/presentation.xml",
    `${XML}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="${notesMasterRid}"/></p:notesMasterIdLst>${sldIds ? `<p:sldIdLst>${sldIds}</p:sldIdLst>` : ""}<p:sldSz cx="${emu(CANVAS.w)}" cy="${emu(CANVAS.h)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
  ]);
  over("ppt/presentation.xml", `${CT}.presentation.main+xml`);
  files.push(["ppt/_rels/presentation.xml.rels", presRels.xml()]);

  // Master, layouts, theme.
  const masterRels = new Rels();
  layoutNames.forEach((_, i) =>
    masterRels.add("slideLayout", `../slideLayouts/slideLayout${i + 1}.xml`),
  );
  masterRels.add("theme", "../theme/theme1.xml");
  files.push(["ppt/slideMasters/slideMaster1.xml", masterXml(theme, layoutNames.length)]);
  files.push(["ppt/slideMasters/_rels/slideMaster1.xml.rels", masterRels.xml()]);
  over("ppt/slideMasters/slideMaster1.xml", `${CT}.slideMaster+xml`);
  layoutNames.forEach((name, i) => {
    const rels = new Rels();
    rels.add("slideMaster", "../slideMasters/slideMaster1.xml");
    files.push([`ppt/slideLayouts/slideLayout${i + 1}.xml`, layoutXml(name)]);
    files.push([`ppt/slideLayouts/_rels/slideLayout${i + 1}.xml.rels`, rels.xml()]);
    over(`ppt/slideLayouts/slideLayout${i + 1}.xml`, `${CT}.slideLayout+xml`);
  });
  files.push(["ppt/theme/theme1.xml", themeXml(theme, theme.label)]);
  over("ppt/theme/theme1.xml", "application/vnd.openxmlformats-officedocument.theme+xml");

  // Notes master (with its own theme, as PowerPoint expects).
  const nmRels = new Rels();
  nmRels.add("theme", "../theme/theme2.xml");
  files.push(["ppt/notesMasters/notesMaster1.xml", notesMasterXml()]);
  files.push(["ppt/notesMasters/_rels/notesMaster1.xml.rels", nmRels.xml()]);
  over("ppt/notesMasters/notesMaster1.xml", `${CT}.notesMaster+xml`);
  files.push(["ppt/theme/theme2.xml", themeXml(theme, "Notes")]);
  over("ppt/theme/theme2.xml", "application/vnd.openxmlformats-officedocument.theme+xml");

  // Slides and their notes.
  state.slides.forEach((slide, i) => {
    const n = i + 1;
    const rels = new Rels();
    rels.add(
      "slideLayout",
      `../slideLayouts/slideLayout${layoutNames.indexOf(slide.layout) + 1}.xml`,
    );
    const ctx: SlideCtx = { rels, theme, slide, index: n, nextShapeId: 2, media, files, images };
    // Empty placeholders are written too: PowerPoint shows their prompt while editing only.
    const shapes = slide.elements.map((el) => elementXml(el, ctx)).join("");
    const bg = slide.background
      ? `<p:bg><p:bgPr>${solid(slideBackground(slide, theme))}<a:effectLst/></p:bgPr></p:bg>`
      : "";
    if (slide.notes?.length) {
      rels.add("notesSlide", `../notesSlides/notesSlide${n}.xml`);
      const nRels = new Rels();
      nRels.add("notesMaster", "../notesMasters/notesMaster1.xml");
      nRels.add("slide", `../slides/slide${n}.xml`);
      files.push([
        `ppt/notesSlides/notesSlide${n}.xml`,
        notesSlideXml(slide.notes, { rels: nRels, theme }),
      ]);
      files.push([`ppt/notesSlides/_rels/notesSlide${n}.xml.rels`, nRels.xml()]);
      over(`ppt/notesSlides/notesSlide${n}.xml`, `${CT}.notesSlide+xml`);
    }
    files.push([
      `ppt/slides/slide${n}.xml`,
      `${XML}<p:sld ${NS}${slide.hidden ? ' show="0"' : ""}><p:cSld>${bg}<p:spTree>${GROUP_ROOT}${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`,
    ]);
    files.push([`ppt/slides/_rels/slide${n}.xml.rels`, rels.xml()]);
    over(`ppt/slides/slide${n}.xml`, `${CT}.slide+xml`);
  });

  files.push(["ppt/presProps.xml", `${XML}<p:presentationPr ${NS}/>`]);
  over("ppt/presProps.xml", `${CT}.presProps+xml`);
  files.push([
    "ppt/viewProps.xml",
    `${XML}<p:viewPr ${NS}><p:normalViewPr><p:restoredLeft sz="15620"/><p:restoredTop sz="94660"/></p:normalViewPr><p:gridSpacing cx="76200" cy="76200"/></p:viewPr>`,
  ]);
  over("ppt/viewProps.xml", `${CT}.viewProps+xml`);
  files.push([
    "ppt/tableStyles.xml",
    `${XML}<a:tblStyleLst ${NS_A} def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`,
  ]);
  over("ppt/tableStyles.xml", `${CT}.tableStyles+xml`);

  const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  files.push([
    "docProps/core.xml",
    `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(state.title)}</dc:title><dc:creator>re/slide</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`,
  ]);
  over("docProps/core.xml", "application/vnd.openxmlformats-package.core-properties+xml");
  files.push([
    "docProps/app.xml",
    `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>re/slide</Application><PresentationFormat>Widescreen</PresentationFormat><Slides>${state.slides.length}</Slides><Notes>${state.slides.filter((s) => s.notes?.length).length}</Notes><HiddenSlides>${state.slides.filter((s) => s.hidden).length}</HiddenSlides></Properties>`,
  ]);
  over("docProps/app.xml", "application/vnd.openxmlformats-officedocument.extended-properties+xml");

  const rootRels = new Rels();
  rootRels.add("officeDocument", "ppt/presentation.xml");
  rootRels.items.push(
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>`,
    `<Relationship Id="rId3" Type="${REL}/extended-properties" Target="docProps/app.xml"/>`,
  );

  const contentTypes = `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/>${overrides.join("")}</Types>`;

  return zip([["[Content_Types].xml", contentTypes], ["_rels/.rels", rootRels.xml()], ...files]);
}
