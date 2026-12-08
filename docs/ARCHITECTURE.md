# Architecture

The Node.js CLI and the Zotero plugin share the same TypeScript search, ranking, and BibTeX core. Each host brings its own input adapter, configuration store, and UI layer.

Reference Zotero templates live under `refs/` for local development only; runtime code has no dependency on Paperlib, and Grok search is strictly a development-time research aid rather than a runtime source.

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
       CLI stdout or TTY selection      Zotero selector dialog
                                         /            \
                                 clipboard       BibTeX Translator + update.ts
                                                       |
                                              diff preview -> host tx / undo
```

## Core Modules

| Module | Responsibility |
|---|---|
| `types.ts` | Shared data structures (`PdfMetadataCandidate`, `SearchQueryCandidate`, `SearchResult`, `SearchPreferences`, `SearchSourceError`). |
| `config.ts` / `defaults.ts` | TOML config parsing and validation for the CLI, plus shared defaults used by both the CLI and Zotero plugin. |
| `pdf.ts` | Reads local PDFs and extracts a text snapshot from the opening pages. |
| `metadata.ts` / `pdf-heading.ts` / `queries.ts` | Reads the printed title and byline, combines PDF metadata, and builds URL, identifier and title queries. Zotero shares the heading reader. |
| `http.ts` | Wraps JSON/text `fetch` requests, provides `SearchSession` per-host concurrency/rate limiting, transient 429/503 retries with `Retry-After`, manual redirect inspection (up to 20 hops) with pre-follow target cooldown checks and full-origin (`protocol + host + port`) credential scoping when the supplied `fetcher` exposes manual 3xx responses (such as Node.js `fetch` and the Zotero host bridge; if a browser `fetch` returns `opaqueredirect`, authenticated requests are refused while unauthenticated requests strip origin-scoped headers and fall back to browser-managed redirects without pre-follow target cooldown checks), session circuit breaking (e.g. bot challenges and exhausted OpenAlex daily budgets), BibTeX deduplication caching, and typed `HttpRequestError` classification. |
| `usenix.ts` / `usenix-url.ts` | Resolves papers from public paper or PDF links, conference programs and DBLP electronic editions. Verifies migrated title aliases against publisher records. |
| `source.ts` | Defines the common interface implemented by built-in and custom sources. |
| `custom-source.ts` | Runs declarative `http-json` custom sources, JSON path extraction, and configurable BibTeX strategies. |
| `search.ts` | Orchestrates parallel or serial multi-source queries (including DBLP official SPARQL fallback and OpenAlex 0-credit singleton DOI lookups), normalizes records, ranks candidates, and retrieves BibTeX in batches with structured fallbacks. |
| `ranking.ts` | Scores candidates on title, author, year, identifier, and source priority. |
| `bibtex.ts` | Fetches BibTeX from USENIX, DBLP or DOI, validates returned entries, or generates BibTeX from structured metadata. |
| `bibtex-file.ts` | Parses existing `.bib` files, searches for refreshed entries, and rewrites them while preserving original citation keys. |
| `selection.ts` | Manages the interactive TTY session, schedules redraws, and restores terminal state on exit. |
| `selection-state.ts` / `selection-view.ts` | Translates keystrokes into navigation/filter state and renders candidates and BibTeX previews to fit the terminal. |
| `clipboard.ts` | Copies the confirmed BibTeX entry using the platform's local clipboard utility. |
| `cli.ts` | Defines Commander subcommands, flag parsing, progress output, and stdout formatting. |
| `index.ts` | Public library exports for programmatic use. |

## Bibliography Sources

Built-in sources (the first six form the default `sourcePriority`; `semantic-scholar` is built-in and enabled when configured):

```text
usenix
dblp
arxiv
crossref
openalex
doi
semantic-scholar
```

The DOI source creates a candidate from the input identifier and queries the DOI service during BibTeX retrieval. External failures are caught in `searchBibtex()` and reported in `sourceErrors`. If a search returns zero candidates alongside source errors, the CLI exits with a non-zero status.

To add a new built-in source, update:

1. `builtinPaperSources` in `src/types.ts` (validation and the Zotero source selector pick up the full built-in list), and `defaultSourcePriority` in `src/defaults.ts` if the new source should be enabled by default.
2. `defaultConfigToml` in `src/config.ts`.
3. Source querying, normalization, and registration in `src/search.ts`.
4. The source’s `fetchBibtex` method for source-specific retrieval.
5. Source display labels in `zotero-plugin/addon/content/preferences.mjs` / `selector.mjs`, plus unit/host tests.
6. Documentation in `README.md`, `docs/CONFIGURATION*.md`, `docs/ARCHITECTURE*.md`, and `SKILL.md`.

Custom sources require no code changes—users define them under `[[sources]]` in `config.toml`.

## Ranking

`rankBibliographicCandidates(metadata, candidates, preferences)` scores every candidate and populates both `SearchResult.score` and `SearchResult.scoreBreakdown` so JSON consumers and interactive UIs can inspect how a match ranked.

`SearchPreferences.sourcePriority` controls both which sources run and their source-priority bonus (earlier sources score higher and run first in serial mode). `SearchPreferences.weights` supplies the per-field multipliers. When the source weight is positive, versions with the same title and author list that include a USENIX record follow source priority within their ranked positions. Conflicting publication DOIs, publication years or USENIX presentation URLs retain the weighted score order.

## CLI Boundary

- **stdout vs. stderr**: progress indicators and the interactive terminal UI write to `stderr`; machine-readable JSON and BibTeX write to `stdout`.
- **`search` and single-title `search-title`**: open the interactive selector when attached to a TTY with multiple candidates; otherwise print the full `SearchResponse` as JSON.
- **`select`**: runs the interactive selector by default, or outputs `bibtex` / `json` directly when `--select-index` is specified.
- **`update`**: refreshes `.bib` entries while preserving citation keys. Confirms each entry in a TTY, picks the top candidate when non-interactive, and leaves unmatched entries unchanged.

## Zotero Plugin Boundary

The Zotero plugin separates privileged host operations from pure browser-compatible logic:

- **`zotero-plugin/addon/bootstrap.js`**: registers the context menu and preference pane, manages selector windows, and bridges privileged Zotero APIs—including manual-redirect HTTP requests via anonymous privileged `XMLHttpRequest({ mozAnon: true })` with `LOAD_ANONYMOUS` and `nsIChannelEventSink.asyncOnChannelRedirect` (guaranteeing cookie isolation for `credentials: "omit"` and hop-by-hop target-host cooldown checks and cross-origin credential stripping across Zotero 8.0–10.* without Gecko's `opaqueredirect` fallback), parsing BibTeX via Zotero's built-in BibTeX Translator (`libraryID: false, saveAttachments: false`), projecting schema/field changes onto unsaved `Zotero.Item` instances, and running apply/undo mutations inside `Zotero.DB.executeTransaction()` with pre-commit conflict checks and rollback recovery.
- **`zotero-plugin/src/search.ts`**: maps bibliographic fields and PDF hints into the shared `PdfMetadataCandidate` structure. A search from a PDF uses the selected attachment, while a search from a bibliographic item checks the preferred attachment when needed. The adapter forwards user settings and an `AbortSignal` to the shared search engine.
- **`zotero-plugin/src/update.ts`**: pure TypeScript update planner with zero Zotero runtime dependencies—handles candidate normalization, publication-type classification, `Extra` line merging, field/creator diff planning, conflict detection, and conditional undo planning.
- **`zotero-plugin/src/settings.ts`**: reads and writes Zotero preferences (including backward-compatible `update` settings), independent of the CLI's TOML config.
- **`zotero-plugin/addon/content/` & `addon/locale/`**: selector and preferences UI plus Fluent localization strings.

Browser bundle entry points are configured in `zotero-plugin/zotero-plugin.config.mjs`. Any shared module imported by those entries must stay browser-compatible (no Node.js-only APIs).

## Binary Packaging

`scripts/build-binaries.ts` bundles `src/main.ts` into a single CommonJS file with `esbuild`, then packages platform executables with `@yao-pkg/pkg` using `--public --no-bytecode` to avoid cross-architecture V8 bytecode issues.

Configured targets and outputs:

```text
node20-linux-x64   -> dist-bin/linux-x64/search-bibtex
node20-linux-arm64 -> dist-bin/linux-arm64/search-bibtex
node20-macos-x64   -> dist-bin/macos-x64/search-bibtex
node20-macos-arm64 -> dist-bin/macos-arm64/search-bibtex
node20-win-x64     -> dist-bin/win-x64/search-bibtex.exe
node20-win-arm64   -> dist-bin/win-arm64/search-bibtex.exe
```
