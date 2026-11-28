# re/doc: build plan

Nov 28, 2026 · @Valentin

## Goal and scope

Build an open-source Preact document editor that AI agents can create and
edit reliably, and that people can edit like Google Docs or Notion. It must
run inside a Claude artifact as well as in a Preact or React app.

Read `STACK.md` at the repository root first; its rules apply here. resheet
(`apps/resheet`) is the reference implementation: copy its patterns, and move
code into `packages/kit` when re/doc needs it unchanged (see STACK.md, Shared
code).

Sections marked as decisions are settled. Anything under Open questions needs
the owner's answer before you rely on it.

**In v1**

- A document is a title plus a flat list of blocks
- Blocks: heading (levels 1–3), paragraph, bullet item, numbered item, to-do
  item (checkbox), quote, code block, divider, table (text cells), image
- Inline marks: bold, italic, strikethrough, inline code, link
- List and to-do items have an indent level (0–3)
- Find and replace
- Human editing: typing, selection within and across blocks, Markdown
  shortcuts, a `/` menu for block types, a floating toolbar for marks, drag to
  reorder blocks, copy and paste (plain text, Markdown and HTML in; Markdown
  and HTML out), undo and redo
- docx export
- Agent interface: JSON operations, a mirrored JS API, read-back as Markdown
  with block ids

**Not in v1** (put in LATER.md)

- Comments, suggestions, real-time collaboration
- Embedded spreadsheets, charts, mentions, footnotes, table of contents
- Page layout: page breaks, headers, footers, margins (docx export paginates)
- Colours, fonts, font sizes chosen by the user
- docx import, PDF export, Markdown and HTML file export

**Targets**

- 2,000 blocks (about 100 pages): typing stays under one frame per keystroke;
  report the measured numbers
- Zero runtime dependencies; Preact 11 and React 18+ as optional peers
- Bundle size goal for the UMD file (Preact included): measure at milestone 1,
  then set the CI limit with the owner. Report the real number.

## Settled decisions

| Topic | Decision | Reason |
| --- | --- | --- |
| Agent edit format | JSON operations, validated against a schema | Same as resheet |
| Addressing | Blocks with stable ids, chosen by the agent or generated; no character offsets | Offsets shift with every edit and agents get them wrong (the Google Docs API's weak spot); ids survive edits in the same batch |
| Structure | A flat list of blocks; lists are items with `level`, not nested trees | Easier for agents and for undo; Google Docs and Notion export work the same way |
| Text format | Inline Markdown in and out, stored as runs with marks | Models write Markdown fluently; docx needs runs |
| Small edits | `replaceText` finds text inside blocks | An agent fixes a typo without retyping or knowing offsets |
| Editor engine | Written from scratch on `contenteditable`, one editable element per block, input through `beforeinput` turned into operations | No ProseMirror or other runtime dependency; the model stays the source of truth |
| Embedding | No live resheet; tables are re/doc's own | Owner, Nov 28 2026 |
| Export | docx in v1 | Owner, Nov 28 2026 |
| Monorepo | `apps/redoc`, package `@valschr/redoc`, UMD global `Redoc`, CSS prefix `dc-` | STACK.md |
| Look | Notion-like single column (max width about 720 px), Docs-like toolbar on top, calmer | Familiar to most users |
| Tooling | Vite+, pnpm, TypeScript strict, Preact 11 | STACK.md |

## Architecture

```
apps/redoc/src/
  core/
    model.ts       document, block, run types
    ids.ts         id generation and validation
    markdown.ts    Markdown <-> blocks and runs (CommonMark subset plus GFM tables and task items)
    html.ts        HTML -> blocks (paste), blocks -> HTML (copy); string based, no DOM
    ops.ts         operation types, validation, executor, inverse ops
    text.ts        run editing: insert, delete, split, merge, toggle mark over a range
    find.ts        find and replace
    snapshot.ts    versioned JSON snapshot
    docx.ts        docx writer (zip from the kit)
    document.ts    public headless API
  ui/
    Redoc.tsx      top-level component
    Block.tsx      renders one block; the editable surface
    input.ts       beforeinput and key handling -> text operations
    selection.ts   DOM selection <-> model positions (block id + run offset)
    SlashMenu.tsx, FloatingToolbar.tsx, Toolbar.tsx, FindBar.tsx, LinkPopover.tsx
    styles.css
  index.ts, umd.ts, react/
```

**Rules** (from STACK.md, restated because they matter most)

- `core/` has no DOM and no Preact; Oxlint enforces it. Markdown and HTML
  parsing run in Node.
- The UI never mutates the model or keeps text the model does not have. Every
  keystroke becomes an operation; the block re-renders from the model.
- `apply(ops)` is atomic and records inverse operations. Typing is grouped
  into one undo step per word or pause (about 1 s), like Google Docs.
- Character positions exist only inside the UI and the text-editing helpers.
  They never appear in the agent interface.

## Data model

```ts
interface Doc {
  id: string;
  title: string;
  blocks: Block[];
}

type Block =
  | { id: string; type: "heading"; level: 1 | 2 | 3; runs: Run[] }
  | { id: string; type: "paragraph"; runs: Run[] }
  | { id: string; type: "bullet" | "number"; level: 0 | 1 | 2 | 3; runs: Run[] }
  | { id: string; type: "todo"; level: 0 | 1 | 2 | 3; checked: boolean; runs: Run[] }
  | { id: string; type: "quote"; runs: Run[] }
  | { id: string; type: "code"; language?: string; text: string }
  | { id: string; type: "divider" }
  | { id: string; type: "table"; header: boolean; rows: Run[][][] }
  | { id: string; type: "image"; src: string; alt?: string; caption?: Run[] };

interface Run { text: string; bold?: boolean; italic?: boolean; strike?: boolean; code?: boolean; link?: string }
```

**Notes**

- Generated ids are short and readable (`b1`, `b2`, …), never reused in a
  document. Agent-chosen ids must match `[a-z][a-z0-9-]{0,31}`.
- Adjacent runs with the same marks are always merged; the model has one
  normal form, so snapshots diff cleanly.
- Numbered items number themselves: consecutive `number` blocks at the same
  level form one list.
- Image `src` is a `data:` URL or an http(s) URL; the library fetches nothing
  itself at runtime.

## Agent interface

**Operations**

| `op` | Fields | Effect |
| --- | --- | --- |
| `insert` | `after?` or `before?` (block id), `markdown` or `blocks` | Inserts blocks; without a position, appends at the end. `markdown` can hold many blocks |
| `replace` | `block`, `markdown` or `blocks` | Replaces one block with one or more blocks; the first keeps the id |
| `update` | `block`, any of `type`, `level`, `checked`, `language`, `src`, `alt` | Changes a block's type or attributes, keeping its text where it fits |
| `delete` | `block`, or `from` and `to` (block ids, inclusive) |  |
| `move` | `block` or `from`/`to`, `after` or `before` |  |
| `replaceText` | `find`, `replace`, `block?`, `all?`, `matchCase?` | Replaces inside block text; fails if `find` is not found, and lists near matches |
| `mark` | `block`, `find`, any of `bold`, `italic`, `strike`, `code`, `link` | Sets marks on matching text; `false` removes one |
| `setCell` | `block`, `row`, `col`, `markdown` | 1-based row and column in a table |
| `tableRows` / `tableCols` | `block`, `insert` or `delete`, `at`, `count?` |  |
| `setTitle` | `title` |  |

Blocks given in operations carry their text as `markdown` (inline only)
instead of `runs`. Positions inside a batch refer to the document after the
earlier operations of that batch ran.

**Example**

```json
[
  {"op": "setTitle", "title": "Q3 review"},
  {"op": "insert", "markdown": "# Summary\n\nRevenue grew **12%** while costs stayed flat.\n\n## Next steps\n\n- [ ] Close the hiring plan\n- [ ] Send the board deck"},
  {"op": "replaceText", "find": "flat", "replace": "flat (−0.4%)"},
  {"op": "insert", "after": "b3", "blocks": [
    {"id": "risks", "type": "heading", "level": 2, "markdown": "Risks"}]}
]
```

**Reading back**

```ts
doc.read(): string;                    // Markdown with each block's id as a trailing comment: "## Next steps <!-- b4 -->"
doc.read({ from, to }): string;        // a block range; long documents truncate at 200 blocks and say so
doc.outline(): { id, level, text }[];  // headings only, the cheap way to find your place
doc.snapshot(): DocSnapshot;
```

The id comments are only in `read()` output. Markdown sent in operations must
not contain them; validation rejects it with a message saying so.

**Headless API**

```ts
const doc = createDoc(snapshot?);
doc.apply(ops): ApplyResult;
doc.undo(); doc.redo();
doc.subscribe(listener): () => void;
doc.toMarkdown(); doc.fromMarkdown(text);
doc.toDOCX(opts?): Promise<Uint8Array>;  // opts.loadImage(url) for http(s) images
```

**Fluent JS API** (builds the same operations)

```ts
doc.append("## Risks\n\n- Supplier delay");
doc.block("b4").after("Some text").setType("quote");
doc.replaceText("Q3", "Q4", { all: true });
```

**Results and errors**

- `apply` returns `{ ok: true, changed, inserted }` (inserted block ids in
  order, so an agent can address what it just wrote) or `{ ok: false,
  errors }`, with the same error shape as resheet.
- Errors name what is valid: `ops[2]: no block "b40". Last block is "b31";
  use doc.outline() or read() to find ids`.
- `replaceText` that matches nothing fails and suggests the closest text.
- `opsSchema` and `AGENT_GUIDE` (under 400 tokens, one example) are exported;
  a test keeps the README copy current.

**Component**

```tsx
<Redoc
  doc={doc}                 // or initialSnapshot={...}
  onChange={(snapshot, ops) => {}}
  readOnly={false}
  height={640}              // or "auto" to grow with content
/>
```

An imperative handle exposes `apply`, `snapshot`, `read` and `outline`.

## UI and design

**Layout**

1. Toolbar: undo, redo, block type, bold, italic, strikethrough, code, link,
   lists, to-do, quote, table, image, divider, find.
2. The document: title, then blocks in one centred column.
3. A floating toolbar over a text selection; a drag handle and `+` button
   beside the hovered block.

**Editing behaviour**

| Input | Behaviour |
| --- | --- |
| Typing, Backspace, Delete, Enter | As in Google Docs; Enter in an empty list item ends the list; Backspace at the start merges with the previous block |
| `# `, `## `, `### `, `- `, `1. `, `[] `, `> `, ` ``` `, `---` | Turn the block into that type |
| `/` | Block menu, filtered as you type |
| Tab, Shift+Tab | Change list level |
| Cmd/Ctrl+B, I, Shift+X, E, K | Bold, italic, strikethrough, code, link |
| Shift+arrows, drag, Cmd/Ctrl+A | Select within and across blocks; Cmd/Ctrl+A selects the block, then the document |
| Cmd/Ctrl+C, X, V | Copy and cut as Markdown and HTML; paste Markdown, HTML or plain text as blocks |
| Cmd/Ctrl+Z, Shift+Z | Undo, redo |
| Cmd/Ctrl+F, H | Find, replace |
| Drag handle | Reorder blocks |

**Visual rules**: shadcn tokens, host font, 16 px body text with 1.6 line
height, headings on a fixed scale, light and dark mode. Calm: no colours
except links, code background and the accent for selection and focus.

**Accessibility**: the editor is a labelled `textbox` with `aria-multiline`;
blocks keep semantic elements (`h1`–`h3`, `ul`/`ol`, `blockquote`, `pre`,
`table`); the to-do checkbox is a real checkbox.

## docx export

- Headings use Word's built-in Heading 1–3 styles, so Word's navigation pane
  works; lists use numbering definitions with levels; to-do items export as
  ☐ and ☑ characters; code uses a monospace style; tables, links and images
  map to their WordprocessingML equivalents.
- Images from `data:` URLs are embedded; http(s) images need `opts.loadImage`,
  otherwise export fails with a clear error naming the block.
- Done when the file opens without repair prompts in Word, Google Docs and
  Pages; check by hand and record it.

## Packaging

Same as resheet (STACK.md, One way to build): ESM entries `.`, `/core`,
`/react`, `/styles.css`; UMD with Preact bundled and CSS injected, global
`Redoc` with `mount(el, props)`; type declarations; scripts `size`,
`smoke:umd`, `pack:check`, `artifact`, `demo:build`. Demo at
`apps/redoc/examples/demo` with an agent console, saved to localStorage.

## Milestones

Each milestone ends with passing tests and a short note on what was built,
measured numbers, and deviations from this plan.

1. **Setup**: `apps/redoc` in the workspace, build to ESM and UMD, CI and the
   size check. Done when an empty component builds and CI is green.
2. **Core model, Markdown, operations**: model, ids, runs, Markdown in and
   out, ops, history, snapshot, `read()` with ids. Done when every operation
   has a valid case, an invalid case and its undo; Markdown round trips a
   corpus of real documents (record which constructs are lossy).
3. **Rendering**: blocks render from the model, light and dark. Done when
   2,000 blocks render and scroll without long frames (report the profile).
4. **Typing**: the editing engine on `contenteditable`: input, selection
   mapping, Enter, Backspace, marks, Markdown shortcuts, undo grouping. This
   is the riskiest milestone; test it in Chrome, Safari and Firefox, including
   IME composition (Japanese, Korean) and spell-check replacement. Done when
   every row of the editing table has a component test and the manual browser
   matrix is recorded.
5. **Structure editing**: cross-block selection, delete across blocks, slash
   menu, drag to reorder, tables, images, clipboard with Markdown and HTML.
6. **Toolbar and find**: everything an agent can do with operations can be
   done by hand.
7. **docx export**: done as defined above.
8. **Agent surface**: `opsSchema`, `AGENT_GUIDE`, fluent API, handle, error
   messages reviewed against real agent runs.
9. **Docs and demo**: README with screenshots and a short video, demo on
   GitHub Pages, artifact page verified.

## Open questions

1. Milestone 4 decides whether one-editable-per-block holds up for selection
   across blocks. If it does not, the fallback is one `contenteditable` for
   the whole document with the same model. Report findings before milestone 5.
2. Should the code block have syntax highlighting? Proposal: no in v1
   (LATER.md); keep `language` for export.
3. Shared kit: the batch engine, history and find logic should move to
   `packages/kit` if they fit unchanged. Confirm before changing resheet.
