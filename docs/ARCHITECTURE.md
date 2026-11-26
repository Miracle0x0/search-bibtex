# Architecture

The Node.js CLI and the Zotero plugin use the same TypeScript search engine. Their inputs, settings and user interfaces are specific to each host. Paperlib repositories are reference material. Grok search is a development tool.

## Data Flow

```text
CLI: PDF / title / .bib                  Zotero: selected library item
pdf.ts / metadata.ts / bibtex-file.ts    zotero-plugin/src/search.ts
                  \                         /
                   +-- PdfMetadataCandidate --+
                               |
                   queries.ts -> search.ts
                               |
                     source records -> ranking.ts -> bibtex.ts
                               |
                           SearchResult[]
                         /                 \
       CLI stdout or TTY selection      Zotero selector
                                         /            \
                                 clipboard       BibTeX Translator + update.ts
                                                       |
                                              diff preview -> host tx / undo
```

## Module Responsibilities

| Module | Responsibility |
|---|---|
| `types.ts` | Cross-module data structures, including `PdfMetadataCandidate`, `SearchQueryCandidate`, `SearchResult`, `SearchPreferences`, and `SearchSourceError`. |
| `config.ts` / `defaults.ts` | CLI TOML parsing and source validation, with built-in defaults shared by the CLI and Zotero plugin. |
| `pdf.ts` | PDF file reading and text snapshot extraction from the leading pages. |
| `metadata.ts` / `queries.ts` | PDF metadata extraction and shared query generation from titles, authors and identifiers. |
| `http.ts` | JSON/text fetch helpers and HTTP errors that preserve status and message. |
| `source.ts` | Unified interface for built-in and custom sources. |
| `custom-source.ts` | Declarative HTTP JSON sources, response path reading, and custom BibTeX strategies. |
| `search.ts` | Multi-source orchestration, normalization, ranking, and BibTeX retrieval. |
| `ranking.ts` | Title, author, year, identifier, and source-priority scoring. |
| `bibtex.ts` | DBLP/DOI BibTeX fetching or generated BibTeX from records. |
| `bibtex-file.ts` | Existing `.bib` parsing, title extraction, fuzzy search, and citation-key-preserving rewrites. |
| `selection.ts` | Owns the TTY session, schedules redraws and restores terminal state on exit. |
| `selection-state.ts` / `selection-view.ts` | Map keypresses to filter and navigation state and render the visible candidates and preview within the terminal dimensions. |
| `clipboard.ts` | Copies the confirmed BibTeX through a local clipboard command. |
| `cli.ts` | Commander commands, option parsing, progress output, and output formatting. |
| `index.ts` | Public library exports for scripts and future integrations. |

## Sources

Built-in sources are:

```text
dblp
arxiv
crossref
openalex
doi
semantic-scholar
```

The default source priority follows the same order. Each source search function should express the real request and real parsing logic. External service errors are caught by `searchBibtex()` and surfaced in `sourceErrors`. If no candidates are returned and source errors exist, the CLI exits as a failure.

Adding a built-in source requires updating:

1. The source list in `types.ts`.
2. The default TOML template in `config.ts`. Runtime defaults and source-name validation already use the list from `types.ts`.
3. Search, normalization, and source registration in `search.ts`.
4. Source-specific BibTeX retrieval in `bibtex.ts`, if needed.
5. The source label in `zotero-plugin/addon/content/preferences.mjs` and the corresponding search tests.
6. Source documentation in `README.md`, configuration docs, architecture docs, and `SKILL.md`.

Custom sources do not require source changes; they are declared through `[[sources]]` in `config.toml`.

## Ranking

The ranking entry point is `rankBibliographicCandidates(metadata, candidates, preferences)`. Scores are written to `SearchResult.score` and `SearchResult.scoreBreakdown` so JSON output and the interactive UI can explain why a candidate ranked where it did.

`SearchPreferences.sourcePriority` selects the sources to query and sets their priority. Earlier sources receive a higher source score and run first in serial mode. `SearchPreferences.weights` supplies the field weights used by the scorer.

## CLI Boundary

Progress and interactive UI output go to stderr. Machine-readable JSON or BibTeX goes to stdout. On success, `search` and single-title `search-title` print the full `SearchResponse` as JSON unless they open the selector for multiple candidates in a TTY. `select` uses interactive selection by default and prints `bibtex` or `json` with `--select-index`.

`update` reads existing `.bib` files and preserves citation keys. In a TTY it confirms each entry. Outside a TTY it uses the top-ranked candidate. Unmatched entries keep their original content.

## Zotero plugin boundary

`zotero-plugin/addon/bootstrap.js` registers the library menu and preference pane, owns the search windows, and provides the privileged host bridge (`parseBibtex` via Zotero's built-in BibTeX Translator with `libraryID: false, saveAttachments: false`, schema/item projection on unsaved `Zotero.Item` instances, and `Zotero.DB.executeTransaction()` apply/undo transactions with pre-commit conflict checks and rollback recovery). `zotero-plugin/src/search.ts` maps a Zotero item to the shared metadata model and passes settings and an abort signal into the search. `zotero-plugin/src/update.ts` contains pure normalization, publication type classification, `Extra` line merging, diff planning, conflict detection, and conditional undo planning without Zotero runtime dependencies. `src/settings.ts` in the plugin reads and writes Zotero preferences (including backward-compatible `update` preferences). The CLI loads its own TOML configuration.

The browser build entries are declared in `zotero-plugin/zotero-plugin.config.mjs`. Keep dependencies reachable from them browser-compatible. The selector and preferences live in `addon/content/` under the plugin, with Fluent strings in `addon/locale/`.

## Binary Build

`scripts/build-binaries.ts` first bundles `src/main.ts` into one CommonJS file with `esbuild`, then uses `pkg` to produce platform binaries. Packaging uses `--public --no-bytecode` to avoid cross-architecture V8 bytecode differences.

Current targets:

```text
node20-linux-x64
node20-linux-arm64
node20-macos-x64
node20-macos-arm64
node20-win-x64
node20-win-arm64
```

Output directories:

```text
dist-bin/linux-x64/search-bibtex
dist-bin/linux-arm64/search-bibtex
dist-bin/macos-x64/search-bibtex
dist-bin/macos-arm64/search-bibtex
dist-bin/win-x64/search-bibtex.exe
dist-bin/win-arm64/search-bibtex.exe
```
