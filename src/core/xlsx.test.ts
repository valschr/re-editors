import { describe, expect, test } from "vite-plus/test";
import { createWorkbook } from "./workbook.ts";
import { crc32, excelFormula, toXLSX, xlsxParts, zip } from "./xlsx.ts";

/** Minimal ZIP reader (stored or deflated entries) via the central directory. */
async function unzip(buf: Uint8Array): Promise<Map<string, string>> {
  const d = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const eocd = buf.length - 22;
  expect(d.getUint32(eocd, true)).toBe(0x06054b50);
  const count = d.getUint16(eocd + 10, true);
  let p = d.getUint32(eocd + 16, true);
  const out = new Map<string, string>();
  const dec = new TextDecoder();
  for (let i = 0; i < count; i++) {
    expect(d.getUint32(p, true)).toBe(0x02014b50);
    const method = d.getUint16(p + 10, true);
    const crc = d.getUint32(p + 16, true);
    const size = d.getUint32(p + 20, true);
    const nameLen = d.getUint16(p + 28, true);
    const local = d.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen));
    const lnLen = d.getUint16(local + 26, true) + d.getUint16(local + 28, true);
    const data = buf.subarray(local + 30 + lnLen, local + 30 + lnLen + size);
    const raw =
      method === 0
        ? data
        : new Uint8Array(
            await new Response(
              new Blob([data as BlobPart])
                .stream()
                .pipeThrough(new DecompressionStream("deflate-raw")),
            ).arrayBuffer(),
          );
    expect(crc32(raw), name).toBe(crc);
    out.set(name, dec.decode(raw));
    p += 46 + nameLen;
  }
  return out;
}

describe("xlsx export", () => {
  test("crc32 matches the reference value", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });

  test("excelFormula maps names Excel stores differently", () => {
    expect(excelFormula("=avg(A1:A3)")).toBe("AVERAGE(A1:A3)");
    expect(excelFormula('=CONCAT(A1," & ",B1)')).toBe('_xlfn.CONCAT(A1," & ",B1)');
    expect(excelFormula("=SUM(Budget!B2:B3) * 2")).toBe("SUM(Budget!B2:B3) * 2");
    expect(excelFormula('=HASTAG(C2,"paid")')).toBeNull();
  });

  test("the archive holds every part with values, formulas, styles and widths", async () => {
    const wb = createWorkbook();
    const res = wb.apply([
      {
        op: "set",
        range: "A1",
        values: [
          ["Item", "Cost", "Status", "Ok"],
          ["Rent <home> & co", 1200, { tags: ["paid", "fixed"] }, true],
          ["Food", 450, { tags: ["open"] }, false],
          ["Total", "=SUM(B2:B3)", '=COUNTTAG(C2:C3,"paid")', "=1/0"],
        ],
      },
      { op: "format", range: "A1:D1", bold: true },
      { op: "setColWidth", tab: "Sheet1", col: "A", width: 180 },
      { op: "addTab", name: "Notes Q2" },
      { op: "set", tab: "Notes Q2", range: "A1", values: [["=Sheet1!B4/2"]] },
    ]);
    expect(res.ok).toBe(true);
    const files = await unzip(await toXLSX(wb.state));
    expect([...files.keys()]).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "xl/workbook.xml",
      "xl/_rels/workbook.xml.rels",
      "xl/styles.xml",
      "xl/worksheets/sheet1.xml",
      "xl/worksheets/sheet2.xml",
    ]);
    const wbXml = files.get("xl/workbook.xml")!;
    expect(wbXml).toContain('<sheet name="Sheet1" sheetId="1" r:id="rId1"/>');
    expect(wbXml).toContain('<sheet name="Notes Q2" sheetId="2" r:id="rId2"/>');
    expect(wbXml).toContain('activeTab="1"');
    const s1 = files.get("xl/worksheets/sheet1.xml")!;
    expect(s1).toContain(
      '<c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">Item</t></is></c>',
    );
    expect(s1).toContain("Rent &lt;home&gt; &amp; co");
    expect(s1).toContain('<c r="B2"><v>1200</v></c>');
    expect(s1).toContain('<t xml:space="preserve">paid, fixed</t>');
    expect(s1).toContain('<c r="D2" t="b"><v>1</v></c>');
    expect(s1).toContain('<c r="B4"><f>SUM(B2:B3)</f><v>1650</v></c>');
    expect(s1).toContain('<c r="C4"><v>1</v></c>'); // COUNTTAG exported as its value
    expect(s1).toContain('<c r="D4" t="e"><f>1/0</f><v>#DIV/0!</v></c>');
    expect(s1).toContain('<col min="1" max="1" width="25" customWidth="1"/>');
    expect(files.get("xl/worksheets/sheet2.xml")).toContain(
      '<c r="A1"><f>Sheet1!B4/2</f><v>825</v></c>',
    );
    expect(files.get("xl/styles.xml")).toContain('<cellXfs count="2">');
    expect(files.get("xl/styles.xml")).not.toContain("<numFmts");
  });

  test("number formats become numFmts and font + format combinations become cellXfs", () => {
    const wb = createWorkbook();
    const res = wb.apply([
      { op: "set", range: "A1", values: [[1200.5, 0.125, 9.99, 46376, 46376.6, 0.6, 3, 4]] },
      { op: "format", range: "A1", numberFormat: "number", decimals: 1 },
      { op: "format", range: "B1", numberFormat: "percent", decimals: 2 },
      { op: "format", range: "C1", numberFormat: "currency", currency: "EUR" },
      { op: "format", range: "D1", numberFormat: "date" },
      { op: "format", range: "E1", numberFormat: "datetime" },
      { op: "format", range: "F1", numberFormat: "time", bold: true },
      { op: "format", range: "G1", numberFormat: "currency", decimals: 0 },
      { op: "format", range: "H1", numberFormat: "currency", currency: "CHF", italic: true },
      { op: "format", range: "A2", bold: true },
      { op: "format", range: "B2", numberFormat: "number", decimals: 1, bold: true },
      { op: "freeze", rows: 1, cols: 2 },
    ]);
    expect(res.ok).toBe(true);
    const parts = new Map(xlsxParts(wb.state));
    const styles = parts.get("xl/styles.xml")!;
    const fmts = [
      "#,##0.0",
      "0.00%",
      "&quot;€&quot;#,##0.00",
      "yyyy-mm-dd",
      "yyyy-mm-dd hh:mm",
      "hh:mm",
      "&quot;$&quot;#,##0",
      "&quot;CHF &quot;#,##0.00",
    ];
    expect(styles).toContain(
      `<numFmts count="8">${fmts.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${f}"/>`).join("")}</numFmts>`,
    );
    expect(styles).toContain('<cellXfs count="11">');
    expect(styles).toContain(
      '<xf numFmtId="169" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/>',
    );
    const s1 = parts.get("xl/worksheets/sheet1.xml")!;
    expect(s1).toContain('<c r="A1" s="1"><v>1200.5</v></c>');
    expect(s1).toContain('<c r="F1" s="6"><v>0.6</v></c>');
    expect(s1).toContain('<c r="A2" s="9"/>');
    expect(s1).toContain('<c r="B2" s="10"/>'); // bold + the format A1 uses: a new combination
    expect(s1).toContain(
      '<pane xSplit="2" ySplit="1" topLeftCell="C2" activePane="bottomRight" state="frozen"/>',
    );
  });

  test("stores entries uncompressed when compressing does not help", async () => {
    const files = await unzip(await zip([["a.txt", "x"]]));
    expect(files.get("a.txt")).toBe("x");
  });

  test("sheet names are cut to 31 characters and kept unique", () => {
    const wb = createWorkbook();
    const long = "Quarterly budget review for the";
    expect(
      wb.apply([
        { op: "addTab", name: `${long} north` },
        { op: "addTab", name: `${long} south` },
      ]).ok,
    ).toBe(true);
    const xml = xlsxParts(wb.state).find(([p]) => p === "xl/workbook.xml")![1];
    expect(xml).toContain(`name="${long}"`);
    expect(xml).toContain(`name="${long.slice(0, 29)}~2"`);
  });
});
