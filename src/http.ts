import type { PaperSource, SearchSourceError } from "./types.js";

export type FetchLike = typeof fetch;

export interface FetchRequestOptions {
  signal?: AbortSignal;
}

const USER_AGENT = "search-bibtex/0.1 (mailto:codex@local)";

export class HttpRequestError extends Error {
  readonly status?: number;
  readonly url: string;

  constructor(message: string, url: string, status?: number) {
    super(message);
    this.name = "HttpRequestError";
    this.url = url;
    this.status = status;
  }
}

export function looksLikeHtml(text: string, contentType: string | null): boolean {
  const normalizedType = contentType?.toLowerCase() ?? "";
  if (normalizedType.includes("text/html") || normalizedType.includes("application/xhtml+xml")) {
    return true;
  }
  const trimmed = text.trimStart().toLowerCase();
  return trimmed.startsWith("<!doctype html") || trimmed.startsWith("<html");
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
  const response = await fetcher(url, {
    signal: options.signal,
    headers: {
      Accept: "application/json",
      "User-Agent": USER_AGENT
    }
  });

  if (!response.ok) {
    throw new HttpRequestError(`HTTP ${response.status} from ${url}`, url, response.status);
  }

  const contentType = response.headers.get("content-type");
  const text = await response.text();
  const html = looksLikeHtml(text, contentType);

  if (response.status !== 200) {
    throw new HttpRequestError(
      `Unexpected non-200 JSON response (${summarizeResponseFormat(response.status, contentType, html)}) from ${url}`,
      url,
      response.status
    );
  }

  if (html) {
    throw new HttpRequestError(
      `Expected JSON but received ${summarizeResponseFormat(response.status, contentType, true)} from ${url}`,
      url,
      response.status
    );
  }

  try {
    return JSON.parse(text) as T;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new HttpRequestError(
      `Invalid JSON response (${summarizeResponseFormat(response.status, contentType, false)}: ${reason}) from ${url}`,
      url,
      response.status
    );
  }
}

export async function fetchText(
  fetcher: FetchLike,
  url: string,
  accept: string,
  options: FetchRequestOptions = {}
): Promise<string> {
  const response = await fetcher(url, {
    signal: options.signal,
    headers: {
      Accept: accept,
      "User-Agent": USER_AGENT
    }
  });

  if (!response.ok) {
    throw new HttpRequestError(`HTTP ${response.status} from ${url}`, url, response.status);
  }

  const contentType = response.headers.get("content-type");
  const text = await response.text();
  const html = looksLikeHtml(text, contentType);

  if (response.status !== 200) {
    throw new HttpRequestError(
      `Unexpected non-200 text response (${summarizeResponseFormat(response.status, contentType, html)}) from ${url}`,
      url,
      response.status
    );
  }

  if (!accept.includes("text/html") && html) {
    throw new HttpRequestError(
      `Expected ${accept} but received ${summarizeResponseFormat(response.status, contentType, true)} from ${url}`,
      url,
      response.status
    );
  }

  return text;
}

export function toSourceError(source: PaperSource, query: string, error: unknown): SearchSourceError {
  if (error instanceof HttpRequestError) {
    return {
      source,
      query,
      message: error.message,
      status: error.status
    };
  }

  return {
    source,
    query,
    message: error instanceof Error ? error.message : String(error)
  };
}
