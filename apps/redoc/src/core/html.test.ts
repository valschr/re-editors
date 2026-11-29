import { expect, test } from "vite-plus/test";
import { blocksToHtml, htmlToBlocks, runsToHtml } from "./html.ts";
import type { Block } from "./model.ts";

const p = (text: string): Block => ({ id: "", type: "paragraph", runs: [{ text }] });

test("headings, paragraphs and h4-h6 clamping", () => {
  expect(htmlToBlocks("<h1>A</h1><h2>B</h2><h3>C</h3><h5>D</h5><p>E</p>")).toEqual([
    { id: "", type: "heading", level: 1, runs: [{ text: "A" }] },
    { id: "", type: "heading", level: 2, runs: [{ text: "B" }] },
    { id: "", type: "heading", level: 3, runs: [{ text: "C" }] },
    { id: "", type: "heading", level: 3, runs: [{ text: "D" }] },
    p("E"),
  ]);
});

test("nested divs make no empty paragraphs; loose text becomes a paragraph", () => {
  expect(
    htmlToBlocks("<div><div><section><div>One</div></section></div>  <div></div><p> </p>Two</div>"),
  ).toEqual([p("One"), p("Two")]);
});

test("whitespace collapses and trims; nbsp is a space", () => {
  expect(htmlToBlocks("<p>\n  a   b\n\tc&nbsp;&nbsp;d  </p>")).toEqual([p("a b c  d")]);
  expect(htmlToBlocks("<p>a <b> b</b></p>")).toEqual([
    { id: "", type: "paragraph", runs: [{ text: "a " }, { text: "b", bold: true }] },
  ]);
});

test("br is a newline; trailing br dropped", () => {
  expect(htmlToBlocks("<p>a<br>b<br/><br></p>")).toEqual([p("a\nb")]);
});

test("inline marks and normalized runs", () => {
  expect(
    htmlToBlocks(
      "<p><b>b</b><strong>b</strong><i>i</i><em>i</em><s>s</s><del>s</del><code>c</code><kbd>c</kbd><a href='https://x.com'>l</a></p>",
    ),
  ).toEqual([
    {
      id: "",
      type: "paragraph",
      runs: [
        { text: "bb", bold: true },
        { text: "ii", italic: true },
        { text: "ss", strike: true },
        { text: "cc", code: true },
        { text: "l", link: "https://x.com" },
      ],
    },
  ]);
});

test("links: safe schemes kept, unsafe dropped (text kept)", () => {
  const links = (html: string) =>
    htmlToBlocks(html).flatMap((b) => ("runs" in b ? b.runs.map((r) => r.link) : []));
  expect(links('<a href="mailto:a@b.c">x</a>')).toEqual(["mailto:a@b.c"]);
  expect(links('<a href="tel:+1">x</a>')).toEqual(["tel:+1"]);
  expect(links('<a href="#top">x</a>')).toEqual(["#top"]);
  expect(links('<a href="../a/b.html">x</a>')).toEqual(["../a/b.html"]);
  expect(links('<a href="javascript:alert(1)">x</a>')).toEqual([undefined]);
  expect(links('<a href="java&#x09;script:alert(1)">x</a>')).toEqual([undefined]);
  expect(links('<a href=" JAVASCRIPT:alert(1)">x</a>')).toEqual([undefined]);
  expect(links('<a href="data:text/html,x">x</a>')).toEqual([undefined]);
  expect(links("<a>x</a>")).toEqual([undefined]);
});

test("Google Docs: font-weight:normal wrapper is not bold; styled spans give marks", () => {
  const html =
    '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-abc">' +
    '<h1 dir="ltr"><span style="font-size:20pt;font-weight:400;">Title</span></h1>' +
    '<p dir="ltr" style="line-height:1.38"><span style="font-weight:400;">plain </span>' +
    '<span style="font-weight:700;">bold </span><span style="font-style:italic;font-weight:400">it </span>' +
    '<span style="text-decoration:line-through;font-weight:400">gone </span>' +
    "<span style=\"font-family:'Courier New',monospace;font-weight:400\">mono</span></p>" +
    '<ul><li dir="ltr" aria-level="1" style="list-style-type:disc"><p dir="ltr" role="presentation"><span>one</span></p></li>' +
    '<li aria-level="2" style="list-style-type:circle"><p><span>two</span></p></li></ul>' +
    '<ol><li aria-level="1" style="list-style-type:decimal"><p><span>num</span></p></li></ol>' +
    '</b><br class="Apple-interchange-newline">';
  expect(htmlToBlocks(html)).toEqual([
    { id: "", type: "heading", level: 1, runs: [{ text: "Title" }] },
    {
      id: "",
      type: "paragraph",
      runs: [
        { text: "plain " },
        { text: "bold ", bold: true },
        { text: "it ", italic: true },
        { text: "gone ", strike: true },
        { text: "mono", code: true },
      ],
    },
    { id: "", type: "bullet", level: 0, runs: [{ text: "one" }] },
    { id: "", type: "bullet", level: 1, runs: [{ text: "two" }] },
    { id: "", type: "number", level: 0, runs: [{ text: "num" }] },
  ]);
});

test("Google Docs: ul nested directly in ul, and checklist items", () => {
  expect(
    htmlToBlocks(
      "<ul><li>a</li><ul><li>b</li><ul><li>c</li><ul><li>d</li><ul><li>e</li></ul></ul></ul></ul></ul>" +
        '<ul><li role="checkbox" aria-checked="true">done</li><li role="checkbox" aria-checked="false">todo</li></ul>',
    ),
  ).toEqual([
    { id: "", type: "bullet", level: 0, runs: [{ text: "a" }] },
    { id: "", type: "bullet", level: 1, runs: [{ text: "b" }] },
    { id: "", type: "bullet", level: 2, runs: [{ text: "c" }] },
    { id: "", type: "bullet", level: 3, runs: [{ text: "d" }] },
    { id: "", type: "bullet", level: 3, runs: [{ text: "e" }] },
    { id: "", type: "todo", level: 0, checked: true, runs: [{ text: "done" }] },
    { id: "", type: "todo", level: 0, checked: false, runs: [{ text: "todo" }] },
  ]);
});

test("nested lists, implied </li>, paragraphs inside items", () => {
  expect(
    htmlToBlocks("<ol><li>one<ul><li>sub<li>sub2</ul></li><li><p>two</p><p>more</p></li></ol>"),
  ).toEqual([
    { id: "", type: "number", level: 0, runs: [{ text: "one" }] },
    { id: "", type: "bullet", level: 1, runs: [{ text: "sub" }] },
    { id: "", type: "bullet", level: 1, runs: [{ text: "sub2" }] },
    { id: "", type: "number", level: 0, runs: [{ text: "two\nmore" }] },
  ]);
});

test("GitHub and Notion task lists", () => {
  expect(
    htmlToBlocks(
      '<ul class="contains-task-list"><li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" disabled checked> shipped</li>' +
        '<li class="task-list-item"><input type="checkbox" disabled> next<ul><li class="task-list-item"><input type="checkbox" checked="">nested</li></ul></li></ul>' +
        '<ul class="to-do-list"><li><div class="checkbox checkbox-on"></div> <span class="to-do-children-checked">notion done</span></li></ul>' +
        '<ul class="to-do-list"><li><div class="checkbox checkbox-off"></div> <span>notion open</span></li></ul>',
    ),
  ).toEqual([
    { id: "", type: "todo", level: 0, checked: true, runs: [{ text: "shipped" }] },
    { id: "", type: "todo", level: 0, checked: false, runs: [{ text: "next" }] },
    { id: "", type: "todo", level: 1, checked: true, runs: [{ text: "nested" }] },
    { id: "", type: "todo", level: 0, checked: true, runs: [{ text: "notion done" }] },
    { id: "", type: "todo", level: 0, checked: false, runs: [{ text: "notion open" }] },
  ]);
});

test("blockquote paragraphs each become a quote", () => {
  expect(htmlToBlocks("<blockquote><p>a</p><p>b</p></blockquote><p>c</p>")).toEqual([
    { id: "", type: "quote", runs: [{ text: "a" }] },
    { id: "", type: "quote", runs: [{ text: "b" }] },
    p("c"),
  ]);
});

test("pre keeps whitespace, br, language from class", () => {
  expect(
    htmlToBlocks(
      '<pre><code class="language-ts">const a = 1;\n  if (a &lt; 2) {}\n</code></pre>' +
        '<pre class="lang-py">\nx = 1<br>y = 2</pre><pre>plain  <b>text</b></pre>' +
        '<pre data-language="sh">ls</pre>',
    ),
  ).toEqual([
    { id: "", type: "code", language: "ts", text: "const a = 1;\n  if (a < 2) {}" },
    { id: "", type: "code", language: "py", text: "x = 1\ny = 2" },
    { id: "", type: "code", text: "plain  text" },
    { id: "", type: "code", language: "sh", text: "ls" },
  ]);
});

test("VS Code clipboard (monospace div with white-space:pre) becomes code", () => {
  const html =
    "<div style=\"color: #d4d4d4;font-family: Menlo, Monaco, 'Courier New', monospace;white-space: pre;\">" +
    '<div><span style="color: #c586c0;">if</span><span> (x) {</span></div><div><br></div><div><span>  y();</span></div><div><span>}</span></div></div>';
  expect(htmlToBlocks(html)).toEqual([{ id: "", type: "code", text: "if (x) {\n\n  y();\n}" }]);
});

test("hr is a divider", () => {
  expect(htmlToBlocks("<p>a</p><hr><p>b</p>")).toEqual([
    p("a"),
    { id: "", type: "divider" },
    p("b"),
  ]);
});

test("tables: header from th or thead, ragged rows padded, colspan, cell marks", () => {
  expect(
    htmlToBlocks(
      "<table><tr><th>A</th><th>B</th></tr><tr><td><b>1</b></td></tr><tr><td colspan=2>wide</td><td><p>x</p><p>y</p></td></tr></table>",
    ),
  ).toEqual([
    {
      id: "",
      type: "table",
      header: true,
      rows: [
        [[{ text: "A" }], [{ text: "B" }], []],
        [[{ text: "1", bold: true }], [], []],
        [[{ text: "wide" }], [], [{ text: "x y" }]],
      ],
    },
  ]);
  expect(
    htmlToBlocks(
      "<table><thead><tr><td>h</td></tr></thead><tbody><tr><td>v</td></tr></tbody></table>",
    ),
  ).toEqual([
    { id: "", type: "table", header: true, rows: [[[{ text: "h" }]], [[{ text: "v" }]]] },
  ]);
  expect(htmlToBlocks("<table><tr><th>r</th><td>v</td></tr></table>")).toEqual([
    { id: "", type: "table", header: false, rows: [[[{ text: "r" }], [{ text: "v" }]]] },
  ]);
  // Sloppy: no </td>, no </tr>.
  expect(htmlToBlocks("<table><tr><td>a<td>b<tr><td>c</table>")).toEqual([
    {
      id: "",
      type: "table",
      header: false,
      rows: [
        [[{ text: "a" }], [{ text: "b" }]],
        [[{ text: "c" }], []],
      ],
    },
  ]);
});

test("images: safe src only, figure caption, inline img splits the paragraph", () => {
  expect(
    htmlToBlocks(
      '<p>before<img src="https://x.com/a.png" alt="A">after</p>' +
        '<img src="javascript:alert(1)"><img src="/rel.png"><img src="data:image/png;base64,AAA">' +
        '<figure><img src="http://x.com/b.png" alt=""><figcaption>The <em>cap</em></figcaption></figure>',
    ),
  ).toEqual([
    p("before"),
    { id: "", type: "image", src: "https://x.com/a.png", alt: "A" },
    p("after"),
    { id: "", type: "image", src: "data:image/png;base64,AAA" },
    {
      id: "",
      type: "image",
      src: "http://x.com/b.png",
      caption: [{ text: "The " }, { text: "cap", italic: true }],
    },
  ]);
});

test("entities: named, typographic, numeric, legacy without semicolon, unknown kept", () => {
  expect(
    htmlToBlocks(
      "<p>&amp;&lt;&gt;&quot;&apos;&mdash;&ndash;&hellip;&lsquo;&rsquo;&ldquo;&rdquo;&copy;&reg;&trade;&bull;&middot;&#123;&#x1F600;&#0;&amp &bogus; AT&T</p>",
    ),
  ).toEqual([p("&<>\"'—–…‘’“”©®™•·{\u{1F600}�& &bogus; AT&T")]);
  expect(htmlToBlocks('<a href="https://x.com/?a=1&amp;b=2">x</a>')[0]).toEqual({
    id: "",
    type: "paragraph",
    runs: [{ text: "x", link: "https://x.com/?a=1&b=2" }],
  });
});

test("script, style, head, title, template, comments and doctype are skipped", () => {
  expect(
    htmlToBlocks(
      "<!DOCTYPE html><html><head><title>T</title><style>p{color:red}</style><meta charset=utf-8></head>" +
        "<body><!-- c <p>no</p> --><script>if (a < b) document.write('<p>x</p>')</script>" +
        "<template><p>tpl</p></template><p>yes</p><?xml x?></body></html>",
    ),
  ).toEqual([p("yes")]);
});

test("unknown tags count by content; attribute quoting variants", () => {
  expect(
    htmlToBlocks(
      "<custom-el>a <x-b>b</x-b></custom-el><p class=x data-a='1' data-b=\"2\" hidden>c</p><o:p></o:p>",
    ),
  ).toEqual([p("a b"), p("c")]);
});

test("Word list bullets in conditional comments are dropped", () => {
  expect(
    htmlToBlocks(
      "<p class=MsoListParagraph><![if !supportLists]><span>·<span>&nbsp;&nbsp;</span></span><![endif]>Item<o:p></o:p></p>",
    ),
  ).toEqual([p("Item")]);
});

test("blocksToHtml output", () => {
  expect(
    blocksToHtml([
      { id: "a", type: "heading", level: 2, runs: [{ text: "H" }] },
      {
        id: "b",
        type: "paragraph",
        runs: [
          { text: "x<y & ", bold: true },
          { text: "l", link: 'https://a.b/?q="1"' },
          { text: "k", link: 'https://a.b/?q="1"', italic: true },
          { text: "\nz  w", code: true, strike: true },
        ],
      },
      { id: "c", type: "bullet", level: 0, runs: [{ text: "1" }] },
      { id: "d", type: "todo", level: 1, checked: true, runs: [{ text: "2" }] },
      { id: "e", type: "number", level: 0, runs: [{ text: "3" }] },
      { id: "f", type: "quote", runs: [{ text: "q1" }] },
      { id: "g", type: "quote", runs: [{ text: "q2" }] },
      { id: "h", type: "code", language: "js", text: "a<b" },
      { id: "i", type: "divider" },
      {
        id: "j",
        type: "table",
        header: true,
        rows: [[[{ text: "A" }]], [[{ text: "1" }]]],
      },
      { id: "k", type: "image", src: "https://x/y.png", alt: "Y", caption: [{ text: "cap" }] },
      { id: "l", type: "image", src: "https://x/z.png" },
    ]),
  ).toBe(
    "<h2>H</h2>" +
      '<p><strong>x&lt;y &amp; </strong><a href="https://a.b/?q=&quot;1&quot;">l<em>k</em></a><s><code><br>z &nbsp;w</code></s></p>' +
      '<ul><li>1<ul><li><input type="checkbox" disabled checked> 2</li></ul></li></ul>' +
      "<ol><li>3</li></ol>" +
      "<blockquote><p>q1</p><p>q2</p></blockquote>" +
      '<pre><code class="language-js">a&lt;b</code></pre>' +
      "<hr>" +
      "<table><thead><tr><th>A</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>" +
      '<figure><img src="https://x/y.png" alt="Y"><figcaption>cap</figcaption></figure>' +
      '<img src="https://x/z.png">',
  );
});

test("blocksToHtml: skipped levels nest through empty items; listNumbers adds value", () => {
  expect(blocksToHtml([{ id: "", type: "bullet", level: 2, runs: [{ text: "deep" }] }])).toBe(
    "<ul><li><ul><li><ul><li>deep</li></ul></li></ul></li></ul>",
  );
  const nums: Block[] = [
    { id: "", type: "number", level: 0, runs: [{ text: "a" }] },
    { id: "", type: "bullet", level: 1, runs: [{ text: "x" }] },
    { id: "", type: "number", level: 0, runs: [{ text: "b" }] },
  ];
  expect(blocksToHtml(nums, { listNumbers: true })).toBe(
    '<ol><li value="1">a<ul><li>x</li></ul></li><li value="2">b</li></ol>',
  );
});

test("runsToHtml", () => {
  expect(runsToHtml([{ text: "a", bold: true, italic: true }, { text: "b" }])).toBe(
    "<strong><em>a</em></strong>b",
  );
  expect(runsToHtml([])).toBe("");
});

const corpus: Block[] = [
  { id: "1", type: "heading", level: 1, runs: [{ text: "Title" }] },
  { id: "2", type: "heading", level: 3, runs: [{ text: "Small " }, { text: "bold", bold: true }] },
  {
    id: "3",
    type: "paragraph",
    runs: [
      { text: "Plain, " },
      { text: "bold", bold: true },
      { text: " " },
      { text: "both", bold: true, italic: true },
      { text: " " },
      { text: "gone", strike: true },
      { text: " and " },
      { text: "code()", code: true },
      { text: " " },
      { text: "a link", link: "https://example.com/?a=1&b=<2>" },
      { text: " with " },
      { text: "marked", link: "https://example.com/?a=1&b=<2>", bold: true },
      { text: ' text, two  spaces,\nline < break & "quotes" — done.' },
    ],
  },
  { id: "4", type: "bullet", level: 0, runs: [{ text: "one" }] },
  { id: "5", type: "bullet", level: 1, runs: [{ text: "one.a" }] },
  { id: "6", type: "number", level: 2, runs: [{ text: "deep number" }] },
  { id: "7", type: "number", level: 2, runs: [{ text: "deep number 2" }] },
  { id: "8", type: "todo", level: 1, checked: true, runs: [{ text: "done" }] },
  { id: "9", type: "todo", level: 1, checked: false, runs: [{ text: "open" }] },
  { id: "10", type: "bullet", level: 0, runs: [{ text: "two" }] },
  { id: "11", type: "number", level: 0, runs: [{ text: "first" }] },
  { id: "12", type: "number", level: 3, runs: [{ text: "skip to 3" }] },
  { id: "13", type: "number", level: 0, runs: [{ text: "second" }] },
  { id: "14", type: "quote", runs: [{ text: "Quoted " }, { text: "it", italic: true }] },
  { id: "15", type: "quote", runs: [{ text: "Second quote" }] },
  { id: "16", type: "code", language: "ts", text: "function f() {\n  return a < b && c;\n}" },
  { id: "17", type: "code", text: "\n  leading newline and trailing\n" },
  { id: "18", type: "divider" },
  {
    id: "19",
    type: "table",
    header: true,
    rows: [
      [[{ text: "Name" }], [{ text: "Qty", bold: true }]],
      [[{ text: "Apples" }], []],
      [[{ text: "x", link: "https://x.y" }], [{ text: "1\n2" }]],
    ],
  },
  { id: "20", type: "table", header: false, rows: [[[{ text: "a" }], [{ text: "b" }]]] },
  { id: "21", type: "image", src: "https://img.example/a.png", alt: 'An "image"' },
  {
    id: "22",
    type: "image",
    src: "data:image/png;base64,iVBORw0KGgo=",
    caption: [{ text: "Fig " }, { text: "1", bold: true }],
  },
  { id: "23", type: "paragraph", runs: [{ text: "Last" }] },
];

test("round trip blocksToHtml -> htmlToBlocks", () => {
  const strip = (bs: readonly Block[]) => bs.map((b) => ({ ...b, id: "" }));
  expect(htmlToBlocks(blocksToHtml(corpus))).toEqual(strip(corpus));
  expect(htmlToBlocks(blocksToHtml(corpus, { listNumbers: true }))).toEqual(strip(corpus));
});
