import { expect, test } from "vite-plus/test";
import { crc32, zip } from "./zip.ts";
import { assertWellFormed, unzip } from "./zip.testutil.ts";

test("crc32 matches the standard check value", () => {
  expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  expect(crc32(new Uint8Array())).toBe(0);
});

test("zip round-trips text and binary entries", async () => {
  const text = "<a>" + "hello world ".repeat(200) + "</a>";
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3, 255, 254]);
  const bytes = await zip([
    ["dir/ünïcode.xml", text],
    ["media/image1.png", png],
    ["empty.txt", ""],
  ]);
  const entries = unzip(bytes);
  expect([...entries.keys()]).toEqual(["dir/ünïcode.xml", "media/image1.png", "empty.txt"]);
  const xml = entries.get("dir/ünïcode.xml")!;
  expect(new TextDecoder().decode(xml.data)).toBe(text);
  expect(xml.method).toBe(8); // repetitive text deflates
  expect(xml.crc).toBe(crc32(new TextEncoder().encode(text)));
  const img = entries.get("media/image1.png")!;
  expect(img.method).toBe(0); // already-compressed formats are stored
  expect([...img.data]).toEqual([...png]);
  expect(entries.get("empty.txt")!.data.length).toBe(0);
});

test("assertWellFormed accepts good XML and rejects broken XML", () => {
  assertWellFormed('<?xml version="1.0"?><a x="1&amp;2"><b/>t&lt;<!-- c --></a>');
  expect(() => assertWellFormed("<a><b></a></b>")).toThrow(/closing/);
  expect(() => assertWellFormed("<a>&nope;</a>")).toThrow(/entity/);
  expect(() => assertWellFormed('<a x="1" x="2"/>')).toThrow(/duplicate/);
  expect(() => assertWellFormed("<a>\u0001</a>")).toThrow(/invalid/);
  expect(() => assertWellFormed("<a/><b/>")).toThrow(/root/);
  expect(() => assertWellFormed("<a>")).toThrow(/unclosed/);
});
