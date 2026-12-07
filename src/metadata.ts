import path from "node:path";

import { cleanTitle, detectPdfTitle, parseAuthors } from "./pdf-heading.js";
import { extractArxivId, extractDoi, normalizeWhitespace, usenixPdfFrontMatter, usenixPaperUrl } from "./queries.js";
import type { PdfDocumentSnapshot, PdfMetadataCandidate } from "./types.js";

export * from "./queries.js";
export { normalizeLine } from "./pdf-heading.js";

const YEAR_PATTERN = /\b(19[7-9][0-9]|20[0-9]{2})\b/g;

export function buildMetadataCandidate(snapshot: PdfDocumentSnapshot): PdfMetadataCandidate {
  const filename = path.basename(snapshot.filePath);
  const filenameText = filename.replace(/\.pdf$/i, "");
  const combinedText = `${filenameText}\n${snapshot.info.title ?? ""}\n${snapshot.info.author ?? ""}\n${snapshot.text}`;
  const { url, venue } = usenixPdfFrontMatter(snapshot.text);
  let paper = snapshot;
  if (venue && url) {
    const linkIndex = snapshot.lines.findIndex(line => usenixPaperUrl(line) === url);
    const sponsorIndex = snapshot.lines.findIndex(line => /is sponsored by\s*$/i.test(line));
    if (linkIndex >= 0 && linkIndex + 1 < snapshot.lines.length) {
      paper = { ...snapshot, lines: snapshot.lines.slice(linkIndex + 1) };
    } else if (sponsorIndex >= 0 && sponsorIndex < linkIndex) {
      paper = { ...snapshot, lines: snapshot.lines.slice(sponsorIndex + 1, linkIndex) };
    }
  }
  const titleMatch = detectPdfTitle(paper.lines);
  const title = cleanTitle(snapshot.info.title) ?? titleMatch.title ?? titleFromFilename(filenameText);
  const authors = parseAuthors(paper, titleMatch.endLineIndex);
  const doi = extractDoi(combinedText);
  const arxivId = extractArxivId(combinedText);
  const year = detectYear(filenameText, snapshot.text, arxivId);

  return {
    filePath: snapshot.filePath,
    pageCount: snapshot.pageCount,
    title,
    authors,
    ...(url && { url }),
    ...(venue && { venue }),
    year,
    doi,
    arxivId,
    textSample: normalizeWhitespace(snapshot.text).slice(0, 1200)
  };
}

function titleFromFilename(filenameText: string): string | undefined {
  if (extractArxivId(filenameText) || extractDoi(filenameText)) {
    return undefined;
  }

  return cleanTitle(
    filenameText
      .replace(/[_-]+/g, " ")
      .replace(/\s+/g, " ")
      .replace(/\bIndustry Track Paper\b/i, "")
  );
}

function detectYear(filenameText: string, text: string, arxivId: string | undefined): number | undefined {
  if (arxivId) {
    const year = 2000 + Number.parseInt(arxivId.slice(0, 2), 10);
    if (Number.isFinite(year)) {
      return year;
    }
  }

  const filenameYear = filenameText.match(YEAR_PATTERN)?.[0];
  if (filenameYear) {
    return Number.parseInt(filenameYear, 10);
  }

  const textYear = text.match(YEAR_PATTERN)?.[0];
  return textYear ? Number.parseInt(textYear, 10) : undefined;
}
