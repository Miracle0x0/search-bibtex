import { XMLParser } from "fast-xml-parser";

import { fetchBibtexForRecordWithFallback, normalizeDoi, type BibtexFetchOutcome } from "./bibtex.js";
import type { CustomSourceConfig } from "./config.js";
import { defaultSearchPreferences, defaultSearchTimeoutMs } from "./defaults.js";
import { createCustomSearchSource } from "./custom-source.js";
import type { FetchLike, FetchRequestOptions, RetryPolicy, SearchSession } from "./http.js";
import { createSearchSession, fetchJson, fetchText, HttpRequestError, toSourceError } from "./http.js";
import { extractArxivId, generateSearchQueries, normalizeWhitespace, stripArxivVersion, usenixPresentationUrl, usenixPaperUrl } from "./queries.js";
import { type BibliographicCandidate, paperTitleKey, rankBibliographicCandidates } from "./ranking.js";
import { createUsenixSource } from "./usenix.js";
import type { SearchSource, SearchSourceRegistry, SourceSearchContext } from "./source.js";
import type {
  PaperSource,
  PdfMetadataCandidate,
  SearchPreferences,
  SearchQueryCandidate,
  SearchResponse,
  SearchResult,
  SearchSourceError,
  SortWeights,
  SourceCredentials
} from "./types.js";

export interface BibliographySearchOptions {
  fetcher?: FetchLike;
  preferences?: SearchPreferenceInput;
  customSources?: CustomSourceConfig[];
  sourceRegistry?: SearchSourceRegistry;
  pages?: number;
  onProgress?: (event: SearchProgressEvent) => void;
  parallel?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  credentials?: SourceCredentials;
  session?: SearchSession;
  retry?: RetryPolicy;
  rateLimit?: boolean;
  bibtexLimit?: number;
}

export interface SearchProgressEvent {
  completed: number;
  total: number;
  completedSources: PaperSource[];
  failedSources: PaperSource[];
}

export interface SearchPreferenceInput {
  sourcePriority?: PaperSource[];
  weights?: Partial<SortWeights>;
  limit?: number;
}

const xmlParser = new XMLParser({
  attributeNamePrefix: "",
  ignoreAttributes: false,
  removeNSPrefix: true
});

export async function searchBibtex(
  metadata: PdfMetadataCandidate,
  options: BibliographySearchOptions = {}
): Promise<SearchResponse> {
  options.signal?.throwIfAborted();
  const sourceRegistry = options.sourceRegistry ?? createSearchSourceRegistry(options.customSources);
  const preferences = mergeSearchPreferences(options.preferences);
  assertRegisteredSources(preferences.sourcePriority, sourceRegistry);
  const parallel = options.parallel ?? true;
  const timeoutMs = options.timeoutMs ?? defaultSearchTimeoutMs;
  const session = options.session ?? createSearchSession({
    credentials: options.credentials,
    retry: options.retry,
    rateLimit: options.rateLimit
  });
  const credentials = session.credentials ?? options.credentials;
  const targetCount = Math.max(0, Math.min(preferences.limit, options.bibtexLimit ?? preferences.limit));
  const maxCandidatesToTry = Math.max(preferences.limit * 2, targetCount * 2);

  if (parallel) {
    return await searchBibtexParallel(
      metadata,
      preferences,
      generateSearchQueries(metadata),
      options.fetcher ?? fetch,
      options.onProgress,
      timeoutMs,
      sourceRegistry,
      session,
      credentials,
      targetCount,
      maxCandidatesToTry,
      options.signal
    );
  }

  const queries = generateSearchQueries(metadata);
  const timeout = createSearchTimeoutController(timeoutMs, options.signal);
  const fetcher = options.fetcher ?? fetch;
  const onProgress = options.onProgress;
  const sourceErrors: SearchSourceError[] = [];
  const candidates: BibliographicCandidate[] = [];
  const completedSources: PaperSource[] = [];
  const failedSources: PaperSource[] = [];
  let timedOut = false;

  try {
    onProgress?.({
      completed: 0,
      total: preferences.sourcePriority.length,
      completedSources: [],
      failedSources: []
    });

    for (const source of preferences.sourcePriority) {
      options.signal?.throwIfAborted();
      try {
        candidates.push(...await searchSource(source, sourceRegistry, {
          metadata,
          queries,
          fetcher,
          signal: timeout.signal,
          limit: preferences.limit,
          onCandidateError: error => sourceErrors.push(error),
          credentials,
          session
        }));
        completedSources.push(source);
      } catch (error) {
        if (options.signal?.aborted) {
          throw error;
        }
        failedSources.push(source);
        sourceErrors.push(toSourceError(source, queries[0]?.value ?? metadata.title ?? metadata.filePath, error));
        if (isSearchTimeoutError(error)) {
          timedOut = true;
        }
      }
      onProgress?.({
        completed: completedSources.length + failedSources.length,
        total: preferences.sourcePriority.length,
        completedSources: orderedSourceList(preferences.sourcePriority, completedSources),
        failedSources: orderedSourceList(preferences.sourcePriority, failedSources)
      });
      if (timedOut) {
        break;
      }
    }

    options.signal?.throwIfAborted();
    const ranked = rankBibliographicCandidates(metadata, candidates, preferences).slice(0, maxCandidatesToTry);
    const results: SearchResult[] = [];

    if (!timedOut && targetCount > 0) {
      for (const candidate of ranked) {
        options.signal?.throwIfAborted();
        try {
          const { bibtex, warnings } = await fetchBibtexForCandidate(candidate, sourceRegistry, fetcher, {
            signal: timeout.signal,
            session,
            credentials
          });
          sourceErrors.push(...warnings);
          results.push({ ...candidate, bibtex });
          if (results.length >= targetCount) {
            break;
          }
        } catch (error) {
          if (options.signal?.aborted) {
            throw error;
          }
          sourceErrors.push(toSourceError(candidate.source, candidate.title, error));
          if (isSearchTimeoutError(error)) {
            timedOut = true;
            break;
          }
        }
      }
    }

    return {
      metadata,
      queries,
      results,
      sourceErrors
    };
  } finally {
    timeout.cleanup();
  }
}

export function mergeSearchPreferences(
  preferences: SearchPreferenceInput = {}
): SearchPreferences {
  return {
    sourcePriority: preferences.sourcePriority ?? defaultSearchPreferences.sourcePriority,
    limit: preferences.limit ?? defaultSearchPreferences.limit,
    weights: {
      ...defaultSearchPreferences.weights,
      ...preferences.weights
    }
  };
}

export function createSearchSourceRegistry(customSources: CustomSourceConfig[] = []): SearchSourceRegistry {
  const registry: SearchSourceRegistry = new Map();

  for (const source of builtinSearchSources) {
    registry.set(source.name, source);
  }

  for (const customSource of customSources) {
    if (!customSource.enabled) {
      continue;
    }
    if (registry.has(customSource.name)) {
      throw new Error(`Duplicate search source: ${customSource.name}`);
    }
    registry.set(customSource.name, createCustomSearchSource(customSource));
  }

  return registry;
}

async function searchBibtexParallel(
  metadata: PdfMetadataCandidate,
  preferences: SearchPreferences,
  queries: SearchQueryCandidate[],
  fetcher: FetchLike,
  onProgress: BibliographySearchOptions["onProgress"],
  timeoutMs: number,
  sourceRegistry: SearchSourceRegistry,
  session: SearchSession,
  credentials: SourceCredentials | undefined,
  targetCount: number,
  maxCandidatesToTry: number,
  parentSignal?: AbortSignal
): Promise<SearchResponse> {
  parentSignal?.throwIfAborted();
  const candidatesBySource: Array<BibliographicCandidate[] | undefined> = new Array(preferences.sourcePriority.length);
  const sourceErrorsBySource: SearchSourceError[][] = preferences.sourcePriority.map(() => []);
  const completedSources: PaperSource[] = [];
  const failedSources: PaperSource[] = [];

  onProgress?.({
    completed: 0,
    total: preferences.sourcePriority.length,
    completedSources: [],
    failedSources: []
  });

  await Promise.all(preferences.sourcePriority.map(async (source, index) => {
    const timeout = createSearchTimeoutController(timeoutMs, parentSignal);
    try {
      candidatesBySource[index] = await searchSource(source, sourceRegistry, {
        metadata,
        queries,
        fetcher,
        signal: timeout.signal,
        limit: preferences.limit,
        onCandidateError: error => sourceErrorsBySource[index].push(error),
        credentials,
        session
      });
      completedSources.push(source);
    } catch (error) {
      failedSources.push(source);
      sourceErrorsBySource[index].push(toSourceError(
        source,
        queries[0]?.value ?? metadata.title ?? metadata.filePath,
        error
      ));
    } finally {
      timeout.cleanup();
      onProgress?.({
        completed: completedSources.length + failedSources.length,
        total: preferences.sourcePriority.length,
        completedSources: orderedSourceList(preferences.sourcePriority, completedSources),
        failedSources: orderedSourceList(preferences.sourcePriority, failedSources)
      });
    }
  }));

  parentSignal?.throwIfAborted();

  const candidates = candidatesBySource.flatMap((value) => value ?? []);
  if (targetCount <= 0) {
    return {
      metadata,
      queries,
      results: [],
      sourceErrors: sourceErrorsBySource.flat()
    };
  }
  const ranked = rankBibliographicCandidates(metadata, candidates, preferences).slice(0, maxCandidatesToTry);
  const primaryBatch = ranked.slice(0, targetCount);
  const fallbackBatch = ranked.slice(targetCount);
  const resultsByIndex: Array<SearchResult | undefined> = new Array(primaryBatch.length);
  const bibtexErrorsByIndex: Array<SearchSourceError[]> = Array.from({ length: ranked.length }, () => []);

  await Promise.all(primaryBatch.map(async (candidate, index) => {
    const timeout = createSearchTimeoutController(timeoutMs, parentSignal);
    try {
      const { bibtex, warnings } = await fetchBibtexForCandidate(candidate, sourceRegistry, fetcher, {
        signal: timeout.signal,
        session,
        credentials
      });
      bibtexErrorsByIndex[index].push(...warnings);
      resultsByIndex[index] = { ...candidate, bibtex };
    } catch (error) {
      bibtexErrorsByIndex[index].push(toSourceError(candidate.source, candidate.title, error));
    } finally {
      timeout.cleanup();
    }
  }));

  parentSignal?.throwIfAborted();

  const collectedResults = resultsByIndex.filter((result): result is SearchResult => result !== undefined);
  for (let offset = 0; offset < fallbackBatch.length && collectedResults.length < targetCount; offset += 1) {
    parentSignal?.throwIfAborted();
    const candidate = fallbackBatch[offset];
    const index = primaryBatch.length + offset;
    const timeout = createSearchTimeoutController(timeoutMs, parentSignal);
    try {
      const { bibtex, warnings } = await fetchBibtexForCandidate(candidate, sourceRegistry, fetcher, {
        signal: timeout.signal,
        session,
        credentials
      });
      bibtexErrorsByIndex[index].push(...warnings);
      collectedResults.push({ ...candidate, bibtex });
    } catch (error) {
      if (parentSignal?.aborted) {
        throw error;
      }
      bibtexErrorsByIndex[index].push(toSourceError(candidate.source, candidate.title, error));
    } finally {
      timeout.cleanup();
    }
  }

  return {
    metadata,
    queries,
    results: collectedResults.slice(0, targetCount),
    sourceErrors: [
      ...sourceErrorsBySource.flat(),
      ...bibtexErrorsByIndex.flat()
    ]
  };
}

function createSearchTimeoutController(
  timeoutMs: number,
  parentSignal?: AbortSignal
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  if (parentSignal?.aborted) {
    controller.abort(parentSignal.reason ?? createAbortError());
    return {
      signal: controller.signal,
      cleanup: () => {}
    };
  }

  const graceMs = Math.min(1000, Math.max(100, Math.floor(timeoutMs * 0.01)));
  const timer = setTimeout(() => {
    controller.abort(new SearchTimeoutError(timeoutMs));
  }, timeoutMs + graceMs);

  const onParentAbort = () => {
    clearTimeout(timer);
    controller.abort(parentSignal?.reason ?? createAbortError());
  };
  parentSignal?.addEventListener("abort", onParentAbort, { once: true });

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      parentSignal?.removeEventListener("abort", onParentAbort);
    }
  };
}

function createAbortError(): Error {
  const error = new Error("Aborted");
  error.name = "AbortError";
  return error;
}

function isSearchTimeoutError(error: unknown): error is SearchTimeoutError {
  return error instanceof SearchTimeoutError
    || (error instanceof Error && error.message.startsWith("Search timed out after"));
}

function orderedSourceList(order: PaperSource[], sources: PaperSource[]): PaperSource[] {
  return order.filter((source) => sources.includes(source));
}

async function searchSource(
  source: PaperSource,
  sourceRegistry: SearchSourceRegistry,
  context: SourceSearchContext
): Promise<BibliographicCandidate[]> {
  const registeredSource = sourceRegistry.get(source);
  if (!registeredSource) {
    throw new Error(`Unknown search source: ${source}`);
  }
  if (source !== "usenix" && context.queries.every(query => query.kind === "url")) {
    return [];
  }
  return registeredSource.search(context);
}

async function fetchBibtexForCandidate(
  candidate: BibliographicCandidate,
  sourceRegistry: SearchSourceRegistry,
  fetcher: FetchLike,
  options: FetchRequestOptions
): Promise<BibtexFetchOutcome> {
  const registeredSource = sourceRegistry.get(candidate.source);
  if (registeredSource?.fetchBibtex) {
    return { bibtex: await registeredSource.fetchBibtex(candidate, { ...options, fetcher }), warnings: [] };
  }
  return fetchBibtexForRecordWithFallback(candidate, fetcher, options);
}

function assertRegisteredSources(sourcePriority: PaperSource[], sourceRegistry: SearchSourceRegistry): void {
  const unknown = sourcePriority.filter((source) => !sourceRegistry.has(source));
  if (unknown.length > 0) {
    throw new Error(`Unknown source(s): ${unknown.join(", ")}`);
  }
}

const builtinSearchSources: SearchSource[] = [
  createUsenixSource(context => searchDblp(context, true)),
  { name: "arxiv", search: searchArxiv },
  { name: "crossref", search: searchCrossref },
  { name: "semantic-scholar", search: searchSemanticScholar },
  { name: "openalex", search: searchOpenAlex },
  { name: "dblp", search: searchDblp },
  { name: "doi", search: async (context) => searchDoi(context.metadata) }
];

async function searchDblp(context: SourceSearchContext, usenixOnly = false): Promise<BibliographicCandidate[]> {
  if (context.session?.getBlockedHostError("dblp.org")?.kind === "bot-challenge") {
    return searchDblpSparql(context, usenixOnly);
  }
  const query = context.metadata.title ?? context.metadata.doi ?? context.queries[0].value;
  const url = new URL("https://dblp.org/search/publ/api");
  url.searchParams.set("q", query);
  url.searchParams.set("format", "json");
  url.searchParams.set("h", String(context.limit));

  const readHits = async (signal?: AbortSignal) => normalizeDblpHits(
    await fetchJson<DblpSearchResponse>(context.fetcher, url.href, { ...context, signal })
  );
  let hits: BibliographicCandidate[];
  try {
    hits = context.session
      ? await context.session.dblpSearches.get(url.href, context.signal, readHits)
      : await readHits(context.signal);
  } catch (error) {
    if (error instanceof HttpRequestError && error.kind === "bot-challenge") {
      try {
        return await searchDblpSparql(context, usenixOnly);
      } catch (sparqlError) {
        if (context.signal?.aborted) {
          throw sparqlError;
        }
        const sparqlReason = sparqlError instanceof Error ? sparqlError.message : String(sparqlError);
        throw new HttpRequestError(
          `${error.message}; DBLP SPARQL fallback failed: ${sparqlReason}`,
          error.url,
          error.status,
          { kind: error.kind, retryAfterMs: error.retryAfterMs }
        );
      }
    }
    throw error;
  }
  // A bounded generic search can be filled by journal and preprint editions.
  if (usenixOnly && hits.length >= context.limit && !hits.some(hit =>
    usenixPaperUrl(hit.url) && paperTitleKey(hit.title) === paperTitleKey(query))) {
    return searchDblpSparql(context, true);
  }
  return hits;
}

async function searchDblpSparql(context: SourceSearchContext, usenixOnly = false): Promise<BibliographicCandidate[]> {
  if (context.metadata.doi) {
    const doiQuery = buildDblpSparqlDoiQuery(context.metadata.doi, context.limit);
    if (doiQuery) {
      const candidates = await fetchDblpBindings(doiQuery, context);
      if (candidates.length > 0 || !context.metadata.title) {
        return candidates;
      }
    }
  }

  const title = context.metadata.title ?? context.queries[0]?.value;
  if (!title) {
    return [];
  }

  const titleQuery = buildDblpSparqlTitleQuery(title, context.limit, usenixOnly);
  return titleQuery ? fetchDblpBindings(titleQuery, context) : [];
}

function fetchDblpBindings(query: string, context: SourceSearchContext): Promise<BibliographicCandidate[]> {
  const url = new URL("https://sparql.dblp.org/sparql");
  url.searchParams.set("query", query);
  const readHits = async (signal?: AbortSignal) => normalizeDblpSparqlBindings(
    await fetchJson<DblpSparqlResponse>(context.fetcher, url.href, {
      ...context, signal, headers: { Accept: "application/sparql-results+json" }
    })
  );
  return context.session
    ? context.session.dblpSearches.get(url.href, context.signal, readHits)
    : readHits(context.signal);
}

const usenixDocumentPagePattern =
  '?pub dblp:documentPage ?usenixPage . FILTER(REGEX(STR(?usenixPage), "^https?://((www|static)[.])?usenix[.]org/(conference/|(system|sites/default)/files/|(legacy/)?(events?/|(publications/)?library/proceedings/))", "i"))';
const usenixDocumentPageClause = `  OPTIONAL { ${usenixDocumentPagePattern} }`;

function buildDblpSparqlDoiQuery(rawDoi: string, limit: number): string | undefined {
  const normalized = normalizeDoi(rawDoi);
  if (!normalized || !/^[^\s<>"{}|^`\\]+$/.test(normalized)) {
    return undefined;
  }
  const lowerUri = `https://doi.org/${normalized}`;
  const upperUri = `https://doi.org/${normalized.toUpperCase()}`;
  const boundedLimit = Math.max(1, limit);
  return [
    "PREFIX dblp: <https://dblp.org/rdf/schema#>",
    'SELECT ?pub ?title ?year ?venue ?doi (GROUP_CONCAT(DISTINCT STR(?usenixPage); SEPARATOR="|") AS ?page) (GROUP_CONCAT(DISTINCT CONCAT(STR(?ord), "::", COALESCE(?sigName, ?creatorName)); SEPARATOR="||") AS ?authors) WHERE {',
    "  {",
    "    SELECT ?pub ?title ?doi WHERE {",
    `      VALUES ?doi { <${lowerUri}> <${upperUri}> }`,
    "      ?pub dblp:doi ?doi ;",
    "           dblp:title ?title .",
    `    } LIMIT ${boundedLimit}`,
    "  }",
    "  OPTIONAL { ?pub dblp:yearOfPublication ?year }",
    "  OPTIONAL { ?pub dblp:publishedIn ?venue }",
    usenixDocumentPageClause,
    "  OPTIONAL {",
    "    ?pub dblp:hasSignature ?sig .",
    "    ?sig a dblp:AuthorSignature ;",
    "         dblp:signatureOrdinal ?ord .",
    "    OPTIONAL { ?sig dblp:signatureDblpName ?sigName }",
    "    OPTIONAL { ?sig dblp:signatureCreator ?c . ?c dblp:primaryCreatorName ?creatorName }",
    "  }",
    `} GROUP BY ?pub ?title ?year ?venue ?doi LIMIT ${boundedLimit}`
  ].join("\n");
}

function buildDblpSparqlTitleQuery(title: string, limit: number, usenixOnly: boolean): string | undefined {
  const cleaned = normalizeWhitespace(title);
  if (!cleaned) {
    return undefined;
  }

  const boundedLimit = Math.max(1, limit);
  const rawTokens = cleaned.match(/[\p{L}\p{N}]+/gu) ?? [];
  const latinWords = rawTokens
    .filter((token) => /^[a-z0-9\p{M}]+$/iu.test(token.normalize("NFKD")))
    .map((token) => token.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase())
    .filter(Boolean);

  const hasCjkOrThai = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u.test(cleaned);
  const significantLatinWords = latinWords.filter((word) => word.length >= 3);

  let titlePatterns: string[];
  if (hasCjkOrThai && significantLatinWords.length < 2) {
    const needle = escapeSparqlString(cleaned.toLowerCase());
    titlePatterns = [
      "?pub a dblp:Publication ; dblp:title ?title .",
      `FILTER(CONTAINS(LCASE(?title), "${needle}"))`
    ];
  } else {
    const normalizedTokens = rawTokens
      .map((token) => (/^[a-z0-9\p{M}]+$/iu.test(token.normalize("NFKD"))
        ? token.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
        : token.toLowerCase()))
      .filter(Boolean);

    let words = [...new Set(normalizedTokens.filter((word) => word.length >= 3))];
    if (words.length === 0) {
      words = [...new Set(normalizedTokens.filter((word) => word.length >= 2))];
    }
    if (words.length === 0) {
      words = [...new Set(normalizedTokens)];
    }
    words = words.slice(0, 8);
    if (words.length === 0) {
      return undefined;
    }

    const wordClauses = words.map((word) => `      ?text ql:contains-word "${escapeSparqlString(word)}" .`);
    titlePatterns = ["?pub dblp:title ?title .", "?text ql:contains-entity ?title .", ...wordClauses];
  }
  const prefixes = [
    "PREFIX dblp: <https://dblp.org/rdf/schema#>",
    "PREFIX ql: <http://qlever.cs.uni-freiburg.de/builtin-functions/>"
  ];
  if (usenixOnly) {
    // USENIX supplies authors and publication fields. Retrieve just the publisher
    // links here, before applying the limit, avoiding the full DBLP author join.
    const exact = escapeSparqlString(cleaned.toLowerCase().replace(/\.$/, ""));
    return [
      ...prefixes,
      "SELECT DISTINCT ?pub ?title (?usenixPage AS ?page) WHERE {",
      ...titlePatterns,
      usenixDocumentPagePattern,
      `} ORDER BY DESC(LCASE(STR(?title)) IN ("${exact}", "${exact}.")) STRLEN(?title) LIMIT ${boundedLimit}`
    ].join("\n");
  }
  return [
    ...prefixes,
    'SELECT ?pub ?title ?year ?venue ?doi (GROUP_CONCAT(DISTINCT STR(?usenixPage); SEPARATOR="|") AS ?page) (GROUP_CONCAT(DISTINCT CONCAT(STR(?ord), "::", COALESCE(?sigName, ?creatorName)); SEPARATOR="||") AS ?authors) WHERE {',
    "  { SELECT ?pub ?title WHERE {",
    ...titlePatterns,
    `  } ORDER BY STRLEN(?title) LIMIT ${boundedLimit} }`,
    "  OPTIONAL { ?pub dblp:yearOfPublication ?year }",
    "  OPTIONAL { ?pub dblp:publishedIn ?venue }",
    usenixDocumentPageClause,
    "  OPTIONAL { ?pub dblp:doi ?doi }",
    "  OPTIONAL {",
    "    ?pub dblp:hasSignature ?sig .",
    "    ?sig a dblp:AuthorSignature ;",
    "         dblp:signatureOrdinal ?ord .",
    "    OPTIONAL { ?sig dblp:signatureDblpName ?sigName }",
    "    OPTIONAL { ?sig dblp:signatureCreator ?c . ?c dblp:primaryCreatorName ?creatorName }",
    "  }",
    `} GROUP BY ?pub ?title ?year ?venue ?doi ORDER BY STRLEN(?title) LIMIT ${boundedLimit}`
  ].join("\n");
}

function escapeSparqlString(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/[\r\n\t]+/g, " ");
}

function parseSparqlOrderedAuthors(authorsRaw: string | undefined): string[] {
  if (!authorsRaw) {
    return [];
  }
  return authorsRaw
    .split("||")
    .map((entry, index) => {
      const match = entry.match(/^(\d+)::(.*)$/);
      if (match) {
        return {
          ordinal: Number.parseInt(match[1], 10),
          index,
          name: cleanDblpAuthor(match[2])
        };
      }
      return {
        ordinal: Number.POSITIVE_INFINITY,
        index,
        name: cleanDblpAuthor(entry)
      };
    })
    .filter((item) => Boolean(item.name))
    .sort((left, right) => (left.ordinal - right.ordinal) || (left.index - right.index))
    .map((item) => item.name);
}

function usenixEdition(urls: string[]): string | undefined {
  return urls.map(usenixPresentationUrl).find(Boolean) ?? urls.map(usenixPaperUrl).find(Boolean);
}

export function normalizeDblpSparqlBindings(response: DblpSparqlResponse): BibliographicCandidate[] {
  if (!isObject(response)) {
    throw new Error("DBLP SPARQL search returned an unexpected non-object response.");
  }
  return toArray(response.results?.bindings).flatMap((binding) => {
    if (!isObject(binding)) {
      return [];
    }
    const pubUri = optionalString(binding.pub?.value);
    const sourceId = pubUri ? pubUri.replace(/^https?:\/\/dblp\.org\/rec\//i, "") : undefined;
    const rawDoi = optionalString(binding.doi?.value);
    const doi = rawDoi ? normalizeDoi(rawDoi) : undefined;
    const arxivId = extractArxivFromStrings([rawDoi, pubUri]);
    const authors = parseSparqlOrderedAuthors(optionalString(binding.authors?.value));

    return [{
      source: "dblp" as const,
      sourceId,
      title: cleanResultTitle(binding.title?.value),
      authors,
      year: parseYear(binding.year?.value),
      doi,
      arxivId,
      venue: normalizeDblpVenue(optionalString(binding.venue?.value)),
      url: usenixEdition(binding.page?.value?.split("|") ?? []) ?? pubUri
    }];
  }).filter(hasTitle);
}

function extractArxivFromStrings(values: Array<string | undefined>): string | undefined {
  for (const candidate of values) {
    if (!candidate) continue;
    if (/arxiv/i.test(candidate) || /^abs\//i.test(candidate)) {
      const id = extractArxivId(candidate);
      if (id) return id;
    }
  }
  return undefined;
}

export function normalizeDblpHits(response: DblpSearchResponse): BibliographicCandidate[] {
  if (!isObject(response)) {
    throw new Error("DBLP search returned an unexpected non-object response.");
  }
  return toArray(response.result?.hits?.hit).flatMap((hit) => {
    if (!isObject(hit) || !isObject(hit.info)) {
      return [];
    }
    const info = hit.info;
    const doiRaw = firstStringValue(info.doi);
    const doi = doiRaw ? normalizeDoi(doiRaw) : undefined;
    const arxivId = extractDblpArxivId(info);
    return [{
      source: "dblp" as const,
      sourceId: optionalString(info.key),
      title: cleanResultTitle(extractTextValue(info.title)),
      authors: normalizeDblpAuthors(info.authors?.author),
      year: parseYear(info.year),
      doi,
      arxivId,
      venue: normalizeDblpVenue(info.venue),
      url: usenixEdition(toArray(info.ee)) ?? firstStringValue(info.url)
    }];
  }).filter(hasTitle);
}

async function searchArxiv(context: SourceSearchContext): Promise<BibliographicCandidate[]> {
  const url = new URL("https://export.arxiv.org/api/query");
  const arxivId = context.metadata.arxivId ? stripArxivVersion(context.metadata.arxivId) : undefined;

  if (arxivId) {
    url.searchParams.set("id_list", arxivId);
  } else if (context.metadata.title) {
    const safeTitle = context.metadata.title.replace(/["\\]/g, " ");
    url.searchParams.set("search_query", `ti:"${normalizeWhitespace(safeTitle)}"`);
    url.searchParams.set("max_results", String(context.limit));
  } else {
    return [];
  }

  const xml = await fetchText(context.fetcher, url.toString(), "application/atom+xml", {
    signal: context.signal,
    session: context.session,
    credentials: context.credentials
  });
  return normalizeArxivFeed(xml);
}

export function normalizeArxivFeed(xml: string): BibliographicCandidate[] {
  const parsed = xmlParser.parse(xml) as ArxivFeedResponse;
  if (!isRecord(parsed) || !isRecord(parsed.feed)) {
    throw new Error("arXiv query did not return a valid Atom feed.");
  }
  const entries = toArray(parsed.feed.entry);
  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    const entryId = extractTextValue(entry.id);
    const entryTitle = cleanResultTitle(extractTextValue(entry.title));
    if (entryId.includes("/api/errors") || (entryTitle === "Error" && !arxivIdFromUrl(entryId))) {
      const detail = extractTextValue(entry.summary) || "arXiv API error";
      throw new Error(`arXiv API error: ${detail}`);
    }
  }
  return entries.flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const entryId = extractTextValue(entry.id);
    const arxivId = arxivIdFromUrl(entryId);
    const published = extractTextValue(entry.published);
    const publishedYear = published ? Number.parseInt(published.slice(0, 4), 10) : undefined;
    const doiRaw = optionalString(extractTextValue(entry.doi));
    return [{
      source: "arxiv" as const,
      sourceId: arxivId,
      title: cleanResultTitle(extractTextValue(entry.title)),
      authors: toArray(entry.author).map((author) => extractTextValue(isRecord(author) ? author.name : author)).filter(Boolean),
      year: Number.isFinite(publishedYear) ? publishedYear : undefined,
      doi: doiRaw ? normalizeDoi(doiRaw) : undefined,
      arxivId,
      venue: "arXiv",
      url: entryId ? entryId.replace("http://", "https://") : undefined
    }];
  }).filter(hasTitle);
}

async function searchCrossref(context: SourceSearchContext): Promise<BibliographicCandidate[]> {
  const headers = context.credentials?.crossrefPlusApiToken
    ? { "Crossref-Plus-API-Token": `Bearer ${context.credentials.crossrefPlusApiToken}` }
    : undefined;
  const mailto = context.credentials?.crossrefMailto?.trim();

  if (context.metadata.doi) {
    const url = new URL(`https://api.crossref.org/works/${encodeURIComponent(context.metadata.doi)}`);
    if (mailto) {
      url.searchParams.set("mailto", mailto);
    }
    const response = await fetchJson<CrossrefSingleResponse>(context.fetcher, url.toString(), {
      signal: context.signal,
      session: context.session,
      credentials: context.credentials,
      headers
    });
    if (!isRecord(response) || !isRecord(response.message)) {
      throw new Error("Crossref returned an unexpected work response.");
    }
    return [normalizeCrossrefItem(response.message)].filter(hasTitle);
  }

  if (!context.metadata.title) {
    return [];
  }

  const url = new URL("https://api.crossref.org/works");
  url.searchParams.set("query.title", context.metadata.title);
  url.searchParams.set("rows", String(context.limit));
  if (mailto) {
    url.searchParams.set("mailto", mailto);
  }
  const response = await fetchJson<CrossrefSearchResponse>(context.fetcher, url.toString(), {
    signal: context.signal,
    session: context.session,
    credentials: context.credentials,
    headers
  });
  if (!isObject(response)) {
    throw new Error("Crossref returned an unexpected search response.");
  }
  return toArray(response.message?.items).map(normalizeCrossrefItem).filter(hasTitle);
}

function normalizeCrossrefItem(item: CrossrefItem): BibliographicCandidate {
  const doi = optionalString(item.DOI);
  return {
    source: "crossref",
    sourceId: doi,
    title: cleanResultTitle(stringValue(item.title?.[0])),
    authors: toArray(item.author).map((author) => normalizeWhitespace(`${author.given ?? ""} ${author.family ?? ""}`)).filter(Boolean),
    year: parseYear(item.issued?.["date-parts"]?.[0]?.[0]),
    doi: doi ? normalizeDoi(doi) : undefined,
    venue: optionalString(item["container-title"]?.[0]),
    url: optionalString(item.URL)
  };
}

async function searchOpenAlex(context: SourceSearchContext): Promise<BibliographicCandidate[]> {
  const headers = context.credentials?.openalexApiKey
    ? { Authorization: `Bearer ${context.credentials.openalexApiKey}` }
    : undefined;
  const requestOptions: FetchRequestOptions = {
    signal: context.signal,
    session: context.session,
    credentials: context.credentials,
    headers
  };

  if (context.metadata.doi) {
    const normalizedDoi = normalizeDoi(context.metadata.doi);
    const singletonUrl = `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(normalizedDoi)}`;
    try {
      const response = await fetchJson<OpenAlexItem | OpenAlexSearchResponse>(context.fetcher, singletonUrl, requestOptions);
      if (!isObject(response)) {
        throw new Error("OpenAlex returned an unexpected work response.");
      }
      if ("results" in response && response.results !== undefined) {
        return toArray(response.results).map(normalizeOpenAlexItem).filter(hasTitle);
      }
      return [normalizeOpenAlexItem(response as OpenAlexItem)].filter(hasTitle);
    } catch (error) {
      if (error instanceof HttpRequestError && error.status === 404) {
        if (!context.metadata.title) {
          return [];
        }
      } else {
        throw error;
      }
    }
  }

  if (!context.metadata.title) {
    return [];
  }

  const url = new URL("https://api.openalex.org/works");
  url.searchParams.set("search", context.metadata.title);
  url.searchParams.set("per-page", String(context.limit));

  const response = await fetchJson<OpenAlexSearchResponse>(context.fetcher, url.toString(), requestOptions);
  if (!isObject(response)) {
    throw new Error("OpenAlex returned an unexpected search response.");
  }
  return toArray(response.results).map(normalizeOpenAlexItem).filter(hasTitle);
}

function normalizeOpenAlexItem(item: OpenAlexItem): BibliographicCandidate {
  const rawDoi = optionalString(item.doi);
  return {
    source: "openalex" as const,
    sourceId: item.id,
    title: cleanResultTitle(item.title),
    authors: toArray(item.authorships).map((authorship) => stringValue(authorship.author?.display_name)).filter(Boolean),
    year: parseYear(item.publication_year),
    doi: rawDoi ? normalizeDoi(rawDoi) : undefined,
    venue: optionalString(item.primary_location?.source?.display_name),
    url: optionalString(item.id)
  };
}

async function searchSemanticScholar(context: SourceSearchContext): Promise<BibliographicCandidate[]> {
  const headers = context.credentials?.semanticScholarApiKey
    ? { "x-api-key": context.credentials.semanticScholarApiKey }
    : undefined;
  const requestOptions: FetchRequestOptions = {
    signal: context.signal,
    session: context.session,
    credentials: context.credentials,
    headers
  };

  if (context.metadata.doi || context.metadata.arxivId) {
    const id = context.metadata.doi ? `DOI:${context.metadata.doi}` : `ARXIV:${stripArxivVersion(context.metadata.arxivId!)}`;
    const url = new URL(`https://api.semanticscholar.org/graph/v1/paper/${encodeURIComponent(id)}`);
    url.searchParams.set("fields", "title,authors,year,venue,externalIds,url");
    const item = await fetchJson<SemanticScholarItem>(context.fetcher, url.toString(), requestOptions);
    if (!isRecord(item)) {
      throw new Error("Semantic Scholar returned an unexpected paper response.");
    }
    return [normalizeSemanticScholarItem(item)].filter(hasTitle);
  }

  if (!context.metadata.title) {
    return [];
  }

  const url = new URL("https://api.semanticscholar.org/graph/v1/paper/search");
  url.searchParams.set("query", context.metadata.title);
  url.searchParams.set("limit", String(context.limit));
  url.searchParams.set("fields", "title,authors,year,venue,externalIds,url");
  const response = await fetchJson<SemanticScholarSearchResponse>(context.fetcher, url.toString(), requestOptions);
  if (!isObject(response)) {
    throw new Error("Semantic Scholar returned an unexpected search response.");
  }
  return toArray(response.data).map(normalizeSemanticScholarItem).filter(hasTitle);
}

function normalizeSemanticScholarItem(item: SemanticScholarItem): BibliographicCandidate {
  return {
    source: "semantic-scholar" as const,
    sourceId: item.paperId,
    title: cleanResultTitle(item.title),
    authors: toArray(item.authors).map((author) => stringValue(author.name)).filter(Boolean),
    year: parseYear(item.year),
    doi: optionalString(item.externalIds?.DOI),
    arxivId: optionalString(item.externalIds?.ArXiv),
    venue: optionalString(item.venue),
    url: optionalString(item.url)
  };
}

function searchDoi(metadata: PdfMetadataCandidate): BibliographicCandidate[] {
  if (!metadata.doi) {
    return [];
  }

  return [{
    source: "doi",
    sourceId: metadata.doi,
    title: metadata.title ?? metadata.doi,
    authors: metadata.authors,
    year: metadata.year,
    doi: metadata.doi,
    arxivId: metadata.arxivId,
    url: `https://doi.org/${metadata.doi}`
  }];
}

class SearchTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Search timed out after ${Math.round(timeoutMs / 1000)}s.`);
    this.name = "SearchTimeoutError";
  }
}

function cleanResultTitle(value: string | undefined): string {
  return normalizeWhitespace(decodeHtmlEntities(value ?? "").replace(/<[^>]+>/g, " ")).replace(/[.]+$/, "");
}

function decodeHtmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (_match, entity: string) => {
    switch (entity.toLowerCase()) {
      case "amp": return "&";
      case "lt": return "<";
      case "gt": return ">";
      case "quot": return "\"";
      case "apos": return "'";
      default: {
        const code = entity.startsWith("#x") || entity.startsWith("#X")
          ? Number.parseInt(entity.slice(2), 16)
          : Number.parseInt(entity.slice(1), 10);
        return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : _match;
      }
    }
  });
}

function isObject(value: unknown): boolean {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return isObject(value);
}

function extractTextValue(value: unknown): string {
  if (typeof value === "string") {
    return normalizeWhitespace(value);
  }
  if (isRecord(value) && typeof value["#text"] === "string") {
    return normalizeWhitespace(value["#text"]);
  }
  return "";
}

function firstStringValue(value: unknown): string | undefined {
  for (const item of toArray(value)) {
    const text = optionalString(item);
    if (text) return text;
  }
  return undefined;
}

function hasTitle(candidate: BibliographicCandidate): candidate is BibliographicCandidate {
  return Boolean(candidate.title);
}

function arxivIdFromUrl(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  return value.match(/\/abs\/([0-9]{4}\.[0-9]{4,5}(?:v[0-9]+)?)/i)?.[1];
}

function normalizeDblpAuthors(value: DblpAuthor[] | DblpAuthor | string | undefined): string[] {
  return toArray(value)
    .map((author) => cleanDblpAuthor(typeof author === "string" ? author : author?.text))
    .filter(Boolean);
}

function cleanDblpAuthor(value: string | undefined): string {
  return normalizeWhitespace(decodeHtmlEntities(value ?? "")).replace(/\s+\d{4}$/, "");
}

function normalizeDblpVenue(value: string[] | string | undefined): string | undefined {
  const venues = toArray(value).map(optionalString).filter((v): v is string => Boolean(v));
  if (venues.length === 0) return undefined;
  return venues.find((v) => !/^corr$/i.test(v)) ?? venues[0];
}

function extractDblpArxivId(info: DblpHit["info"]): string | undefined {
  for (const candidate of [info.volume, ...toArray(info.ee), ...toArray(info.url)]) {
    if (typeof candidate !== "string") continue;
    if (/arxiv/i.test(candidate) || /^abs\//i.test(candidate)) {
      const id = extractArxivId(candidate);
      if (id) return id;
    }
  }
  return undefined;
}

function parseYear(value: unknown): number | undefined {
  const parsed = typeof value === "number" ? value : Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? normalizeWhitespace(value) : "";
}

function toArray<T>(value: T[] | T | undefined): T[] {
  if (value === undefined || value === null) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

interface DblpSearchResponse {
  result?: {
    hits?: {
      hit?: DblpHit[] | DblpHit;
    };
  };
}

interface DblpHit {
  info: {
    title?: string | { "#text"?: string };
    authors?: {
      author?: DblpAuthor[] | DblpAuthor | string;
    };
    venue?: string[] | string;
    volume?: string;
    year?: string;
    url?: string[] | string;
    ee?: string[] | string;
    key?: string;
    doi?: string[] | string;
  };
}

interface DblpAuthor {
  text: string;
}

interface ArxivFeedResponse {
  feed?: {
    entry?: ArxivEntry[] | ArxivEntry;
  };
}

interface ArxivEntry {
  id?: string | { "#text"?: string };
  title?: string | { "#text"?: string };
  summary?: string | { "#text"?: string };
  published?: string | { "#text"?: string };
  doi?: string | { "#text"?: string };
  author?: { name?: string | { "#text"?: string } }[] | { name?: string | { "#text"?: string } };
}

interface CrossrefSearchResponse {
  message?: {
    items?: CrossrefItem[];
  };
}

interface CrossrefSingleResponse {
  message: CrossrefItem;
}

interface CrossrefItem {
  title?: string[];
  DOI?: string;
  URL?: string;
  issued?: {
    "date-parts"?: number[][];
  };
  "container-title"?: string[];
  author?: {
    given?: string;
    family?: string;
  }[];
}

interface OpenAlexSearchResponse {
  results?: OpenAlexItem[];
}

interface OpenAlexItem {
  id?: string;
  title?: string;
  doi?: string;
  publication_year?: number;
  primary_location?: {
    source?: {
      display_name?: string;
    };
  };
  authorships?: {
    author?: {
      display_name?: string;
    };
  }[];
}

interface SemanticScholarSearchResponse {
  data?: SemanticScholarItem[];
}

interface SemanticScholarItem {
  paperId?: string;
  title?: string;
  authors?: {
    name?: string;
  }[];
  year?: number;
  venue?: string;
  externalIds?: {
    DOI?: string;
    ArXiv?: string;
  };
  url?: string;
}

interface DblpSparqlValue {
  type?: string;
  value?: string;
}

interface DblpSparqlBinding {
  pub?: DblpSparqlValue;
  page?: DblpSparqlValue;
  title?: DblpSparqlValue;
  year?: DblpSparqlValue;
  venue?: DblpSparqlValue;
  doi?: DblpSparqlValue;
  authors?: DblpSparqlValue;
}

interface DblpSparqlResponse {
  results?: {
    bindings?: DblpSparqlBinding[];
  };
}
