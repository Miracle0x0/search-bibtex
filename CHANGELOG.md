# Changelog

## 0.1.1

- Added OpenAlex, Semantic Scholar, and Crossref credential settings to the CLI and Zotero plugin. Semantic Scholar is now opt-in.
- Search sessions now pace requests per host, respect server retry delays, and reuse BibTeX downloads across batch searches and updates.
- Added DBLP SPARQL search when the main endpoint returns a verification page, and direct OpenAlex lookups for papers with a DOI.

## 0.1.0

- Initial unified release for both the standalone CLI and Zotero 8–10 plugin (`0.1.0`).
- Added PDF metadata extraction, title search, and key-preserving `.bib` file updates (`update`) with built-in DBLP, arXiv, Crossref, OpenAlex, DOI content negotiation, and Semantic Scholar sources.
- Added `config.toml`, custom HTTP JSON sources, and an interactive terminal selector with live filtering and BibTeX preview.
- Added the Zotero add-on (`search-bibtex.xpi`) with ranked candidate selection, field-level item diff preview, transactional item updates with conflict checks and conditional undo, and a preferences pane.
- Added multi-platform CLI binary builds and version-tag (`v*`) triggered GitHub Release packaging for both CLI archives and the Zotero `.xpi`.
