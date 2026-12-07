# Configuration

`search-bibtex` resolves search settings in the following priority order (highest first):

1. CLI flags (such as `--limit`, `--timeout`, `--source-priority`, `--weights`, `--parallel`, `--no-parallel`, and credential flags).
2. Environment variables (`OPENALEX_API_KEY`, `SEMANTIC_SCHOLAR_API_KEY`, `CROSSREF_MAILTO`, `CROSSREF_PLUS_API_TOKEN`) for API credentials.
3. Your TOML configuration file.
4. Built-in defaults.

By default, the CLI looks for `~/.config/search-bibtex/config.toml`. If no file exists at that default location, it silently falls back to the built-in defaults. If you explicitly pass `--config <path>` and that file is missing or unreadable, the command exits with an error.

## Generating a Starter Config

You can export the default template directly into the default location:

```bash
mkdir -p ~/.config/search-bibtex
search-bibtex config-template > ~/.config/search-bibtex/config.toml
```

The generated template matches the built-in defaults:

```toml
[search]
limit = 10
timeout_seconds = 30
parallel = true
source_priority = ["usenix", "dblp", "arxiv", "crossref", "openalex", "doi"]
# Add "semantic-scholar" above after configuring semantic_scholar_api_key below.

[search.weights]
title = 0.45
author = 0.20
year = 0.10
identifier = 0.20
source = 0.05

[credentials]
# openalex_api_key = ""
# semantic_scholar_api_key = ""
# crossref_mailto = ""
# crossref_plus_api_token = ""
```

## Search Settings

| TOML key | CLI override | Default | Description |
|---|---|---|---|
| `search.limit` | `--limit <count>` | `10` | Maximum number of ranked candidates to return. |
| `search.timeout_seconds` | `--timeout <seconds>` | `30` | Timeout in seconds. In parallel mode, applies to each source search and each candidate BibTeX fetch operation (including queueing, backoff, and retries); in serial mode, applies to the entire search and BibTeX retrieval stage. |
| `search.parallel` | `--parallel` / `--no-parallel` | `true` | Whether to query sources concurrently. |
| `search.source_priority` | `--source-priority <sources>` | `["usenix", "dblp", "arxiv", "crossref", "openalex", "doi"]` | Which sources to query, and in what priority order. |

Built-in sources:

```text
usenix
dblp
arxiv
crossref
openalex
doi
semantic-scholar
```

USENIX reads the BibTeX on the publisher’s paper page. Title searches use DBLP, including archived proceedings links. For historical title-based aliases the publisher’s title and edition must match. A supported PDF URL must also be listed by the publisher. For scoped searches, supply the venue and year (OSDI, NSDI, FAST, USENIX Security, USENIX ATC, SOUPS, HotStorage or HotCloud), or pass the official technical sessions or workshop program URL as `--venue`. Coverage depends on the conference edition having a public paper record.

`semantic-scholar` is omitted from the default `source_priority` because unauthenticated requests hit shared-pool HTTP 429 limits; add it once you configure `semantic_scholar_api_key`.

`source_priority` can include any enabled custom source name alongside built-in sources. Referencing an unknown or disabled source raises a configuration error instead of being silently ignored.

## API Credentials and Polite Pool

Configure optional API keys and contact emails to move out of congested anonymous pools and prevent HTTP 429 errors:

| TOML key | Environment variable | CLI override | How it is sent |
|---|---|---|---|
| `credentials.openalex_api_key` | `OPENALEX_API_KEY` | `--openalex-api-key <key>` | `Authorization: Bearer <key>` header (grants dedicated `$1/day` budget & 30 req/s). |
| `credentials.semantic_scholar_api_key` | `SEMANTIC_SCHOLAR_API_KEY` | `--semantic-scholar-api-key <key>` | `x-api-key` header (grants dedicated `1 req/s` quota). |
| `credentials.crossref_mailto` | `CROSSREF_MAILTO` | `--crossref-mailto <email>` | Crossref `mailto` query param + `User-Agent` (enters the Polite Pool). |
| `credentials.crossref_plus_api_token` | `CROSSREF_PLUS_API_TOKEN` | `--crossref-plus-api-token <token>` | `Crossref-Plus-API-Token: Bearer <token>` header (paid Metadata Plus tier). |

Credentials are always merged in `TOML < environment variables < CLI flags` order, and secret keys/tokens are sent only in HTTP headers rather than query strings.

## Ranking Weights

```toml
[search.weights]
title = 0.45
author = 0.20
year = 0.10
identifier = 0.20
source = 0.05
```

| Weight | What it measures |
|---|---|
| `title` | Similarity between the input title and the candidate title. |
| `author` | Overlap between extracted authors and candidate authors. |
| `year` | Publication year match. |
| `identifier` | Exact DOI or arXiv ID match. |
| `source` | Bonus based on the source's position in `source_priority`. |

Weights must be non-negative numbers. They are not automatically normalized—higher values simply give a field more influence in the final score.

You can override individual weights from the command line:

```bash
search-bibtex search paper.pdf \
  --weights title=0.5,author=0.2,year=0.1,identifier=0.15,source=0.05
```

## Custom HTTP JSON Sources

You can connect additional bibliography APIs by declaring `[[sources]]` entries in `config.toml`. Currently, `kind = "http-json"` is supported.

Each custom source needs a unique `name` made of letters, digits, dots, underscores, or dashes (starting with a letter or digit), and it cannot collide with a built-in source name. Don't forget to add the custom source name to `search.source_priority` so it actually gets queried.

```toml
[[sources]]
name = "acm"
kind = "http-json"
enabled = true

[sources.search]
url = "https://example.test/search?query={title}&limit={limit}"

[sources.response]
items_path = "items"

[sources.response.fields]
title = "title"
authors = "authors"
year = "year"
doi = "doi"
source_id = "id"
venue = "venue"
url = "url"

[sources.bibtex]
strategy = "url"
url_template = "https://example.test/bibtex/{sourceId}"
accept = "application/x-bibtex"
```

### Search URL Template Variables

| Variable | Value |
|---|---|
| `{title}` | Extracted or provided paper title. |
| `{doi}` | Extracted DOI. |
| `{arxiv}` | Extracted arXiv ID. |
| `{year}` | Extracted publication year. |
| `{limit}` | Active result limit. |
| `{query}` | First generated search query value. |

All template values are URL-encoded automatically. If a URL references a variable that isn't available for the current paper, that source reports an error rather than sending a broken request.

### Mapping Response Fields

`items_path` uses dot notation to locate the array of results inside the JSON response. You can use `"."` or `"$"` when the root of the response is itself an array, numeric segments (such as `authors.0.name`) to index arrays, and dot segments across arrays to flatten nested lists (such as `authors.name`).

`sources.response.fields.title` is required. All other fields are optional:

```text
source_id
authors
year
doi
arxiv_id
venue
url
```

Entries without a title are skipped. Malformed paths, non-object items, or an `items_path` that does not resolve to an array are surfaced as source errors.

### BibTeX Retrieval Strategies

| Strategy | Required / optional keys | Behavior |
|---|---|---|
| `doi` | `strategy = "doi"` | Fetch BibTeX via DOI content negotiation using the candidate's DOI. |
| `url` | `strategy = "url"`, `url_template`, optional `accept` (defaults to `application/x-bibtex`) | Render a per-record URL and fetch BibTeX from it. |
| `generate` | `strategy = "generate"` | Generate a BibTeX entry directly from the normalized candidate fields. |

`url_template` supports `{sourceId}`, `{title}`, `{doi}`, `{arxiv}`, `{year}`, `{venue}`, and `{url}`. Missing variables raise an error for that record.

## How Commands Use Configuration

- `metadata` only inspects the local PDF and does not load any configuration file.
- `search`, `select`, `search-title`, and `update` load configuration and allow CLI flags to override individual settings.
- `update` prompts you to confirm each entry interactively in a TTY (with an option to keep the original entry as-is). Outside a TTY, it automatically applies the top-ranked candidate. Entries with no matches are left untouched.
