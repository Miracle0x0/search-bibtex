import { normalizeWhitespace } from "./queries.js";
import type { PdfDocumentSnapshot } from "./types.js";

const FOOTNOTE_LINE = /^[♣♢♡♠†‡∗*+\s]+\d*$/;

const FRONT_MATTER_PATTERNS = [
  /^proceedings of /i,
  /^USENIX Association\b.*\b(?:conference|symposium|workshop)\b/i,
  /^volume \d+/i,
  /^pages? /i,
  /^july |^august |^september |^october |^november |^december |^january |^february |^march |^april |^may |^june /i,
  /^copyright /i,
  /^latest updates:/i,
  /^research-article$/i,
  /^open access support/i,
  /^view all$/i,
  /^\.+$/,
  /^industry track paper$/i
];

const AFFILIATION_PATTERNS = [
  /@/,
  /^https?:\/\//i,
  /\b(university|institute|school|department|laboratory|lab|college|academy|huawei|deepseek|microsoft|google|meta|amazon|china|usa|canada|uk|germany|france|japan)\b(?![’']s\b)/i
];

export function normalizeLine(value: string): string {
  return normalizeWhitespace(value.replace(/\u0000/g, "").replace(/[^\S\r\n]+/g, " "));
}

interface TitleMatch {
  title?: string;
  endLineIndex: number;
}

export function detectPdfTitle(pageLines: string[]): TitleMatch {
  const lines = pageLines.map(normalizeLine).filter(Boolean);
  const bodyIndex = lines.findIndex(line => /^(?:abstract|(?:1[.\s]+)?introduction)$/i.test(line));
  const end = bodyIndex < 0 ? lines.length : bodyIndex;

  for (let index = 0; index < end; index += 1) {
    const line = lines[index];
    if (!isTitleStart(line)) {
      continue;
    }

    const parts = [cleanTitlePart(line)];
    let endLineIndex = index;

    for (let next = index + 1; next < end; next += 1) {
      const nextLine = lines[next];
      if (!isTitleContinuation(nextLine) || hasDetachedAuthorFootnote(lines, next) || isBylineBeforeEmail(lines, next)) {
        break;
      }
      parts.push(cleanTitlePart(nextLine));
      endLineIndex = next;
    }

    const title = cleanTitle(parts.join(" "));
    if (title) {
      return { title, endLineIndex };
    }
  }

  return { endLineIndex: -1 };
}

export function cleanTitle(value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }

  const normalized = normalizeWhitespace(value.replace(/\s+-\s+/g, "-"));
  if (normalized.length < 8 || /\.(?:pdf|qrk|qxd|indd|dvi|tex|docx?|ps)$/i.test(normalized)) {
    return undefined;
  }
  return normalized.replace(/[.,;:]+$/, "");
}

function cleanTitlePart(value: string): string {
  return normalizeWhitespace(value.replace(/[*†‡♣♢♡♠]+/g, ""));
}

function isTitleStart(line: string): boolean {
  if (isFrontMatter(line) || isAffiliation(line)) {
    return false;
  }
  if (line.length < 8 || line.length > 180) {
    return false;
  }
  if (/^abstract$/i.test(line)) {
    return false;
  }
  return /[A-Za-z]/.test(line);
}

function isBylineBeforeEmail(lines: string[], index: number): boolean {
  if (!(lines[index + 1] ?? "").includes("@")) return false;
  const names = lines[index].split(/\s+and\s+|(?<=[a-z])and(?=[A-Z])/);
  return names.length === 2 && names.every(name =>
    /^(?:[A-Z][a-z]+){2,}$/.test(name) || splitAuthorText(name)[0] === name);
}

function hasDetachedAuthorFootnote(lines: string[], index: number): boolean {
  const name = lines[index];
  if (!FOOTNOTE_LINE.test(lines[index + 1] ?? "") || splitAuthorText(name)[0] !== titleCaseAllCaps(name)) {
    return false;
  }

  // A comma or another detached marker continues the byline. A fresh author
  // line after the footnote can instead belong to a footnoted paper title.
  const afterMarker = lines[index + 2] ?? "";
  return /^[,;]/.test(afterMarker) || FOOTNOTE_LINE.test(lines[index + 3] ?? "") || splitAuthorText(afterMarker).length === 0;
}

function isTitleContinuation(line: string): boolean {
  if (isFrontMatter(line) || isAffiliation(line)) {
    return false;
  }
  if (/^abstract$/i.test(line)) {
    return false;
  }
  if (looksLikeAuthorLine(line)) {
    return false;
  }
  if (line.length < 4 || line.length > 160) {
    return false;
  }
  return /[A-Za-z]/.test(line);
}

function isFrontMatter(line: string): boolean {
  return FRONT_MATTER_PATTERNS.some((pattern) => pattern.test(line));
}

function isAffiliation(line: string): boolean {
  return AFFILIATION_PATTERNS.some((pattern) => pattern.test(line));
}

function looksLikeAuthorLine(line: string): boolean {
  if (/^(?:\p{Lu}[\p{L}.’'-]+(?:[ -]\p{Lu}[\p{L}.’'-]*)+,\s*){2,}(?:and\s+)?\p{Lu}/u.test(line)) {
    return true;
  }
  if (/[♣♢♡♠†‡∗*]/.test(line)) {
    return true;
  }
  if (/\b[A-Z][a-z]+ [A-Z][a-z]+(?:\s+[0-9,]+)?\s+[A-Z][a-z]+ [A-Z][a-z]+/.test(line)) {
    return true;
  }
  if (/^[A-Z][A-Z-]+ [A-Z][A-Z-]+,/.test(line)) {
    return true;
  }
  return false;
}

export function parseAuthors(snapshot: PdfDocumentSnapshot, titleEndLineIndex: number): string[] {
  if (snapshot.info.author) {
    const infoAuthors = splitAuthorText(snapshot.info.author);
    if (infoAuthors.length > 0) {
      return infoAuthors;
    }
  }

  if (titleEndLineIndex < 0) {
    return [];
  }

  const lines = snapshot.lines.map(normalizeLine).filter(Boolean);
  const abstractIndex = lines.findIndex((line) => /^abstract$/i.test(line));
  const end = abstractIndex === -1 ? Math.min(lines.length, titleEndLineIndex + 18) : abstractIndex;
  const authorLines = lines.slice(titleEndLineIndex + 1, end);
  const authors: string[] = [];

  for (const [index, line] of authorLines.entries()) {
    if (FOOTNOTE_LINE.test(authorLines[index - 1] ?? "") && /^[A-Z]{2,}(?:\s+[A-Z]{2,})+$/.test(line)) break;
    if (isFrontMatter(line)) {
      continue;
    }
    authors.push(...splitAuthorText(line));
    if (authors.length >= 12) {
      break;
    }
  }

  return uniqueValues(authors).slice(0, 12);
}

function splitAuthorText(value: string): string[] {
  const cleaned = normalizeWhitespace(
    value
      .replace(/[♣♢♡♠†‡∗*+]/g, " ")
      .replace(/\b[0-9]+(?:,[0-9]+)*\b/g, " ")
      .replace(
        /\s*,\s*[^,;]*\b(University|Institute|School|Department|MIT|Huawei|DeepSeek|Microsoft|Google|Meta|Amazon)\b[^;]*/gi,
        ""
      )
      .replace(/\s+/g, " ")
  );

  if (!cleaned || isAffiliation(cleaned)) {
    return [];
  }

  const matches = cleaned.match(/\b[A-Z][A-Za-z'.-]+(?:\s+[A-Z]\.)?\s+[A-Z][A-Za-z'.-]+\b/g) ?? [];
  return matches.map((author) => titleCaseAllCaps(author)).filter((author) => author.length >= 5);
}

function titleCaseAllCaps(value: string): string {
  if (!/^[A-Z .'-]+$/.test(value)) {
    return value;
  }
  return value
    .toLowerCase()
    .replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

function uniqueValues(values: string[]): string[] {
  return [...new Set(values.map(normalizeWhitespace).filter(Boolean))];
}
