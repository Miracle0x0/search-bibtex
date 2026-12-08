search-bibtex-menu =
    .label = Search BibTeX…
search-bibtex-searching = Searching bibliography sources…
search-bibtex-found = Candidates found: { $count }
search-bibtex-empty = No matching candidates.
search-bibtex-loading-candidates = Searching sources for matching candidates…
search-bibtex-empty-candidates = No matching candidates were found across the enabled sources.
search-bibtex-failed = Search failed.
search-bibtex-candidates = Ranked candidates
search-bibtex-candidates-count =
    { $count ->
        [one] { $count } result
       *[other] { $count } results
    }
search-bibtex-authors-more = { $authors } et al.
search-bibtex-diff-empty-list = No metadata differences for the selected options.
search-bibtex-preview = BibTeX — { $position }/{ $count } · { $source }
search-bibtex-copied = BibTeX copied.
search-bibtex-close = Close
search-bibtex-sources = Sources and priority
search-bibtex-source-help = Select the sources to search. Sources higher in the list receive a higher source score. Semantic Scholar works best after configuring an API key below.
search-bibtex-credentials = API credentials & polite pool
search-bibtex-credentials-help = Optional keys and contact email to avoid shared IP/pool 429 rate limits. Stored locally in Zotero preferences.
search-bibtex-openalex-api-key = OpenAlex API key
search-bibtex-openalex-api-key-input =
    .placeholder = Optional free key for $1/day budget
search-bibtex-semantic-scholar-api-key = Semantic Scholar API key
search-bibtex-semantic-scholar-api-key-input =
    .placeholder = Required for dedicated 1 req/s quota
search-bibtex-crossref-mailto = Crossref polite pool email
search-bibtex-crossref-mailto-input =
    .placeholder = you@example.org (raises Crossref concurrency)
search-bibtex-crossref-plus-api-token = Crossref Plus API token
search-bibtex-crossref-plus-api-token-input =
    .placeholder = Optional paid Metadata Plus token
search-bibtex-show-api-keys = Show API keys and tokens
search-bibtex-search-behavior = Search behavior
search-bibtex-move-up = Move up
    .aria-label = Move { $source } up
search-bibtex-move-down = Move down
    .aria-label = Move { $source } down
search-bibtex-limit = Maximum results
search-bibtex-timeout = Search timeout (seconds)
search-bibtex-parallel = Search sources in parallel
search-bibtex-save = Save settings
search-bibtex-reset = Restore defaults
search-bibtex-saved = Settings saved for the next search.
search-bibtex-restored = Default settings restored.
search-bibtex-choose-source = Select at least one source.
search-bibtex-invalid-email = Enter a valid email address for the Crossref polite pool, or leave it blank.
search-bibtex-settings-read-error = Could not load saved settings ({ $detail }). Choose Restore defaults to reset them.
search-bibtex-settings-save-error = Could not save settings: { $detail }
search-bibtex-settings-reset-error = Could not restore default settings: { $detail }
search-bibtex-settings-link-error = Could not open the help link: { $detail }

search-bibtex-update-settings = Item update defaults
search-bibtex-update-mode-label = Default update mode
search-bibtex-update-mode-overwrite = Overwrite existing and fill missing
search-bibtex-update-mode-fill-empty = Fill empty fields only
search-bibtex-update-item-type = Allow updating item type (for example, preprint to conference paper)
search-bibtex-update-citation-key = Also update Citation Key

search-bibtex-update-preview-heading = Item changes preview
search-bibtex-diff-field = Field
search-bibtex-diff-before = Current
search-bibtex-diff-after = Proposed
search-bibtex-diff-item-type = Item type
search-bibtex-diff-empty = (empty)
search-bibtex-diff-downgrade-hint = Explicit opt-in required to downgrade a formal item to preprint.
search-bibtex-diff-linked-moved = Linked to type change (field moved)
search-bibtex-diff-linked-cleared = Linked to type change (cleared by target schema)
search-bibtex-diff-linked-role = Linked to type change (creator role remapped)
search-bibtex-diff-linked-arxiv-preserved = Linked to type change (arXiv ID preserved in Extra)
search-bibtex-diff-linked-publisher-cleared = Linked to type change (arXiv repository not copied to publisher)

search-bibtex-update-parsing = Parsing BibTeX candidate…
search-bibtex-update-no-changes = No changes to apply for the selected options.
search-bibtex-update-readonly = Item is read-only and cannot be updated.
search-bibtex-update-deleted = Item has been deleted or moved to trash.
search-bibtex-update-not-regular = Only regular bibliographic items can be updated.
search-bibtex-update-parse-error = Could not parse BibTeX for item update: { $detail }
search-bibtex-update-parse-empty = BibTeX translator returned no items.
search-bibtex-update-parse-multiple = BibTeX translator returned { $count } items; expected 1.
search-bibtex-update-parse-non-regular = Parsed item is not a regular bibliographic item ({ $itemType }).
search-bibtex-update-identifier-conflict = Kept existing Extra { $key } ({ $existing }); candidate has { $candidate }.
search-bibtex-update-type-blocked-conflict = Item type change cancelled because Extra { $key } conflicts with preserving the existing archive ID.
search-bibtex-update-external-conflict = Item changed externally ({ $fields }). Preview refreshed; confirm again before updating.
search-bibtex-update-tx-failed = Update failed: { $detail }
search-bibtex-undo-failed = Undo failed: { $detail }

search-bibtex-name = Search BibTeX
search-bibtex-window-item = { search-bibtex-name } — { $item }
search-bibtex-unnamed-item = Untitled item
search-bibtex-bibtex = BibTeX
search-bibtex-bibtex-placeholder =
    .placeholder = Select a candidate to preview its BibTeX.
search-bibtex-update-placeholder = Select a candidate to preview its changes here.
search-bibtex-update-mode-picker =
    .aria-label = Item update mode
search-bibtex-bibtex-splitter =
    .aria-label = Resize candidate list and BibTeX preview
search-bibtex-workspace-splitter =
    .aria-label = Resize search and update panes

search-bibtex-search = Search
search-bibtex-retry = Search again
search-bibtex-custom-search = Custom query
search-bibtex-custom-query-active = Custom query active
search-bibtex-reset-query = Search from item
search-bibtex-query-kind =
    .aria-label = Query type
search-bibtex-query-title = Title
search-bibtex-query-value =
    .aria-label = Custom query
    .placeholder = Leave blank to search from the item
search-bibtex-query-invalid-doi = Enter a DOI or DOI link.
search-bibtex-query-invalid-arxiv = Enter an arXiv identifier or link.
search-bibtex-search-unavailable = Search could not complete. You can try again here.
search-bibtex-basis = Search based on { $values }
search-bibtex-basis-pending = Checking the item for search metadata…
search-bibtex-basis-pdf =
    { $count ->
        [0] Search based on the PDF first page
       *[other] Search based on { $values } · PDF first page checked
    }
search-bibtex-source-issues =
    { $count ->
        [one] { $count } source reported a problem
       *[other] { $count } sources reported problems
    }
search-bibtex-search-issue = Search error details
search-bibtex-open-settings = Open settings…
search-bibtex-paper-page = Paper page
search-bibtex-score-query =
    { $query ->
        [url] URL
        [doi] DOI
        [arxiv] arXiv ID
        [title-author] title and author
       *[title] title
    }
search-bibtex-score =
    .title = Matched by { search-bibtex-score-query }
        Title { $title } · Author { $author } · Year { $year } · Identifier { $identifier } · Source { $source }

search-bibtex-copy = Copy BibTeX
    .title = Copy BibTeX ({ $modifier }+C or Enter in the candidate list)
search-bibtex-copy-confirmed = BibTeX copied
    .title = Copy BibTeX ({ $modifier }+C or Enter in the candidate list)
search-bibtex-apply-update =
    { $count ->
        [0] Update item
       *[other] Update item ({ $count })
    }
    .title = Update item ({ $modifier }+Enter)
search-bibtex-undo-update = Undo update
    .title = Undo the last update ({ $modifier }+Z)
search-bibtex-undo-context = { search-bibtex-undo-update }
    .title =
        { $count ->
            [one] Undo the last update from { $source } ({ $count } change, { $modifier }+Z)
           *[other] Undo the last update from { $source } ({ $count } changes, { $modifier }+Z)
        }
search-bibtex-update-applying = Updating item…
search-bibtex-update-undoing = Undoing the last update…
search-bibtex-update-ready =
    { $count ->
        [one] Ready to apply { $count } change.
       *[other] Ready to apply { $count } changes.
    }
search-bibtex-update-applied =
    { $count ->
        [one] Item updated ({ $count } change applied).
       *[other] Item updated ({ $count } changes applied).
    }
search-bibtex-undo-applied =
    { $count ->
        [one] Update undone ({ $count } change reverted).
       *[other] Update undone ({ $count } changes reverted).
    }
search-bibtex-undo-retained-external =
    { $externalCount ->
        [0] { "" }
       *[other] Kept external edits to { $conflicts }.
    }
search-bibtex-undo-retained-linked =
    { $linkedCount ->
        [0] { "" }
       *[other] Kept these changes because the item type could not be restored: { $linked }.
    }
search-bibtex-undo-partial =
    Reverted { $undone } of the changes. { search-bibtex-undo-retained-external } { search-bibtex-undo-retained-linked }
search-bibtex-undo-all-conflicted =
    No changes could be undone. { search-bibtex-undo-retained-external } { search-bibtex-undo-retained-linked }

search-bibtex-diff-select-all =
    .aria-label = Select all available changes
    .title = Select all available changes. Downgrading to preprint requires its own checkbox.
search-bibtex-diff-type-locked = The conflicting arXiv ID in Extra prevents changing the item type.
search-bibtex-diff-expand = Expand
search-bibtex-diff-collapse = Collapse

search-bibtex-unsaved = You have unsaved changes.
search-bibtex-reset-confirmation = Restore defaults? This clears the saved API credentials and Crossref contact email and discards any unsaved edits.
search-bibtex-reset-confirm = Yes, restore defaults
search-bibtex-reset-cancel = Cancel
search-bibtex-invalid-limit = Enter a whole number between 1 and { $max } for maximum results.
search-bibtex-invalid-timeout = Enter a whole number between 1 and { $max } seconds.
search-bibtex-parallel-help = Start enabled sources together to reduce search time. Turn this off to query them in priority order.
search-bibtex-update-settings-help = Updates change bibliographic metadata and preserve attachments, notes, annotations, tags, and collections.
search-bibtex-source-usenix-help = USENIX proceedings and publication pages, including paper details from PDF covers.
search-bibtex-source-dblp-help = Computer science conference and journal records.
search-bibtex-source-arxiv-help = Preprints and arXiv identifier lookups.
search-bibtex-source-crossref-help = Publisher-deposited metadata and DOI lookups.
search-bibtex-source-openalex-help = Cross-disciplinary scholarly works.
search-bibtex-source-doi-help = BibTeX from the direct DOI resolver.
search-bibtex-source-semantic-scholar-help = Scholarly papers and citation metadata.
search-bibtex-credential-set = Configured
search-bibtex-key-recommended = API key recommended
search-bibtex-contact-recommended = Contact email recommended
search-bibtex-credential-name =
    { $field ->
        [openalexApiKey] { search-bibtex-openalex-api-key }
        [semanticScholarApiKey] { search-bibtex-semantic-scholar-api-key }
        [crossrefMailto] { search-bibtex-crossref-mailto }
       *[crossrefPlusApiToken] { search-bibtex-crossref-plus-api-token }
    }
search-bibtex-clear-credential = Clear
    .aria-label = Clear { search-bibtex-credential-name }
search-bibtex-show-credential = Show
    .aria-label = Show { search-bibtex-credential-name }
search-bibtex-hide-credential = Hide
    .aria-label = Hide { search-bibtex-credential-name }
search-bibtex-drag-source =
    .title = Drag to reorder { $source }
search-bibtex-openalex-api-key-help = Get an API key
search-bibtex-semantic-scholar-api-key-help = Request an API key
search-bibtex-crossref-mailto-help = About the polite pool
search-bibtex-crossref-plus-api-token-help = About Metadata Plus
