# Implementation design notes

How `plan.md` is implemented, where the plan was silent, and where it had to
change. `plan.md` stays the spec. Agents working on the code follow these.

## Status by milestone (Nov 28, 2026)

| Milestone          | State                         | Notes                                                                                                 |
| ------------------ | ----------------------------- | ----------------------------------------------------------------------------------------------------- |
| 1 Setup            | Done                          | Builds ESM, UMD and types. CI steps added. UMD size limit provisional (see Sizes)                     |
| 2 Core             | Done                          | Every op has valid, invalid and undo tests; Markdown round trips 300 random documents                 |
| 3 Rendering        | Done in happy-dom             | 2,000 blocks render. No browser frame profile yet (see Not verified)                                  |
| 4 Typing           | Done in happy-dom             | Every editing-table row has a component test. Browser and IME matrix not run (see Not verified)       |
| 5 Structure        | Done                          | Block selection, slash menu, drag to reorder, tables, images, clipboard                               |
| 6 Toolbar and find | Done                          | Find highlights use the CSS Custom Highlight API where available                                      |
| 7 docx             | Written, not verified in Word | 16 tests check the package; opening it in Word, Google Docs and Pages is still to do by hand          |
| 8 Agent surface    | Done                          | `opsSchema`, `opsToolSchema`, `AGENT_GUIDE`, fluent API, handle. Not reviewed against real agent runs |
| 9 Docs and demo    | Partly                        | README, demo, artifact page. No screenshots or video yet                                              |

## Measurements (from runs on Nov 28, 2026, Node 26, Apple silicon)

- Tests: 166 in 11 files (`vp test`); resheet's 823 still pass.
- Sizes (`vp run size`): UMD 53.87 kB gzip (160.87 kB raw) with Preact, core,
  UI and CSS. `core.js` 38.83 kB gzip, `index.js` 65.07 kB gzip with its
  chunks, `styles.css` 2.66 kB gzip. `dist/artifact.html` 55.1 kB gzip.
- The CI limit in `scripts/size.ts` is set to 60 kB provisionally. plan.md asks
  the owner to set it after this first measurement.
- Core with 2,000 blocks: one `insert` of 2,000 blocks from Markdown took 7.3 ms
  to 37.8 ms (across runs); one `update` op on block 1,500 took 0.19 to 0.30 ms.
- UI with 2,000 blocks, in happy-dom (no layout or paint, so this is only an
  upper bound on script cost, not a frame time): first render 452 to 497 ms;
  typing in block 1,500 took 2.03 ms per keystroke including the Preact
  commit. Before the container registry (below) it was 25.1 ms.

## Not verified yet (needs a real browser or the owner)

- The browser matrix from milestone 4: Chrome, Safari, Firefox, IME (Japanese,
  Korean) and spell-check replacement were tested only through simulated DOM
  events in happy-dom. The code paths exist (`beforeinput` with
  `getTargetRanges`, composition read back at `compositionend`).
- A frame profile of 2,000 blocks in a browser.
- docx opening without repair prompts in Word, Google Docs and Pages. Run
  `vpx scripts/docx-sample.ts` to write `dist/sample.docx` with every block type.
  macOS `textutil` reads it without errors.
- Error messages against real agent runs (milestone 8).
- README screenshots and video, GitHub Pages deploy of the demo.

## Open question 1: one editable per block (finding)

The plan keeps one `contenteditable` per block and asks for a report before
milestone 5. Browsers cannot extend a native selection from one editing host
into another, so a text selection can't start in one block and end in another.
Implemented instead, as Notion does it:

- Dragging the mouse from one block into another switches to **block
  selection** (whole blocks highlighted). Shift+Up/Down on the first or last
  line, Escape, Cmd/Ctrl+A twice, the drag handle and Shift+click do the same.
- Block selection supports Delete/Backspace, copy, cut, paste over, typing to
  replace, Tab to indent lists, marks (Cmd/Ctrl+B/I/E on all text), the type
  menu, and dragging to move.
- Not possible: selecting part of one block's text through part of another's.
  If the owner wants Google Docs-style partial cross-block selection, the
  fallback in the plan (one `contenteditable` for the document, same model)
  is the way; `dom.ts` and `editor.ts` already address text by path and
  offset, so the change is mostly in selection reading and rendering.

## Core

- **Undo log.** Ops mutate state only through `spliceBlocks` and `setTitle`
  (`history.ts`), which record inverse closures. A failed batch runs the log
  backwards; undo does the same and records the redo log. Undo restores
  positions by index, so there is **no per-origin undo** (resheet has one):
  undoing an older step out of order would apply stale indices. The UI and the
  handle undo the last step, whoever made it.
- **Generated ids** are `b<n>`. `nextId` is in the snapshot and never goes
  down (not even on undo), so an id an agent saw is never given to a different
  block later. An agent-chosen `b7` moves the counter past 7. A failed batch
  gives back the ids it would have used.
- **Typing groups.** `apply(ops, { mergeKey, mergeMs = 1000, meta })` merges
  into the previous step when the key matches within the window. The UI's key
  changes after whitespace, on a caret jump, or in another container, which
  gives one undo step per word or pause. `meta.before/after` store the
  selection; undo restores `before`, redo `after`.
- **`ApplyResult`** is `{ ok, changed, inserted, deleted }`. `deleted` is an
  addition to the plan's shape (it reports consequences, STACK.md §1). A moved
  block counts as changed, not as deleted and inserted.
- **`runs` in ops.** The plan says ops carry text as Markdown. The UI needs
  exact runs (Markdown cannot keep, for example, a space at the end of a bold
  run while you type), so `update`, block specs and `setCell` also accept
  `runs`, and images `captionRuns`. `text` (plain, no parsing) is accepted
  too. `opsSchema` and `AGENT_GUIDE` leave `runs` out: it is the UI's write
  path, not part of the agent interface.
- **`update` type changes** keep text between text types and code. A text
  block with text cannot become a divider; tables convert to nothing else
  (the error suggests `replace`); a text block becomes an image only with
  `src`, and its text becomes the caption.
- **`replaceText` and `mark` without `all`** must match exactly once; more
  matches fail with `ambiguous` and list the blocks. The plan only said
  "fails if not found"; replacing the first match silently could edit the
  wrong place. `replace` is plain text and takes the marks of the first
  replaced character. Searches cover text blocks, code, table cells and
  captions. Not-found errors suggest a match ignoring case and whitespace,
  then the closest word window by edit distance (capped at 20,000 windows).
- **`tableRows` / `tableCols`** take `action: "insert" | "delete"` (the plan's
  "insert or delete" field), 1-based `at` and `count`. Insert puts new rows
  before `at`; `at = rows + 1` appends. Deleting every row or column is an
  error that points to `delete`.
- **`read()`**: trailing `<!-- id -->` on single-line blocks; code and tables
  get the comment on the line before. An empty paragraph reads as
  `<!-- b9: empty -->`. The full read starts with `<!-- title: ... -->`.
  `parseMarkdown` understands all three, so `fromMarkdown(read())` keeps ids
  (ops reject id comments, as the plan says).
- **Errors** follow resheet's shape `{ index, op, code, message }` with
  `ops[i]:` prefixes. Shape errors are reported for every op at once; the
  first execution error stops the batch.

## Markdown (lossy cases, recorded as the plan asks)

Round trips are exact for the random corpus in `markdown.test.ts` (300
documents with every block type, nested lists and marks). Known losses:

- Whitespace at the edges of a marked run moves outside the delimiters
  (`**bold **` cannot be written); leading and trailing whitespace of a block
  and of each line is dropped.
- A newline inside inline code becomes a line break between two code spans.
- `header: false` tables come back with a header (GFM tables always have one).
- Heading levels 4-6 become 3; numbered lists restart at 1 (start numbers are
  not kept); list items with several paragraphs become an item plus
  paragraphs; lists inside quotes and table cells flatten to text.
- Inline images become links; HTML in Markdown is text; entities are not
  decoded (`&amp;` stays as typed).
- Bare `http(s)://` and `mailto:` URLs become links (GFM autolinks); a plain
  URL in text is written with an escaped colon so it stays text.

## HTML and docx (written by sub-agents, reviewed)

- `html.ts` maps Google Docs (the `font-weight:normal` wrapper, styled spans,
  `aria-level`), Notion and GitHub task lists, VS Code code copies and Word's
  list markers. Losses: underline, colours, sizes, `rowspan`, images inside
  cells, empty blocks.
- `docx.ts`: A4 with 1-inch margins; built-in Title, Heading1-3, Quote, Code,
  Caption and Hyperlink styles; one numbering instance per numbered list so
  Word's numbers match `listNumbers`; to-dos as ☐/☑ (checked struck through);
  images read their size from the PNG, JPEG or GIF header (96 dpi) and fit the
  6.27-inch text width; SVG and WebP throw `DocxError` naming the block.
  `loadImage` is used for every non-`data:` source.
- `zip.ts` is a copy of resheet's zip writer extended to binary entries.
  `suggest.ts` copies resheet's edit distance. Both should move to
  `packages/kit` once the owner confirms (plan.md open question 3); resheet was
  not changed.

## UI

- **Rendering.** Each text container (block text, table cell, caption) is an
  element whose children are built from runs by `dom.ts`, not by Preact
  (`Editable` renders the empty element; a layout effect fills it, skipping
  when the runs object is unchanged). After an op, `Editor.onDocChange`
  re-renders the changed containers in the same task and sets the selection,
  so there is no gap between the keystroke and the DOM. Blocks are immutable,
  so `BlockItem` (a `Component` with `shouldComponentUpdate`, avoiding
  `preact/compat`) skips unchanged blocks.
- **Container registry.** Editables register their element by path key with
  the editor; lookups use the map, not `querySelector` (which cost about 20 ms
  per keystroke at 2,000 blocks in happy-dom after each DOM change).
- **Input.** `beforeinput` is cancelled for every input type and turned into
  ops (insertText, replacement text with target ranges, paragraph, line
  break, the delete family by grapheme, word and line, format*, history*).
  Composition is never cancelled: at `compositionend` the editor reads the
  container's DOM text, diffs it against the model and applies one insert.
  The container is not re-rendered while composing, even for agent edits.
- **Lists** render flat items with `--dc-level` padding, grouped into `ul`/`ol`
  elements for semantics (bullets and to-dos share `ul`). Numbers come from
  `listNumbers` (1., a., i. by level), bullets •, ◦, ▪.
- **Enter at the start** of a non-empty block inserts an empty block above, so
  the text keeps its id. Enter in code adds a newline; on an empty last line it
  leaves the block; Cmd/Ctrl+Enter always leaves. Enter in a table cell moves
  down (adding a row at the end); in a caption it adds a paragraph.
- **Backspace at the start**: outdent a list item, then turn the block into a
  paragraph, then merge into the block above (code blocks only when empty;
  dividers and images above get selected first, a second Backspace deletes).
- **Shortcuts** run as a second undo step after the typed character, so undo
  brings back the literal `# `. Shortcuts apply to paragraphs (plus `[] ` in a
  bullet).
- **Copy inside a block** writes plain text when the selection has no marks
  and inline Markdown when it has; the plan says Markdown, but escaping plain
  text (`a\*b`) when pasting into other apps was worse. Block copies are
  Markdown. Both also write HTML and a lossless `application/x-redoc+json`.
- **Paste**: our JSON first, then HTML, then text. Text that looks like
  Markdown is parsed as Markdown; one line pastes inline; several lines become
  paragraphs. Pasting blocks into a block splits it and joins the first and
  last pasted blocks with the text around the caret (one `replace` op).
  Code blocks, cells and captions take plain text.
- **Find** highlights with `CSS.highlights` (Chrome 105+, Safari 17.2+,
  Firefox 140+) and never changes the DOM; without the API, matches are still
  counted, stepped through and scrolled to.
- **Links** open with Cmd/Ctrl+click while editing and a plain click when
  read-only; a bubble over the caret shows the URL with edit and remove.
- **UI-created blocks** take generated ids from `ApplyResult.inserted`, so a
  person and an agent see the same `b<n>` ids.
- **Readonly** turns off editing, the toolbar and the gutter; the handle still
  applies ops (as in resheet).
