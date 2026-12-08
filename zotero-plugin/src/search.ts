import { usenixArchivePaper, usenixDownload } from "../../src/usenix-url.js";
import { detectPdfTitle } from "../../src/pdf-heading.js";
import { formatBibtexText, normalizeDoi } from "../../src/bibtex.js";
import { createSearchSession, fetchJson, fetchText } from "../../src/http.js";
import { buildTitleMetadataCandidate, extractArxivId, extractDoi, normalizeWhitespace, stripArxivVersion, usenixPdfFrontMatter, usenixPaperUrl, usenixPresentationUrl } from "../../src/queries.js";
import { searchBibtex } from "../../src/search.js";
import type { PdfMetadataCandidate, SearchResult, SearchSourceError, SourceCredentials } from "../../src/types.js";

import { defaultSettings, type SearchSettings } from "./settings.js";

interface ZoteroAttachment {
  id: number;
  attachmentFilename?: string;
  isPDFAttachment(): boolean;
  getField(field: string): string;
}

interface ZoteroItem {
  key: string;
  getField(field: string, unformatted?: boolean, includeBaseMapped?: boolean): string;
  getCreatorsJSON(): Array<{ creatorType: string; name?: string; firstName?: string; lastName?: string }>;
  getBestAttachment(): Promise<false | ZoteroAttachment>;
}

export function itemMetadata(item: ZoteroItem, filePath = `zotero:item:${item.key}`): PdfMetadataCandidate {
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

  const metadata = buildTitleMetadataCandidate(title, filePath);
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
type SearchOverride = { kind: "title" | "doi" | "arxiv"; value: string };

export function parseSearchOverride(kind: SearchOverride["kind"], input: string): SearchOverride | undefined {
  const value = kind === "doi" ? extractDoi(normalizeDoi(input))
    : kind === "arxiv" ? extractArxivId(input)
    : normalizeWhitespace(input);
  return value ? { kind, value } : undefined;
}

function pathKey(path: string): string | undefined {
  try {
    return decodeURIComponent(path).replace(/\/+$/, "").toLowerCase();
  } catch (error) {
    if (!(error instanceof URIError)) throw error;
    return undefined;
  }
}

function parseWebUrl(value: string): URL | undefined {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url : undefined;
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return undefined;
  }
}

const arxivIdentifier = /^(?:\d{2}(?:0[1-9]|1[0-2])\.\d{4,5}|[a-z]+(?:-[a-z]+)*(?:\.[a-z]{2})?\/\d{2}(?:0[1-9]|1[0-2])\d{3})(?:v[1-9]\d*)?$/i;

export function candidateLinks({ doi, arxivId, url }: Pick<SearchResult, "doi" | "arxivId" | "url">) {
  const links: Array<{ label?: string; url: string }> = [];
  const normalizedDoi = normalizeDoi(doi ?? "").trim();
  const validDoi = /^10\.\d{4,9}\/\S+$/u.test(normalizedDoi) && !/[\\\x00-\x1F\x7F\uD800-\uDFFF]/u.test(normalizedDoi);
  const doiUrl = validDoi
    ? new URL(`https://doi.org/${encodeURI(normalizedDoi).replace(/[#?]/g, encodeURIComponent)}`)
    : undefined;
  if (doiUrl) links.push({ label: "DOI", url: doiUrl.href });
  const cleanArxivId = arxivId?.trim().replace(/^arxiv:\s*/i, "").replace(/V(?=\d+$)/, "v");
  const archiveId = cleanArxivId && arxivIdentifier.test(cleanArxivId) ? cleanArxivId : undefined;
  if (archiveId) links.push({ label: "arXiv", url: `https://arxiv.org/abs/${archiveId}` });
  const page = url ? parseWebUrl(url) : undefined;
  if (!page) return links;

  const pageDoiKey = doiUrl && /^(?:dx\.)?doi\.org$/.test(page.hostname) ? pathKey(page.pathname) : undefined;
  const sameDoi = doiUrl && pageDoiKey && pageDoiKey === pathKey(doiUrl.pathname);
  const arxivPath = /^(?:www\.)?arxiv\.org$/.test(page.hostname)
    && /^\/(?:abs|pdf|html)\/(.+?)\/?$/.exec(page.pathname)?.[1];
  const pageArxivKey = arxivPath && pathKey(arxivPath);
  const sameArxiv = archiveId && pageArxivKey &&
    stripArxivVersion(pageArxivKey.replace(/\.pdf$/, "")) === stripArxivVersion(archiveId).toLowerCase();
  if (!sameDoi && !sameArxiv) links.push({ url: page.href });
  return links;
}

function isFileTitle(title: string | undefined, filename: string | undefined, attachmentUrl: string): boolean {
  if (!title || /^(?:pdf|full text pdf)$/i.test(title) || /\.pdf$/i.test(title)) return true;
  const stem = (name: string) => normalizeWhitespace(name).toLowerCase().replace(/\.pdf$/, "");
  const names = [filename, attachmentUrl.split(/[?#]/, 1)[0].split("/").pop()];
  // An attachment can be named after its paper. A plain multiword title is usable as-is.
  const filenameLike = !/\s/.test(title) || / - \d{4} - \S/.test(title);
  return (filenameLike && names.some(name => name && stem(name) === stem(title)))
    || /^(?:nsdi|osdi|usenixsecurity|fast|atc|soups|hotstorage|hotcloud)\d{2,4}(?:spring|fall)?[-_]\S+$/i.test(title);
}

async function readAttachmentHints(
  pdf: ZoteroAttachment, metadata: PdfMetadataCandidate, readFirstPage: ReadPdfFirstPage, preferPdf: boolean
): Promise<{ readPdf: boolean; url?: string }> {
  const parentUrl = metadata.url;
  const priorityUrl = preferPdf ? undefined : parentUrl;
  const attachmentUrl = pdf.getField("url");
  const directUrl = usenixPresentationUrl(attachmentUrl) ?? (preferPdf ? usenixDownload(attachmentUrl)?.url : undefined);
  if (directUrl) {
    metadata.url = priorityUrl ?? directUrl;
    return { readPdf: false, url: directUrl };
  }
  const attachmentLocator = usenixPaperUrl(attachmentUrl);
  metadata.url = priorityUrl ?? attachmentLocator ?? parentUrl;
  const page = await readFirstPage(pdf.id);
  const hints = usenixPdfFrontMatter(page);
  const url = hints.url ?? attachmentLocator;
  metadata.url = priorityUrl ?? url ?? parentUrl;
  metadata.venue ??= hints.venue;
  if (!hints.venue && isFileTitle(metadata.title, pdf.attachmentFilename, attachmentUrl)) {
    metadata.title = detectPdfTitle(page.split(/\r?\n/)).title ?? metadata.title;
  }
  return { readPdf: true, url };
}

export async function searchItem(
  item: ZoteroItem | undefined,
  signal: AbortSignal,
  { settings = defaultSettings, fetcher, selectedPdf, readPdfFirstPage, override, onMetadata }: {
    settings?: SearchSettings; fetcher?: typeof fetch; readPdfFirstPage?: ReadPdfFirstPage;
    selectedPdf?: ZoteroAttachment;
    override?: SearchOverride;
    onMetadata?: (metadata: PdfMetadataCandidate, readPdf: boolean) => void;
  } = {}
) {
  const bridge = (globalThis as { Zotero?: { SearchBibtexHostBridge?: { fetch: typeof fetch; readPdfFirstPage: ReadPdfFirstPage } } })
    .Zotero?.SearchBibtexHostBridge;
  const activeFetcher = fetcher ?? bridge?.fetch ?? fetch;
  const readFirstPage = readPdfFirstPage ?? bridge?.readPdfFirstPage;
  signal.throwIfAborted();
  const filePath = selectedPdf ? `zotero:attachment:${selectedPdf.id}` : `zotero:item:${item?.key}`;
  const initialTitle = !item && !override ? selectedPdf?.getField("title") || selectedPdf?.attachmentFilename || "" : "";
  const metadata = item && !override
    ? itemMetadata(item, filePath)
    : buildTitleMetadataCandidate(initialTitle, filePath);
  if (override) metadata[override.kind === "arxiv" ? "arxivId" : override.kind] = override.value;
  let readPdf = false;
  let selectedUrl: string | undefined;
  onMetadata?.(metadata, readPdf);
  const attachmentErrors: SearchSourceError[] = [];
  // Archive PDFs may need a printed title to find their migrated record.
  // Modern paper and PDF locators on the parent can be verified directly.
  const archive = usenixArchivePaper(metadata.url);
  if (!override && (selectedPdf || !metadata.url || (archive && /\.pdf$/i.test(archive.path))) && settings.sourcePriority.includes("usenix") && readFirstPage) {
    try {
      const pdf = selectedPdf ?? await item?.getBestAttachment();
      signal.throwIfAborted();
      if (pdf && pdf.isPDFAttachment()) {
        const hints = await readAttachmentHints(pdf, metadata, readFirstPage, Boolean(selectedPdf));
        readPdf = hints.readPdf;
        if (selectedPdf) selectedUrl = hints.url;
      }
    } catch (error) {
      signal.throwIfAborted();
      const message = `Could not read PDF attachment for USENIX lookup: ${error instanceof Error ? error.message : String(error)}`;
      if (!metadata.title && !metadata.doi && !metadata.arxivId && !metadata.url) throw new Error(message, { cause: error });
      attachmentErrors.push({ source: "usenix", query: metadata.filePath, message });
    }
  }
  signal.throwIfAborted();
  // Modern URLs identify the selected PDF directly. Migrated archive PDFs can also need the title.
  const queryMetadata = selectedUrl && !usenixArchivePaper(selectedUrl)
    ? buildTitleMetadataCandidate(selectedUrl, filePath) : metadata;
  onMetadata?.(queryMetadata, readPdf);
  const { results, sourceErrors } = await searchBibtex(queryMetadata, {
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
