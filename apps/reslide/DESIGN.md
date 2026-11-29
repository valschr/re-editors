# Implementation design notes

How `plan.md` was implemented, where it was silent, and what was measured.
Settled decisions in plan.md are binding; this file never overrides them.

## Status by milestone (Nov 28, 2026)

| #   | Milestone                    | State                                                                                                                                     |
| --- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Setup                        | Done: workspace app, ESM + UMD + react builds, CI steps, size check (limit provisional, see below)                                        |
| 2   | Core model and operations    | Done: 14 ops, each tested valid / invalid with message / undo (`core/ops.test.ts`); a batch with one bad op changes nothing               |
| 3   | Lint                         | Done: five warning kinds, each tested (`core/lint.test.ts`); estimate checked against a browser (below)                                   |
| 4   | Rendering                    | Done: one renderer for canvas, strip and present mode; light and dark chrome; 200-slide profile below                                     |
| 5   | Editing                      | Done: every row of the plan's editing table has a component test (`ui/Reslide.test.tsx`, "editing table")                                 |
| 6   | Toolbar, notes, present mode | Done: every op has a UI path (toolbar, strip context menu, notes, title field)                                                            |
| 7   | pptx export                  | Written and checked structurally and with python-pptx; **not yet opened in PowerPoint, Keynote or Google Slides** (needs a person)        |
| 8   | Agent surface                | `opsSchema`, `opsToolSchema`, `AGENT_GUIDE`, fluent API, handle, error and warning messages; **not yet reviewed against real agent runs** |
| 9   | Docs and demo                | README, playground (`examples/demo`), `examples/umd.html`, artifact page, Pages step; **screenshots and video still missing**             |

## Measurements

From runs on Nov 28, 2026 (Node 26 on Apple silicon; Chrome 152 in the T3 Code preview).

**Bundle** (`vp run size` after `vp run build`):

| File                  | Raw       | Gzip     |
| --------------------- | --------- | -------- |
| `dist/reslide.umd.js` | 143.23 kB | 49.88 kB |
| `dist/index.js`       | 193.31 kB | 56.07 kB |
| `dist/core.js`        | 105.51 kB | 32.31 kB |
| `dist/react.js`       | 214.94 kB | 64.00 kB |
| `dist/styles.css`     | 10.94 kB  | 2.86 kB  |

`dist/artifact.html` (UMD inlined): 147.2 kB, 51.1 kB gzip. The CI limit in
`scripts/size.ts` is a provisional 56 kB until the owner sets one (plan.md).

**Scale target, 200 slides × 50 elements** (title + body placeholders and 48
text boxes and shapes per slide):

| What                                         | Result                                  |
| -------------------------------------------- | --------------------------------------- |
| `apply` of the 9,800-op batch that builds it | 72 ms (Chrome), 65 ms (Node)            |
| One `updateElement` on the full deck (Node)  | 0.47 ms                                 |
| `lint()` of the whole deck (Node)            | 12 ms                                   |
| `toPPTX()` (Node)                            | 149 ms, 437 kB file                     |
| Mount in Chrome                              | 17 ms; 16 thumbnails in the DOM         |
| Switch slide in Chrome (40 switches)         | median 9.9 ms, p90 10.7 ms, max 56.2 ms |
| Move an element in Chrome (30 updates)       | median 11.0 ms, max 11.7 ms             |
| Scroll the strip by 400 px (20 steps)        | median 12.5 ms, max 15.2 ms             |

Chrome timings run from the call until two `setTimeout(0)` turns plus a forced
layout have passed (the preview tab produced no animation frames, so this is
not a frame-by-frame profile). The one switch over 50 ms was the first. The
same test in happy-dom (`ui/perf.test.tsx`) guards against regressions.

**Overflow estimate vs. the browser.** 400 random text boxes and shapes (1-5
lines, bullets, levels, bold, every size, widths 300-1700 px) measured in
Chrome against `textFit` in `core/lint.ts`: the overflow verdict agreed on
**393 of 400 (98.3%)**; all 7 disagreements were false alarms (the estimate
said overflow, the browser did not), none missed an overflow. Height error:
median 0.0%, p10 −0.6%, p90 +17.2% (the estimate errs high, by design).

## Open questions (answered by proposal, not by the owner)

plan.md lists three open questions. The session ran without the owner, so the
build follows each proposal in the least binding way; all are easy to change.

1. **Themes**: the proposed four (light, dark, slate, warm), system fonts only.
2. **Generated ids in results**: yes. `changed.slides` is `[{ id, index }]`;
   `inserted` lists new slide ids in creation order.
3. **Shared kit**: not created, resheet not touched. Like redoc, re/slide copies
   what it shares (`zip.ts`, `suggest.ts`, `text.ts`, the inline Markdown
   parser, `delegate.ts`, the scripts) with a comment naming the source. One
   copy differs: `suggest.ts` `distance()` counts a swap of two adjacent
   letters as one edit, so `"titel"` suggests `"title"`. Port it to the other
   copies (or the kit) when the owner decides.

## Core

- **Model**: plain, immutable data (`core/model.ts`). Ops replace slide and
  element objects; the UI skips unchanged ones by identity, and `apply`
  computes `changed` by diffing object identity before and after the batch.
- **History**: like redoc, two primitives with recorded inverses
  (`spliceSlides`, `setDeckProps`); a failed batch runs its log backwards, so
  "one bad op changes nothing" holds by construction. Generated ids (`s<n>`,
  `e<n>`) are never reused, even after undo or a failed batch.
- **Ids**: slide ids are unique among slides; non-placeholder element ids are
  unique in the deck and may not be a role name. Placeholders use their role as
  id, unique per slide. Element ids accept the same pattern as redoc block ids
  (`^[a-z][a-z0-9-]{0,31}$`). A per-batch id set keeps big batches linear.
- **Text**: one paragraph per line. Blank lines are dropped, so a blank line
  cannot be stored (text-box Markdown is line based, not CommonMark blocks).
  A plain line that starts like a list item is escaped on the way out
  (`\- x`, `1\. x`).
- **Shape text style**: plan.md gives shapes `text` but no `style`; shapes and
  tables take the same `style` as text boxes (size, alignment, colour), because
  the badge in the plan's example needs a size. Text on a filled shape defaults
  to black or white by contrast with the fill.
- **setTheme**: `overrides` replace the previous overrides; omitting them clears
  them (overrides tuned for one theme rarely fit another).
- **setLayout**: placeholders move to the new layout's boxes and take its
  default text style; content of a role the new layout lacks becomes a plain
  element with a generated id; empty ones are dropped; new roles get empty
  placeholders.
- **Limits**: 1,000 slides, 500 elements per slide, 100,000 characters per text
  field, coordinates within ±20,000 px, tables up to 50 × 20. `apply` lists at
  most 100 warnings and reports the rest as `moreWarnings`.
- **Lines** run from the box's top-left to its bottom-right (w or h may be 0);
  other directions need flips (LATER.md).

## Lint

The estimate (`core/lint.ts`) wraps words greedily using average advances per
character class (narrow, lowercase, wide, uppercase, digits, space; sans or
serif; bold +6%; code as monospace) and the shared `TEXT_LAYOUT` constants:
16/8 px padding, line height 1.2, 0.25 em after each paragraph, 1.25 em list
indent per level. CSS (`.sl-p`), the canvas measurement and pptx use the same
constants. Warnings are only for slides the batch touched (all slides when the
theme changes). Overlap ignores empty placeholders and touching edges (2 px).

## UI

- **One write path**: every UI action builds ops (`ui/actions.ts` for paste
  and duplicate) and applies them with origin `"user"`; undo steps carry the
  current slide so undo brings the right slide back into view.
- **In-place text editing** (`TextEditor.tsx`): a contenteditable that uses the
  renderer's paragraph markup. Plain typing is left to the browser and read
  back with `domToParagraphs` on every input (one `setText` per input, merged
  into one undo step by `mergeKey`). Structural edits (Enter, Tab levels,
  Backspace on a list item, marks, links, paste, Markdown shortcuts) are done on
  the paragraphs (`textedit.ts`) and written back, so the DOM never drifts from
  the model. Changes from elsewhere (undo, an agent) re-render the editor and
  keep the caret where possible. Cmd/Ctrl+B with nothing selected applies to
  the whole element.
- **Pointer capture** retargets `dblclick` to the stage in Chrome, so the
  canvas remembers what the pointer went down on (found in the browser, fixed).
- **Snapping**: moves snap the selection's edges and centre to the slide edges
  and centre and to other elements' edges and centres within 6 screen px, with
  a guide; Alt turns it off. Resizes do not snap (LATER.md).
- **Clipboard**: re/slide data goes out as `application/x-reslide+json` plus
  text/plain, with an in-memory copy for browsers that drop custom types. Paste
  in the strip or with copied slides recreates slides with `slideToOps`;
  tab-separated text pastes as a table, other text as a text box, image files
  as images.
- **Strip** renders only the thumbnails in view (row height 106 px), so DOM
  size does not grow with the deck.
- **Present mode** asks for full screen when the page allows it; inside an
  artifact frame that may be refused, and the fixed overlay covers the frame.
- **Accessibility**: the strip is a listbox with `aria-activedescendant`, the
  canvas and editor have labels, present mode announces "Slide n of m".

## pptx

- One slide master with title and body placeholders and the theme's text
  styles; seven slide layouts (types `title`, `obj`, `twoObj`, `secHead`,
  `picTx`, custom for quote, `blank`) whose placeholders match the slides'
  `type`/`idx`; theme colours (dk1 text, lt1 background, dk2 muted, lt2
  surface, accent1 accent) and fonts (Arial or Georgia).
- Every element is written with explicit position and formatting (size,
  colour, font, alignment, insets, bullets), so the file does not depend on
  inheritance. Empty placeholders are written too: PowerPoint shows their
  prompt while editing and nothing in the show.
- Images: PNG, JPEG and GIF from `data:` URLs or `loadImage`; the size is read
  from the file header, `cover` crops with `srcRect`, `contain` shrinks the
  frame. SVG and WebP fail with a message naming the slide and element.
- Notes slides use a notes master with its own theme part, as PowerPoint expects.
- Checked: `core/pptx.test.ts` validates every XML part for well-formedness,
  every relationship target, every content type and every `r:id`; python-pptx
  opens `scripts/pptx-sample.ts`'s file and reports the right layouts,
  placeholder types, shapes and notes. **Still to do by hand** (plan.md): open
  `dist/sample.pptx` in PowerPoint, Keynote and Google Slides and record
  whether any of them asks to repair it.

## Not verified yet

- pptx in PowerPoint, Keynote and Google Slides (above).
- The agent surface against real agent runs (milestone 8).
- Screenshots and a short video for the README (milestone 9).
- The artifact page inside a real Claude artifact (it is built and checked to
  reference nothing external; the UMD smoke test drives the same bundle).
- Firefox and Safari: browser checks so far ran in Chrome only.
