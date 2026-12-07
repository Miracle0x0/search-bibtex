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

  it("keeps the presentation link when the cover also gives its PDF, and rejects conflicting paper links", () => {
    const lines = ["This paper is included in the Proceedings of OSDI.", url, "https://www.usenix.org/system/files/osdi26-holmes.pdf"];
    const snapshot = { lines, text: lines.join("\n"), info: {}, filePath: "paper.pdf", pageCount: 1 };
    expect(buildMetadataCandidate(snapshot).url).toBe(url);
    expect(buildMetadataCandidate({ ...snapshot, text: snapshot.text + "\n" + url + "-other" }).url).toBeUndefined();
  });

  it("locates an archive edition when a one-result DBLP search returns the journal version", async () => {
    const legacy = "http://www.usenix.org/events/osdi04/tech/dean.html";
    const migrated = "https://www.usenix.org/conference/osdi-04/mapreduce-simplified-data-processing-large-clusters";
    const paperTitle = "MapReduce: Simplified Data Processing on Large Clusters";
    const fetcher = vi.fn<typeof fetch>(async input => {
      const u = new URL(String(input));
      if (u.hostname === "dblp.org") return Response.json({
        result: { hits: { hit: { info: { title: paperTitle, ee: "https://doi.org/10.1/journal" } } } }
      });
      if (u.hostname === "sparql.dblp.org") {
        const q = u.searchParams.get("query")!;
        expect(q.slice(q.indexOf("SELECT DISTINCT ?pub"), q.indexOf("LIMIT 1"))).toContain("dblp:documentPage");
        return Response.json({ results: { bindings: [{ title: { value: paperTitle + "." }, page: { value: legacy } }] } });
      }
      expect(u.href).toBe(migrated);
      return new Response(`<div class="bibtex-text-entry">@inproceedings{269490,title={{MapReduce}: Simplified Data Processing on Large Clusters},year={2004}}</div>`);
    });
    const result = await searchBibtex(buildTitleMetadataCandidate(paperTitle), {
      fetcher, rateLimit: false, preferences: { sourcePriority: ["usenix"], limit: 1 }
    });
    expect(result.sourceErrors).toEqual([]);
    expect(result.results).toMatchObject([{ url: migrated, sourceId: "269490" }]);
  });

  it.each([true, false])("checks a DBLP archive PDF against the migrated publisher page, linked=%s", async linked => {
    const archive = "https://www.usenix.org/legacy/events/osdi04/tech/full_papers/one/one.pdf";
    const listed = '<meta name="citation_pdf_url" content="http://static.usenix.org/publications/library/proceedings/osdi04/tech/full_papers/one/one.pdf">';
    const fetcher: typeof fetch = async input => String(input).startsWith("https://dblp.org/")
      ? Response.json({ result: { hits: { hit: { info: { title, ee: archive } } } } })
      : new Response((linked ? listed : "") + html.replace("2026", "2004"));
    const result = await searchBibtex(metadata, { ...options, fetcher });
    if (linked) {
      expect(result.sourceErrors).toEqual([]);
      expect(result.results).toMatchObject([{ source: "usenix", title, year: 2004 }]);
    } else {
      expect(result.results).toEqual([]);
      expect(result.sourceErrors[0].message).toContain("does not list the requested paper PDF");
    }
  });

  it("rejects a migrated alias when the official edition year disagrees", async () => {
    const result = await searchBibtex({ ...metadata, venue: "OSDI", year: 2004 }, {
      ...options, fetcher: async () => new Response(html)
    });
    expect(result.results).toEqual([]);
    expect(result.sourceErrors[0].message).toContain("BibTeX year");
  });

  it("resolves an archive PDF only through an abstract linking the same file", async () => {
    const pdf = "https://static.usenix.org/events/osdi04/tech/full_papers/dean/dean.pdf";
    const fetcher = vi.fn<typeof fetch>(async input => {
      expect(String(input)).toBe("https://www.usenix.org/legacy/events/osdi04/tech/dean.html");
      return new Response('<h2>Another study</h2><a href="full_papers/other/other.pdf">PDF</a>');
    });
    const result = await searchBibtex(buildTitleMetadataCandidate(pdf), { ...options, fetcher });
    expect(result.results).toEqual([]);
    expect(result.sourceErrors[0].message).toContain("does not link");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["https://www.usenix.org/system/files/nsdi24-yassini.pdf", "citation"],
    ["https://www.usenix.org/system/files/nsdi24spring_prepub_yassini.pdf", "linked"],
    ["https://www.usenix.org/system/files/nsdi24fall_prepub_yassini.pdf", "absent"]
  ])("checks the publisher's evidence for PDF %s, including on a cache hit", async (pdf, evidence) => {
    const session = createSearchSession({ rateLimit: false });
    const page = "https://www.usenix.org/conference/nsdi24/presentation/yassini";
    const fetcher = vi.fn<typeof fetch>(async input => {
      expect(String(input)).toBe(page);
      return new Response('<meta name="citation_pdf_url" content="/system/files/nsdi24-yassini.pdf">'
        + '<div class="field-name-field-presentation-pdf"><a href="/system/files/nsdi24spring_prepub_yassini.pdf">Prepublication</a></div>' + html);
    });
    await searchBibtex(buildTitleMetadataCandidate(page), { ...options, session, fetcher });
    const result = await searchBibtex(buildTitleMetadataCandidate(pdf), { ...options, session, fetcher });
    if (evidence === "absent") {
      expect(result.results).toEqual([]);
      expect(result.sourceErrors[0].message).toContain("does not list");
    } else {
      expect(result.sourceErrors).toEqual([]);
      expect(result.results).toMatchObject([{ url: page, matchedQuery: "url", bibtex: raw }]);
    }
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["OSDI", 2012, "osdi12/technical-sessions"],
    ["SOUPS", 2024, "soups2024/technical-sessions"],
    ["HotStorage", 2019, "hotstorage19/workshop-program"],
    ["https://www.usenix.org/conference/example20/workshop-program", undefined, "example20/workshop-program"]
  ])("matches titles in program %s across schedule layouts", async (venue, year, program) => {
    const paperTitle = "Spanner: Google’s Globally-Distributed Database";
    const event = program.split("/")[0];
    const page = `https://www.usenix.org/conference/${event}/technical-sessions/presentation/corbett`;
    const bib = String.raw`@inproceedings{180268,title={Spanner: {Google{\textquoteright}s} {Globally-Distributed} Database},url={http://web/old}}`;
    const fetcher: typeof fetch = async input => {
      if (String(input) === page) return new Response(`<div class="bibtex-text-entry">${bib}</div>`);
      expect(String(input)).toBe(`https://www.usenix.org/conference/${program}`);
      return new Response(`<div class="node node-paper">
        <a href="/conference/${event}/attend">Attend</a>
        <a href="/conference/another25/presentation/other">${paperTitle}</a>
        <h2><a href="${page}">${paperTitle}</a></h2>
        <a href="${page}">${paperTitle}</a>
      </div>`);
    };
    const result = await searchBibtex({ ...buildTitleMetadataCandidate(paperTitle), venue, year }, { ...options, fetcher });
    expect(result.sourceErrors).toEqual([]);
    expect(result.results).toMatchObject([{ url: page, title: paperTitle, bibtex: bib }]);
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
