import { usenixArchivePaper } from "../../src/usenix-url.js";
import { detectPdfTitle } from "../../src/pdf-heading.js";
import { formatBibtexText, normalizeDoi } from "../../src/bibtex.js";
import { createSearchSession, fetchJson, fetchText } from "../../src/http.js";
import { buildTitleMetadataCandidate, extractArxivId, normalizeWhitespace, usenixPdfFrontMatter, usenixPaperUrl, usenixPresentationUrl } from "../../src/queries.js";
import { searchBibtex } from "../../src/search.js";
import type { PdfMetadataCandidate, SearchSourceError, SourceCredentials } from "../../src/types.js";

import { defaultSettings, type SearchSettings } from "./settings.js";

interface ZoteroItem {
  key: string;
  getField(field: string, unformatted?: boolean, includeBaseMapped?: boolean): string;
  getCreatorsJSON(): Array<{ creatorType: string; name?: string; firstName?: string; lastName?: string }>;
  getBestAttachment(): Promise<false | {
    id: number;
    attachmentFilename?: string;
    isPDFAttachment(): boolean;
    getField(field: string): string;
  }>;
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

  const metadata = buildTitleMetadataCandidate(title, `zotero:item:${item.key}`);
  return {
    ...metadata,
    authors,
    url: usenixPaperUrl(url) ?? metadata.url,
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

type ReadPdfFirstPage = (attachmentID: number) => Promise<string>;

function isFileTitle(title: string | undefined, filename: string | undefined, attachmentUrl: string): boolean {
  if (!title || /^(?:pdf|full text pdf)$/i.test(title) || /\.pdf$/i.test(title)) return true;
  const stem = (name: string) => name.toLowerCase().replace(/\.pdf$/i, "");
  const names = [filename, attachmentUrl.split(/[?#]/, 1)[0].split("/").pop()];
  return (!/\s/.test(title) && names.some(name => name && stem(name) === stem(title)))
    || /^(?:nsdi|osdi|usenixsecurity|fast|atc|soups|hotstorage|hotcloud)\d{2,4}(?:spring|fall)?[-_]\S+$/i.test(title);
}

async function readAttachmentHints(
  item: ZoteroItem, metadata: PdfMetadataCandidate, readFirstPage: ReadPdfFirstPage, signal: AbortSignal
): Promise<void> {
  const pdf = await item.getBestAttachment();
  signal.throwIfAborted();
  if (!pdf || !pdf.isPDFAttachment()) return;
  const parentUrl = metadata.url;
  const attachmentUrl = pdf.getField("url");
  const presentation = usenixPresentationUrl(attachmentUrl);
  if (presentation) {
    metadata.url ??= presentation;
    return;
  }
  // Keep the file's own locator available even if the local copy cannot be read.
  metadata.url ??= usenixPaperUrl(attachmentUrl);
  const page = await readFirstPage(pdf.id);
  const hints = usenixPdfFrontMatter(page);
  metadata.url = parentUrl ?? hints.url ?? metadata.url;
  metadata.venue ??= hints.venue;
  if (!hints.venue && isFileTitle(metadata.title, pdf.attachmentFilename, attachmentUrl)) {
    metadata.title = detectPdfTitle(page.split(/\r?\n/)).title ?? metadata.title;
  }
}

export async function searchItem(
  item: ZoteroItem,
  signal: AbortSignal,
  { settings = defaultSettings, fetcher, readPdfFirstPage }: {
    settings?: SearchSettings; fetcher?: typeof fetch; readPdfFirstPage?: ReadPdfFirstPage;
  } = {}
) {
  const bridge = (globalThis as { Zotero?: { SearchBibtexHostBridge?: { fetch: typeof fetch; readPdfFirstPage: ReadPdfFirstPage } } })
    .Zotero?.SearchBibtexHostBridge;
  const activeFetcher = fetcher ?? bridge?.fetch ?? fetch;
  const readFirstPage = readPdfFirstPage ?? bridge?.readPdfFirstPage;
  signal.throwIfAborted();
  const metadata = itemMetadata(item);
  const attachmentErrors: SearchSourceError[] = [];
  // Archive PDFs may need a printed title to find their migrated record.
  // Modern paper and PDF locators on the parent can be verified directly.
  const archive = usenixArchivePaper(metadata.url);
  if ((!metadata.url || (archive && /\.pdf$/i.test(archive.path))) && settings.sourcePriority.includes("usenix") && readFirstPage) {
    try {
      await readAttachmentHints(item, metadata, readFirstPage, signal);
    } catch (error) {
      signal.throwIfAborted();
      const message = `Could not read PDF attachment for USENIX lookup: ${error instanceof Error ? error.message : String(error)}`;
      if (!metadata.title && !metadata.doi && !metadata.arxivId && !metadata.url) throw new Error(message, { cause: error });
      attachmentErrors.push({ source: "usenix", query: metadata.filePath, message });
    }
  }
  signal.throwIfAborted();
  const { results, sourceErrors } = await searchBibtex(metadata, {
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
  return { results, sourceErrors: [...attachmentErrors, ...sourceErrors] };
}

export { createSearchSession, fetchJson, fetchText, formatBibtexText };
