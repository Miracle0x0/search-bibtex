import http from "node:http";

import { describe, expect, it } from "vitest";

import { fetchDoiBibtex, generateBibtex } from "../src/bibtex.js";
import { defaultSearchPreferences, type CustomSourceConfig } from "../src/config.js";
import { createSearchSession, fetchJson, fetchText } from "../src/http.js";
import { rankBibliographicCandidates } from "../src/ranking.js";
import { normalizeArxivFeed, normalizeDblpHits, normalizeDblpSparqlBindings, searchBibtex } from "../src/search.js";
import type { PdfMetadataCandidate } from "../src/types.js";

const metadata: PdfMetadataCandidate = {
  filePath: "paper.pdf",
  pageCount: 12,
  title: "Self-Instruct: Aligning Language Models with Self-Generated Instructions",
  authors: ["Yizhong Wang", "Yeganeh Kordi"],
  year: 2023,
  doi: "10.18653/v1/2023.acl-long.754",
  textSample: ""
};

describe("bibliographic source normalization", () => {
  it("normalizes DBLP search hits", () => {
    const records = normalizeDblpHits({
      result: {
        hits: {
          hit: {
            info: {
              title: "Self-Instruct: Aligning &amp; Models.",
              authors: { author: [{ text: "Yizhong Wang 0001" }, { text: "Yeganeh Kordi" }] },
              venue: ["CoRR", "ACL"],
              year: "2023",
              key: "conf/acl/WangKMLSKH23",
              doi: ["10.18653/V1/2023.ACL-LONG.754"]
            }
          }
        }
      }
    });

    expect(records[0]).toMatchObject({
      source: "dblp",
      sourceId: "conf/acl/WangKMLSKH23",
      title: "Self-Instruct: Aligning & Models",
      authors: ["Yizhong Wang", "Yeganeh Kordi"],
      venue: "ACL",
      doi: "10.18653/v1/2023.acl-long.754",
      year: 2023
    });
  });

  it("normalizes arXiv Atom entries with typed title attributes and rejects API error feeds", () => {
    const records = normalizeArxivFeed(`<?xml version="1.0"?><feed><entry><id>http://arxiv.org/abs/2602.06036v1</id><title type="text">DFlash: Block Diffusion</title><published>2026-02-05T18:59:30Z</published><author><name>Jian Chen</name></author></entry></feed>`);

    expect(records[0]).toMatchObject({
      source: "arxiv",
      sourceId: "2602.06036v1",
      title: "DFlash: Block Diffusion",
      arxivId: "2602.06036v1",
      year: 2026,
      authors: ["Jian Chen"]
    });

    expect(() => normalizeArxivFeed(`<?xml version="1.0"?><feed><entry><id>https://arxiv.org/api/errors#incorrect_id_format</id><title>Error</title><summary>incorrect id format</summary></entry></feed>`)).toThrow("arXiv API error");
    expect(() => normalizeArxivFeed("<html><body>bad</body></html>")).toThrow("Atom feed");
  });
});

describe("ranking and BibTeX", () => {
  it("ranks a matching DBLP record above a weaker OpenAlex record when DBLP is prioritized", () => {
    const ranked = rankBibliographicCandidates(metadata, [
      {
        source: "openalex",
        title: "Self-Instruct: Aligning Language Models with Self-Generated Instructions",
        authors: ["Yizhong Wang", "Yeganeh Kordi"],
        year: 2022,
        doi: "10.48550/arxiv.2212.10560"
      },
      {
        source: "dblp",
        title: "Self-Instruct: Aligning Language Models with Self-Generated Instructions",
        authors: ["Yizhong Wang", "Yeganeh Kordi"],
        year: 2023,
        doi: "10.18653/v1/2023.acl-long.754"
      }
    ], defaultSearchPreferences);

    expect(ranked[0].source).toBe("dblp");
    expect(ranked[0].score).toBeGreaterThan(ranked[1].score);
  });

  it("generates BibTeX for arXiv records without pretending it came from a DOI endpoint", () => {
    const bibtex = generateBibtex({
      source: "arxiv",
      title: "DFlash: Block Diffusion for Flash Speculative Decoding",
      authors: ["Jian Chen", "Yesheng Liang"],
      year: 2026,
      arxivId: "2602.06036v1",
      url: "https://arxiv.org/abs/2602.06036v1"
    });

    expect(bibtex).toContain("archivePrefix = {arXiv}");
    expect(bibtex).toContain("eprint = {2602.06036}");
  });
});

describe("search aggregation", () => {
  it("returns ranked BibTeX candidates and explicit source errors", async () => {
    const response = await searchBibtex(metadata, {
      fetcher: fakeFetch,
      preferences: {
        sourcePriority: ["dblp", "crossref", "semantic-scholar"],
        limit: 3
      }
    });

    expect(response.results[0]).toMatchObject({
      source: "dblp",
      bibtex: "@inproceedings{WangKMLSKH23}"
    });
    expect(response.sourceErrors).toEqual([
      expect.objectContaining({
        source: "semantic-scholar",
        status: 429
      })
    ]);
  });

  it("searches sources in parallel by default", async () => {
    maxParallelFetches = 0;
    parallelFetches = 0;

    await searchBibtex(metadata, {
      fetcher: parallelFetchProbe,
      preferences: {
        sourcePriority: ["dblp", "crossref"],
        limit: 1
      },
      timeoutMs: 1000
    });

    expect(maxParallelFetches).toBeGreaterThan(1);
  });

  it("reports source search progress as each channel completes in serial mode", async () => {
    const events: Array<{ completed: number; total: number; completedSources: string[]; failedSources: string[] }> = [];

    await searchBibtex(metadata, {
      fetcher: fakeFetch,
      preferences: {
        sourcePriority: ["dblp", "crossref", "semantic-scholar"],
        limit: 3
      },
      parallel: false,
      onProgress: (event) => {
        events.push({
          completed: event.completed,
          total: event.total,
          completedSources: [...event.completedSources],
          failedSources: [...event.failedSources]
        });
      }
    });

    expect(events).toEqual([
      { completed: 0, total: 3, completedSources: [], failedSources: [] },
      { completed: 1, total: 3, completedSources: ["dblp"], failedSources: [] },
      { completed: 2, total: 3, completedSources: ["dblp", "crossref"], failedSources: [] },
      { completed: 3, total: 3, completedSources: ["dblp", "crossref"], failedSources: ["semantic-scholar"] }
    ]);
  });

  it("stops serial search when the timeout budget is exhausted", async () => {
    const response = await searchBibtex(metadata, {
      fetcher: slowTimeoutFetch,
      preferences: {
        sourcePriority: ["dblp", "crossref"],
        limit: 3
      },
      parallel: false,
      timeoutMs: 10
    });

    expect(response.results).toEqual([]);
    expect(response.sourceErrors).toHaveLength(1);
    expect(response.sourceErrors[0]).toEqual(expect.objectContaining({
      source: "dblp"
    }));
    expect(response.sourceErrors[0].message).toContain("Search timed out after");
  });

  it("searches a custom HTTP source and fetches BibTeX from a template URL", async () => {
    const customSource: CustomSourceConfig = {
      name: "acm-custom",
      kind: "http-json",
      enabled: true,
      search: {
        url: "https://example.test/search?query={title}&limit={limit}"
      },
      response: {
        itemsPath: "items",
        fields: {
          sourceId: "id",
          title: "title",
          authors: "authors",
          year: "year",
          doi: "doi",
          arxivId: "arxiv",
          venue: "venue",
          url: "url"
        }
      },
      bibtex: {
        strategy: "url",
        urlTemplate: "https://example.test/bibtex/{sourceId}",
        accept: "application/x-bibtex"
      }
    };

    const response = await searchBibtex({
      ...metadata,
      title: "Custom Source Paper"
    }, {
      fetcher: customSourceFetch,
      preferences: {
        sourcePriority: ["acm-custom"],
        limit: 1
      },
      customSources: [customSource]
    });

    expect(response.results).toHaveLength(1);
    expect(response.results[0]).toMatchObject({
      source: "acm-custom",
      sourceId: "acm-123",
      title: "Custom Source Paper"
    });
    expect(response.results[0].bibtex).toBe("@article{CustomSourcePaper2024Custom}");
  });

  it("surfaces HTTP 202 HTML bot-challenge responses and falls back cleanly when DBLP .bib fails", async () => {
    const htmlChallenge = "<!doctype html><html><head><title>Making sure you're not a bot!</title></head></html>";

    const response = await searchBibtex(metadata, {
      fetcher: async (input) => {
        const url = String(input);
        if (url.startsWith("https://dblp.org/search/publ/api")) {
          return jsonResponse({
            result: {
              hits: {
                hit: [{
                  info: {
                    title: metadata.title,
                    authors: { author: [{ text: "Yizhong Wang" }, { text: "Yeganeh Kordi" }] },
                    venue: "ACL",
                    year: "2023",
                    key: "conf/acl/WangKMLSKH23",
                    doi: metadata.doi
                  }
                }]
              }
            }
          });
        }
        if (url === "https://dblp.org/rec/conf/acl/WangKMLSKH23.bib") {
          return new Response(htmlChallenge, { status: 202, headers: { "content-type": "text/html; charset=utf-8" } });
        }
        if (url.startsWith("https://doi.org/")) {
          return new Response(htmlChallenge, { status: 200, headers: { "content-type": "text/html" } });
        }
        if (url.startsWith("https://api.openalex.org/works")) {
          return jsonResponse({
            results: [{
              id: "https://openalex.org/W123",
              title: metadata.title,
              doi: `https://doi.org/${metadata.doi}`,
              publication_year: 2023
            }]
          });
        }
        throw new Error(`Unexpected URL ${url}`);
      },
      preferences: {
        sourcePriority: ["dblp", "openalex"],
        limit: 2
      }
    });

    expect(response.results).toHaveLength(2);
    expect(response.results[0].source).toBe("dblp");
    expect(response.results[0].bibtex).toContain("@misc{");
    expect(response.results[1].doi).toBe(metadata.doi);
    expect(response.sourceErrors.some((err) => err.source === "dblp" && err.status === 202 && err.message.includes("HTML"))).toBe(true);
    expect(response.sourceErrors.some((err) => err.source === "openalex" && err.message.includes("HTML"))).toBe(true);
  });

  it("rejects HTML challenge on DBLP search API and does not fabricate BibTeX for the doi source", async () => {
    const response = await searchBibtex(metadata, {
      fetcher: async (input) => {
        const url = String(input);
        if (url.startsWith("https://dblp.org/search/publ/api")) {
          return new Response("<!doctype html><html><body>challenge</body></html>", {
            status: 202,
            headers: { "content-type": "text/html; charset=utf-8" }
          });
        }
        if (url.startsWith("https://doi.org/")) {
          return new Response("<html>not bibtex</html>", { status: 200, headers: { "content-type": "text/html" } });
        }
        throw new Error(`Unexpected URL ${url}`);
      },
      preferences: {
        sourcePriority: ["dblp", "doi"],
        limit: 2
      }
    });

    expect(response.results).toEqual([]);
    expect(response.sourceErrors).toHaveLength(2);
    expect(response.sourceErrors[0]).toMatchObject({ source: "dblp", status: 202, kind: "bot-challenge" });
    expect(response.sourceErrors[1]).toMatchObject({ source: "doi" });
  });

  it("uses OpenAlex 0-credit singleton DOI lookup, forwards Bearer key, falls back on 404, and trips on daily_budget", async () => {
    const seen: Array<{ url: string; auth: string | null }> = [];
    const response = await searchBibtex(metadata, {
      credentials: { openalexApiKey: "oa-secret" },
      rateLimit: false,
      preferences: { sourcePriority: ["openalex"], limit: 2 },
      fetcher: async (input, init) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        seen.push({ url, auth: headers.get("authorization") });
        if (url === `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(metadata.doi!)}`) {
          return jsonResponse({
            id: "https://openalex.org/W1",
            title: metadata.title,
            doi: `https://doi.org/${metadata.doi}`,
            publication_year: 2023,
            authorships: [{ author: { display_name: "Yizhong Wang" } }]
          });
        }
        if (url.startsWith("https://doi.org/")) {
          return new Response("@inproceedings{OA23,\n  title={Self-Instruct}\n}", {
            status: 200,
            headers: { "content-type": "application/x-bibtex" }
          });
        }
        throw new Error(`Unexpected URL ${url}`);
      }
    });

    expect(seen).toEqual([
      {
        url: `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(metadata.doi!)}`,
        auth: "Bearer oa-secret"
      },
      {
        url: `https://doi.org/${encodeURIComponent(metadata.doi!)}`,
        auth: null
      }
    ]);
    expect(response.results[0]).toMatchObject({
      source: "openalex",
      title: metadata.title,
      doi: metadata.doi
    });

    // 404 singleton falls back to title search
    const fallbackUrls: string[] = [];
    const fallbackResp = await searchBibtex(metadata, {
      rateLimit: false,
      preferences: { sourcePriority: ["openalex"], limit: 2 },
      fetcher: async (input) => {
        const url = String(input);
        fallbackUrls.push(url);
        if (url.startsWith("https://api.openalex.org/works/https://doi.org/")) {
          return new Response("Not Found", { status: 404 });
        }
        if (url.startsWith("https://api.openalex.org/works?search=")) {
          return jsonResponse({
            results: [{ id: "https://openalex.org/W2", title: metadata.title, publication_year: 2023 }]
          });
        }
        throw new Error(`Unexpected URL ${url}`);
      }
    });
    expect(fallbackUrls).toHaveLength(2);
    expect(fallbackResp.results[0].sourceId).toBe("https://openalex.org/W2");

    // daily_budget 429 trips circuit breaker without retrying
    let openalexCalls = 0;
    const session = createSearchSession({ rateLimit: false });
    const budgetFetcher: typeof fetch = async () => {
      openalexCalls += 1;
      return new Response(JSON.stringify({ reason: "daily_budget" }), {
        status: 429,
        headers: { "content-type": "application/json" }
      });
    };
    const errResp1 = await searchBibtex(metadata, {
      session,
      preferences: { sourcePriority: ["openalex"], limit: 1 },
      fetcher: budgetFetcher
    });
    const errResp2 = await searchBibtex(metadata, {
      session,
      preferences: { sourcePriority: ["openalex"], limit: 1 },
      fetcher: budgetFetcher
    });
    expect(openalexCalls).toBe(1);
    expect(errResp1.sourceErrors[0]).toMatchObject({ source: "openalex", status: 429, kind: "budget-exhausted" });
    expect(errResp2.sourceErrors[0]).toMatchObject({ source: "openalex", status: 429, kind: "budget-exhausted" });
  });

  it("forwards Semantic Scholar x-api-key and Crossref mailto/Plus token, and trips unauthenticated S2 429", async () => {
    const seen: Record<string, { url: string; headers: Headers }> = {};
    await searchBibtex({ ...metadata, doi: undefined }, {
      credentials: {
        semanticScholarApiKey: "s2-secret",
        crossrefMailto: "researcher@example.org",
        crossrefPlusApiToken: "cr-plus-secret"
      },
      rateLimit: false,
      preferences: { sourcePriority: ["crossref", "semantic-scholar"], limit: 1 },
      fetcher: async (input, init) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        if (url.startsWith("https://api.crossref.org/works")) {
          seen.crossref = { url, headers };
          return jsonResponse({ message: { items: [{ title: [metadata.title] }] } });
        }
        if (url.startsWith("https://api.semanticscholar.org/")) {
          seen.s2 = { url, headers };
          return jsonResponse({ data: [{ paperId: "s2-1", title: metadata.title }] });
        }
        throw new Error(`Unexpected URL ${url}`);
      }
    });

    expect(new URL(seen.crossref.url).searchParams.get("mailto")).toBe("researcher@example.org");
    expect(seen.crossref.headers.get("user-agent")).toContain("mailto:researcher@example.org");
    expect(seen.crossref.headers.get("crossref-plus-api-token")).toBe("Bearer cr-plus-secret");
    expect(seen.s2.headers.get("x-api-key")).toBe("s2-secret");

    // Unauthenticated S2 429 trips without retry
    let s2Calls = 0;
    const s2Fail = await searchBibtex(metadata, {
      rateLimit: false,
      preferences: { sourcePriority: ["semantic-scholar"], limit: 1 },
      fetcher: async () => {
        s2Calls += 1;
        return new Response(JSON.stringify({ code: "429", message: "Too Many Requests" }), { status: 429 });
      }
    });
    expect(s2Calls).toBe(1);
    expect(s2Fail.sourceErrors[0]).toMatchObject({ source: "semantic-scholar", status: 429, kind: "auth-required" });
  });

  it("falls back to official DBLP SPARQL endpoint on HTTP 202 HTML challenge and skips blocked DBLP .bib", async () => {
    const calledUrls: string[] = [];
    const session = createSearchSession({ rateLimit: false });
    const response = await searchBibtex(metadata, {
      session,
      preferences: { sourcePriority: ["dblp"], limit: 2 },
      fetcher: async (input) => {
        const url = String(input);
        calledUrls.push(url);
        if (url.startsWith("https://dblp.org/search/publ/api")) {
          return new Response("<!doctype html><title>Making sure you're not a bot!</title>", {
            status: 202,
            headers: { "content-type": "text/html; charset=utf-8" }
          });
        }
        if (url.startsWith("https://sparql.dblp.org/sparql")) {
          return jsonResponse({
            results: {
              bindings: [{
                pub: { type: "uri", value: "https://dblp.org/rec/conf/acl/WangKMLSKH23" },
                title: { type: "literal", value: `${metadata.title}.` },
                year: { type: "literal", value: "2023" },
                venue: { type: "literal", value: "ACL" },
                doi: { type: "uri", value: `https://doi.org/${metadata.doi!.toUpperCase()}` },
                authors: { type: "literal", value: "Yizhong Wang 0001||Yeganeh Kordi" }
              }]
            }
          });
        }
        if (url.startsWith("https://doi.org/")) {
          return new Response("@inproceedings{Wang23,\n  title={Self-Instruct}\n}", {
            status: 200,
            headers: { "content-type": "application/x-bibtex" }
          });
        }
        throw new Error(`Unexpected URL ${url}`);
      }
    });

    expect(response.sourceErrors).toEqual([]);
    expect(response.results).toHaveLength(1);
    expect(response.results[0]).toMatchObject({
      source: "dblp",
      sourceId: "conf/acl/WangKMLSKH23",
      authors: ["Yizhong Wang", "Yeganeh Kordi"],
      doi: metadata.doi,
      bibtex: "@inproceedings{Wang23,\n  title={Self-Instruct}\n}"
    });
    // Must not request dblp.org/rec/*.bib when dblp.org is already blocked by bot-challenge
    expect(calledUrls.some((u) => u.includes("dblp.org/rec/"))).toBe(false);

    // Also verify direct SPARQL normalization helper
    const normalized = normalizeDblpSparqlBindings({
      results: {
        bindings: [{
          pub: { value: "https://dblp.org/rec/journals/corr/abs-2303-08774" },
          title: { value: "GPT-4 Technical Report." },
          year: { value: "2023" },
          venue: { value: "CoRR" },
          doi: { value: "https://doi.org/10.48550/ARXIV.2303.08774" },
          authors: { value: "Josh Achiam" }
        }]
      }
    });
    expect(normalized[0]).toMatchObject({
      source: "dblp",
      sourceId: "journals/corr/abs-2303-08774",
      arxivId: "2303.08774",
      doi: "10.48550/arxiv.2303.08774"
    });
  });

  it("deduplicates BibTeX DOI fetches, enforces per-host concurrency, batches limit results, and retries transient 429", async () => {
    let doiFetchCount = 0;
    let activeDoi = 0;
    let maxActiveDoi = 0;
    let transientCalls = 0;

    // 1. Multiple sources return the exact same DOI -> doi.org fetched only once
    const dedupResp = await searchBibtex(metadata, {
      preferences: { sourcePriority: ["crossref", "openalex", "doi"], limit: 3 },
      rateLimit: true,
      fetcher: async (input) => {
        const url = String(input);
        if (url.startsWith("https://api.crossref.org/works")) {
          return jsonResponse({ message: { title: [metadata.title], DOI: metadata.doi } });
        }
        if (url.startsWith("https://api.openalex.org/works")) {
          return jsonResponse({ id: "https://openalex.org/W1", title: metadata.title, doi: metadata.doi });
        }
        if (url.startsWith("https://doi.org/")) {
          doiFetchCount += 1;
          activeDoi += 1;
          maxActiveDoi = Math.max(maxActiveDoi, activeDoi);
          await new Promise((r) => setTimeout(r, 10));
          activeDoi -= 1;
          return new Response("@inproceedings{Shared23,\n  title={Shared}\n}", { status: 200 });
        }
        throw new Error(`Unexpected URL ${url}`);
      }
    });
    expect(doiFetchCount).toBe(1);
    expect(maxActiveDoi).toBe(1);
    expect(dedupResp.results).toHaveLength(3);

    // 2. Batched BibTeX fetching: 4 candidates with distinct DOIs, limit=2 -> only 2 BibTeX fetches
    const distinctDois: string[] = [];
    const batchResp = await searchBibtex({ ...metadata, doi: undefined }, {
      preferences: { sourcePriority: ["crossref"], limit: 2 },
      rateLimit: false,
      fetcher: async (input) => {
        const url = String(input);
        if (url.startsWith("https://api.crossref.org/works")) {
          return jsonResponse({
            message: {
              items: [1, 2, 3, 4].map((n) => ({ title: [metadata.title], DOI: `10.1000/p${n}` }))
            }
          });
        }
        if (url.startsWith("https://doi.org/")) {
          distinctDois.push(url);
          return new Response("@article{ok,\n  title={Ok}\n}", { status: 200 });
        }
        throw new Error(`Unexpected URL ${url}`);
      }
    });
    expect(batchResp.results).toHaveLength(2);
    expect(distinctDois).toHaveLength(2);

    // 3. Transient 429 retries once and succeeds
    const retryResp = await searchBibtex({ ...metadata, doi: undefined }, {
      preferences: { sourcePriority: ["crossref"], limit: 1 },
      retry: { maxRetries: 1, baseDelayMs: 5, maxDelayMs: 20 },
      rateLimit: false,
      fetcher: async () => {
        transientCalls += 1;
        if (transientCalls === 1) {
          return new Response("slow down", { status: 429, headers: { "retry-after": "0" } });
        }
        return jsonResponse({ message: { items: [{ title: [metadata.title] }] } });
      }
    });
    expect(transientCalls).toBe(2);
    expect(retryResp.sourceErrors).toEqual([]);
    expect(retryResp.results).toHaveLength(1);
  });

  it("preserves DBLP SPARQL signatureOrdinal author order in results and generated BibTeX", async () => {
    const seenSparqlQueries: string[] = [];
    const response = await searchBibtex({
      filePath: "attention.pdf",
      pageCount: 1,
      title: "Attention Is All You Need",
      authors: [],
      textSample: ""
    }, {
      rateLimit: false,
      preferences: { sourcePriority: ["dblp"], limit: 2 },
      fetcher: async (input) => {
        const url = new URL(String(input));
        if (url.hostname === "dblp.org") {
          return new Response("<!doctype html><title>Making sure you're not a bot!</title>", {
            status: 202,
            headers: { "content-type": "text/html; charset=utf-8" }
          });
        }
        if (url.hostname === "sparql.dblp.org") {
          seenSparqlQueries.push(url.searchParams.get("query") ?? "");
          return jsonResponse({
            results: {
              bindings: [{
                pub: { value: "https://dblp.org/rec/conf/nips/VaswaniSPUJGKP17" },
                title: { value: "Attention is All you Need." },
                year: { value: "2017" },
                venue: { value: "NIPS" },
                authors: {
                  value: "6::Aidan N. Gomez||2::Noam Shazeer||8::Illia Polosukhin||1::Ashish Vaswani||4::Jakob Uszkoreit||3::Niki Parmar||7::Lukasz Kaiser||5::Llion Jones"
                }
              }]
            }
          });
        }
        throw new Error(`Unexpected URL ${url}`);
      }
    });

    expect(seenSparqlQueries[0]).toContain("dblp:signatureOrdinal");
    expect(seenSparqlQueries[0]).toContain("a dblp:AuthorSignature");
    expect(response.results).toHaveLength(1);
    expect(response.results[0].authors).toEqual([
      "Ashish Vaswani",
      "Noam Shazeer",
      "Niki Parmar",
      "Jakob Uszkoreit",
      "Llion Jones",
      "Aidan N. Gomez",
      "Lukasz Kaiser",
      "Illia Polosukhin"
    ]);
    expect(response.results[0].bibtex).toContain(
      "author = {Ashish Vaswani and Noam Shazeer and Niki Parmar and Jakob Uszkoreit and Llion Jones and Aidan N. Gomez and Lukasz Kaiser and Illia Polosukhin}"
    );

    // DOI SPARQL query must also filter to AuthorSignature
    let doiSparqlQuery = "";
    await searchBibtex(metadata, {
      rateLimit: false,
      preferences: { sourcePriority: ["dblp"], limit: 1 },
      fetcher: async (input) => {
        const url = new URL(String(input));
        if (url.hostname === "dblp.org") {
          return new Response("<!doctype html><title>Making sure you're not a bot!</title>", {
            status: 202,
            headers: { "content-type": "text/html; charset=utf-8" }
          });
        }
        if (url.hostname === "sparql.dblp.org") {
          doiSparqlQuery = url.searchParams.get("query") ?? "";
          return jsonResponse({ results: { bindings: [] } });
        }
        throw new Error(`Unexpected URL ${url}`);
      }
    });
    expect(doiSparqlQuery).toContain("a dblp:AuthorSignature");
  });

  it("does not trip doi.org circuit breaker on an ordinary HTML landing page", async () => {
    const session = createSearchSession({ rateLimit: false });
    const requestedUrls: string[] = [];
    const fetcher: typeof fetch = async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url === "https://doi.org/10.1000%2Fhtml-landing") {
        return new Response("<!doctype html><html><head><title>Article Abstract</title></head><body>Publisher page</body></html>", {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" }
        });
      }
      if (url === "https://doi.org/10.1000%2Fvalid-bib") {
        return new Response("@article{Valid2025,\n  title = {Valid Paper}\n}", {
          status: 200,
          headers: { "content-type": "application/x-bibtex" }
        });
      }
      throw new Error(`Unexpected URL ${url}`);
    };

    await expect(fetchDoiBibtex("10.1000/html-landing", fetcher, { session })).rejects.toMatchObject({
      kind: "invalid-response"
    });
    const secondBib = await fetchDoiBibtex("10.1000/valid-bib", fetcher, { session });
    expect(secondBib).toContain("@article{Valid2025");
    expect(requestedUrls).toEqual([
      "https://doi.org/10.1000%2Fhtml-landing",
      "https://doi.org/10.1000%2Fvalid-bib"
    ]);
  });

  it("holds concurrency slot through response body read and checks circuit breaker before queued fetches", async () => {
    // 1. Concurrency cap must cover response.text() streaming
    let activeReads = 0;
    let maxActiveReads = 0;
    const concSession = createSearchSession({
      credentials: { crossrefMailto: "user@example.org" }, // maxConcurrent = 2 on api.crossref.org
      retry: { maxRetries: 0 }
    });
    const slowBodyFetcher: typeof fetch = async () => {
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        async text() {
          activeReads += 1;
          maxActiveReads = Math.max(maxActiveReads, activeReads);
          await new Promise((resolve) => setTimeout(resolve, 25));
          activeReads -= 1;
          return JSON.stringify({ ok: true });
        }
      } as unknown as Response;
    };
    await Promise.all([1, 2, 3, 4, 5].map((i) =>
      fetchJson(slowBodyFetcher, `https://api.crossref.org/works/10.1000/${i}`, { session: concSession })
    ));
    expect(maxActiveReads).toBeLessThanOrEqual(2);

    // 2. Queued requests see tripHost set by the first request and do not dispatch fetch
    let s2FetchCount = 0;
    const tripSession = createSearchSession({ retry: { maxRetries: 0 } });
    const tripFetcher: typeof fetch = async () => {
      s2FetchCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 15));
      return new Response(JSON.stringify({ message: "Too Many Requests" }), {
        status: 429,
        headers: { "content-type": "application/json" }
      });
    };
    const outcomes = await Promise.allSettled([1, 2, 3].map((i) =>
      fetchJson(tripFetcher, `https://api.semanticscholar.org/graph/v1/paper/search?query=p${i}`, { session: tripSession })
    ));
    expect(outcomes.every((o) => o.status === "rejected")).toBe(true);
    expect(s2FetchCount).toBe(1);
  });

  it("sends crossrefMailto only to api.crossref.org and omits it from other sources", async () => {
    const seenAgents = new Map<string, string | null>();
    const customSource: CustomSourceConfig = {
      name: "custom-bib",
      kind: "http-json",
      enabled: true,
      search: { url: "https://custom.example.org/search?q={title}" },
      response: { itemsPath: "items", fields: { title: "title", doi: "doi" } },
      bibtex: { strategy: "generate" }
    };

    await searchBibtex(metadata, {
      credentials: { crossrefMailto: "private@example.org" },
      customSources: [customSource],
      rateLimit: false,
      preferences: { sourcePriority: ["crossref", "openalex", "custom-bib"], limit: 3 },
      fetcher: async (input, init) => {
        const url = new URL(String(input));
        seenAgents.set(url.hostname, new Headers(init?.headers).get("user-agent"));
        if (url.hostname === "api.crossref.org") {
          return jsonResponse({ message: { title: [metadata.title], DOI: metadata.doi } });
        }
        if (url.hostname === "api.openalex.org") {
          return jsonResponse({ id: "https://openalex.org/W1", title: metadata.title, doi: metadata.doi });
        }
        if (url.hostname === "custom.example.org") {
          return jsonResponse({ items: [{ title: metadata.title }] });
        }
        if (url.hostname === "doi.org") {
          return new Response("@article{ok,\n  title={Ok}\n}", {
            status: 200,
            headers: { "content-type": "application/x-bibtex" }
          });
        }
        throw new Error(`Unexpected URL ${url}`);
      }
    });

    expect(seenAgents.get("api.crossref.org")).toBe("search-bibtex/0.1 (mailto:private@example.org)");
    expect(seenAgents.get("api.openalex.org")).toBe("search-bibtex/0.1");
    expect(seenAgents.get("custom.example.org")).toBe("search-bibtex/0.1");
    expect(seenAgents.get("doi.org")).toBe("search-bibtex/0.1");
  });

  it("enforces retry.maxDelayMs on HTTP 503 Retry-After and trips host cooldown", async () => {
    let calls = 0;
    const session = createSearchSession({
      retry: { maxRetries: 1, baseDelayMs: 5, maxDelayMs: 5 },
      rateLimit: false
    });
    const start = Date.now();
    await expect(fetchJson(async () => {
      calls += 1;
      return new Response("Busy", { status: 503, headers: { "Retry-After": "1" } });
    }, "https://api.crossref.org/works/10.1000/slow", { session })).rejects.toMatchObject({
      status: 503,
      kind: "server-error"
    });
    expect(Date.now() - start).toBeLessThan(200);
    expect(calls).toBe(1);

    // Subsequent call during the 1s cooldown immediately fails without fetching
    await expect(fetchJson(async () => {
      calls += 1;
      return jsonResponse({});
    }, "https://api.crossref.org/works/10.1000/next", { session })).rejects.toMatchObject({
      status: 503,
      kind: "server-error"
    });
    expect(calls).toBe(1);
  });

  it("preserves both DBLP 202 and SPARQL fallback error details, and supports pure Chinese titles", async () => {
    const failedResp = await searchBibtex({
      filePath: "paper.pdf",
      pageCount: 1,
      title: "Attention Is All You Need",
      authors: [],
      textSample: ""
    }, {
      retry: { maxRetries: 0 },
      rateLimit: false,
      preferences: { sourcePriority: ["dblp"], limit: 2 },
      fetcher: async (input) => {
        const url = new URL(String(input));
        if (url.hostname === "dblp.org") {
          return new Response("<!doctype html><title>Making sure you're not a bot!</title>", {
            status: 202,
            headers: { "content-type": "text/html; charset=utf-8" }
          });
        }
        if (url.hostname === "sparql.dblp.org") {
          return new Response("Internal Server Error", { status: 500 });
        }
        throw new Error(`Unexpected URL ${url}`);
      }
    });
    expect(failedResp.sourceErrors[0].message).toContain("HTTP 202");
    expect(failedResp.sourceErrors[0].message).toContain("DBLP SPARQL fallback failed: HTTP 500");

    // Pure CJK title must still construct and dispatch a SPARQL query
    let cjkQuery = "";
    const cjkResp = await searchBibtex({
      filePath: "zh.pdf",
      pageCount: 1,
      title: "基于阅读理解框架的中文事件论元抽取",
      authors: [],
      textSample: ""
    }, {
      rateLimit: false,
      preferences: { sourcePriority: ["dblp"], limit: 2 },
      fetcher: async (input) => {
        const url = new URL(String(input));
        if (url.hostname === "dblp.org") {
          return new Response("<!doctype html><title>Making sure you're not a bot!</title>", {
            status: 202,
            headers: { "content-type": "text/html; charset=utf-8" }
          });
        }
        if (url.hostname === "sparql.dblp.org") {
          cjkQuery = url.searchParams.get("query") ?? "";
          return jsonResponse({
            results: {
              bindings: [{
                pub: { value: "https://dblp.org/rec/conf/cncl/ChenWWLZ20" },
                title: { value: "基于阅读理解框架的中文事件论元抽取." },
                year: { value: "2020" },
                venue: { value: "CCL" },
                authors: { value: "1::Min Chen||2::Fan Wu" }
              }]
            }
          });
        }
        throw new Error(`Unexpected URL ${url}`);
      }
    });
    expect(cjkQuery).toContain("基于阅读理解框架的中文事件论元抽取");
    expect(cjkResp.results).toHaveLength(1);
    expect(cjkResp.results[0].authors).toEqual(["Min Chen", "Fan Wu"]);
  });

  it("trips only the redirected target host on cross-origin bot challenge without blocking doi.org", async () => {
    const session = createSearchSession({ rateLimit: false });
    const requestedUrls: string[] = [];
    const fetcher: typeof fetch = async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url === "https://doi.org/10.1000%2Fredirect-challenge") {
        const res = new Response("<!doctype html><title>Making sure you're not a bot!</title>", {
          status: 202,
          headers: { "content-type": "text/html; charset=utf-8" }
        });
        Object.defineProperty(res, "url", { value: "https://publisher.example/challenge" });
        return res;
      }
      if (url === "https://doi.org/10.1000%2Fok-doi") {
        return new Response("@article{Ok25,\n  title = {Ok Paper}\n}", {
          status: 200,
          headers: { "content-type": "application/x-bibtex" }
        });
      }
      throw new Error(`Unexpected URL ${url}`);
    };

    await expect(fetchDoiBibtex("10.1000/redirect-challenge", fetcher, { session })).rejects.toMatchObject({
      kind: "bot-challenge",
      status: 202
    });
    const okBib = await fetchDoiBibtex("10.1000/ok-doi", fetcher, { session });
    expect(okBib).toContain("@article{Ok25");
    expect(requestedUrls).toEqual([
      "https://doi.org/10.1000%2Fredirect-challenge",
      "https://doi.org/10.1000%2Fok-doi"
    ]);

    // Redirected host IS tripped, so subsequent calls to publisher.example fail immediately
    await expect(fetchJson(fetcher, "https://publisher.example/api", { session })).rejects.toMatchObject({
      kind: "bot-challenge",
      status: 202
    });
    expect(requestedUrls).toHaveLength(2);
  });

  it("isolates shared BibTeX caller cancellations until all waiters abort", async () => {
    const session = createSearchSession({ rateLimit: false });
    let calls = 0;
    let releaseFetch!: () => void;
    const gate = new Promise<void>((resolve) => { releaseFetch = resolve; });
    const seenSignals: AbortSignal[] = [];

    const fetcher: typeof fetch = async (_input, init) => {
      calls += 1;
      const signal = init!.signal!;
      seenSignals.push(signal);
      await gate;
      signal.throwIfAborted();
      return new Response("@article{Shared25,\n  title = {Shared Bib}\n}", {
        status: 200,
        headers: { "content-type": "application/x-bibtex" }
      });
    };

    const c1 = new AbortController();
    const c2 = new AbortController();
    const p1 = fetchDoiBibtex("10.1000/shared", fetcher, { session, signal: c1.signal });
    const p2 = fetchDoiBibtex("10.1000/shared", fetcher, { session, signal: c2.signal });

    c1.abort();
    await expect(p1).rejects.toMatchObject({ name: "AbortError" });
    expect(seenSignals[0].aborted).toBe(false);

    releaseFetch();
    expect(await p2).toContain("@article{Shared25");
    expect(calls).toBe(1);

    // When all waiters abort, the shared underlying request IS aborted
    let releaseSecond!: () => void;
    const gate2 = new Promise<void>((resolve) => { releaseSecond = resolve; });
    const abortSignals2: AbortSignal[] = [];
    const fetcher2: typeof fetch = async (_input, init) => {
      const signal = init!.signal!;
      abortSignals2.push(signal);
      await gate2;
      signal.throwIfAborted();
      return new Response("", { status: 200 });
    };
    const c3 = new AbortController();
    const c4 = new AbortController();
    const p3 = fetchDoiBibtex("10.1000/abort-all", fetcher2, { session, signal: c3.signal });
    const p4 = fetchDoiBibtex("10.1000/abort-all", fetcher2, { session, signal: c4.signal });
    c3.abort();
    await expect(p3).rejects.toMatchObject({ name: "AbortError" });
    expect(abortSignals2[0].aborted).toBe(false);
    c4.abort();
    await expect(p4).rejects.toMatchObject({ name: "AbortError" });
    expect(abortSignals2[0].aborted).toBe(true);
    releaseSecond();
  });

  it("defers queued requests on the same host when a short Retry-After 429 arrives", async () => {
    const session = createSearchSession({
      credentials: { openalexApiKey: "oa-key" },
      retry: { maxRetries: 1, baseDelayMs: 10, maxDelayMs: 1000 }
    });
    const callTimes: Array<{ query: string; at: number }> = [];
    let first429At = 0;

    const fetcher: typeof fetch = async (input) => {
      const url = new URL(String(input));
      const query = url.searchParams.get("search") ?? "";
      const now = Date.now();
      callTimes.push({ query, at: now });
      if (query === "first" && first429At === 0) {
        first429At = now;
        return new Response(JSON.stringify({ message: "slow down" }), {
          status: 429,
          headers: { "content-type": "application/json", "Retry-After": "0.35" }
        });
      }
      return jsonResponse({ results: [] });
    };

    const p1 = fetchJson(fetcher, "https://api.openalex.org/works?search=first", { session });
    const p2 = fetchJson(fetcher, "https://api.openalex.org/works?search=second", { session });

    await Promise.all([p1, p2]);
    const secondCall = callTimes.find((entry) => entry.query === "second");
    expect(secondCall).toBeDefined();
    expect(secondCall!.at - first429At).toBeGreaterThanOrEqual(300);
  });

  it("wakes remaining queued slots across minIntervalMs ticks to reach full concurrency", async () => {
    let activeReads = 0;
    let maxActiveReads = 0;
    const session = createSearchSession({
      credentials: { crossrefPlusApiToken: "plus-token" }, // maxConcurrent: 8, minIntervalMs: 50
      retry: { maxRetries: 0 }
    });
    const slowFetcher: typeof fetch = async () => {
      return {
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        async text() {
          activeReads += 1;
          maxActiveReads = Math.max(maxActiveReads, activeReads);
          await new Promise((resolve) => setTimeout(resolve, 450));
          activeReads -= 1;
          return JSON.stringify({ ok: true });
        }
      } as unknown as Response;
    };

    await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        fetchJson(slowFetcher, `https://api.crossref.org/works/10.1000/${index}`, { session })
      )
    );
    expect(maxActiveReads).toBeGreaterThanOrEqual(5);
    expect(maxActiveReads).toBeLessThanOrEqual(8);
  });

  it("checks target host cooldown before following 302 redirects while keeping other hosts reachable", async () => {
    let redirectorHits = 0;
    let coolingHits = 0;
    let healthyHits = 0;
    const servers: http.Server[] = [];

    const listenLocal = async (handler: http.RequestListener): Promise<number> => {
      const server = http.createServer(handler);
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => resolve());
      });
      servers.push(server);
      const address = server.address();
      if (!address || typeof address === "string") {
        throw new Error("Unexpected server address on 127.0.0.1");
      }
      return address.port;
    };

    try {
      const coolingPort = await listenLocal((_req, res) => {
        coolingHits += 1;
        res.writeHead(503, { "Retry-After": "60", "Content-Type": "text/plain" });
        res.end("Service Unavailable");
      });

      const healthyPort = await listenLocal((_req, res) => {
        healthyHits += 1;
        res.writeHead(200, { "Content-Type": "application/x-bibtex" });
        res.end("@article{Healthy26,\n  title = {Healthy Paper}\n}");
      });

      const redirectorPort = await listenLocal((req, res) => {
        redirectorHits += 1;
        if (req.url === "/doi-1") {
          res.writeHead(302, { Location: "http://cooling.test/p1" });
          res.end();
          return;
        }
        if (req.url === "/doi-2") {
          res.writeHead(302, { Location: "http://cooling.test/p2" });
          res.end();
          return;
        }
        if (req.url === "/doi-ok") {
          res.writeHead(302, { Location: "http://healthy.test/ok" });
          res.end();
          return;
        }
        res.writeHead(404);
        res.end("Not Found");
      });

      const hostPortMap = new Map<string, number>([
        ["redirector.test", redirectorPort],
        ["cooling.test", coolingPort],
        ["healthy.test", healthyPort]
      ]);

      const virtualHostFetch: typeof fetch = async (input, init) => {
        const original = new URL(String(input));
        const localPort = hostPortMap.get(original.hostname);
        if (!localPort) {
          throw new Error(`Unexpected virtual host: ${original.hostname}`);
        }
        const mapped = new URL(original);
        mapped.protocol = "http:";
        mapped.hostname = "127.0.0.1";
        mapped.port = String(localPort);
        const res = await fetch(mapped, init);
        if (res.type !== "opaqueredirect" && res.url) {
          const restored = new URL(res.url);
          restored.hostname = original.hostname;
          Object.defineProperty(res, "url", { value: restored.toString(), configurable: true });
        }
        return res;
      };

      const session = createSearchSession({ retry: { maxRetries: 1, baseDelayMs: 5, maxDelayMs: 10 } });

      await expect(fetchText(virtualHostFetch, "http://redirector.test/doi-1", "application/x-bibtex", { session }))
        .rejects
        .toMatchObject({ status: 503, kind: "server-error" });
      expect(redirectorHits).toBe(1);
      expect(coolingHits).toBe(1);

      // Second redirect to cooling.test must fail before hitting the cooling target host again
      await expect(fetchText(virtualHostFetch, "http://redirector.test/doi-2", "application/x-bibtex", { session }))
        .rejects
        .toMatchObject({ status: 503, kind: "server-error" });
      expect(redirectorHits).toBe(2);
      expect(coolingHits).toBe(1);

      // Redirector must still resolve redirects pointing to healthy hosts
      const okBib = await fetchText(virtualHostFetch, "http://redirector.test/doi-ok", "application/x-bibtex", { session });
      expect(okBib).toContain("@article{Healthy26");
      expect(redirectorHits).toBe(3);
      expect(healthyHits).toBe(1);
    } finally {
      await Promise.all(
        servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve())))
      );
    }
  });

  it("strips API credentials and Crossref mailto User-Agent on same-host scheme/port changes while preserving them same-origin", async () => {
    const requests: Array<{ url: string; headers: Headers }> = [];
    const fetcher: typeof fetch = async (input, init) => {
      const url = String(input);
      requests.push({ url, headers: new Headers(init?.headers) });
      if (url === "https://api.crossref.org/works/downgrade") {
        return new Response(null, { status: 302, headers: { Location: "http://api.crossref.org/works/downgrade-target" } });
      }
      if (url === "https://api.crossref.org/works/port-change") {
        return new Response(null, { status: 302, headers: { Location: "https://api.crossref.org:8443/works/port-target" } });
      }
      if (url === "https://api.openalex.org/works/port-change") {
        return new Response(null, { status: 302, headers: { Location: "https://api.openalex.org:8443/works/port-target" } });
      }
      if (url === "https://api.openalex.org/works/same-origin") {
        return new Response(null, { status: 302, headers: { Location: "https://api.openalex.org/works/final" } });
      }
      if (url === "https://api.semanticscholar.org/graph/v1/paper/downgrade") {
        return new Response(null, { status: 302, headers: { Location: "http://api.semanticscholar.org/graph/v1/paper/target" } });
      }
      return jsonResponse({ ok: true });
    };

    const session = createSearchSession({
      rateLimit: false,
      credentials: {
        crossrefMailto: "user@example.org",
        crossrefPlusApiToken: "plus-secret",
        openalexApiKey: "oa-secret",
        semanticScholarApiKey: "s2-secret"
      }
    });

    await fetchJson(fetcher, "https://api.crossref.org/works/downgrade", {
      session,
      headers: { "Crossref-Plus-API-Token": "Bearer plus-secret" }
    });
    const downgradeTarget = requests.find((r) => r.url === "http://api.crossref.org/works/downgrade-target");
    expect(downgradeTarget?.headers.get("crossref-plus-api-token")).toBeNull();
    expect(downgradeTarget?.headers.get("user-agent")).toBe("search-bibtex/0.1");

    await fetchJson(fetcher, "https://api.crossref.org/works/port-change", {
      session,
      headers: { "Crossref-Plus-API-Token": "Bearer plus-secret" }
    });
    const crossrefPortTarget = requests.find((r) => r.url === "https://api.crossref.org:8443/works/port-target");
    expect(crossrefPortTarget?.headers.get("crossref-plus-api-token")).toBeNull();
    expect(crossrefPortTarget?.headers.get("user-agent")).toBe("search-bibtex/0.1");

    await fetchJson(fetcher, "https://api.openalex.org/works/port-change", {
      session,
      headers: { Authorization: "Bearer oa-secret" }
    });
    const openalexPortTarget = requests.find((r) => r.url === "https://api.openalex.org:8443/works/port-target");
    expect(openalexPortTarget?.headers.get("authorization")).toBeNull();

    await fetchJson(fetcher, "https://api.semanticscholar.org/graph/v1/paper/downgrade", {
      session,
      headers: { "x-api-key": "s2-secret" }
    });
    const s2Target = requests.find((r) => r.url === "http://api.semanticscholar.org/graph/v1/paper/target");
    expect(s2Target?.headers.get("x-api-key")).toBeNull();

    await fetchJson(fetcher, "https://api.openalex.org/works/same-origin", {
      session,
      headers: { Authorization: "Bearer oa-secret" }
    });
    const sameOriginTarget = requests.find((r) => r.url === "https://api.openalex.org/works/final");
    expect(sameOriginTarget?.headers.get("authorization")).toBe("Bearer oa-secret");
  });

  it("refuses opaqueredirect for authenticated requests and strips mailto User-Agent on unauthenticated fallback", async () => {
    const seenCalls: Array<{ redirect: string | undefined; headers: Headers }> = [];
    const opaqueFetcher: typeof fetch = async (_input, init) => {
      seenCalls.push({ redirect: init?.redirect, headers: new Headers(init?.headers) });
      if (init?.redirect === "manual") {
        return {
          type: "opaqueredirect",
          status: 0,
          ok: false,
          headers: new Headers()
        } as unknown as Response;
      }
      return jsonResponse({ ok: true });
    };

    const session = createSearchSession({
      rateLimit: false,
      credentials: { crossrefMailto: "user@example.org" }
    });

    const authHeaders: Array<Record<string, string>> = [
      { Authorization: "Bearer oa-secret" },
      { "x-api-key": "s2-secret" },
      { "Crossref-Plus-API-Token": "Bearer plus-secret" }
    ];
    for (const authHeader of authHeaders) {
      seenCalls.length = 0;
      await expect(fetchJson(opaqueFetcher, "https://api.crossref.org/works/1", { session, headers: authHeader }))
        .rejects
        .toThrow(/opaque redirect/i);
      expect(seenCalls).toHaveLength(1);
    }

    seenCalls.length = 0;
    await fetchJson(opaqueFetcher, "https://api.crossref.org/works/public", { session });
    expect(seenCalls).toHaveLength(2);
    expect(seenCalls[0].headers.get("user-agent")).toBe("search-bibtex/0.1 (mailto:user@example.org)");
    expect(seenCalls[1].headers.get("user-agent")).toBe("search-bibtex/0.1");
  });

  it("follows up to 20 redirects and rejects on the 21st redirect", async () => {
    const hopFetcher: typeof fetch = async (input) => {
      const match = String(input).match(/\/hop\/(\d+)/);
      const hop = match ? Number(match[1]) : 0;
      const limitMatch = String(input).match(/limit=(\d+)/);
      const maxHops = limitMatch ? Number(limitMatch[1]) : 0;
      if (hop < maxHops) {
        return new Response(null, {
          status: 302,
          headers: { Location: `https://example.test/hop/${hop + 1}?limit=${maxHops}` }
        });
      }
      return new Response(`@article{Hop${hop}}`, {
        status: 200,
        headers: { "content-type": "application/x-bibtex" }
      });
    };

    const session = createSearchSession({ rateLimit: false });
    const eleven = await fetchText(hopFetcher, "https://example.test/hop/0?limit=11", "application/x-bibtex", { session });
    expect(eleven).toBe("@article{Hop11}");

    const twenty = await fetchText(hopFetcher, "https://example.test/hop/0?limit=20", "application/x-bibtex", { session });
    expect(twenty).toBe("@article{Hop20}");

    await expect(
      fetchText(hopFetcher, "https://example.test/hop/0?limit=21", "application/x-bibtex", { session })
    ).rejects.toThrow("Too many redirects");
  });

  it("preserves session-wide circuit breakers when a late transient error arrives", async () => {
    const session = createSearchSession({
      rateLimit: false,
      retry: { maxRetries: 0, maxDelayMs: 10 }
    });
    let calls = 0;
    let releaseFirst!: () => void;
    let releaseSecond!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const secondGate = new Promise<void>((resolve) => { releaseSecond = resolve; });

    const fetcher: typeof fetch = async (input) => {
      calls += 1;
      const url = String(input);
      if (url.includes("req=1")) {
        await firstGate;
        return new Response(JSON.stringify({ reason: "daily_budget" }), {
          status: 429,
          headers: { "content-type": "application/json" }
        });
      }
      if (url.includes("req=2")) {
        await secondGate;
        return new Response("Busy", {
          status: 503,
          headers: { "Retry-After": "0.05" }
        });
      }
      return jsonResponse({ results: [] });
    };

    const p1 = fetchJson(fetcher, "https://api.openalex.org/works?req=1", { session });
    const p2 = fetchJson(fetcher, "https://api.openalex.org/works?req=2", { session });

    releaseFirst();
    await expect(p1).rejects.toMatchObject({ status: 429, kind: "budget-exhausted" });

    releaseSecond();
    await expect(p2).rejects.toMatchObject({ status: 503, kind: "server-error" });

    // Wait longer than the 50ms 503 cooldown: the permanent daily_budget block must still be active
    await new Promise((resolve) => setTimeout(resolve, 80));

    await expect(fetchJson(fetcher, "https://api.openalex.org/works?req=3", { session }))
      .rejects
      .toMatchObject({ status: 429, kind: "budget-exhausted" });
    expect(calls).toBe(2);
  });

  it("prevents a cancelled slow BibTeX fetch from overwriting a newer cached entry", async () => {
    const session = createSearchSession({ rateLimit: false });
    let calls = 0;
    let releaseStale!: () => void;
    const staleGate = new Promise<void>((resolve) => { releaseStale = resolve; });

    const fetcher: typeof fetch = async () => {
      calls += 1;
      if (calls === 1) {
        // Deliberately ignore abort signal to simulate non-cooperative in-flight resolution
        await staleGate;
        return new Response("@article{OldEntry,\n  title = {Old}\n}", {
          status: 200,
          headers: { "content-type": "application/x-bibtex" }
        });
      }
      return new Response("@article{NewEntry,\n  title = {New}\n}", {
        status: 200,
        headers: { "content-type": "application/x-bibtex" }
      });
    };

    const c1 = new AbortController();
    const p1 = fetchDoiBibtex("10.1000/stale-cache", fetcher, { session, signal: c1.signal });
    c1.abort();
    await expect(p1).rejects.toMatchObject({ name: "AbortError" });

    const second = await fetchDoiBibtex("10.1000/stale-cache", fetcher, { session });
    expect(second).toContain("@article{NewEntry");

    releaseStale();
    await new Promise((resolve) => setTimeout(resolve, 10));

    const third = await fetchDoiBibtex("10.1000/stale-cache", fetcher, { session });
    expect(third).toContain("@article{NewEntry");
    expect(calls).toBe(2);
  });

  it.each([true, false])("returns zero results and skips BibTeX requests when bibtexLimit is 0 (parallel=%s)", async (parallel) => {
    let calls = 0;
    const response = await searchBibtex(metadata, {
      parallel,
      bibtexLimit: 0,
      preferences: { sourcePriority: ["doi"], limit: 5 },
      fetcher: async () => {
        calls += 1;
        return new Response("@article{ShouldNotFetch,\n  title = {Nope}\n}", { status: 200 });
      }
    });

    expect(response.results).toEqual([]);
    expect(response.sourceErrors).toEqual([]);
    expect(calls).toBe(0);
  });
});

async function fakeFetch(input: RequestInfo | URL): Promise<Response> {
  const url = String(input);

  if (url.startsWith("https://dblp.org/search/publ/api")) {
    return jsonResponse({
      result: {
        hits: {
          hit: [{
            info: {
              title: metadata.title,
              authors: { author: [{ text: "Yizhong Wang" }, { text: "Yeganeh Kordi" }] },
              venue: "ACL",
              year: "2023",
              key: "conf/acl/WangKMLSKH23",
              doi: metadata.doi
            }
          }]
        }
      }
    });
  }

  if (url === "https://dblp.org/rec/conf/acl/WangKMLSKH23.bib") {
    return new Response("@inproceedings{WangKMLSKH23}", {
      status: 200,
      headers: { "content-type": "application/x-bibtex" }
    });
  }

  if (url.startsWith("https://api.crossref.org/works")) {
    return jsonResponse({
      message: {
        items: [{
          title: [metadata.title],
          DOI: metadata.doi,
          issued: { "date-parts": [[2023]] },
          "container-title": ["ACL"],
          author: [{ given: "Yizhong", family: "Wang" }]
        }]
      }
    });
  }

  if (url.startsWith("https://doi.org/")) {
    return new Response("@inproceedings{CrossrefBib}", {
      status: 200,
      headers: { "content-type": "application/x-bibtex" }
    });
  }

  if (url.startsWith("https://api.semanticscholar.org/")) {
    return new Response("rate limited", { status: 429 });
  }

  throw new Error(`Unexpected URL ${url}`);
}

async function slowTimeoutFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const signal = init?.signal;
  return await new Promise<Response>((resolve, reject) => {
    const timer = setTimeout(() => {
      resolve(jsonResponse({
        result: {
          hits: {
            hit: []
          }
        }
      }));
    }, 250);

    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason ?? new Error("aborted"));
    }, { once: true });
  });
}

async function customSourceFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  void init;
  const url = String(input);

  if (url === "https://example.test/search?query=Custom%20Source%20Paper&limit=1") {
    return jsonResponse({
      items: [{
        id: "acm-123",
        title: "Custom Source Paper",
        authors: ["A. Author", "B. Author"],
        year: 2024,
        doi: "10.1145/example",
        venue: "ACM Test",
        url: "https://example.test/paper/acm-123"
      }]
    });
  }

  if (url === "https://example.test/bibtex/acm-123") {
    return new Response("@article{CustomSourcePaper2024Custom}", {
      status: 200,
      headers: { "content-type": "application/x-bibtex" }
    });
  }

  throw new Error(`Unexpected URL ${url}`);
}

let parallelFetches = 0;
let maxParallelFetches = 0;

async function parallelFetchProbe(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  if (url.startsWith("https://dblp.org/search/publ/api")) {
    return await delayedResponse({
      result: {
        hits: {
          hit: {
            info: {
              title: metadata.title,
              authors: { author: [{ text: "Yizhong Wang" }, { text: "Yeganeh Kordi" }] },
              venue: "ACL",
              year: "2023",
              key: "conf/acl/WangKMLSKH23",
              doi: metadata.doi
            }
          }
        }
      }
    }, init);
  }

  if (url.startsWith("https://api.crossref.org/works")) {
    return await delayedResponse({
      message: {
        items: [{
          title: [metadata.title],
          DOI: metadata.doi,
          issued: { "date-parts": [[2023]] },
          "container-title": ["ACL"],
          author: [{ given: "Yizhong", family: "Wang" }]
        }]
      }
    }, init);
  }

  if (url === "https://dblp.org/rec/conf/acl/WangKMLSKH23.bib") {
    return new Response("@inproceedings{WangKMLSKH23}", {
      status: 200,
      headers: { "content-type": "application/x-bibtex" }
    });
  }

  if (url.startsWith("https://doi.org/")) {
    return new Response("@inproceedings{CrossrefBib}", {
      status: 200,
      headers: { "content-type": "application/x-bibtex" }
    });
  }

  throw new Error(`Unexpected URL ${url}`);
}

async function delayedResponse(value: unknown, init?: RequestInit): Promise<Response> {
  const signal = init?.signal;
  parallelFetches += 1;
  maxParallelFetches = Math.max(maxParallelFetches, parallelFetches);

  try {
    return await new Promise<Response>((resolve, reject) => {
      const timer = setTimeout(() => {
        resolve(jsonResponse(value));
      }, 50);

      signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(signal.reason ?? new Error("aborted"));
      }, { once: true });
    });
  } finally {
    parallelFetches -= 1;
  }
}

function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "content-type": "application/json" }
  });
}
