// Test helpers: read a ZIP back (via the central directory) and check XML
// well-formedness. Node-only (node:zlib), so only tests import this file.
import { deflateSync, inflateRawSync } from "node:zlib";
import { crc32 } from "./zip.ts";

export interface ZipEntry {
  name: string;
  method: number;
  crc: number;
  data: Uint8Array;
}

/** Parses a ZIP archive; checks local headers against the central directory and every CRC. */
export function unzip(bytes: Uint8Array): Map<string, ZipEntry> {
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dec = new TextDecoder();
  const eocd = bytes.length - 22;
  if (d.getUint32(eocd, true) !== 0x06054b50) throw new Error("no end of central directory");
  const count = d.getUint16(eocd + 10, true);
  let p = d.getUint32(eocd + 16, true);
  const out = new Map<string, ZipEntry>();
  for (let i = 0; i < count; i++) {
    if (d.getUint32(p, true) !== 0x02014b50) throw new Error(`bad central header ${i}`);
    const method = d.getUint16(p + 10, true);
    const crc = d.getUint32(p + 16, true);
    const csize = d.getUint32(p + 20, true);
    const usize = d.getUint32(p + 24, true);
    const nlen = d.getUint16(p + 28, true);
    const xlen = d.getUint16(p + 30, true);
    const clen = d.getUint16(p + 32, true);
    const local = d.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;

    if (d.getUint32(local, true) !== 0x04034b50) throw new Error(`bad local header ${name}`);
    if (d.getUint32(local + 14, true) !== crc) throw new Error(`local crc differs ${name}`);
    const lnlen = d.getUint16(local + 26, true);
    const lxlen = d.getUint16(local + 28, true);
    if (dec.decode(bytes.subarray(local + 30, local + 30 + lnlen)) !== name)
      throw new Error(`local name differs ${name}`);
    const start = local + 30 + lnlen + lxlen;
    const packed = bytes.subarray(start, start + csize);
    const data =
      method === 0 ? packed : method === 8 ? new Uint8Array(inflateRawSync(packed)) : null;
    if (!data) throw new Error(`unknown method ${method} for ${name}`);
    if (data.length !== usize) throw new Error(`size differs ${name}`);
    if (crc32(data) !== crc) throw new Error(`crc mismatch ${name}`);
    if (out.has(name)) throw new Error(`duplicate entry ${name}`);
    out.set(name, { name, method, crc, data });
  }
  return out;
}

/**
 * Throws unless `xml` is well-formed enough for our generated parts: one XML
 * declaration, balanced and properly nested tags, quoted attributes without
 * duplicates or raw `<`, only known entities, no stray `<` or `&` in text and
 * no characters invalid in XML 1.0.
 */
export function assertWellFormed(xml: string, label = "xml"): void {
  const fail = (msg: string, at: number) => {
    throw new Error(`${label}: ${msg} at ${at}: ${JSON.stringify(xml.slice(at, at + 60))}`);
  };
  // eslint-disable-next-line no-control-regex
  const bad = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/.exec(xml);
  if (bad) fail("invalid XML character", bad.index);
  let i = 0;
  if (xml.startsWith("<?xml")) {
    i = xml.indexOf("?>") + 2;
    if (i < 2) fail("unterminated declaration", 0);
  }
  const stack: string[] = [];
  let roots = 0;
  const checkEntities = (text: string, at: number) => {
    const amp = /&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.exec(text);
    if (amp) fail("bad entity", at + amp.index);
  };
  const checkText = (text: string, at: number) => {
    checkEntities(text, at);
    if (stack.length === 0 && text.trim()) fail("text outside root", at);
  };
  while (i < xml.length) {
    const lt = xml.indexOf("<", i);
    if (lt < 0) {
      checkText(xml.slice(i), i);
      break;
    }
    checkText(xml.slice(i, lt), i);
    if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt);
      if (end < 0) fail("unterminated comment", lt);
      i = end + 3;
      continue;
    }
    const gt = xml.indexOf(">", lt);
    if (gt < 0) fail("unterminated tag", lt);
    const tag = xml.slice(lt + 1, gt);
    if (tag.startsWith("/")) {
      const name = tag.slice(1).trim();
      const open = stack.pop();
      if (open !== name) fail(`closing </${name}> but open <${open}>`, lt);
    } else {
      const selfClosing = tag.endsWith("/");
      const body = selfClosing ? tag.slice(0, -1) : tag;
      const m = /^([A-Za-z_][\w.:-]*)/.exec(body);
      if (!m) fail("bad tag name", lt);
      const name = m![1]!;
      let rest = body.slice(name.length);
      const seen = new Set<string>();
      const attr = /^\s+([A-Za-z_][\w.:-]*)\s*=\s*("([^"<]*)"|'([^'<]*)')/;
      for (let a = attr.exec(rest); a; a = attr.exec(rest)) {
        if (seen.has(a[1]!)) fail(`duplicate attribute ${a[1]}`, lt);
        seen.add(a[1]!);
        checkEntities(a[3] ?? a[4] ?? "", lt);
        rest = rest.slice(a[0].length);
      }
      if (rest.trim()) fail("malformed attributes", lt);
      if (stack.length === 0) roots++;
      if (roots > 1) fail("second root element", lt);
      if (!selfClosing) stack.push(name);
    }
    i = gt + 1;
  }
  if (stack.length) fail(`unclosed <${stack.at(-1)}>`, xml.length);
  if (roots !== 1) fail("no root element", 0);
}

/** A valid RGB PNG of the given size filled with one colour (for image tests and samples). */
export function makePng(
  width: number,
  height: number,
  rgb: [number, number, number] = [200, 60, 60],
): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const d = new DataView(out.buffer);
    d.setUint32(0, data.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    d.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const d = new DataView(ihdr.buffer);
  d.setUint32(0, width);
  d.setUint32(4, height);
  ihdr.set([8, 2, 0, 0, 0], 8); // 8-bit, truecolour, deflate, no filter, no interlace
  const raw = new Uint8Array(height * (1 + width * 3));
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) raw.set(rgb, y * (1 + width * 3) + 1 + x * 3);
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", new Uint8Array(deflateSync(raw))),
    chunk("IEND", new Uint8Array()),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let p = 0;
  for (const part of parts) out.set(part, (p += part.length) - part.length);
  return out;
}

export const toBase64 = (b: Uint8Array): string => Buffer.from(b).toString("base64");
