import { normalizeDoi } from "./bibtex.js";
import { bibtexDisplayText } from "./bibtex-syntax.js";
import { stripArxivVersion, usenixPaperUrl, usenixPresentationUrl } from "./queries.js";
import type {
  PaperSource,
  PdfMetadataCandidate,
  ScoreBreakdown,
  SearchPreferences,
  SearchQueryKind
} from "./types.js";

export interface BibliographicCandidate {
  source: PaperSource;
  sourceId?: string;
  title: string;
  authors: string[];
  year?: number;
  doi?: string;
  arxivId?: string;
  venue?: string;
  url?: string;
  lookupUrl?: string;
}

export interface RankedBibliographicCandidate extends BibliographicCandidate {
  matchedQuery: SearchQueryKind;
  score: number;
  scoreBreakdown: ScoreBreakdown;
}

export function rankBibliographicCandidates(
  metadata: PdfMetadataCandidate,
  candidates: BibliographicCandidate[],
  preferences: SearchPreferences
): RankedBibliographicCandidate[] {
  const ranked = candidates
    .map((candidate) => {
      const scoreBreakdown = scoreCandidate(metadata, candidate, preferences);
      const score = weightedScore(scoreBreakdown, preferences);
      return {
        ...candidate,
        matchedQuery: bestMatchedQuery(metadata, candidate),
        score,
        scoreBreakdown
      };
    })
    .sort((left, right) => right.score - left.score);

  // Only reorder the positions occupied by confirmed versions of the same paper.
  // A pair-dependent sort comparator would be non-transitive for unrelated hits.
  if (!candidates.some(candidate => candidate.source === "usenix") || preferences.weights.source === 0) return ranked;
  const groups = new Map<string, number[]>();
  for (const [index, candidate] of ranked.entries()) {
    if (!candidate.authors.length) continue;
    const authors = candidate.authors.map(author => paperTitleKey(author.replace(/^([^,]+),\s*(.+)$/, "$2 $1")));
    const key = JSON.stringify([paperTitleKey(candidate.title), authors]);
    const group = groups.get(key);
    if (group) group.push(index);
    else groups.set(key, [index]);
  }
  for (const indices of groups.values()) {
    if (indices.length < 2 || !indices.some(index => ranked[index].source === "usenix")) continue;
    const versions = indices.map(index => ranked[index]);
    if (hasConflictingEditions(versions)) continue;
    versions.sort((left, right) =>
      right.scoreBreakdown.source - left.scoreBreakdown.source
    );
    indices.forEach((index, offset) => { ranked[index] = versions[offset]; });
  }
  return ranked;
}

function hasConflictingEditions(versions: BibliographicCandidate[]): boolean {
  // An arXiv version can predate publication and carry its own repository DOI.
  const published = versions.filter(paper => paper.source !== "arxiv"
    && !/^10\.48550\/arxiv\./i.test(normalizeDoi(paper.doi ?? "")) && paper.venue !== "CoRR");
  const dois = new Set(published.flatMap(paper => paper.doi ? [normalizeDoi(paper.doi)] : []));
  const years = new Set(published.flatMap(paper => paper.year ? [paper.year] : []));
  const pages = new Set(versions.map(paper => usenixPresentationUrl(paper.url)).filter(Boolean));
  return dois.size > 1 || years.size > 1 || pages.size > 1;
}

export function scoreCandidate(
  metadata: PdfMetadataCandidate,
  candidate: BibliographicCandidate,
  preferences: SearchPreferences
): ScoreBreakdown {
  return {
    title: textSimilarity(metadata.title ?? "", candidate.title),
    author: authorSimilarity(metadata.authors, candidate.authors),
    year: yearSimilarity(metadata.year, candidate.year),
    identifier: identifierSimilarity(metadata, candidate),
    source: sourceSimilarity(candidate.source, preferences.sourcePriority)
  };
}

export function paperTitleKey(title: string): string {
  return bibtexDisplayText(title).normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu, " ").trim();
}

export function textSimilarity(left: string, right: string): number {
  const leftTokens = tokenize(left);
  const rightTokens = tokenize(right);
  if (leftTokens.length === 0 || rightTokens.length === 0) {
    return 0;
  }

  const leftSet = new Set(leftTokens);
  const rightSet = new Set(rightTokens);
  const intersection = [...leftSet].filter((token) => rightSet.has(token)).length;
  const union = new Set([...leftSet, ...rightSet]).size;
  const jaccard = intersection / union;
  const edit = 1 - levenshteinDistance(normalizeForCompare(left), normalizeForCompare(right)) / Math.max(1, normalizeForCompare(left).length, normalizeForCompare(right).length);
  return clamp((jaccard * 0.7) + (edit * 0.3));
}

export function authorSimilarity(left: string[], right: string[]): number {
  if (left.length === 0 || right.length === 0) {
    return 0;
  }

  const leftNames = new Set(left.map(normalizeForCompare));
  const rightNames = new Set(right.map(normalizeForCompare));
  const direct = [...leftNames].filter((author) => rightNames.has(author)).length;
  const surnameDirect = surnameOverlap(left, right);
  return clamp(Math.max(direct / Math.max(leftNames.size, 1), surnameDirect));
}

export function yearSimilarity(left: number | undefined, right: number | undefined): number {
  if (!left || !right) {
    return 0;
  }
  if (left === right) {
    return 1;
  }
  return Math.abs(left - right) === 1 ? 0.5 : 0;
}

function matchesPaperUrl(metadata: PdfMetadataCandidate, candidate: BibliographicCandidate): boolean {
  const input = usenixPaperUrl(metadata.url);
  return !!input && (input === candidate.url || input === candidate.lookupUrl);
}

export function identifierSimilarity(metadata: PdfMetadataCandidate, candidate: BibliographicCandidate): number {
  if (matchesPaperUrl(metadata, candidate)) return 1;
  if (metadata.doi && candidate.doi && normalizeDoi(metadata.doi) === normalizeDoi(candidate.doi)) {
    return 1;
  }
  if (
    metadata.arxivId &&
    candidate.arxivId &&
    stripArxivVersion(metadata.arxivId).toLowerCase() === stripArxivVersion(candidate.arxivId).toLowerCase()
  ) {
    return 1;
  }
  return 0;
}

function weightedScore(scoreBreakdown: ScoreBreakdown, preferences: SearchPreferences): number {
  return Number(
    (
      scoreBreakdown.title * preferences.weights.title +
      scoreBreakdown.author * preferences.weights.author +
      scoreBreakdown.year * preferences.weights.year +
      scoreBreakdown.identifier * preferences.weights.identifier +
      scoreBreakdown.source * preferences.weights.source
    ).toFixed(6)
  );
}

function bestMatchedQuery(metadata: PdfMetadataCandidate, candidate: BibliographicCandidate): SearchQueryKind {
  if (matchesPaperUrl(metadata, candidate)) return "url";
  if (metadata.doi && candidate.doi && normalizeDoi(metadata.doi) === normalizeDoi(candidate.doi)) {
    return "doi";
  }
  if (
    metadata.arxivId &&
    candidate.arxivId &&
    stripArxivVersion(metadata.arxivId).toLowerCase() === stripArxivVersion(candidate.arxivId).toLowerCase()
  ) {
    return "arxiv";
  }
  return candidate.authors.length > 0 ? "title-author" : "title";
}

function sourceSimilarity(source: PaperSource, priority: PaperSource[]): number {
  const index = priority.indexOf(source);
  if (index === -1) {
    return 0;
  }
  if (priority.length === 1) {
    return 1;
  }
  return 1 - index / (priority.length - 1);
}

function surnameOverlap(left: string[], right: string[]): number {
  const leftSurnames = new Set(left.map(surname).filter(Boolean));
  const rightSurnames = new Set(right.map(surname).filter(Boolean));
  if (leftSurnames.size === 0 || rightSurnames.size === 0) {
    return 0;
  }
  return [...leftSurnames].filter((name) => rightSurnames.has(name)).length / leftSurnames.size;
}

function surname(value: string): string {
  return normalizeForCompare(value).split(" ").at(-1) ?? "";
}

function tokenize(value: string): string[] {
  return normalizeForCompare(value)
    .split(" ")
    .filter((token) => token.length > 1);
}

function normalizeForCompare(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function levenshteinDistance(left: string, right: string): number {
  const rows = left.length + 1;
  const cols = right.length + 1;
  const distances = Array.from({ length: rows }, () => new Array<number>(cols).fill(0));

  for (let row = 0; row < rows; row += 1) {
    distances[row][0] = row;
  }
  for (let col = 0; col < cols; col += 1) {
    distances[0][col] = col;
  }

  for (let row = 1; row < rows; row += 1) {
    for (let col = 1; col < cols; col += 1) {
      const cost = left[row - 1] === right[col - 1] ? 0 : 1;
      distances[row][col] = Math.min(
        distances[row - 1][col] + 1,
        distances[row][col - 1] + 1,
        distances[row - 1][col - 1] + cost
      );
    }
  }

  return distances[left.length][right.length];
}

function clamp(value: number): number {
  return Math.max(0, Math.min(1, value));
}
