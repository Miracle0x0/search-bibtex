export {
  ConfigError,
  defaultConfigToml,
  defaultSearchParallel,
  defaultSearchPreferences,
  defaultSearchTimeoutMs,
  defaultSearchTimeoutSeconds,
  defaultSourcePriority,
  isValidEmail,
  loadConfig,
  loadResolvedAppConfig,
  mergeCredentials,
  readEnvCredentials,
  resolveAppConfig,
  resolveConfigPath,
  validateSourcePriority
} from "./config.js";
export {
  createSearchSession,
  HttpRequestError,
  SearchSession
} from "./http.js";
export type {
  RetryPolicy,
  SearchSessionOptions
} from "./http.js";
export {
  fetchBibtexForRecord,
  fetchDblpBibtex,
  fetchDoiBibtex,
  generateBibtex,
  normalizeDoi,
  normalizeBibtex
} from "./bibtex.js";
export {
  parseBibtexDocument,
  parseBibtexEntry,
  refineBibtexDocument,
  refineBibtexFile
} from "./bibtex-file.js";
export type {
  BibtexRefinementEntryReport,
  BibtexRefinementProgressEntry,
  BibtexRefinementProgressEvent,
  BibtexRefinementSelectionContext,
  BibtexRefinementSelectionRunner,
  BibtexRefinementResult
} from "./bibtex-file.js";
export {
  buildMetadataCandidate,
  buildTitleMetadataCandidate,
  extractArxivId,
  extractDoi,
  generateSearchQueries,
  stripArxivVersion
} from "./metadata.js";
export { extractPdfDocumentSnapshot, searchBibtexFromPdf } from "./pdf.js";
export { rankBibliographicCandidates, scoreCandidate, textSimilarity } from "./ranking.js";
export {
  createSelectionState,
  formatSelectedResult,
  keypressToSelectionEvent,
  renderSelection,
  runInteractiveSelection,
  selectedResultByIndex,
  updateSelectionState,
  visibleIndexes
} from "./selection.js";
export {
  mergeSearchPreferences,
  normalizeArxivFeed,
  normalizeDblpHits,
  normalizeDblpSparqlBindings,
  createSearchSourceRegistry,
  searchBibtex
} from "./search.js";
export type {
  HttpErrorKind,
  PaperSource,
  PdfDocumentSnapshot,
  PdfMetadataCandidate,
  ScoreBreakdown,
  SearchPreferences,
  SearchQueryCandidate,
  SearchQueryKind,
  SearchResponse,
  SearchResult,
  SearchSourceError,
  SortWeights,
  SourceCredentials
} from "./types.js";
export type {
  AppConfig,
  CustomSourceBibtexConfig,
  CustomSourceConfig,
  CustomSourceFieldMap,
  CustomSourceResponseConfig,
  CustomSourceSearchConfig,
  LoadConfigOptions,
  LoadedAppConfig,
  ResolvedAppConfig,
  ResolvedSearchConfig
} from "./config.js";
export type { SearchSource, SearchSourceRegistry, SourceBibtexContext, SourceSearchContext } from "./source.js";
export type { SelectionEvent, SelectionState, SelectionMode } from "./selection.js";
