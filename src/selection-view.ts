import { stripVTControlCharacters } from "node:util";
import stringWidth from "string-width";

import type { ClipboardResult } from "./clipboard.js";
import { visibleIndexes, type PreviewMode, type SelectionState } from "./selection-state.js";
import type { SearchResult, SearchSourceError } from "./types.js";

export interface RenderSelectionOptions {
  color?: boolean;
  columns?: number;
  rows?: number;
}

function terminalText(value: string): string {
  return stripVTControlCharacters(value).replace(/[\x00-\x1f\x7f-\x9f]/g, " ");
}

const graphemes = new Intl.Segmenter();

function prefixLength(text: string, columns: number): number {
  if (/^[ -~]*$/.test(text.slice(0, columns + 1))) return Math.min(text.length, columns);

  let cells = 0;
  for (const { segment, index } of graphemes.segment(text)) {
    cells += stringWidth(segment);
    if (cells > columns) return index;
  }
  return text.length;
}

function clip(text: string, columns: number): string {
  if (columns <= 0) return "";
  const end = prefixLength(text, columns);
  if (end === text.length) return text;
  const prefix = text.slice(0, end);
  return prefix.slice(0, prefixLength(prefix, columns - 1)) + "…";
}

function filterTail(text: string, columns: number): string {
  if (columns <= 0) return "";
  if (prefixLength(text, columns) === text.length) return text;

  const segments = graphemes.segment(text);
  let start = text.length;
  let cells = 1; // Leave one column for the ellipsis.
  while (start > 0) {
    const last = segments.containing(start - 1)!;
    cells += stringWidth(last.segment);
    if (cells > columns) break;
    start = last.index;
  }
  return "…" + text.slice(start);
}

export function renderSelection(
  results: SearchResult[],
  state: SelectionState,
  sourceErrors: SearchSourceError[] = [],
  options: RenderSelectionOptions = {}
): string {
  const color = options.color ?? false;
  const width = options.columns && options.columns > 0 ? options.columns : 80;
  const height = options.rows && options.rows > 0 ? options.rows : 24;
  const visible = visibleIndexes(results, state.filter);
  const selected = results[visible[state.cursor]];
  const editing = state.mode === "filter";
  const label = (width >= 16 ? "Filter: " : "") + (editing ? "/" : "");
  const filter = filterTail(terminalText(state.filter), width - label.length);
  const lines: string[] = [];
  if (height >= 5) {
    const title = width >= 48 ? "search-bibtex candidate selection" : "Candidates";
    const position = selected ? state.cursor + 1 : 0;
    lines.push(paint(clip(`${title}  ${position}/${visible.length}`, width), "1", color));
  }
  if (sourceErrors.length && height >= 4) {
    const count = Math.min(sourceErrors.length, Math.floor(height / 4));
    for (const [index, error] of sourceErrors.slice(0, count).entries()) {
      const label = index === 0 ? "Source issues: " : "  ";
      const more = index === count - 1 && count < sourceErrors.length ? ` (+${sourceErrors.length - count} more)` : "";
      const issue = [error.source, error.status, error.message].filter(Boolean).join(" ");
      const text = clip(label + terminalText(issue), width - more.length) + more;
      lines.push(paint(clip(text, width), "1;33", color));
    }
  }
  if (height >= 2) {
    lines.push(paint(clip(label + filter, width), "36", color));
  }
  if (height >= 6) {
    lines.push(paint(clip(editing
      ? "Enter apply, Esc clear, arrows move, Ctrl+O preview, Ctrl+C cancel"
      : "j/k move, g/G jump, / filter, Ctrl+O preview, Enter select, q cancel", width), "2", color));
  }

  if (!selected) {
    lines.push(clip("No candidates match the current filter.", width));
    return lines.join("\n");
  }

  const available = height - lines.length;
  const pageSize = Math.min(12, Math.max(1, Math.ceil(available / 2)));
  const start = Math.max(0, Math.min(visible.length - pageSize, Math.floor(state.cursor / pageSize) * pageSize));
  for (const index of visible.slice(start, start + pageSize)) {
    const result = results[index];
    const active = index === visible[state.cursor];
    const marker = active ? ">" : " ";
    const source = clip(terminalText(result.source), 16);
    const fields = width >= 50 ? `${source}${" ".repeat(16 - stringWidth(source))} ${result.score.toFixed(3)} ` : "";
    const row = clip(`${marker} [${index}] ${fields}${terminalText(result.title)}`, width);
    lines.push(paint(row, "1;32", active && color));
  }

  if (state.previewMode === "compact" && height - lines.length >= 7) {
    const identifiers = [selected.doi && `DOI ${selected.doi}`, selected.arxivId && `arXiv ${selected.arxivId}`];
    const details = [
      `Title: ${selected.title}`,
      `Authors: ${formatAuthorPreview(selected.authors)}`,
      `Year: ${selected.year ?? ""}  Venue: ${selected.venue ?? ""}`,
      `IDs: ${identifiers.filter(Boolean).join("  ")}`
    ];
    lines.push("", ...details.map((line) => clip(terminalText(line), width)));
  }
  if (lines.length < height) {
    lines.push(paint(clip(`BibTeX preview: ${state.previewMode}`, width), "36;1", color));
    lines.push(...formatBibtexPreview(selected, state.previewMode, width, height - lines.length, color));
  }
  return lines.join("\n");
}

function formatBibtexPreview(result: SearchResult, mode: PreviewMode, width: number, height: number, color: boolean): string[] {
  if (height <= 0) return [];
  if (mode === "expanded") {
    const lines: string[] = [];
    for (const raw of result.bibtex.trim().split(/\r?\n/, height)) {
      let line = terminalText(raw);
      do {
        const end = prefixLength(line, width);
        const part = end === 0 && line ? "…" : line.slice(0, end);
        lines.push(highlightBibtexLine(part, color));
        if (lines.length === height || end === 0) break;
        line = line.slice(end);
      } while (line);
      if (lines.length === height) break;
    }
    return lines;
  }

  const entryType = result.bibtex.trim().match(/^@([^\s{]+)/)?.[1] ?? "misc";
  const venueField = entryType === "article" ? "journal" : entryType === "inproceedings" ? "booktitle" : "venue";
  const lines = [
    result.bibtex.trim().split(/\r?\n/, 1)[0] ?? `@${entryType}{preview,`,
    `  title = {${result.title}}`,
    `  author = {${formatAuthorPreview(result.authors, 4)}}`
  ];

  if (result.year) {
    lines.push(`  year = {${result.year}}`);
  }
  if (result.venue) {
    lines.push(`  ${venueField} = {${result.venue}}`);
  }
  if (result.doi) {
    lines.push(`  doi = {${result.doi}}`);
  }
  if (result.arxivId) {
    lines.push(`  eprint = {${result.arxivId}}`);
  }
  if (result.url) {
    lines.push(`  url = {${result.url}}`);
  }

  lines.push("}");
  return lines.slice(0, height).map((line) => highlightBibtexLine(clip(terminalText(line), width), color));
}

export function renderSelectionConfirmation(
  result: SearchResult,
  formattedBibtex: string,
  clipboard: ClipboardResult,
  color: boolean
): string {
  const clipboardLabel = clipboard.copied
    ? paint(`Clipboard: ${clipboard.message}`, "1;32", color)
    : paint(`Clipboard: ${clipboard.message}`, "1;33", color);
  return [
    paint("search-bibtex selection confirmed", "1", color),
    `${styleLabel("Title:", color)} ${terminalText(result.title)}`,
    `${styleLabel("Source:", color)} ${terminalText(result.source)}  ${styleLabel("Score:", color)} ${result.score.toFixed(3)}`,
    clipboardLabel,
    "",
    ...formattedBibtex.split(/\r?\n/).map((line) => highlightBibtexLine(terminalText(line), color))
  ].join("\n");
}

function formatAuthorPreview(authors: string[], limit = 3): string {
  if (authors.length === 0) {
    return "";
  }
  if (authors.length <= limit) {
    return authors.join(" and ");
  }

  return `${authors.slice(0, limit).join(" and ")} and ... (+${authors.length - limit} more)`;
}

function highlightBibtexLine(line: string, color: boolean): string {
  if (!color) {
    return line;
  }

  const entryHeader = line.match(/^(@[^\s{]+)(.*)$/);
  if (entryHeader) {
    return `${paint(entryHeader[1], "1;36", color)}${entryHeader[2]}`;
  }

  const field = line.match(/^(\s*)([A-Za-z][A-Za-z0-9_-]*)(\s*=\s*)(.*)$/);
  if (field) {
    return `${field[1]}${paint(field[2], "36;1", color)}${field[3]}${field[4]}`;
  }

  return line;
}

function styleLabel(value: string, color: boolean): string {
  return paint(value, "1", color);
}

function paint(value: string, code: string, enabled: boolean): string {
  return enabled ? `\u001b[${code}m${value}\u001b[0m` : value;
}
