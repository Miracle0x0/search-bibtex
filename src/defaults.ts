import type { PaperSource, SearchPreferences } from "./types.js";

export const defaultSourcePriority: PaperSource[] = [
  "usenix",
  "dblp",
  "arxiv",
  "crossref",
  "openalex",
  "doi"
];

export const defaultSearchPreferences: SearchPreferences = {
  sourcePriority: [...defaultSourcePriority],
  weights: {
    title: 0.45,
    author: 0.2,
    year: 0.1,
    identifier: 0.2,
    source: 0.05
  },
  limit: 10
};

export const defaultSearchParallel = true;
export const defaultSearchTimeoutSeconds = 30;
export const defaultSearchTimeoutMs = defaultSearchTimeoutSeconds * 1000;
