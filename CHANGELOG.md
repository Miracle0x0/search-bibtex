# Changelog

## 0.1.5

- Fixed the plugin being disabled after upgrading to Zotero 11. The Search BibTeX command now opens the dialog from the library window where you right-clicked the item.

## 0.1.4

- Zotero retrieves official USENIX BibTeX using the selected PDF attachment. Standalone PDFs support searching and copying BibTeX.
- The Zotero selector supports custom title, DOI, and arXiv queries, resizable panels, and highlighted field changes with bulk selection.

## 0.1.3

- The CLI and Zotero plugin can retrieve publisher BibTeX from supported USENIX PDF links and migrated proceedings. Title searches can use an official workshop program URL or a venue and year.
- Zotero can find a paper from the cover of an attached PDF or use its printed title when the parent item has only a filename. Applying a result saves the verified public paper URL and preserves the publisher’s original BibTeX for copying.

## 0.1.2

- The CLI and Zotero plugin now retrieve official BibTeX from USENIX presentation pages. Searches can locate the page by URL, by title through DBLP, or by title in a conference schedule when the venue and year are known.
- PDF searches now recognize USENIX cover pages, and `.bib` updates can use a USENIX presentation URL even when the entry lacks a title.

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
