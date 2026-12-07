import type { BibtexRecord } from "./bibtex.js";
import type { FetchLike, FetchRequestOptions, SearchSession } from "./http.js";
import type { BibliographicCandidate } from "./ranking.js";
import type { PaperSource, PdfMetadataCandidate, SearchQueryCandidate, SearchSourceError, SourceCredentials } from "./types.js";

export interface SourceSearchContext {
  metadata: PdfMetadataCandidate;
  queries: SearchQueryCandidate[];
  onCandidateError?: (error: SearchSourceError) => void;
  fetcher: FetchLike;
  signal?: AbortSignal;
  limit: number;
  credentials?: SourceCredentials;
  session?: SearchSession;
}

export interface SourceBibtexContext extends FetchRequestOptions {
  fetcher: FetchLike;
  credentials?: SourceCredentials;
  session?: SearchSession;
}

export interface SearchSource {
  name: PaperSource;
  search: (context: SourceSearchContext) => Promise<BibliographicCandidate[]>;
  fetchBibtex?: (record: BibtexRecord, context: SourceBibtexContext) => Promise<string>;
}

export type SearchSourceRegistry = Map<PaperSource, SearchSource>;
