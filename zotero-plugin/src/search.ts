import { formatBibtexText, normalizeDoi } from "../../src/bibtex.js";
import { createSearchSession, fetchJson, fetchText } from "../../src/http.js";
import { buildTitleMetadataCandidate, extractArxivId, normalizeWhitespace, usenixPresentationUrl } from "../../src/queries.js";
import { searchBibtex } from "../../src/search.js";
import type { PdfMetadataCandidate, SourceCredentials } from "../../src/types.js";

import { defaultSettings, type SearchSettings } from "./settings.js";

interface ZoteroItem {
  key: string;
  getField(field: string, unformatted?: boolean, includeBaseMapped?: boolean): string;
  getCreatorsJSON(): Array<{ creatorType: string; name?: string; firstName?: string; lastName?: string }>;
}

export function itemMetadata(item: ZoteroItem): PdfMetadataCandidate {
  const title = item.getField("title", false, true);
  const doi = normalizeDoi(item.getField("DOI")) || undefined;
  const year = item.getField("year");
  const url = item.getField("url");
  const arxivField = item.getField("extra").match(/^arXiv:([^\r\n]*)/im)?.[1];
  const arxivURL = url.match(/^https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\/([^?#]+)/i)?.[1];
  const archiveID = /^arxiv$/i.test(item.getField("repository").trim()) ? item.getField("archiveID") : "";
  const authors = item.getCreatorsJSON()
    .filter(creator => creator.creatorType === "author")
    .map(creator => normalizeWhitespace(creator.name ?? [creator.firstName, creator.lastName].join(" ")))
    .filter(Boolean);

  return {
    ...buildTitleMetadataCandidate(title, `zotero:item:${item.key}`),
    authors,
    url: usenixPresentationUrl(url),
    venue: item.getField("conferenceName") || item.getField("proceedingsTitle") || undefined,
    doi,
    arxivId: extractArxivId(arxivField ?? "") ?? extractArxivId(arxivURL ?? "") ?? extractArxivId(archiveID),
    year: /^\d{4}$/.test(year) ? Number(year) : undefined
  };
}

function toSourceCredentials(settings: SearchSettings): SourceCredentials | undefined {
  const creds = settings.credentials;
  if (!creds) {
    return undefined;
  }
  const openalexApiKey = creds.openalexApiKey.trim() || undefined;
  const semanticScholarApiKey = creds.semanticScholarApiKey.trim() || undefined;
  const crossrefMailto = creds.crossrefMailto.trim() || undefined;
  const crossrefPlusApiToken = creds.crossrefPlusApiToken.trim() || undefined;
  if (!openalexApiKey && !semanticScholarApiKey && !crossrefMailto && !crossrefPlusApiToken) {
    return undefined;
  }
  return {
    openalexApiKey,
    semanticScholarApiKey,
    crossrefMailto,
    crossrefPlusApiToken
  };
}

function getDefaultFetcher(): typeof fetch {
  const hostFetch = (globalThis as { Zotero?: { SearchBibtexHostBridge?: { fetch?: typeof fetch } } })
    .Zotero?.SearchBibtexHostBridge?.fetch;
  return typeof hostFetch === "function" ? hostFetch : fetch;
}

export async function searchItem(
  item: ZoteroItem,
  signal: AbortSignal,
  { settings = defaultSettings, fetcher }: { settings?: SearchSettings; fetcher?: typeof fetch } = {}
) {
  const activeFetcher = fetcher ?? getDefaultFetcher();
  signal.throwIfAborted();
  const { results, sourceErrors } = await searchBibtex(itemMetadata(item), {
    preferences: { sourcePriority: settings.sourcePriority, limit: settings.limit },
    timeoutMs: settings.timeoutSeconds * 1000,
    parallel: settings.parallel,
    signal,
    credentials: toSourceCredentials(settings),
    fetcher: (url, init) => activeFetcher(url, {
      ...init,
      credentials: "omit",
      signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal
    })
  });
  signal.throwIfAborted();
  return { results, sourceErrors };
}

export { createSearchSession, fetchJson, fetchText, formatBibtexText };
