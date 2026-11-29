# Later

Ideas outside the v1 scope (see `plan.md`, "Not in v1"). Noted here instead of
built; each needs the owner's go-ahead.

## From the plan

- Comments, suggestions, real-time collaboration.
- Embedded spreadsheets, charts, mentions, footnotes, table of contents.
- Page layout: page breaks, headers, footers, margins.
- Colours, fonts and font sizes chosen by the user.
- docx import, PDF export, Markdown and HTML file export.
- Syntax highlighting in code blocks (open question 2; `language` is kept for export).

## Noticed while building

- Partial text selection across blocks (needs one `contenteditable` for the
  document; see DESIGN.md, open question 1).
- Per-origin undo (resheet has it). Needs inverses that do not depend on
  positions, for example by block id.
- Inline Markdown shortcuts while typing (`**bold**`, `` `code` ``, `[x](url)`).
- Image resizing and alignment; captions for tables.
- Pasting images from the clipboard (dropping image files works).
- Virtualized rendering for documents much larger than 2,000 blocks
  (`content-visibility: auto` is used today).
- Numbered lists that start at a number other than 1.
- A table cell selection that spans cells, and column resizing.
