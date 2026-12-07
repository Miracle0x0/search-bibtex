import { describe, expect, it, vi } from "vitest";

import { parseBibtexDocument, refineBibtexDocument } from "../src/bibtex-file.js";
import { buildMetadataCandidate, buildTitleMetadataCandidate, usenixPresentationUrl } from "../src/metadata.js";
import { createSearchSession } from "../src/http.js";
import { mergeSearchPreferences, searchBibtex } from "../src/search.js";
import { rankBibliographicCandidates } from "../src/ranking.js";

const title = "Snapshots for Near-Warm Functions & Services";
const url = "https://www.usenix.org/conference/osdi26/presentation/holmes";
const raw = [
  "@inproceedings {318595,",
  "author = {Ben Holmes and Kurt G{\\\"o}del},",
  "title = {Snapshots for {Near-Warm} Functions & Services},",
  "booktitle = {OSDI 26},",
  "pages = {2007--2025},",
  "year = {2026},",
  "month = jul",
  "}"
].join("\n");
const html = `<div class="bibtex-text-entry">${raw.replaceAll("&", "&amp;").replaceAll("\n", "<br />\n")}</div>`;
const options = { preferences: { sourcePriority: ["usenix"] }, rateLimit: false };
const metadata = buildTitleMetadataCandidate(title);

describe("USENIX publisher search", () => {
  it("reads the official entry once for a URL-only search and preserves TeX syntax", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(html));
    const response = await searchBibtex(buildTitleMetadataCandidate(url + "?ref=test"), { fetcher });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(String(fetcher.mock.calls[0][0])).toBe(url);
    expect(response.sourceErrors).toEqual([]);
    expect(response.results).toMatchObject([{ source: "usenix", sourceId: "318595", title, matchedQuery: "url", bibtex: raw }]);
    expect(usenixPresentationUrl(url.replace("www.usenix.org", "www.usenix.org.example.com"))).toBeUndefined();
  });

  it.each([true, false])("shares the DBLP title lookup with the DBLP source, parallel=%s", async parallel => {
    const fetcher = vi.fn<typeof fetch>(async input => {
      if (String(input) === url) return new Response(html);
      if (String(input).startsWith("https://dblp.org/search/publ/api?")) return Response.json({
        result: { hits: { hit: { info: { title, ee: ["https://example.org", url], url: "https://dblp.org/rec/example" } } } }
      });
      throw new Error(`Unexpected URL ${input}`);
    });
    const response = await searchBibtex(metadata, {
      parallel, fetcher, preferences: { sourcePriority: ["usenix", "dblp"], limit: 1 }
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(response.sourceErrors).toEqual([]);
    expect(response.results[0]).toMatchObject({ source: "usenix", bibtex: raw, year: 2026 });
  });

  it("uses the SPARQL document page for a published title with a separate preprint DOI", async () => {
    const fetcher: typeof fetch = async input => {
      const request = new URL(String(input));
      if (request.hostname === "dblp.org") return new Response("<html></html>", { status: 202, headers: { "Content-Type": "text/html" } });
      if (request.hostname === "sparql.dblp.org") {
        const query = request.searchParams.get("query")!;
        expect(query).toContain("dblp:documentPage");
        expect(query).not.toContain("VALUES ?doi");
        return Response.json({ results: { bindings: [{
          pub: { value: "https://dblp.org/rec/conf/osdi/Example" }, title: { value: title + "." }, page: { value: url }
        }] } });
      }
      expect(request.href).toBe(url);
      return new Response(html);
    };
    const response = await searchBibtex({ ...metadata, doi: "10.1234/preprint" }, { ...options, fetcher });
    expect(response.results.map(paper => paper.bibtex)).toEqual([raw]);
    expect(response.sourceErrors).toEqual([]);
  });

  it("discovers an unindexed paper on the specified schedule even without a PDF icon", async () => {
    const fetcher = vi.fn<typeof fetch>(async input => {
      if (String(input) === url) return new Response(html);
      expect(String(input)).toBe("https://www.usenix.org/conference/osdi26/technical-sessions");
      return new Response(`<article class="node-paper"><a href="${url}-other">${title} II</a></article>
        <article class="node-paper"><a href="${new URL(url).pathname}">${title}</a></article>`);
    });
    const session = createSearchSession({ rateLimit: false });
    const scoped = { ...metadata, venue: "OSDI", year: 2026 };
    const response = await searchBibtex(scoped, { ...options, fetcher, session });
    const missing = await searchBibtex({ ...scoped, title: title + " III" }, { ...options, fetcher, session });
    expect(missing.results).toEqual([]);
    expect(missing.sourceErrors).toEqual([]);
    expect(response.sourceErrors).toEqual([]);
    expect(response.results.map(result => result.bibtex)).toEqual([raw]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("keeps a valid homonymous paper when another indexed page has incorrect BibTeX", async () => {
    const other = url + "-other";
    const fetcher: typeof fetch = async input => {
      if (String(input) === url) return new Response(html);
      if (String(input) === other) return new Response(html.replace("Snapshots for", "An unrelated title for"));
      return Response.json({ result: { hits: { hit: [other, url].map(ee => ({ info: { title, ee } })) } } });
    };
    const result = await searchBibtex(metadata, { ...options, fetcher });
    expect(result.results.map(paper => paper.url)).toEqual([url]);
    expect(result.sourceErrors).toMatchObject([{ source: "usenix", kind: "invalid-response", query: other }]);
  });

  it.each([
    [200, '<meta name="citation_title" content="Available but no BibTeX">'],
    [200, '<div class="bibtex-text-entry">@inproceedings{key,title={broken}</div>'],
    [405, "<html><title>Human Verification</title></html>"]
  ] as const)("reports an unusable official page (%i) without generating a citation", async (status, body) => {
    const response = await searchBibtex({ ...metadata, url }, { ...options, fetcher: async () => new Response(body, { status }) });
    expect(response.results).toEqual([]);
    expect(response.sourceErrors).toMatchObject([{ source: "usenix", status }]);
  });

  it.each(["title={Draft title},", ""])("uses a BibTeX URL and preserves the citation key with title field %j", async titleField => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(html));
    const result = await refineBibtexDocument(`@misc{myKey,${titleField}url={${url}}}`, { ...options, fetcher });
    expect(result.text).toContain("@inproceedings{myKey,");
    expect(result.text).toContain("pages = {2007--2025}");
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(String(fetcher.mock.calls[0][0])).toBe(url);
    expect(parseBibtexDocument(result.text)[0].entry).toMatchObject({ citationKey: "myKey", year: 2026 });
  });

  it("reads a cover link and its paper byline while ignoring links in references", () => {
    const lines = ["This paper is included in the Proceedings of the 20th USENIX",
      "Symposium on Operating Systems Design and Implementation.", "July 2026", url, title,
      "Ben Holmes, Baltasar Dinis, Lana Honcharuk", "†", "MIT CSAIL", "Abstract"];
    const snapshot = { lines, text: lines.join("\n").replace("July 2026\n", "July 2026\n\n"), info: {}, filePath: "paper.pdf", pageCount: 2 };
    expect(buildMetadataCandidate(snapshot)).toMatchObject({ url, title, authors: ["Ben Holmes", "Baltasar Dinis", "Lana Honcharuk"] });
    expect(buildMetadataCandidate({ ...snapshot, text: `${title}\n1 Introduction\n${url}` }).url).toBeUndefined();
  });

  it("matches TeX accents against the index title without rewriting the publisher citation", async () => {
    const indexedTitle = "Gödel and François";
    const encodedTitle = String.raw`{G{\"o}del} and Fran{\c{c}}ois`;
    const entry = raw.replace("Snapshots for {Near-Warm} Functions & Services", () => encodedTitle);
    const fetcher: typeof fetch = async input => String(input) === url
      ? new Response(`<div class="bibtex-text-entry">${entry}</div>`)
      : Response.json({ result: { hits: { hit: { info: { title: indexedTitle, ee: url } } } } });
    const response = await searchBibtex(buildTitleMetadataCandidate(indexedTitle), { ...options, fetcher });
    expect(response.sourceErrors).toEqual([]);
    expect(response.results[0]).toMatchObject({ title: indexedTitle, authors: ["Ben Holmes", "Kurt Gödel"], bibtex: entry });
  });

  it("keeps the exact DOI match ahead of a different published edition by the same authors", () => {
    const original = { title, authors: ["Ben Holmes"], doi: "10.1234/2020", year: 2020, source: "crossref" };
    const later = { ...original, doi: "10.1234/2025", year: 2025, source: "usenix" };
    const ranked = rankBibliographicCandidates({ ...metadata, ...original }, [later, original],
      mergeSearchPreferences({ sourcePriority: ["usenix", "crossref"] }));
    expect(ranked.map(record => record.doi)).toEqual([original.doi, later.doi]);
  });

  it("honors source order only among confirmed versions and preserves unrelated positions", () => {
    const paper = { title, authors: ["Ben Holmes"], year: 2026 };
    const arxiv = { ...paper, source: "arxiv", arxivId: "2601.12345" };
    const usenix = { ...paper, source: "usenix" };
    const other = { ...arxiv, title: title + " II", source: "dblp" };
    const query = { ...metadata, ...paper, arxivId: arxiv.arxivId };
    const ranked = (priority: string[]) => rankBibliographicCandidates(query, [arxiv, other, usenix],
      mergeSearchPreferences({ sourcePriority: priority })).map(result => result.source);
    expect(ranked(["usenix", "arxiv", "dblp"])).toEqual(["usenix", "dblp", "arxiv"]);
    expect(ranked(["arxiv", "usenix", "dblp"])).toEqual(["arxiv", "dblp", "usenix"]);
  });
});
