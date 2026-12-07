---
name: search-bibtex
description: Use when the user provides one or more academic PDF files or an existing BibTeX file and wants the search-bibtex binary to extract metadata, fuzzy-search bibliographic sources, refresh BibTeX, rank candidates with configurable source priority, load defaults from config.toml, and present an interactive Vim-key selection UI. Handles computer science preprints, conference papers, and journal papers through an independent CLI; does not depend on Paperlib.
---

# Search BibTeX

Use this skill for the `search-bibtex` binary. The binary is independent of Paperlib. Grok search may be used while improving or debugging this project, but it must stay out of the CLI runtime and skill workflow.

## Workflow

1. Confirm the binary is available:

   ```bash
   search-bibtex --help
   ```

2. Inspect PDF metadata and generated search queries:

   ```bash
   search-bibtex metadata <pdf-path>
   ```

3. Search and rank candidates. In a TTY, `search` opens the selector; when piped, it prints JSON:

   ```bash
   search-bibtex search <pdf-path> --limit 10 --timeout 30 --source-priority usenix,dblp,arxiv,crossref,openalex,doi
   ```

   Parallel source search is enabled by default. Use `--no-parallel` only when serial lookup is explicitly wanted. If the user has a config file, pass `--config <path>` and let CLI flags override it.

4. For title strings, USENIX paper pages and supported official PDF URLs, use `search-bibtex search-title`. Multiple titles in one input are split by `;` by default, and stdin is accepted when no title argument is provided.

5. Let the user choose a BibTeX entry:

   ```bash
   search-bibtex select <pdf-path> --limit 10 --timeout 30 --source-priority usenix,dblp,arxiv,crossref,openalex,doi
   ```

6. If the user already has a `.bib` file and wants refreshed fields without changing citation keys:

   ```bash
   search-bibtex update <bibtex-path> --in-place
   ```

7. For non-interactive use, select by ranked index:

   ```bash
   search-bibtex select <pdf-path> --select-index 0 --format bibtex
   ```

## Source Priority

The built-in default source order excludes `semantic-scholar` to avoid shared-pool HTTP 429 rate limits:

```text
usenix,dblp,arxiv,crossref,openalex,doi
```

Include `semantic-scholar` when the user has configured `--semantic-scholar-api-key` / `SEMANTIC_SCHOLAR_API_KEY` / `semantic_scholar_api_key`:

```bash
--source-priority usenix,dblp,arxiv,crossref,openalex,semantic-scholar,doi
```

All search commands (`search`, `select`, `search-title`, `update`) also accept `--openalex-api-key`, `--semantic-scholar-api-key`, `--crossref-mailto`, and `--crossref-plus-api-token` (or the corresponding `[credentials]` keys in `config.toml` and `OPENALEX_API_KEY`, `SEMANTIC_SCHOLAR_API_KEY`, `CROSSREF_MAILTO`, `CROSSREF_PLUS_API_TOKEN` environment variables).

Use `--weights` when ranking behavior should change:

```bash
--weights title=0.5,author=0.2,year=0.1,identifier=0.15,source=0.05
```

`search-bibtex config-template` prints a TOML starter file. Config files can add custom HTTP sources and include their names in `source_priority`. Full config docs are in `docs/CONFIGURATION.md`.

## Interaction

The interactive selector supports:

- Arrow keys to move in either mode, or `j` / `k` while browsing.
- `g` / `G` while browsing to jump to the first or last matching candidate.
- `/` to edit the filter. `Enter` applies it and `Esc` clears it.
- `Ctrl-O` to toggle the BibTeX preview.
- `Enter` while browsing to select, `q` or `Esc` while browsing to cancel, or `Ctrl-C` to cancel in either mode.

The selector displays the confirmed BibTeX on stderr and attempts to copy it to the local clipboard. Indexed selection writes the chosen output format to stdout. Interactive multi-title searches write the collected entries to stdout after the final confirmation.

## Failure Handling

Do not hide source failures. `search` returns explicit `sourceErrors`; `select` prints source errors to stderr before selection. If no candidates are returned, surface the CLI error instead of fabricating a BibTeX entry.
