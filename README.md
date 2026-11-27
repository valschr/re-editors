<img src="assets/icon.svg" width="64" height="64" alt="">

# resheet

An agent-first spreadsheet component for Preact. AI agents edit it with JSON
operations; people edit it like a normal spreadsheet. Work in progress — see
[plan.md](plan.md).

## Development

Requires Node 26 and pnpm. Tooling is [Vite+](https://viteplus.dev) (`vp`).

```sh
pnpm install
pnpm exec vp check        # format, lint, type check
pnpm exec vp test         # unit and component tests
pnpm exec vp run dev      # demo app
pnpm exec vp run build    # dist/: ESM, types, styles.css, resheet.umd.js
pnpm exec vp run size     # gzip size report
```

With the global `vp` CLI installed, drop the `pnpm exec` prefix.

## License

MIT
