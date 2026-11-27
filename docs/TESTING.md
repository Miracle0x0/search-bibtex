# Testing

## Root Checks

Run these checks from the repository root after installing dependencies. Vitest runs the CLI, shared core, and Zotero adapter unit tests against mocked source responses; type checking covers sources, scripts, and tests; the build compiles the CLI entry point at `dist/main.js`.

```bash
pnpm test
pnpm typecheck
pnpm build
node dist/main.js --help
```

## Unit Test Coverage

| Area | Test file |
|---|---|
| Config parsing and validation | `tests/config.test.ts` |
| PDF metadata extraction and query generation | `tests/metadata.test.ts` |
| Multi-source search, normalization, and error handling | `tests/search.test.ts` |
| Interactive filtering, navigation, terminal sizing, backpressure redraws, and TTY cleanup | `tests/selection.test.ts` |
| CLI flags and command behavior | `tests/cli.test.ts` |
| BibTeX fetching, validation, generation, and formatting | `tests/bibtex.test.ts` |
| `.bib` parsing and citation-key-preserving updates | `tests/bibtex-file.test.ts` |
| Zotero item mapping, source settings compatibility, cancellation, and timeouts | `zotero-plugin/test/search.test.ts` |
| Zotero update planning, `Extra`/creator merging, conflict detection, and conditional undo | `zotero-plugin/test/update.test.ts` |

## Zotero Host Tests

First build the pinned scaffold once per checkout (see the [Zotero plugin build guide](../zotero-plugin/README.md#build-from-source)).

The host suite (`zotero-plugin/host-test/selector.test.js`) launches a real headless Zotero instance in an isolated profile and feeds it mocked bibliography responses—including HTTP 429 and 503 failures. It verifies:

- Candidate selection, BibTeX preview rendering, clipboard copy, and preference persistence.
- Built-in BibTeX Translator parsing and linked schema/item-type migrations.
- Non-destructive transactional item updates, pre-commit external-edit conflict checks, conditional undo, and pre-save failure recovery.
- Clean teardown when the plugin is disabled.

Point `ZOTERO_PLUGIN_ZOTERO_BIN_PATH` to the absolute path of your Zotero executable. In this workspace, a Linux x86_64 Zotero 10.0.8 binary lives under the Git-ignored `.local-tools/zotero/10.0.8-linux-x86_64/` directory (on a fresh checkout, unpack Zotero there or point the variable to your own installation). Run from the repository root:

```bash
ZOTERO_PLUGIN_ZOTERO_BIN_PATH="$PWD/.local-tools/zotero/10.0.8-linux-x86_64/zotero" pnpm --dir zotero-plugin test
pnpm --dir zotero-plugin run build
```

Because running host tests overwrites `.scaffold/build/` with a test build, run `pnpm --dir zotero-plugin run build` afterward to produce the release-ready `zotero-plugin/.scaffold/build/search-bibtex.xpi`. Once Zotero exits, you can safely delete `zotero-plugin/.scaffold/test/`; the next run recreates a fresh test profile and library automatically.

## PDF End-to-End Tests

The live end-to-end check reads local PDF samples from `tests/pdfs/` and queries real public bibliography APIs:

```bash
make test-e2e
```

`scripts/e2e-pdfs.ts` looks for the three filenames listed in its `samples` array, runs PDF extraction, live search, ranking, and index-0 selection, and checks both the matched title and the BibTeX header. If `tests/pdfs/` is missing or empty, the script skips cleanly. Once any file is placed there, all three expected samples must be present and any source error fails the run.

## Binary Checks

Build and smoke-test the binary for your current platform:

```bash
make binary
```

Linux x64 example:

```bash
./dist-bin/linux-x64/search-bibtex --help
./dist-bin/linux-x64/search-bibtex config-defaults
```

Windows example:

```powershell
dist-bin\win-x64\search-bibtex.exe --help
dist-bin\win-arm64\search-bibtex.exe --help
```

To build every configured platform target:

```bash
make build-binaries
```

Note that macOS binaries cross-built on Linux are unsigned. Sign them on macOS before distributing:

```bash
codesign --sign - dist-bin/macos-x64/search-bibtex
codesign --sign - dist-bin/macos-arm64/search-bibtex
```

## Documentation Checks

For documentation changes, check for whitespace and formatting issues with:

```bash
git diff --check
```

Whenever command names, CLI options, config fields, or default sources change, update the bilingual README, configuration docs, architecture docs, and `SKILL.md` in the same change.
