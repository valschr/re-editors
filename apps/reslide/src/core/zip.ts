// A minimal ZIP writer for pptx export: stored or deflated entries, no
// encryption, no ZIP64 (decks stay far below 4 GB).
//
// Copied from redoc (apps/redoc/src/core/zip.ts), itself copied from resheet
// and widened to binary entries. It should move to packages/kit once the owner
// confirms the shared kit (plan.md, open question 3); until then keep all copies in sync.

let crcTable: Uint32Array | undefined;
export function crc32(data: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = crcTable[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function deflateRaw(data: Uint8Array): Promise<Uint8Array | null> {
  // CompressionStream exists in browsers and Node 18+; without it entries are stored.
  if (typeof CompressionStream === "undefined") return null;
  try {
    const stream = new Blob([data as BlobPart])
      .stream()
      .pipeThrough(new CompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

/** File names whose content is already compressed; deflating them again only costs time. */
const COMPRESSED = /\.(png|jpe?g|gif|zip)$/i;

/** A ZIP archive of the files (deflated when the platform supports it and it helps). */
export async function zip(
  files: [path: string, content: string | Uint8Array][],
): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [path, content] of files) {
    const name = enc.encode(path);
    const raw = typeof content === "string" ? enc.encode(content) : content;
    const packed = COMPRESSED.test(path) ? null : await deflateRaw(raw);
    const data = packed && packed.length < raw.length ? packed : raw;
    const method = data === raw ? 0 : 8;
    const crc = crc32(raw);
    const header = (central: boolean) => {
      const h = new Uint8Array((central ? 46 : 30) + name.length);
      const d = new DataView(h.buffer);
      let p = 0;
      const u32 = (v: number) => (d.setUint32(p, v, true), (p += 4));
      const u16 = (v: number) => (d.setUint16(p, v, true), (p += 2));
      u32(central ? 0x02014b50 : 0x04034b50);
      if (central) u16(20);
      u16(20); // version needed
      u16(0x0800); // UTF-8 names
      u16(method);
      u16(0); // time
      u16(0x21); // date: 1980-01-01
      u32(crc);
      u32(data.length);
      u32(raw.length);
      u16(name.length);
      u16(0); // extra
      if (central) {
        u16(0); // comment
        u16(0); // disk
        u16(0); // internal attrs
        u32(0); // external attrs
        u32(offset);
      }
      h.set(name, p);
      return h;
    };
    central.push(header(true));
    const local = header(false);
    chunks.push(local, data);
    offset += local.length + data.length;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const d = new DataView(end.buffer);
  d.setUint32(0, 0x06054b50, true);
  d.setUint16(8, files.length, true);
  d.setUint16(10, files.length, true);
  d.setUint32(12, cdSize, true);
  d.setUint32(16, offset, true);
  const all = [...chunks, ...central, end];
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let p = 0;
  for (const c of all) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}
