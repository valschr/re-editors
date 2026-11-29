# Later

Ideas outside the v1 scope (see `plan.md`, "Not in v1"). Noted here instead of
built; each needs the owner's go-ahead.

## From the plan

- Charts, embedded spreadsheets, video, audio.
- Animations and transitions.
- Rotation, grouping, gradients, shadows, custom fonts.
- Aspect ratios other than 16:9.
- pptx import, PDF export, Markdown export.
- Comments, real-time collaboration.

## Noticed while building

- Lines only run from the top-left to the bottom-right of their box (no flips
  without rotation); a `flip` field or endpoint coordinates would fix it.
- Marquee (rubber-band) selection on the canvas.
- Snapping while resizing (moves snap; resizes do not).
- Table rows and columns: insert and delete from the UI (agents rewrite `cells`).
- Per-origin undo (resheet has it).
- Images as SVG or WebP in pptx (needs a raster fallback; export rejects them today).
- A presenter view with notes and a timer.
- Typing marks with a collapsed selection (Cmd/Ctrl+B with nothing selected
  bolds the whole element today, not the next typed text).
- Zoom on the canvas.
