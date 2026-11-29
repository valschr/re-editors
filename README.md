<h1 align="center">re/ editors</h1>

<p align="center">
  <strong>Agent-first editors for sheets, documents and slides.</strong><br>
  AI agents change them with small, validated JSON operations; people edit them like the tools they already know.<br>
  Preact, React, a plain <code>&lt;script&gt;</code> tag or a single HTML file. Zero runtime dependencies.
</p>

<p align="center">
  <a href="https://valschr.github.io/re-editors/"><strong>Live demos</strong></a> ·
  <a href="STACK.md">How the stack thinks</a>
</p>

| Product                  | What it is                                                                   | Export | Package                                                                      | Demo                                                 |
| ------------------------ | ---------------------------------------------------------------------------- | ------ | ---------------------------------------------------------------------------- | ---------------------------------------------------- |
| [re/sheet](apps/resheet) | Spreadsheet with 42 Excel functions, tags, filters, sorting and freeze panes | xlsx   | [`@valschr/resheet`](https://www.npmjs.com/package/@valschr/resheet) (0.4.0) | [sheet](https://valschr.github.io/re-editors/sheet/) |
| [re/doc](apps/redoc)     | Document editor with blocks, Markdown in and out, tables and images          | docx   | `@valschr/redoc` (not yet published)                                         | [doc](https://valschr.github.io/re-editors/doc/)     |
| [re/slide](apps/reslide) | Slide editor with named layouts, themes and layout warnings for agents       | pptx   | `@valschr/reslide` (not yet published)                                       | [slide](https://valschr.github.io/re-editors/slide/) |

## What they share

- **Operations, not offsets.** Every edit is a JSON operation. A batch is atomic
  and one undo step, and errors say what to fix (with "did you mean").
- **Stable ids** for anything an agent refers to across calls.
- **Read back without a screenshot.** `read()` returns compact text or JSON
  (a range, a document with ids, a deck outline), so an agent checks its work.
- **A headless core** with no DOM, so it runs in Node, in tests or inside an
  agent's tool, plus a thin Preact UI and a React wrapper.
- **One file when needed.** Each ships a UMD build that works from `file://`
  and inside an HTML artifact.

[STACK.md](STACK.md) has the full philosophy and the rules every product follows.

## Development

A pnpm workspace with one app per folder under [`apps/`](apps). Requires Node 26
and pnpm. Tooling is [Vite+](https://viteplus.dev) (`vp`).

```sh
pnpm install                 # every app
pnpm exec vp check           # format, lint and type check the whole workspace
pnpm exec vp run -r test     # every app's tests
pnpm exec vp -C apps/redoc run dev   # one app's playground
```

The Pages site is [`pages/index.html`](pages/index.html) plus each app's
playground, deployed by [`.github/workflows/pages.yml`](.github/workflows/pages.yml).

## License

MIT, see [LICENSE](LICENSE).
