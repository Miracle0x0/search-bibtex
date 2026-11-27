import type { FetchLike, FetchRequestOptions } from "./http.js";
import { fetchText, HttpRequestError, toSourceError } from "./http.js";
import { normalizeWhitespace, stripArxivVersion } from "./queries.js";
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

function parseBibtexLikeText(value: string): { entryType: string; citationKey?: string; fields: Array<[string, string]> } | undefined {
  const header = value.match(/^@([A-Za-z][A-Za-z0-9_-]*)\s*([({])/s);
  if (!header) {
    return undefined;
  }

  const entryEnd = findFirstEntryEnd(value, header[0].length, header[2]);
  if (entryEnd !== value.length - 1) {
    return undefined;
  }

  const entryType = header[1];
  const body = value.slice(header[0].length, entryEnd);
  const separatorIndex = findTopLevelComma(body);
  const head = separatorIndex === -1 ? body.trim() : body.slice(0, separatorIndex).trim();
  const citationKey = head || undefined;
  const fieldText = separatorIndex === -1 ? "" : body.slice(separatorIndex + 1);
  return {
    entryType,
    citationKey,
    fields: parseBibtexFieldPairs(fieldText)
  };
}

function findFirstEntryEnd(value: string, startIndex: number, openDelimiter: string): number {
  const closeDelimiter = openDelimiter === "{" ? "}" : ")";
  let depth = 1;
  let inQuote = false;
  let escaped = false;

  for (let index = startIndex; index < value.length; index += 1) {
    const char = value[index];
    if (inQuote) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (char === "\\") {
        escaped = true;
        continue;
      }
      if (char === "\"") {
        inQuote = false;
      }
      continue;
    }

    if (char === "\"") {
      inQuote = true;
      continue;
    }
    if (char === openDelimiter) {
      depth += 1;
      continue;
    }
    if (char === closeDelimiter) {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }

  return -1;
}

function parseBibtexFieldPairs(text: string): Array<[string, string]> {
  const fields: Array<[string, string]> = [];
  for (const segment of splitTopLevelSegments(text)) {
    const equalsIndex = findTopLevelEquals(segment);
    if (equalsIndex === -1) {
      continue;
    }

    const name = segment.slice(0, equalsIndex).trim().toLowerCase();
    const value = segment.slice(equalsIndex + 1).trim();
    if (!name || !value) {
      continue;
    }

    fields.push([name, value]);
  }
  return fields;
}

function splitTopLevelSegments(text: string): string[] {
  const segments: string[] = [];
  let current = "";
  let braceDepth = 0;
  let parenDepth = 0;
  let inQuote = false;
  let escaped = false;

  for (const char of text) {
    if (inQuote) {
      current += char;
      if (escaped) {
        escaped = false;
        continue;
      }
      if (char === "\\") {
        escaped = true;
        continue;
      }
      if (char === "\"") {
        inQuote = false;
      }
      continue;
    }

    if (char === "\"") {
      inQuote = true;
      current += char;
      continue;
    }

    if (char === "{") {
      braceDepth += 1;
      current += char;
      continue;
    }

    if (char === "}") {
      braceDepth = Math.max(0, braceDepth - 1);
      current += char;
      continue;
    }

    if (char === "(") {
      parenDepth += 1;
      current += char;
      continue;
    }

    if (char === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      current += char;
      continue;
    }

    if (char === "," && braceDepth === 0 && parenDepth === 0) {
      if (current.trim()) {
        segments.push(current.trim());
      }
      current = "";
      continue;
    }

    current += char;
  }

  if (current.trim()) {
    segments.push(current.trim());
  }

  return segments;
}

function findTopLevelComma(text: string): number {
  let braceDepth = 0;
  let parenDepth = 0;
  let inQuote = false;
  let escaped = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (inQuote) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (char === "\\") {
        escaped = true;
        continue;
      }
      if (char === "\"") {
        inQuote = false;
      }
      continue;
    }

    if (char === "\"") {
      inQuote = true;
      continue;
    }
    if (char === "{") {
      braceDepth += 1;
      continue;
    }
    if (char === "}") {
      braceDepth = Math.max(0, braceDepth - 1);
      continue;
    }
    if (char === "(") {
      parenDepth += 1;
      continue;
    }
    if (char === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      continue;
    }
    if (char === "," && braceDepth === 0 && parenDepth === 0) {
      return index;
    }
  }

  return -1;
}

function findTopLevelEquals(text: string): number {
  let braceDepth = 0;
  let parenDepth = 0;
  let inQuote = false;
  let escaped = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (inQuote) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (char === "\\") {
        escaped = true;
        continue;
      }
      if (char === "\"") {
        inQuote = false;
      }
      continue;
    }

    if (char === "\"") {
      inQuote = true;
      continue;
    }
    if (char === "{") {
      braceDepth += 1;
      continue;
    }
    if (char === "}") {
      braceDepth = Math.max(0, braceDepth - 1);
      continue;
    }
    if (char === "(") {
      parenDepth += 1;
      continue;
    }
    if (char === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      continue;
    }
    if (char === "=" && braceDepth === 0 && parenDepth === 0) {
      return index;
    }
  }

  return -1;
}
