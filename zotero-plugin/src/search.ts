import { formatBibtexText, normalizeDoi } from "../../src/bibtex.js";
import { buildTitleMetadataCandidate, extractArxivId, normalizeWhitespace } from "../../src/queries.js";
import { searchBibtex } from "../../src/search.js";
import type { PdfMetadataCandidate } from "../../src/types.js";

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
    doi,
    arxivId: extractArxivId(arxivField ?? "") ?? extractArxivId(arxivURL ?? "") ?? extractArxivId(archiveID),
    year: /^\d{4}$/.test(year) ? Number(year) : undefined
  };
}

export async function searchItem(
  item: ZoteroItem,
  signal: AbortSignal,
  { settings = defaultSettings, fetcher = fetch }: { settings?: SearchSettings; fetcher?: typeof fetch } = {}
) {
  signal.throwIfAborted();
  const { results, sourceErrors } = await searchBibtex(itemMetadata(item), {
    preferences: { sourcePriority: settings.sourcePriority, limit: settings.limit },
    timeoutMs: settings.timeoutSeconds * 1000,
    parallel: settings.parallel,
    fetcher: (url, init) => fetcher(url, {
      ...init,
      credentials: "omit",
      signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal
    })
  });
  signal.throwIfAborted();
  return { results, sourceErrors };
}

export { formatBibtexText };
