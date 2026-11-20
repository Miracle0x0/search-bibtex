# Developer guide

The CLI and Zotero plugin share the TypeScript code for search, ranking and BibTeX formatting. Run the commands below from the repository root. The CLI targets Node.js 20 or newer. Node.js 26 and pnpm 12 are the tested development combination for both clients.

```bash
pnpm install --frozen-lockfile
pnpm run dev --help
pnpm test
pnpm typecheck
pnpm build
node dist/main.js config-defaults
```

## Where to work

| Change | Entry points | Verification |
|---|---|---|
| CLI commands, PDF extraction or BibTeX file updates | `src/cli.ts`, `src/pdf.ts`, `src/metadata.ts`, `src/bibtex-file.ts` | Run the root checks above. Use `pnpm run dev metadata paper.pdf` to inspect a local PDF. |
| Terminal selection | `src/selection*.ts`, `src/clipboard.ts` | `pnpm exec vitest run tests/selection.test.ts tests/cli.test.ts` |
| Shared searches and ranking | `src/search.ts`, `src/ranking.ts`, `src/bibtex.ts` | Run the root tests and the Zotero host tests. |
| Zotero menus, settings or preview | `zotero-plugin/src/`, `zotero-plugin/addon/` | Build the pinned scaffold, run the host tests, then build the installable XPI. See the [plugin build guide](zotero-plugin/README.md#构建) and [test guide](docs/TESTING.md#zotero-host-tests). |

`refs/zotero-plugin-template/` is a reference for plugin structure. The plugin build and test scripts load tools from `refs/zotero-plugin-scaffold/`. Both checkouts and the local Zotero executable are ignored by Git.

## Change Guidelines

- Do not depend on Paperlib internal packages, plugin lifecycle, components, or hooks in runtime code, build scripts, skills, or CLI behavior.
- Do not wire Grok search into the CLI or library API; it is only a development-time research aid.
- Do not add silent fallbacks, simulated success paths, swallowed errors, or temporary boundary caps to hide failures.
- When user-visible behavior changes, including command options, config fields, output shapes and source behavior, update tests and bilingual docs in the same change.
- Do not commit API keys, tokens, cookies, private PDF samples, or logs containing secrets.
- Custom and built-in sources must expose real errors as exceptions or `sourceErrors`.

## Further verification

For CLI packaging changes, `make binary` builds the current platform and `make build-binaries` builds all targets. For live PDF search verification, `make test-e2e` uses the three local samples specified by the test script. For documentation changes, run `git diff --check`. [Testing](docs/TESTING.md) · [CLI release process](RELEASING.md)

See [architecture](docs/ARCHITECTURE.md) for module boundaries and [configuration](docs/CONFIGURATION.md) for CLI options and custom sources.
