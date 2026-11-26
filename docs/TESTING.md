# Testing

## Root checks

Run from the repository root with the dependencies installed. Vitest runs the CLI, shared core and Zotero adapter tests with simulated source responses. Type checking includes the TypeScript sources, scripts and tests. The CLI build writes `dist/main.js`.

```bash
pnpm test
pnpm typecheck
pnpm build
node dist/main.js --help
```

## Test Coverage

| Area | File |
|---|---|
| Config parsing and validation | `tests/config.test.ts` |
| PDF metadata and query generation | `tests/metadata.test.ts` |
| Multi-source search, normalization, and error exposure | `tests/search.test.ts` |
| Filter and navigation, terminal sizing, redraws under backpressure, and TTY cleanup | `tests/selection.test.ts` |
| CLI options and command behavior | `tests/cli.test.ts` |
| BibTeX fetching, generation, and normalization | `tests/bibtex.test.ts` |
| Existing `.bib` parsing and update behavior | `tests/bibtex-file.test.ts` |
| Zotero metadata, source selection, settings compatibility, cancellation and deadlines | `zotero-plugin/test/search.test.ts` |
| Zotero item update planning, Extra/creator merging, conflicts, and conditional undo | `zotero-plugin/test/update.test.ts` |

## Zotero host tests

Build the scaffold once per checkout as described in the [plugin build guide](../zotero-plugin/README.md#构建). The host suite starts a real headless Zotero in a separate profile, supplies bibliographic responses including 429 and 503, and exercises selection, rendered preview, clipboard, preferences, built-in BibTeX Translator parsing, linked schema migrations, non-destructive item updates, pre-commit conflict checks, conditional undo, pre-save failure recovery, and plugin shutdown. Its entry point is `zotero-plugin/host-test/selector.test.js`.

Set `ZOTERO_PLUGIN_ZOTERO_BIN_PATH` to the absolute path to the Zotero executable. This checkout keeps the Linux x86_64 test host under the Git-ignored `.local-tools/zotero/10.0.8-linux-x86_64/`. In a fresh checkout, unpack Zotero there or point the variable to your installation. From the repository root:

```bash
ZOTERO_PLUGIN_ZOTERO_BIN_PATH="$PWD/.local-tools/zotero/10.0.8-linux-x86_64/zotero" pnpm --dir zotero-plugin test
pnpm --dir zotero-plugin run build
```

The tests rebuild `.scaffold/build/` in test mode. Run the production build last to generate `zotero-plugin/.scaffold/build/search-bibtex.xpi`. After Zotero exits, `zotero-plugin/.scaffold/test/` can be removed; the next host run recreates its profile, library and test plugin.

## PDF End-to-End Tests

The end-to-end suite reads local PDF samples from `tests/pdfs/` and accesses real external bibliography sources:

```bash
make test-e2e
```

`scripts/e2e-pdfs.ts` expects the three filenames in its `samples` array. It calls the library to extract metadata, search, rank, select index 0 and check the title and BibTeX header. A missing or empty sample directory skips the run. Once the directory has contents, all three samples must exist and source errors fail the run.

## Binary Checks

Build the current-platform binary:

```bash
make binary
```

Check Linux x64 output:

```bash
./dist-bin/linux-x64/search-bibtex --help
./dist-bin/linux-x64/search-bibtex config-defaults
```

Windows equivalents:

```powershell
dist-bin\win-x64\search-bibtex.exe --help
dist-bin\win-arm64\search-bibtex.exe --help
```

Build every platform target:

```bash
make build-binaries
```

When macOS targets are cross-built on Linux, the generated files are unsigned. Sign them on macOS before distribution:

```bash
codesign --sign - dist-bin/macos-x64/search-bibtex
codesign --sign - dist-bin/macos-arm64/search-bibtex
```

## Documentation Checks

For documentation-only changes, at minimum check:

```bash
git diff --check
```

If command names, options, config fields, or default source order change, update the bilingual README, configuration docs, architecture docs, and `SKILL.md`.
