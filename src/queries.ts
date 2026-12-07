import { usenixDownload, usenixPaperUrl } from "./usenix-url.js";
export { usenixPaperUrl, usenixPresentationUrl } from "./usenix-url.js";
import type { PdfMetadataCandidate, SearchQueryCandidate } from "./types.js";

const DOI_PATTERN = /\b10\.\d{4,9}\/[-._;()/:A-Z0-9]+/i;
const ARXIV_PATTERN = /\b(?:arxiv\s*:\s*)?([0-9]{4}\.[0-9]{4,5})(v[0-9]+)?\b/i;

export function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function stripArxivVersion(arxivId: string): string {
  return arxivId.replace(/v[0-9]+$/i, "");
}

export function extractDoi(value: string): string | undefined {
  const match = value.match(DOI_PATTERN);
  return match?.[0].replace(/[).,;:]+$/, "");
}

export function extractArxivId(value: string): string | undefined {
  const match = value.match(ARXIV_PATTERN);
  if (!match) {
    return undefined;
  }
  return `${match[1]}${match[2] ?? ""}`;
}

export function usenixPdfFrontMatter(text: string): { url?: string; venue?: string } {
  const beforeBody = text.trimStart().split(/^\s*(?:abstract|(?:1[.\s]+)?introduction|references)\s*$/im, 1)[0];
  const cover = beforeBody.match(/^This paper is included in the Proceedings of (.+?)(?:\.\s|\n(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec))/ims);
  const frontMatter = cover ? beforeBody : beforeBody.split(/\r?\n\r?\n/, 1)[0];
  // Zotero's PDF reader can join every line on a publisher cover into one paragraph.
  const parts = frontMatter.split(cover ? /\s+/ : /\r?\n/);
  const urls = new Set(parts.map(usenixPaperUrl).filter((url): url is string => !!url));
  // A cover can print both the public landing page and the PDF it links to.
  for (const url of urls) {
    const pdf = usenixDownload(url);
    if (pdf && urls.has(pdf.presentation)) urls.delete(url);
  }
  const [onlyUrl] = urls;
  return { url: urls.size === 1 ? onlyUrl : undefined, venue: cover ? normalizeWhitespace(cover[1]) : undefined };
}

export function generateSearchQueries(candidate: PdfMetadataCandidate): SearchQueryCandidate[] {
  const queries: SearchQueryCandidate[] = [];

  if (candidate.doi) {
    queries.push({ kind: "doi", value: candidate.doi, confidence: 1 });
  }

  if (candidate.arxivId) {
    queries.push({
      kind: "arxiv",
      value: stripArxivVersion(candidate.arxivId),
      confidence: 0.98
    });
  }

  if (candidate.title) {
    queries.push({ kind: "title", value: candidate.title, confidence: 0.78 });

    const firstAuthor = candidate.authors[0];
    if (firstAuthor) {
      queries.push({
        kind: "title-author",
        value: `${candidate.title} ${firstAuthor}`,
        confidence: 0.72
      });
    }
  }

  const url = usenixPaperUrl(candidate.url);
  if (url) {
    queries.push({ kind: "url", value: url, confidence: 1 });
  }
  if (queries.length === 0) {
    throw new Error(`No usable metadata query could be generated for ${candidate.filePath}`);
  }

  return queries;
}

export function buildTitleMetadataCandidate(title: string, filePath = "stdin:title"): PdfMetadataCandidate {
  const normalizedTitle = normalizeWhitespace(title);
  const url = usenixPaperUrl(normalizedTitle);
  return {
    filePath,
    pageCount: 0,
    title: url ? undefined : normalizedTitle || undefined,
    ...(url && { url }),
    authors: [],
    textSample: normalizedTitle
  };
}
