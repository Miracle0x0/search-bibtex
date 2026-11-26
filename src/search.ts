import { XMLParser } from "fast-xml-parser";

import { fetchBibtexForRecordWithFallback, normalizeDoi, type BibtexFetchOutcome } from "./bibtex.js";
import type { CustomSourceConfig } from "./config.js";
import { defaultSearchPreferences, defaultSearchTimeoutMs } from "./defaults.js";
import { createCustomSearchSource } from "./custom-source.js";
import type { FetchLike } from "./http.js";
import { fetchJson, fetchText, toSourceError } from "./http.js";
import { extractArxivId, generateSearchQueries, normalizeWhitespace, stripArxivVersion } from "./queries.js";
import { type BibliographicCandidate, rankBibliographicCandidates } from "./ranking.js";
import type { SearchSource, SearchSourceRegistry, SourceSearchContext } from "./source.js";
import type {
  PaperSource,
  PdfMetadataCandidate,
  SearchPreferences,
  SearchQueryCandidate,
  SearchResponse,
  SearchResult,
  SearchSourceError,
  SortWeights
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
  const sourceRegistry = options.sourceRegistry ?? createSearchSourceRegistry(options.customSources);
  const preferences = mergeSearchPreferences(options.preferences);
  assertRegisteredSources(preferences.sourcePriority, sourceRegistry);
  const parallel = options.parallel ?? true;
  const timeoutMs = options.timeoutMs ?? defaultSearchTimeoutMs;
  if (parallel) {
    return await searchBibtexParallel(
      metadata,
      preferences,
      generateSearchQueries(metadata),
      options.fetcher ?? fetch,
      options.onProgress,
      timeoutMs,
      sourceRegistry
    );
  }

  const queries = generateSearchQueries(metadata);
  const timeout = createSearchTimeoutController(timeoutMs);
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
      try {
        candidates.push(...await searchSource(source, sourceRegistry, { metadata, queries, fetcher, signal: timeout.signal, limit: preferences.limit }));
        completedSources.push(source);
      } catch (error) {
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

    const ranked = rankBibliographicCandidates(metadata, candidates, preferences).slice(0, preferences.limit * 2);
    const results: SearchResult[] = [];

    if (!timedOut) {
      for (const candidate of ranked) {
        try {
          const { bibtex, warnings } = await fetchBibtexForCandidate(candidate, sourceRegistry, fetcher, { signal: timeout.signal });
          sourceErrors.push(...warnings);
          results.push({ ...candidate, bibtex });
          if (results.length >= preferences.limit) {
            break;
          }
        } catch (error) {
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
  sourceRegistry: SearchSourceRegistry
): Promise<SearchResponse> {
  const candidatesBySource: Array<BibliographicCandidate[] | undefined> = new Array(preferences.sourcePriority.length);
  const sourceErrorsBySource: Array<SearchSourceError | undefined> = new Array(preferences.sourcePriority.length);
  const completedSources: PaperSource[] = [];
  const failedSources: PaperSource[] = [];

  onProgress?.({
    completed: 0,
    total: preferences.sourcePriority.length,
    completedSources: [],
    failedSources: []
  });

  await Promise.all(preferences.sourcePriority.map(async (source, index) => {
    const timeout = createSearchTimeoutController(timeoutMs);
    try {
      candidatesBySource[index] = await searchSource(source, sourceRegistry, {
        metadata,
        queries,
        fetcher,
        signal: timeout.signal,
        limit: preferences.limit
      });
      completedSources.push(source);
    } catch (error) {
      failedSources.push(source);
      sourceErrorsBySource[index] = toSourceError(
        source,
        queries[0]?.value ?? metadata.title ?? metadata.filePath,
        error
      );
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

  const candidates = candidatesBySource.flatMap((value) => value ?? []);
  const ranked = rankBibliographicCandidates(metadata, candidates, preferences).slice(0, preferences.limit * 2);
  const resultsByIndex: Array<SearchResult | undefined> = new Array(ranked.length);
  const bibtexErrorsByIndex: Array<SearchSourceError[]> = Array.from({ length: ranked.length }, () => []);

  await Promise.all(ranked.map(async (candidate, index) => {
    const timeout = createSearchTimeoutController(timeoutMs);
    try {
      const { bibtex, warnings } = await fetchBibtexForCandidate(candidate, sourceRegistry, fetcher, { signal: timeout.signal });
      bibtexErrorsByIndex[index].push(...warnings);
      resultsByIndex[index] = { ...candidate, bibtex };
    } catch (error) {
      bibtexErrorsByIndex[index].push(toSourceError(candidate.source, candidate.title, error));
    } finally {
      timeout.cleanup();
    }
  }));

  return {
    metadata,
    queries,
    results: resultsByIndex.filter((result): result is SearchResult => result !== undefined).slice(0, preferences.limit),
    sourceErrors: [
      ...sourceErrorsBySource.filter((error): error is SearchSourceError => error !== undefined),
      ...bibtexErrorsByIndex.flat()
    ]
  };
}

function createSearchTimeoutController(timeoutMs: number): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const graceMs = Math.min(1000, Math.max(100, Math.floor(timeoutMs * 0.01)));
  const timer = setTimeout(() => {
    controller.abort(new SearchTimeoutError(timeoutMs));
  }, timeoutMs + graceMs);

  return {
    signal: controller.signal,
    cleanup: () => clearTimeout(timer)
  };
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
  return registeredSource.search(context);
}

async function fetchBibtexForCandidate(
  candidate: BibliographicCandidate,
  sourceRegistry: SearchSourceRegistry,
  fetcher: FetchLike,
  options: { signal?: AbortSignal }
): Promise<BibtexFetchOutcome> {
  const registeredSource = sourceRegistry.get(candidate.source);
  if (registeredSource?.fetchBibtex) {
    return {
      bibtex: await registeredSource.fetchBibtex(candidate, { fetcher, signal: options.signal }),
      warnings: []
    };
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
  { name: "arxiv", search: searchArxiv },
  { name: "crossref", search: searchCrossref },
  { name: "semantic-scholar", search: searchSemanticScholar },
  { name: "openalex", search: searchOpenAlex },
  { name: "dblp", search: searchDblp },
  { name: "doi", search: async (context) => searchDoi(context.metadata) }
];

async function searchDblp(context: SourceSearchContext): Promise<BibliographicCandidate[]> {
  const query = context.metadata.title ?? context.metadata.doi ?? context.queries[0].value;
  const url = new URL("https://dblp.org/search/publ/api");
  url.searchParams.set("q", query);
  url.searchParams.set("format", "json");
  url.searchParams.set("h", String(context.limit));

  const response = await fetchJson<DblpSearchResponse>(context.fetcher, url.toString(), { signal: context.signal });
  return normalizeDblpHits(response);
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
      url: firstStringValue(info.url)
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

  const xml = await fetchText(context.fetcher, url.toString(), "application/atom+xml", { signal: context.signal });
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
  if (context.metadata.doi) {
    const url = `https://api.crossref.org/works/${encodeURIComponent(context.metadata.doi)}`;
    const response = await fetchJson<CrossrefSingleResponse>(context.fetcher, url, { signal: context.signal });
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
  const response = await fetchJson<CrossrefSearchResponse>(context.fetcher, url.toString(), { signal: context.signal });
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
  const url = new URL("https://api.openalex.org/works");
  if (context.metadata.doi) {
    url.searchParams.set("filter", `doi:${context.metadata.doi}`);
  } else if (context.metadata.title) {
    url.searchParams.set("search", context.metadata.title);
  } else {
    return [];
  }
  url.searchParams.set("per-page", String(context.limit));

  const response = await fetchJson<OpenAlexSearchResponse>(context.fetcher, url.toString(), { signal: context.signal });
  if (!isObject(response)) {
    throw new Error("OpenAlex returned an unexpected search response.");
  }
  return toArray(response.results).map((item) => {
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
  }).filter(hasTitle);
}

async function searchSemanticScholar(context: SourceSearchContext): Promise<BibliographicCandidate[]> {
  if (context.metadata.doi || context.metadata.arxivId) {
    const id = context.metadata.doi ? `DOI:${context.metadata.doi}` : `ARXIV:${stripArxivVersion(context.metadata.arxivId!)}`;
    const url = new URL(`https://api.semanticscholar.org/graph/v1/paper/${encodeURIComponent(id)}`);
    url.searchParams.set("fields", "title,authors,year,venue,externalIds,url");
    const item = await fetchJson<SemanticScholarItem>(context.fetcher, url.toString(), { signal: context.signal });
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
  const response = await fetchJson<SemanticScholarSearchResponse>(context.fetcher, url.toString(), { signal: context.signal });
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
