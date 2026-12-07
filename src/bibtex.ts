import { parse } from "node-html-parser";

import { bibtexDisplayText, parseBibtexLikeText } from "./bibtex-syntax.js";
import type { FetchLike, FetchRequestOptions } from "./http.js";
import { fetchText, HttpRequestError, toSourceError } from "./http.js";
import { normalizeWhitespace, stripArxivVersion, usenixPresentationUrl } from "./queries.js";
import { usenixDownload, usenixPdfKey } from "./usenix-url.js";
import type { SearchResult, SearchSourceError } from "./types.js";

export interface BibtexRecord {
  source: SearchResult["source"];
  sourceId?: string;
  title: string;
  authors: string[];
  year?: number;
  doi?: string;
  arxivId?: string;
  venue?: string;
  url?: string;
}

export interface BibtexFetchOutcome {
  bibtex: string;
  warnings: SearchSourceError[];
}

export async function fetchBibtexForRecord(
  record: BibtexRecord,
  fetcher: FetchLike,
  options: FetchRequestOptions = {}
): Promise<string> {
  if (record.source === "usenix") {
    return (await fetchUsenixPaper(record.url, fetcher, options)).bibtex;
  }
  if (record.source === "dblp" && record.sourceId) {
    return fetchDblpBibtex(record.sourceId, fetcher, options);
  }

  if (record.doi) {
    return fetchDoiBibtex(record.doi, fetcher, options);
  }

  return generateBibtex(record);
}

export async function fetchBibtexForRecordWithFallback(
  record: BibtexRecord,
  fetcher: FetchLike,
  options: FetchRequestOptions = {}
): Promise<BibtexFetchOutcome> {
  if (options.signal?.aborted) {
    throw options.signal.reason ?? new Error("Aborted");
  }

  if (record.source === "usenix") {
    const paper = await fetchUsenixPaper(record.url, fetcher, options);
    return { bibtex: paper.bibtex, warnings: [] };
  }
  if (record.source === "doi") {
    if (!record.doi) {
      throw new Error(`DOI source record "${record.title}" is missing a DOI.`);
    }
    return {
      bibtex: await fetchDoiBibtex(record.doi, fetcher, options),
      warnings: []
    };
  }

  const warnings: SearchSourceError[] = [];

  if (record.source === "dblp" && record.sourceId) {
    const dblpBlocked = options.session?.getBlockedHostError("dblp.org");
    if (dblpBlocked?.kind !== "bot-challenge") {
      try {
        return {
          bibtex: await fetchDblpBibtex(record.sourceId, fetcher, options),
          warnings
        };
      } catch (error) {
        rethrowIfAborted(error, options.signal);
        warnings.push(toSourceError("dblp", record.title, error));
      }
    }
  }

  if (record.doi) {
    try {
      return {
        bibtex: await fetchDoiBibtex(record.doi, fetcher, options),
        warnings
      };
    } catch (error) {
      rethrowIfAborted(error, options.signal);
      warnings.push(toSourceError(record.source, record.title, error));
    }
  }

  return {
    bibtex: generateBibtex(record),
    warnings
  };
}

export async function fetchDoiBibtex(
  doi: string,
  fetcher: FetchLike,
  options: FetchRequestOptions = {}
): Promise<string> {
  const normalizedDoi = normalizeDoi(doi);
  const url = `https://doi.org/${encodeURIComponent(normalizedDoi)}`;
  const fetchEntry = async (signal: AbortSignal | undefined) => validateFetchedBibtex(
    await fetchText(fetcher, url, "application/x-bibtex", { ...options, signal }),
    url
  );
  return options.session
    ? options.session.getOrFetchBibtex(`doi:${normalizedDoi}`, options.signal, fetchEntry)
    : fetchEntry(options.signal);
}

export async function fetchDblpBibtex(
  sourceId: string,
  fetcher: FetchLike,
  options: FetchRequestOptions = {}
): Promise<string> {
  const key = sourceId.replace(/^https?:\/\/dblp\.org\/rec\//i, "").replace(/\.bib$/i, "");
  const url = `https://dblp.org/rec/${key}.bib`;
  const fetchEntry = async (signal: AbortSignal | undefined) => validateFetchedBibtex(
    await fetchText(fetcher, url, "application/x-bibtex", { ...options, signal }),
    url
  );
  return options.session
    ? options.session.getOrFetchBibtex(`dblp:${key}`, options.signal, fetchEntry)
    : fetchEntry(options.signal);
}

export async function fetchUsenixPaper(
  page: string | undefined,
  fetcher: FetchLike,
  options: FetchRequestOptions & { linkedPdf?: string } = {}
): Promise<BibtexRecord & { bibtex: string }> {
  const download = usenixDownload(page);
  const url = download?.presentation ?? usenixPresentationUrl(page);
  if (!url) throw new Error("USENIX record requires an official paper URL.");
  const readPaper = async (signal?: AbortSignal) => {
    const html = await fetchText(fetcher, url, "text/html", { ...options, signal });
    const document = parse(html);
    const entries = document.querySelectorAll(".bibtex-text-entry");
    if (entries.length !== 1) {
      throw new HttpRequestError(`Expected one official BibTeX entry at ${url}, found ${entries.length}.`, url, 200, { kind: "invalid-response" });
    }
    const bibtex = entries[0].textContent.trim().replace(/\n[ \t]*\n/g, "\n");
    const parsed = parseBibtexLikeText(bibtex);
    const fields = new Map(parsed?.fields);
    const field = (key: string) => {
      const raw = fields.get(key);
      return raw && normalizeWhitespace(bibtexDisplayText(raw.replace(/^[{"]([\s\S]*)[}"]$/, "$1")));
    };
    const title = field("title");
    if (!parsed?.citationKey || !title) {
      throw new HttpRequestError(`Invalid paper BibTeX at ${url}.`, url, 200, { kind: "invalid-response" });
    }
    const year = field("year");
    const files = document.querySelectorAll('meta[name="citation_pdf_url"], .field-name-field-final-paper-pdf a[href], .field-name-field-presentation-pdf a[href]')
      .flatMap(element => {
        const file = element.getAttribute("content") ?? element.getAttribute("href");
        const key = file && URL.canParse(file, url) && usenixPdfKey(new URL(file, url).href);
        return key ? [key] : [];
      });
    return {
      files,
      source: "usenix", sourceId: parsed.citationKey, url, title,
      authors: field("author")?.split(/\s+and\s+/i) ?? [],
      year: year && /^\d{4}$/.test(year) ? Number(year) : undefined,
      venue: field("booktitle"), doi: field("doi"), bibtex
    };
  };
  const { files, ...paper } = options.session
    ? await options.session.usenixPapers.get(url, options.signal, readPaper)
    : await readPaper(options.signal);
  const requested = download?.url ?? options.linkedPdf;
  if (requested && !files.includes(usenixPdfKey(requested) ?? "")) {
    throw new HttpRequestError(`USENIX page ${url} does not list the requested paper PDF ${requested}.`, url, 200, { kind: "invalid-response" });
  }
  return paper;
}

export function validateFetchedBibtex(raw: string, url: string, status?: number): string {
  const normalized = normalizeBibtex(raw);
  if (!normalized) {
    throw new HttpRequestError(`Empty BibTeX response from ${url}`, url, status);
  }
  if (normalized.startsWith("<")) {
    throw new HttpRequestError(`Expected BibTeX but received HTML/XML from ${url}`, url, status);
  }
  if (normalized.startsWith("{") || normalized.startsWith("[")) {
    throw new HttpRequestError(`Expected BibTeX but received JSON from ${url}`, url, status);
  }
  if (!/@[A-Za-z][A-Za-z0-9_-]*\s*[({]/.test(normalized) && !normalized.startsWith("%")) {
    throw new HttpRequestError(`Response from ${url} is not valid BibTeX`, url, status);
  }
  return normalized;
}

function rethrowIfAborted(error: unknown, signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw error;
  }
  if (error instanceof Error && (error.name === "AbortError" || error.name === "SearchTimeoutError")) {
    throw error;
  }
}

export function generateBibtex(record: BibtexRecord): string {
  const fields: string[] = [
    `  title = {${escapeBibtexValue(record.title)}}`,
    `  author = {${record.authors.map(escapeBibtexValue).join(" and ")}}`
  ];

  if (record.year) {
    fields.push(`  year = {${record.year}}`);
  }
  if (record.venue) {
    fields.push(`  journal = {${escapeBibtexValue(record.venue)}}`);
  }
  if (record.doi) {
    fields.push(`  doi = {${normalizeDoi(record.doi)}}`);
  }
  if (record.arxivId) {
    fields.push(`  eprint = {${stripArxivVersion(record.arxivId)}}`);
    fields.push("  archivePrefix = {arXiv}");
  }
  if (record.url) {
    fields.push(`  url = {${record.url}}`);
  }

  return `@${record.arxivId ? "article" : "misc"}{${citationKey(record)},\n${fields.join(",\n")}\n}`;
}

export function normalizeDoi(doi: string): string {
  return doi
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    .replace(/^doi:/i, "")
    .toLowerCase();
}

export function normalizeBibtex(value: string): string {
  return value.trim().replace(/\r\n/g, "\n");
}

export function formatBibtexText(value: string): string {
  const normalized = normalizeBibtex(value);
  const parsed = parseBibtexLikeText(normalized);
  if (!parsed || !parsed.citationKey || parsed.fields.length === 0) {
    return normalized;
  }

  const lines = [`@${parsed.entryType}{${parsed.citationKey},`];
  for (const [name, fieldValue] of parsed.fields) {
    lines.push(`  ${name} = ${normalizeFieldSpacing(fieldValue)},`);
  }
  lines.push("}");
  return lines.join("\n");
}

function normalizeFieldSpacing(value: string): string {
  return value.replace(/\s*\n+\s*/g, " ").trim();
}

function citationKey(record: BibtexRecord): string {
  const firstAuthor = record.authors[0]?.split(/\s+/).at(-1) ?? "paper";
  const firstTitleWord = record.title.match(/[A-Za-z0-9]+/)?.[0] ?? "work";
  const year = record.year ? String(record.year) : "nd";
  return `${firstAuthor}${year}${firstTitleWord}`.replace(/[^A-Za-z0-9:_-]/g, "");
}

function escapeBibtexValue(value: string): string {
  return normalizeWhitespace(value.replace(/<[^>]+>/g, " ")).replace(/[{}]/g, "");
}
