<h1 align="center">re/doc</h1>

<p align="center">
  <strong>An agent-first document editor.</strong><br>
  AI agents edit it with JSON operations; people edit it like Google Docs or Notion.<br>
  Preact, React, a plain <code>&lt;script&gt;</code> tag or an HTML artifact. Zero runtime dependencies.
</p>

<p align="center">
  <a href="https://valschr.github.io/re-editors/doc/"><strong>Live demo</strong></a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#operations">Operations</a> ·
  <a href="#reading-back">Reading back</a> ·
  <a href="#agent-guide">Agent guide</a>
</p>

> Part of the re/ family with [re/sheet](../resheet) and [re/slide](../reslide). Package:
> `@valschr/redoc` (not yet published). Screenshots and a short video come with the first release.

## Why re/doc

Rich-text editors are built for people and give agents character offsets that
shift with every edit. re/doc starts from the agent: a document is a title plus
a flat list of blocks with stable ids, text goes in and out as Markdown, and
every change is a small, validated JSON operation. Errors say how to fix the
call. The editor on top is a calm, Notion-like single column where every
keystroke becomes the same kind of operation.

```json
[
  { "op": "setTitle", "title": "Q3 review" },
  {
    "op": "insert",
    "markdown": "# Summary\n\nRevenue grew **12%** while costs stayed flat.\n\n## Next steps\n\n- [ ] Close the hiring plan\n- [ ] Send the board deck"
  },
  { "op": "replaceText", "find": "flat", "replace": "flat (−0.4%)" },
  {
    "op": "insert",
    "after": "b3",
    "blocks": [{ "id": "risks", "type": "heading", "level": 2, "markdown": "Risks" }]
  }
]
```

## Features

**For agents**

- Blocks with stable ids, chosen by the agent or generated (`b1`, `b2`, …, never reused)
- Text as Markdown in and out; `read()` returns Markdown with each block's id as a comment
- `replaceText` and `mark` find text inside blocks, so typos are fixed without offsets
- Atomic batches: one bad op changes nothing; each batch is one undo step
- Errors that name the fix: `ops[0]: no block "b40". Last block is "b31"; use doc.outline() or read() to find ids`, `"Revenu grow" not found. Closest: "Revenue grew" in "b2".`
- `AGENT_GUIDE` (under 400 tokens) and `opsSchema` / `opsToolSchema` for tool definitions
- A headless core (`@valschr/redoc/core`) that runs in Node with no DOM, with docx export

**For people**

- Headings, paragraphs, bulleted, numbered and to-do lists with four indent levels, quotes, code blocks, dividers, tables and images
- Bold, italic, strikethrough, inline code and links; a toolbar on top and a formatting bar over selections
- Markdown shortcuts (`# `, `- `, `1. `, `[] `, `> `, ` ``` `, `---`) and a `/` menu
- Selecting, copying, cutting, deleting and dragging whole blocks; copy and paste as Markdown and HTML (Google Docs, Notion, GitHub, VS Code)
- Undo and redo grouped by word, find and replace (Cmd/Ctrl+F, H)
- Light and dark themes that follow shadcn/ui CSS variables
- docx export with real Word headings, numbered lists, tables and images

## Quick start

```sh
npm install @valschr/redoc preact
```

```tsx
import { createDoc, Redoc } from "@valschr/redoc";
import "@valschr/redoc/styles.css";

const doc = createDoc();
doc.apply({ op: "insert", markdown: "# Hello\n\nStart typing." });

export function App() {
  return <Redoc doc={doc} height={640} onChange={(snapshot) => save(snapshot)} />;
}
```

React: `import { Redoc } from "@valschr/redoc/react"` (Preact is bundled in).
Script tag or artifact: load `dist/redoc.umd.js`, then
`const editor = Redoc.mount(el, { height: 640 })`; `editor.apply(...)`.

Headless, in Node or an agent's tool:

```ts
import { createDoc } from "@valschr/redoc/core";
const doc = createDoc();
const res = doc.apply([{ op: "insert", markdown: "## Plan\n\n1. Draft\n2. Review" }]);
// res = { ok: true, changed: ["b1","b2","b3"], inserted: ["b1","b2","b3"], deleted: [] }
doc.read(); // "## Plan <!-- b1 -->\n\n1. Draft <!-- b2 -->\n2. Review <!-- b3 -->"
const bytes = await doc.toDOCX();
```

## Operations

| `op`                      | Fields                                                                                                        | Effect                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `insert`                  | `after?` or `before?`, `markdown` or `blocks`                                                                 | Inserts blocks; without a position, at the end                                 |
| `replace`                 | `block`, `markdown` or `blocks`                                                                               | Replaces one block with one or more; the first keeps the id                    |
| `update`                  | `block`, any of `type`, `level`, `checked`, `language`, `markdown`, `text`, `header`, `src`, `alt`, `caption` | Changes a block's type, attributes or text, keeping the text where it fits     |
| `delete`                  | `block`, or `from` and `to`                                                                                   |                                                                                |
| `move`                    | `block` or `from`/`to`, `after` or `before`                                                                   |                                                                                |
| `replaceText`             | `find`, `replace`, `block?`, `all?`, `matchCase?`                                                             | Plain-text replacement that keeps marks; without `all`, `find` must match once |
| `mark`                    | `block`, `find?`, `all?`, any of `bold`, `italic`, `strike`, `code`, `link`                                   | Sets marks (`false` removes); whole block text when `find` is omitted          |
| `setCell`                 | `block`, `row`, `col`, `markdown`                                                                             | 1-based                                                                        |
| `tableRows` / `tableCols` | `block`, `action` (`insert`/`delete`), `at`, `count?`                                                         |                                                                                |
| `setTitle`                | `title`                                                                                                       |                                                                                |

Block objects in `blocks`: `{ id?, type, level?, checked?, language?, markdown?, text?, header?, rows?, src?, alt?, caption? }`.
Positions inside a batch refer to the document after the earlier ops of that batch.

## Reading back

```ts
doc.read(); // whole document; truncates at 200 blocks and says how to continue
doc.read({ from, to }); // a block range
doc.outline(); // [{ id, level, text }] for headings
doc.snapshot(); // versioned JSON
doc.toMarkdown(); // Markdown without ids
```

Fluent API (builds the same operations): `doc.append("## Risks")`,
`doc.block("b4").after("Some text").setType("quote")`,
`doc.replaceText("Q3", "Q4", { all: true })`.

## Agent guide

Put this in the system prompt (exported as `AGENT_GUIDE`):

<!-- AGENT_GUIDE:START (generated by `vp run readme:guide`) -->

```text
Ops: a JSON array, run in order as one atomic batch.
A document is a title plus a flat list of blocks with stable ids.
read() gives Markdown with ids as comments: "## Plan <!-- b4 -->"; outline() lists headings.
Never put id comments in Markdown you send.
Text is Markdown: **bold** *italic* ~~strike~~ `code` [link](url); headings #-###, lists (- , 1. , - [ ] ) indent 0-3, > quotes, fenced code, ---, GFM tables, ![alt](url "caption").
insert markdown|blocks after?|before?(id; else at end) | replace block markdown|blocks (first keeps id)
update block type? level? checked? language? markdown? (keeps text) | delete block|from,to | move block|from,to after|before
replaceText find replace block? all? matchCase? (find must match once unless all; plain text keeps marks)
mark block find? bold? italic? strike? code? link?(url|false)
setCell block row col markdown (1-based) | tableRows/tableCols block action(insert|delete) at count? | setTitle title
blocks: [{"id":"risks","type":"heading","level":2,"markdown":"Risks"}] (your ids: a-z 0-9 -)
Returns {ok:true,changed,inserted,deleted} (inserted ids in order) or {ok:false,errors}.
Example:
[{"op":"insert","markdown":"## Next steps\n\n- [ ] Send the deck"},{"op":"replaceText","find":"deck","replace":"board deck"}]
```

<!-- AGENT_GUIDE:END -->

## Component

```tsx
<Redoc
  doc={doc} // or initialSnapshot={...}
  onChange={(snapshot, ops, { source, origin }) => {}}
  readOnly={false}
  height={640} // or "auto" (default) to grow with the content
  toolbar
/>
```

The `ref` gives a handle: `apply`, `snapshot`, `read`, `outline`, `undo`,
`redo`, `flash(ids)` (highlight what an agent changed), `select(id)`, `focus`.

## Keyboard

| Keys                         | Action                                                        |
| ---------------------------- | ------------------------------------------------------------- |
| Enter, Shift+Enter           | New block (ends an empty list item), line break               |
| Backspace at the start       | Outdent, then back to text, then merge with the block above   |
| Tab, Shift+Tab               | List level; next cell in tables; indent in code               |
| Cmd/Ctrl+B, I, Shift+X, E, K | Bold, italic, strikethrough, code, link                       |
| Cmd/Ctrl+Z, Shift+Z          | Undo, redo                                                    |
| Cmd/Ctrl+A                   | Block text, then all blocks                                   |
| Escape, Shift+Up/Down        | Select blocks (then Delete, copy, cut, type to replace, drag) |
| Cmd/Ctrl+F, H                | Find, replace                                                 |

## License

MIT
