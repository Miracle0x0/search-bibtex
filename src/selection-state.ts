import type { SearchResult } from "./types.js";

export type SelectionMode = "browse" | "filter";
export type PreviewMode = "compact" | "expanded";

export interface SelectionState {
  cursor: number;
  filter: string;
  mode: SelectionMode;
  previewMode: PreviewMode;
  selectedIndex?: number;
  cancelled: boolean;
}

export type SelectionEvent =
  | { type: "up" }
  | { type: "down" }
  | { type: "home" }
  | { type: "end" }
  | { type: "filter" }
  | { type: "enter" }
  | { type: "escape" }
  | { type: "cancel" }
  | { type: "backspace" }
  | { type: "toggle-preview" }
  | { type: "char"; value: string };

export interface KeypressKey {
  name?: string;
  ctrl?: boolean;
  meta?: boolean;
}

const graphemes = new Intl.Segmenter();
const searchIndexCache = new WeakMap<SearchResult, string>();
const visibleIndexCache = new WeakMap<SearchResult[], { filter: string; indexes: number[] }>();

export function createSelectionState(): SelectionState {
  return { cursor: 0, filter: "", mode: "browse", previewMode: "compact", cancelled: false };
}

export function updateSelectionState(
  state: SelectionState,
  event: SelectionEvent,
  results: SearchResult[]
): SelectionState {
  switch (event.type) {
    case "cancel":
      return { ...state, cancelled: true };
    case "escape":
      if (state.mode === "filter") {
        const cursor = visibleIndexes(results, state.filter)[state.cursor] ?? 0;
        return { ...state, cursor, mode: "browse", filter: "" };
      }
      return { ...state, cancelled: true };
    case "toggle-preview":
      return { ...state, previewMode: state.previewMode === "compact" ? "expanded" : "compact" };
    case "filter":
      return { ...state, mode: "filter" };
    case "char":
      return state.mode === "filter" ? { ...state, filter: state.filter + event.value, cursor: 0 } : state;
    case "backspace": {
      if (state.mode !== "filter" || !state.filter) return state;
      const last = graphemes.segment(state.filter).containing(state.filter.length - 1)!;
      return { ...state, filter: state.filter.slice(0, last.index), cursor: 0 };
    }
    case "enter": {
      if (state.mode === "filter") return { ...state, mode: "browse" };
      const selectedIndex = visibleIndexes(results, state.filter)[state.cursor];
      return selectedIndex === undefined ? state : { ...state, selectedIndex };
    }
  }

  const last = Math.max(0, visibleIndexes(results, state.filter).length - 1);
  let cursor = state.cursor;
  switch (event.type) {
    case "up": cursor = Math.max(0, cursor - 1); break;
    case "down": cursor = Math.min(last, cursor + 1); break;
    case "home": cursor = 0; break;
    case "end": cursor = last; break;
  }
  return cursor === state.cursor ? state : { ...state, cursor };
}

export function keypressToSelectionEvent(
  input: string | undefined,
  key: KeypressKey,
  mode: SelectionMode = "browse"
): SelectionEvent | undefined {
  if (key.ctrl && (key.name === "c" || input === "\u0003" || input === "c")) return { type: "cancel" };
  if (key.ctrl && (key.name === "o" || input === "\u000f")) return { type: "toggle-preview" };
  if (key.name === "escape") return { type: "escape" };
  if (key.ctrl || key.meta) return undefined;

  switch (key.name) {
    case "up":
    case "down":
    case "home":
    case "end":
    case "backspace":
      return { type: key.name };
    case "return":
    case "enter":
      return { type: "enter" };
  }
  if (mode === "browse") {
    switch (input) {
      case "j": return { type: "down" };
      case "k": return { type: "up" };
      case "g": return { type: "home" };
      case "G": return { type: "end" };
      case "/": return { type: "filter" };
      case "q": return { type: "cancel" };
    }
  }
  if (input && !/[\x00-\x1f\x7f-\x9f]/u.test(input)) return { type: "char", value: input };
}

export function visibleIndexes(results: SearchResult[], filter: string): number[] {
  const normalized = normalizeFilter(filter);
  const cached = visibleIndexCache.get(results);
  if (cached?.filter === normalized) return cached.indexes;

  const indexes: number[] = [];
  for (let i = 0; i < results.length; i++) {
    if (!normalized || searchIndexForResult(results[i]).includes(normalized)) indexes.push(i);
  }
  visibleIndexCache.set(results, { filter: normalized, indexes });
  return indexes;
}

function normalizeFilter(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function searchIndexForResult(result: SearchResult): string {
  const cached = searchIndexCache.get(result);
  if (cached !== undefined) return cached;

  const normalized = normalizeFilter([
    result.title, result.authors.join(" "), result.venue, result.source, result.doi, result.arxivId
  ].join(" "));
  searchIndexCache.set(result, normalized);
  return normalized;
}
