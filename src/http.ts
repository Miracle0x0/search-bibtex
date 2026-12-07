import type { BibtexRecord } from "./bibtex.js";
import type { BibliographicCandidate } from "./ranking.js";
import type { HttpErrorKind, PaperSource, SearchSourceError, SourceCredentials } from "./types.js";

export type FetchLike = typeof fetch;

export interface RetryPolicy {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
}

export interface SearchSessionOptions {
  credentials?: SourceCredentials;
  retry?: RetryPolicy;
  rateLimit?: boolean;
}

export interface FetchRequestOptions {
  signal?: AbortSignal;
  headers?: Record<string, string>;
  session?: SearchSession;
  credentials?: SourceCredentials;
}

export interface HttpRequestErrorOptions {
  kind?: HttpErrorKind;
  retryAfterMs?: number;
}

interface HostPolicy {
  maxConcurrent: number;
  minIntervalMs: number;
}

interface HostQueueState {
  active: number;
  lastStartAt: number;
  notBefore: number;
  pending: Array<() => void>;
  timer?: ReturnType<typeof setTimeout>;
}

interface ResolvedRetryPolicy {
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

type AttemptOutcome =
  | { outcome: "ok"; response: Response; text: string; contentType: string | null; html: boolean }
  | { outcome: "redirect"; nextUrl: string }
  | { outcome: "retry"; error: HttpRequestError; retryAfterMs?: number; maxRetriesForStatus: number }
  | { outcome: "throw"; error: HttpRequestError };

const MAX_REDIRECTS = 20;
const CROSSREF_API_ORIGIN = "https://api.crossref.org";
const SENSITIVE_REQUEST_HEADERS = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "x-api-key",
  "crossref-plus-api-token"
]);

const DEFAULT_RETRY_POLICY: ResolvedRetryPolicy = {
  maxRetries: 2,
  baseDelayMs: 500,
  maxDelayMs: 5000
};

const BOT_CHALLENGE_MARKERS = [
  "making sure you're not a bot",
  "making sure you&#39;re not a bot",
  "/.within.website/",
  "cf-browser-verification",
  "challenge-platform",
  "_cf_chl_opt",
  "attention required! | cloudflare",
  "verify you are human",
  'id="challenge-form"'
];

export function buildUserAgent(credentials?: SourceCredentials, target?: string): string {
  const mailto = credentials?.crossrefMailto?.trim();
  if (mailto && target && originOf(target) === CROSSREF_API_ORIGIN) {
    return `search-bibtex/0.1 (mailto:${mailto})`;
  }
  return "search-bibtex/0.1";
}

export class HttpRequestError extends Error {
  readonly status?: number;
  readonly url: string;
  readonly kind?: HttpErrorKind;
  readonly retryAfterMs?: number;

  constructor(message: string, url: string, status?: number, options: HttpRequestErrorOptions = {}) {
    super(message);
    this.name = "HttpRequestError";
    this.url = url;
    this.status = status;
    this.kind = options.kind;
    this.retryAfterMs = options.retryAfterMs;
  }
}

class SearchCache<T> {
  private readonly resolved = new Map<string, T>();
  private readonly inFlight = new Map<
    string,
    { controller: AbortController; promise: Promise<T>; waiters: number }
  >();

  get(
    cacheKey: string,
    signal: AbortSignal | undefined,
    factory: (sharedSignal: AbortSignal) => Promise<T>
  ): Promise<T> {
    if (signal?.aborted) {
      return Promise.reject(signal.reason ?? createAbortError());
    }

    const cached = this.resolved.get(cacheKey);
    if (cached !== undefined) {
      return Promise.resolve(cached);
    }

    let entry = this.inFlight.get(cacheKey);
    if (!entry) {
      const controller = new AbortController();
      const promise = factory(controller.signal).then(
        (value) => {
          if (this.inFlight.get(cacheKey)?.controller === controller && !controller.signal.aborted) {
            this.inFlight.delete(cacheKey);
            this.resolved.set(cacheKey, value);
          }
          return value;
        },
        (error) => {
          if (this.inFlight.get(cacheKey)?.controller === controller) {
            this.inFlight.delete(cacheKey);
          }
          throw error;
        }
      );
      const created = { controller, waiters: 0, promise };
      promise.catch(() => {});
      this.inFlight.set(cacheKey, created);
      entry = created;
    }

    const activeEntry = entry;
    activeEntry.waiters += 1;

    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        signal?.removeEventListener("abort", onAbort);
      };
      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        activeEntry.waiters = Math.max(0, activeEntry.waiters - 1);
        const reason = signal?.reason ?? createAbortError();
        if (activeEntry.waiters === 0) {
          if (this.inFlight.get(cacheKey) === activeEntry) {
            this.inFlight.delete(cacheKey);
          }
          activeEntry.controller.abort(reason);
        }
        reject(reason);
      };

      signal?.addEventListener("abort", onAbort, { once: true });

      activeEntry.promise.then(
        (value) => {
          if (settled) return;
          settled = true;
          cleanup();
          activeEntry.waiters = Math.max(0, activeEntry.waiters - 1);
          resolve(value);
        },
        (error) => {
          if (settled) return;
          settled = true;
          cleanup();
          activeEntry.waiters = Math.max(0, activeEntry.waiters - 1);
          reject(error);
        }
      );
    });
  }
}

export class SearchSession {
  readonly credentials?: SourceCredentials;
  readonly retry: ResolvedRetryPolicy;
  readonly rateLimit: boolean;

  private readonly hostStates = new Map<string, HostQueueState>();
  private readonly blockedHosts = new Map<string, { until: number; error: HttpRequestError }>();
  readonly usenixSchedules = new SearchCache<Array<{ title: string; url: string }>>();
  readonly usenixPapers = new SearchCache<BibtexRecord & { bibtex: string; files: string[] }>();
  readonly dblpSearches = new SearchCache<BibliographicCandidate[]>();
  private readonly bibtexCache = new SearchCache<string>();

  constructor(options: SearchSessionOptions = {}) {
    this.credentials = options.credentials;
    this.retry = {
      maxRetries: Math.max(0, options.retry?.maxRetries ?? DEFAULT_RETRY_POLICY.maxRetries),
      baseDelayMs: Math.max(0, options.retry?.baseDelayMs ?? DEFAULT_RETRY_POLICY.baseDelayMs),
      maxDelayMs: Math.max(0, options.retry?.maxDelayMs ?? DEFAULT_RETRY_POLICY.maxDelayMs)
    };
    this.rateLimit = options.rateLimit ?? true;
  }

  getBlockedHostError(host: string): HttpRequestError | undefined {
    const key = host.toLowerCase();
    const blocked = this.blockedHosts.get(key);
    if (!blocked) {
      return undefined;
    }
    if (Date.now() >= blocked.until) {
      this.blockedHosts.delete(key);
      return undefined;
    }
    return blocked.error;
  }

  tripHost(host: string, error: HttpRequestError, durationMs = Number.POSITIVE_INFINITY): void {
    const key = host.toLowerCase();
    const now = Date.now();
    const until = Number.isFinite(durationMs) ? now + Math.max(0, durationMs) : Number.POSITIVE_INFINITY;
    const existing = this.blockedHosts.get(key);
    if (existing && existing.until > now && existing.until >= until) {
      return;
    }
    this.blockedHosts.set(key, { until, error });
  }

  deferHost(host: string, delayMs: number): void {
    if (!this.rateLimit || delayMs <= 0) {
      return;
    }
    const bucket = hostBucketFor(host);
    const policy = hostPolicyFor(bucket, this.credentials);
    let state = this.hostStates.get(bucket);
    if (!state) {
      state = { active: 0, lastStartAt: 0, notBefore: 0, pending: [] };
      this.hostStates.set(bucket, state);
    }
    state.notBefore = Math.max(state.notBefore, Date.now() + delayMs);
    if (state.timer) {
      clearTimeout(state.timer);
      state.timer = undefined;
    }
    pumpHostQueue(state, policy);
  }

  getOrFetchBibtex(
    cacheKey: string,
    signal: AbortSignal | undefined,
    factory: (signal: AbortSignal) => Promise<string>
  ): Promise<string> {
    return this.bibtexCache.get(cacheKey, signal, factory);
  }

  schedule<T>(host: string, signal: AbortSignal | undefined, fn: () => Promise<T>): Promise<T> {
    if (signal?.aborted) {
      return Promise.reject(signal.reason ?? createAbortError());
    }
    if (!this.rateLimit) {
      return fn();
    }

    const bucket = hostBucketFor(host);
    const policy = hostPolicyFor(bucket, this.credentials);
    let state = this.hostStates.get(bucket);
    if (!state) {
      state = { active: 0, lastStartAt: 0, notBefore: 0, pending: [] };
      this.hostStates.set(bucket, state);
    }

    const now = Date.now();
    const waitMs = computeSlotWaitMs(state, policy, now);

    if (state.pending.length === 0 && state.active < policy.maxConcurrent && waitMs === 0) {
      state.active += 1;
      state.lastStartAt = now;
      return runScheduled(state, policy, fn);
    }

    return acquireHostSlot(state, policy, signal).then(() => runScheduled(state, policy, fn));
  }
}

export function createSearchSession(options: SearchSessionOptions = {}): SearchSession {
  return new SearchSession(options);
}

export function looksLikeHtml(text: string, contentType: string | null): boolean {
  const normalizedType = contentType?.toLowerCase() ?? "";
  if (normalizedType.includes("text/html") || normalizedType.includes("application/xhtml+xml")) {
    return true;
  }
  const trimmed = text.trimStart().toLowerCase();
  return trimmed.startsWith("<!doctype html") || trimmed.startsWith("<html");
}

export function looksLikeBotChallenge(status: number, text: string, contentType: string | null): boolean {
  if (!looksLikeHtml(text, contentType)) {
    return false;
  }
  if (status === 202) {
    return true;
  }
  const lower = text.toLowerCase();
  return BOT_CHALLENGE_MARKERS.some((marker) => lower.includes(marker));
}

function summarizeResponseFormat(status: number, contentType: string | null, html: boolean): string {
  const details: string[] = [`HTTP ${status}`];
  if (contentType) {
    details.push(contentType.split(";", 1)[0].trim());
  }
  if (html) {
    details.push("HTML challenge/page");
  }
  return details.join(", ");
}

export async function fetchJson<T>(fetcher: FetchLike, url: string, options: FetchRequestOptions = {}): Promise<T> {
  const { response, text, contentType } = await performRequest(fetcher, url, "application/json", "json", options);

  try {
    return JSON.parse(text) as T;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new HttpRequestError(
      `Invalid JSON response (${summarizeResponseFormat(response.status, contentType, false)}: ${reason}) from ${url}`,
      url,
      response.status,
      { kind: "invalid-response" }
    );
  }
}

export async function fetchText(
  fetcher: FetchLike,
  url: string,
  accept: string,
  options: FetchRequestOptions = {}
): Promise<string> {
  const { text } = await performRequest(fetcher, url, accept, "text", options);
  return text;
}

export function toSourceError(source: PaperSource, query: string, error: unknown): SearchSourceError {
  if (error instanceof HttpRequestError) {
    return {
      source,
      query,
      message: error.message,
      status: error.status,
      ...(error.kind ? { kind: error.kind } : {})
    };
  }

  return {
    source,
    query,
    message: error instanceof Error ? error.message : String(error)
  };
}

async function performRequest(
  fetcher: FetchLike,
  url: string,
  defaultAccept: string,
  responseKind: "json" | "text",
  options: FetchRequestOptions
): Promise<{ response: Response; text: string; contentType: string | null; html: boolean }> {
  let currentUrl = url;
  let currentHost = hostnameOf(currentUrl);
  let currentOrigin = originOf(currentUrl);
  const session = options.session;
  const credentials = options.credentials ?? session?.credentials;
  const retry = session?.retry ?? DEFAULT_RETRY_POLICY;

  const blockedError = session?.getBlockedHostError(currentHost);
  if (blockedError) {
    throw blockedError;
  }

  let currentHeaders = buildRequestHeaders(currentOrigin, defaultAccept, credentials, options.headers);
  let redirectCount = 0;

  for (let attempt = 0; attempt <= retry.maxRetries; ) {
    throwIfAborted(options.signal);

    const executeAttempt = async (): Promise<AttemptOutcome> => {
      // Re-check circuit breaker inside the acquired slot immediately before dispatching fetch.
      const currentBlocked = session?.getBlockedHostError(currentHost);
      if (currentBlocked) {
        return { outcome: "throw", error: currentBlocked };
      }

      let response = await fetcher(currentUrl, {
        signal: options.signal,
        headers: currentHeaders,
        redirect: "manual"
      });
      if (response.type === "opaqueredirect") {
        if (hasSensitiveHeaders(currentHeaders)) {
          return {
            outcome: "throw",
            error: new HttpRequestError(
              `Refused to follow opaque redirect for authenticated request to ${currentUrl}`,
              currentUrl,
              undefined,
              { kind: "http-error" }
            )
          };
        }
        const fallbackHeaders = stripCrossOriginHeaders(currentHeaders, "unknown", undefined);
        response = await fetcher(currentUrl, { signal: options.signal, headers: fallbackHeaders });
      }

      const location = isRedirectStatus(response.status) ? response.headers.get("location") : null;
      if (location) {
        await response.body?.cancel().catch(() => {});
        if (redirectCount >= MAX_REDIRECTS) {
          return {
            outcome: "throw",
            error: new HttpRequestError(`Too many redirects from ${url}`, currentUrl, response.status, {
              kind: "http-error"
            })
          };
        }
        let resolvedNext: URL;
        try {
          resolvedNext = new URL(location, currentUrl);
        } catch {
          return {
            outcome: "throw",
            error: new HttpRequestError(`Invalid redirect URL from ${currentUrl}`, currentUrl, response.status, {
              kind: "http-error"
            })
          };
        }
        if (resolvedNext.protocol !== "http:" && resolvedNext.protocol !== "https:") {
          return {
            outcome: "throw",
            error: new HttpRequestError(
              `Unsupported redirect protocol (${resolvedNext.protocol}) from ${currentUrl}`,
              currentUrl,
              response.status,
              { kind: "http-error" }
            )
          };
        }
        return { outcome: "redirect", nextUrl: resolvedNext.toString() };
      }

      const effectiveHost = resolveResponseHost(response, currentHost);

      if (response.ok) {
        const contentType = response.headers.get("content-type");
        const text = await response.text();
        const html = looksLikeHtml(text, contentType);
        const expectHtml = responseKind === "text" && defaultAccept.includes("text/html");

        if (response.status !== 200 || (!expectHtml && html)) {
          const botChallenge = looksLikeBotChallenge(response.status, text, contentType);
          const kind: HttpErrorKind = botChallenge ? "bot-challenge" : "invalid-response";
          const label = responseKind === "json" ? "JSON" : defaultAccept;
          const message = response.status !== 200
            ? `Unexpected non-200 ${responseKind} response (${summarizeResponseFormat(response.status, contentType, html)}) from ${currentUrl}`
            : `Expected ${label} but received ${summarizeResponseFormat(response.status, contentType, true)} from ${currentUrl}`;
          const error = new HttpRequestError(message, currentUrl, response.status, { kind });
          if (botChallenge) {
            session?.tripHost(effectiveHost, error);
          }
          return { outcome: "throw", error };
        }

        return { outcome: "ok", response, text, contentType, html };
      }

      const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));

      if (response.status === 429) {
        const bodyText = await response.text().catch(() => "");
        const classified = classify429Error(effectiveHost, currentUrl, bodyText, currentHeaders, retryAfterMs);
        if (classified.tripSession) {
          session?.tripHost(effectiveHost, classified.error, classified.tripDurationMs);
          return { outcome: "throw", error: classified.error };
        }
        if (retryAfterMs !== undefined && retryAfterMs > retry.maxDelayMs) {
          session?.tripHost(effectiveHost, classified.error, retryAfterMs);
          return { outcome: "throw", error: classified.error };
        }
        if (retryAfterMs !== undefined && retryAfterMs > 0) {
          session?.deferHost(effectiveHost, retryAfterMs);
        }
        return {
          outcome: "retry",
          error: classified.error,
          retryAfterMs,
          maxRetriesForStatus: retry.maxRetries
        };
      }

      if (response.status === 401 || response.status === 403) {
        const bodyText = await response.text().catch(() => "");
        const detail = extractErrorDetail(bodyText);
        return {
          outcome: "throw",
          error: new HttpRequestError(
            detail ? `HTTP ${response.status} from ${currentUrl}: ${detail}` : `HTTP ${response.status} from ${currentUrl}`,
            currentUrl,
            response.status,
            { kind: "auth-required" }
          )
        };
      }

      if (isTransientServerStatus(response.status)) {
        await response.body?.cancel().catch(() => {});
        const error = new HttpRequestError(`HTTP ${response.status} from ${currentUrl}`, currentUrl, response.status, {
          kind: "server-error",
          retryAfterMs
        });
        if (retryAfterMs !== undefined && retryAfterMs > retry.maxDelayMs) {
          session?.tripHost(effectiveHost, error, retryAfterMs);
          return { outcome: "throw", error };
        }
        if (retryAfterMs !== undefined && retryAfterMs > 0) {
          session?.deferHost(effectiveHost, retryAfterMs);
        }
        return {
          outcome: "retry",
          error,
          retryAfterMs,
          maxRetriesForStatus: Math.min(1, retry.maxRetries)
        };
      }

      await response.body?.cancel().catch(() => {});
      return {
        outcome: "throw",
        error: new HttpRequestError(`HTTP ${response.status} from ${currentUrl}`, currentUrl, response.status, {
          kind: "http-error"
        })
      };
    };

    const result = session
      ? await session.schedule(currentHost, options.signal, executeAttempt)
      : await executeAttempt();

    if (result.outcome === "ok") {
      return result;
    }
    if (result.outcome === "redirect") {
      redirectCount += 1;
      const nextHost = hostnameOf(result.nextUrl);
      const nextOrigin = originOf(result.nextUrl);
      const blockedNext = session?.getBlockedHostError(nextHost);
      if (blockedNext) {
        throw blockedNext;
      }
      if (nextOrigin === "unknown" || nextOrigin !== currentOrigin) {
        currentHeaders = stripCrossOriginHeaders(currentHeaders, nextOrigin, credentials);
      }
      currentUrl = result.nextUrl;
      currentHost = nextHost;
      currentOrigin = nextOrigin;
      continue;
    }
    if (result.outcome === "throw") {
      throw result.error;
    }
    if (attempt < result.maxRetriesForStatus) {
      const delayMs = result.retryAfterMs !== undefined
        ? Math.min(result.retryAfterMs, retry.maxDelayMs)
        : computeBackoffMs(attempt, retry.baseDelayMs, retry.maxDelayMs);
      await sleep(delayMs, options.signal);
      attempt += 1;
      continue;
    }
    throw result.error;
  }

  throw new HttpRequestError(`HTTP request failed for ${currentUrl}`, currentUrl, undefined, { kind: "http-error" });
}

function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

function stripCrossOriginHeaders(
  headers: Record<string, string>,
  nextOrigin: string,
  credentials: SourceCredentials | undefined
): Record<string, string> {
  const sanitized: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    if (SENSITIVE_REQUEST_HEADERS.has(lower) || lower === "user-agent") {
      continue;
    }
    sanitized[key] = value;
  }
  sanitized["User-Agent"] = buildUserAgent(credentials, nextOrigin);
  return sanitized;
}

function buildRequestHeaders(
  origin: string,
  defaultAccept: string,
  credentials: SourceCredentials | undefined,
  extraHeaders: Record<string, string> | undefined
): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: defaultAccept,
    "User-Agent": buildUserAgent(credentials, origin)
  };
  if (extraHeaders) {
    for (const [key, value] of Object.entries(extraHeaders)) {
      if (key.toLowerCase() === "accept") {
        headers.Accept = value;
      } else if (key.toLowerCase() === "user-agent") {
        headers["User-Agent"] = value;
      } else {
        headers[key] = value;
      }
    }
  }
  return headers;
}

function hasSensitiveHeaders(headers: Record<string, string>): boolean {
  return Object.keys(headers).some((key) => SENSITIVE_REQUEST_HEADERS.has(key.toLowerCase()));
}

function classify429Error(
  host: string,
  url: string,
  bodyText: string,
  headers: Record<string, string>,
  retryAfterMs: number | undefined
): { error: HttpRequestError; tripSession: boolean; tripDurationMs?: number } {
  const parsedBody = tryParseJsonObject(bodyText);
  const reason = typeof parsedBody?.reason === "string" ? parsedBody.reason : undefined;

  if (host === "api.openalex.org" && (reason === "daily_budget" || bodyText.includes("daily_budget"))) {
    return {
      tripSession: true,
      error: new HttpRequestError(
        `HTTP 429 (daily_budget exhausted) from ${url}. Configure an OpenAlex API key (openalex_api_key / OPENALEX_API_KEY) for a dedicated $1/day budget.`,
        url,
        429,
        { kind: "budget-exhausted", retryAfterMs }
      )
    };
  }

  if (host === "api.semanticscholar.org" && !hasHeader(headers, "x-api-key")) {
    return {
      tripSession: true,
      error: new HttpRequestError(
        `HTTP 429 from ${url}. Unauthenticated Semantic Scholar requests share a congested pool; configure a Semantic Scholar API key (semantic_scholar_api_key / SEMANTIC_SCHOLAR_API_KEY).`,
        url,
        429,
        { kind: "auth-required", retryAfterMs }
      )
    };
  }

  return {
    tripSession: false,
    error: new HttpRequestError(`HTTP 429 from ${url}`, url, 429, {
      kind: "rate-limit",
      retryAfterMs
    })
  };
}

function hostBucketFor(host: string): string {
  return host.toLowerCase();
}

function hostPolicyFor(bucket: string, credentials?: SourceCredentials): HostPolicy {
  switch (bucket) {
    case "api.crossref.org":
      if (credentials?.crossrefPlusApiToken) {
        return { maxConcurrent: 8, minIntervalMs: 50 };
      }
      if (credentials?.crossrefMailto) {
        return { maxConcurrent: 2, minIntervalMs: 350 };
      }
      return { maxConcurrent: 1, minIntervalMs: 1000 };
    case "www.usenix.org":
      return { maxConcurrent: 1, minIntervalMs: 10000 };
    case "doi.org":
      return { maxConcurrent: 1, minIntervalMs: 250 };
    case "export.arxiv.org":
      return { maxConcurrent: 1, minIntervalMs: 3000 };
    case "api.semanticscholar.org":
      return { maxConcurrent: 1, minIntervalMs: 1100 };
    case "api.openalex.org":
      return credentials?.openalexApiKey
        ? { maxConcurrent: 5, minIntervalMs: 100 }
        : { maxConcurrent: 2, minIntervalMs: 250 };
    case "dblp.org":
    case "sparql.dblp.org":
      return { maxConcurrent: 1, minIntervalMs: 1000 };
    default:
      return { maxConcurrent: 3, minIntervalMs: 0 };
  }
}

function runScheduled<T>(
  state: HostQueueState,
  policy: HostPolicy,
  fn: () => Promise<T>
): Promise<T> {
  try {
    return fn().finally(() => {
      state.active = Math.max(0, state.active - 1);
      pumpHostQueue(state, policy);
    });
  } catch (error) {
    state.active = Math.max(0, state.active - 1);
    pumpHostQueue(state, policy);
    return Promise.reject(error);
  }
}

function computeSlotWaitMs(state: HostQueueState, policy: HostPolicy, now: number): number {
  const intervalUntil = state.lastStartAt > 0 ? state.lastStartAt + policy.minIntervalMs : 0;
  const earliestStart = Math.max(intervalUntil, state.notBefore);
  return Math.max(0, earliestStart - now);
}

async function acquireHostSlot(
  state: HostQueueState,
  policy: HostPolicy,
  signal: AbortSignal | undefined
): Promise<void> {
  while (true) {
    throwIfAborted(signal);
    const now = Date.now();
    const waitMs = computeSlotWaitMs(state, policy, now);

    if (state.active < policy.maxConcurrent && waitMs === 0) {
      state.active += 1;
      state.lastStartAt = now;
      pumpHostQueue(state, policy);
      return;
    }

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const wake = () => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener("abort", onAbort);
        resolve();
      };
      const onAbort = () => {
        if (settled) return;
        settled = true;
        const index = state.pending.indexOf(wake);
        if (index !== -1) {
          state.pending.splice(index, 1);
        }
        if (state.pending.length === 0 && state.timer) {
          clearTimeout(state.timer);
          state.timer = undefined;
        }
        reject(signal?.reason ?? createAbortError());
      };

      state.pending.push(wake);
      signal?.addEventListener("abort", onAbort, { once: true });

      if (state.active < policy.maxConcurrent && waitMs > 0 && !state.timer) {
        state.timer = setTimeout(() => {
          state.timer = undefined;
          pumpHostQueue(state, policy);
        }, waitMs);
      }
    });
  }
}

function pumpHostQueue(state: HostQueueState, policy: HostPolicy): void {
  if (state.pending.length === 0) {
    return;
  }
  if (state.active >= policy.maxConcurrent) {
    return;
  }

  const now = Date.now();
  const waitMs = computeSlotWaitMs(state, policy, now);

  if (waitMs > 0) {
    if (!state.timer) {
      state.timer = setTimeout(() => {
        state.timer = undefined;
        pumpHostQueue(state, policy);
      }, waitMs);
    }
    return;
  }

  const next = state.pending.shift();
  next?.();
}

function resolveResponseHost(response: Response, fallbackHost: string): string {
  if (response.url) {
    const parsed = hostnameOf(response.url);
    if (parsed !== "unknown") {
      return parsed;
    }
  }
  return fallbackHost;
}

function originOf(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.origin && parsed.origin !== "null") {
      return parsed.origin.toLowerCase();
    }
    if (parsed.protocol && parsed.host) {
      return `${parsed.protocol}//${parsed.host}`.toLowerCase();
    }
    return "unknown";
  } catch {
    return "unknown";
  }
}

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "unknown";
  }
}

function parseRetryAfterMs(header: string | null): number | undefined {
  if (!header) {
    return undefined;
  }
  const trimmed = header.trim();
  if (!trimmed) {
    return undefined;
  }
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds * 1000) : undefined;
  }
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    return Math.max(0, parsedDate - Date.now());
  }
  return undefined;
}

function computeBackoffMs(attempt: number, baseDelayMs: number, maxDelayMs: number): number {
  const exponential = baseDelayMs * (2 ** attempt);
  const jitter = Math.round(exponential * 0.2 * Math.random());
  return Math.min(maxDelayMs, exponential + jitter);
}

function isTransientServerStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

function hasHeader(headers: Record<string, string>, name: string): boolean {
  const target = name.toLowerCase();
  return Object.keys(headers).some((key) => key.toLowerCase() === target);
}

function tryParseJsonObject(text: string): Record<string, unknown> | undefined {
  if (!text.trim().startsWith("{")) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : undefined;
  } catch {
    return undefined;
  }
}

function extractErrorDetail(text: string): string | undefined {
  const parsed = tryParseJsonObject(text);
  if (parsed) {
    const candidate = parsed.message ?? parsed.error ?? parsed.detail;
    if (typeof candidate === "string" && candidate.trim()) {
      return candidate.trim().slice(0, 200);
    }
  }
  const singleLine = text.replace(/\s+/g, " ").trim();
  return singleLine && !looksLikeHtml(singleLine, null) ? singleLine.slice(0, 200) : undefined;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw signal.reason ?? createAbortError();
  }
}

function createAbortError(): Error {
  const error = new Error("Aborted");
  error.name = "AbortError";
  return error;
}

function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  if (ms <= 0) {
    throwIfAborted(signal);
    return Promise.resolve();
  }

  return new Promise<void>((resolve, reject) => {
    throwIfAborted(signal);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? createAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
