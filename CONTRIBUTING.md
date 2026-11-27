# Developer Guide

The CLI and the Zotero plugin share the same TypeScript search, ranking, and BibTeX core. Run all commands below from the repository root. The CLI targets Node.js 20+, and both clients are actively tested with Node.js 26 and pnpm 12.

```bash
pnpm install --frozen-lockfile
pnpm run dev --help
pnpm test
pnpm typecheck
pnpm build
node dist/main.js config-defaults
```

## Where to Work

| Area | Key files | How to verify |
|---|---|---|
| CLI commands, PDF extraction, or `.bib` updates | `src/cli.ts`, `src/pdf.ts`, `src/metadata.ts`, `src/bibtex-file.ts` | Run the root checks above. Try `pnpm run dev metadata paper.pdf` on a local PDF. |
| Interactive terminal selector | `src/selection*.ts`, `src/clipboard.ts` | `pnpm exec vitest run tests/selection.test.ts tests/cli.test.ts` |
| Shared search, ranking, and BibTeX formatting | `src/search.ts`, `src/ranking.ts`, `src/bibtex.ts` | Run both the root test suite and the Zotero host tests. |
| Zotero menus, preferences, selector UI, or item updates | `zotero-plugin/src/`, `zotero-plugin/addon/` | Build the pinned scaffold, run the host tests, then build the installable XPI. See the [plugin build guide](zotero-plugin/README.md#build-from-source) and [Zotero host tests](docs/TESTING.md#zotero-host-tests). |

`refs/zotero-plugin-template/` is kept as a structural reference, while the plugin build and test scripts load tooling from `refs/zotero-plugin-scaffold/`. Both reference checkouts and the local Zotero binary are ignored by Git.

## Engineering Guidelines

- Keep runtime code, build scripts, skills, and CLI behavior completely independent of Paperlib packages, lifecycles, or hooks.
- Do not wire Grok search into the CLI, plugin, or library API; it may only be used as a development-time research aid.
- Do not add silent fallbacks, fake success paths, swallowed errors, or artificial limits to hide real failures.
- Surface genuine network, HTTP, and parsing errors as exceptions or `sourceErrors` for both built-in and custom sources.
- Whenever user-visible behavior changes (CLI options, config keys, JSON shapes, source behavior, or Zotero UI), update tests and both English and Chinese docs in the same change.
- Never commit API keys, tokens, cookies, private PDFs, or logs containing secrets.

## Additional Verification

- **CLI binaries**: run `make binary` for the current platform or `make build-binaries` for all targets.
- **Live PDF search**: run `make test-e2e` with the three local samples expected by `scripts/e2e-pdfs.ts`.
- **Docs**: run `git diff --check`.

For more details, see [Architecture](docs/ARCHITECTURE.md), [Configuration](docs/CONFIGURATION.md), [Testing](docs/TESTING.md), and [Releasing](RELEASING.md).
