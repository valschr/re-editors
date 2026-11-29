<p align="center">
  <img src="https://raw.githubusercontent.com/valschr/resheet/main/assets/logo.svg" width="72" height="72" alt="">
</p>

# resheet workspace

A pnpm workspace with one app per folder under [`apps/`](apps).

| App                            | What it is                                                                                                                                                                        |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`apps/resheet`](apps/resheet) | [`@valschr/resheet`](https://www.npmjs.com/package/@valschr/resheet): an agent-first spreadsheet component for Preact and React. [Live demo](https://valschr.github.io/resheet/). |
| [`apps/redoc`](apps/redoc)     | re/doc (`@valschr/redoc`, not yet published): an agent-first document editor for Preact and React, with docx export.                                                              |
| [`apps/reslide`](apps/reslide) | re/slide (`@valschr/reslide`, not yet published): an agent-first slide editor for Preact and React, with pptx export.                                                             |

## Development

Requires Node 26 and pnpm. Tooling is [Vite+](https://viteplus.dev) (`vp`).

```sh
pnpm install                 # every app
pnpm exec vp check           # format, lint and type check the whole workspace
pnpm exec vp run -r test     # every app's tests
pnpm exec vp -C apps/resheet run dev   # one app's script
```

## License

MIT, see [LICENSE](LICENSE).
