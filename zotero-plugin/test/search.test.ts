import { describe, expect, it, vi } from "vitest";
import { candidateLinks, formatBibtexText, itemMetadata, searchItem } from "../src/search.js";
import {
  defaultCredentialsSettings,
  defaultSettings,
  readSettings,
  resetSettings,
  saveSettings
} from "../src/settings.js";

function item(fields: Record<string, string>) {
  return {
    key: "PAPER123",
    getBestAttachment: async () => false as const,
    getField: (field: string) => fields[field] ?? "",
    getCreatorsJSON: () => [
      { creatorType: "author", firstName: "Ada", lastName: "Lovelace" },
      { creatorType: "editor", name: "Editor" },
      { creatorType: "author", name: "Research Group" }
    ]
  };
}

describe("Zotero library search", () => {
  it("shows each DOI or arXiv destination once while keeping unrelated web pages", () => {
    expect(candidateLinks({ doi: "10.1234/Paper", url: "http://dx.doi.org/10.1234%2FP%61PER?locatt=landing" }))
      .toEqual([{ label: "DOI", url: "https://doi.org/10.1234/paper" }]);
    expect(candidateLinks({ arxivId: "2401.12345v2", url: "http://www.arxiv.org/pdf/2401.12345v1.pdf" }))
      .toEqual([{ label: "arXiv", url: "https://arxiv.org/abs/2401.12345v2" }]);
    expect(candidateLinks({ doi: "10.1234/paper", url: "https://example.test/10.1234/paper" }))
      .toEqual([{ label: "DOI", url: "https://doi.org/10.1234/paper" }, { url: "https://example.test/10.1234/paper" }]);
    expect(candidateLinks({ url: "file:///local.pdf" })).toEqual([]);
  });

  it("validates empty or malformed DOI values and canonicalizes resolver URLs", () => {
    for (const doi of [" ", "doi:", "10.1234/", "10.1234/has space", "10.1234/\uD800", "10.1234/a\\b"]) {
      expect(candidateLinks({ doi, url: "https://example.test/paper" })).toEqual([{ url: "https://example.test/paper" }]);
    }
    expect(candidateLinks({
      doi: "10.1002/(SICI)example",
      url: "http://dx.doi.org/10.1002/%28SICI%29example/"
    })).toEqual([{ label: "DOI", url: "https://doi.org/10.1002/(sici)example" }]);
    expect(candidateLinks({ doi: "10.1234/Paper", url: "invalid URL" }))
      .toEqual([{ label: "DOI", url: "https://doi.org/10.1234/paper" }]);
  });

  it("validates and normalizes arXiv identifiers without dropping independent links", () => {
    for (const arxivId of [" ", "2401.12345v0", "2413.12345", "2401.12345/other", "2401.12345\uD800"]) {
      expect(candidateLinks({ arxivId, url: "https://example.test/paper" }))
        .toEqual([{ url: "https://example.test/paper" }]);
    }
    expect(candidateLinks({ arxivId: " arXiv: 2401.12345V2 ", url: "https://arxiv.org/pdf/2401.12345v1.pdf" }))
      .toEqual([{ label: "arXiv", url: "https://arxiv.org/abs/2401.12345v2" }]);
    expect(candidateLinks({ arxivId: "math.GT/0309136v2", url: "https://arxiv.org/abs/math.GT%2F0309136v1" }))
      .toEqual([{ label: "arXiv", url: "https://arxiv.org/abs/math.GT/0309136v2" }]);
  });

  it("reads structured identifiers, authors and dates from the selected item", () => {
    expect(itemMetadata(item({
      title: " A  paper ", year: "2024", DOI: "https://doi.org/10.1234/PAPER",
      repository: "arXiv", archiveID: "2401.12345v2"
    }))).toMatchObject({
      title: "A paper", year: 2024, doi: "10.1234/paper", arxivId: "2401.12345v2",
      authors: ["Ada Lovelace", "Research Group"]
    });
    expect(itemMetadata(item({ url: "https://example.org/2401.12345" })).arxivId).toBeUndefined();
    expect(itemMetadata(item({ url: "https://arxiv.org/pdf/2401.12345" })).arxivId).toBe("2401.12345");
  });

  it("reads the arXiv URL when Extra has no usable arXiv ID on its labeled line", () => {
    for (const extra of ["arXiv: pending", "arXiv:\nLocal ID: 2202.00100"]) {
      expect(itemMetadata(item({ extra, url: "https://arxiv.org/abs/2401.12345" })).arxivId)
        .toBe("2401.12345");
    }
  });

  it("uses the attachment's presentation URL without reading the PDF file", async () => {
    const url = "https://www.usenix.org/conference/osdi26/presentation/holmes";
    const parent = { ...item({}), getBestAttachment: async () => ({
      id: 42, isPDFAttachment: () => true, getField: () => url
    }) };
    const readPdfFirstPage = vi.fn<() => Promise<string>>();
    const fetcher = vi.fn<typeof fetch>(async () => new Response('<div class="bibtex-text-entry">@inproceedings{318595,title={A paper}}</div>'));
    const response = await searchItem(parent, new AbortController().signal, {
      settings: { ...defaultSettings, sourcePriority: ["usenix"] }, fetcher, readPdfFirstPage
    });
    expect(response.sourceErrors).toEqual([]);
    expect(response.results[0]).toMatchObject({ source: "usenix", url, sourceId: "318595" });
    expect(String(fetcher.mock.calls[0][0])).toBe(url);
    expect(readPdfFirstPage).not.toHaveBeenCalled();
  });

  it("uses the parent’s verified PDF URL even when the preferred attachment identifies another paper", async () => {
    const file = "https://www.usenix.org/system/files/osdi26-holmes.pdf";
    const landing = "https://www.usenix.org/conference/osdi26/presentation/holmes";
    const parent = { ...item({ title: "A paper", url: file }), getBestAttachment: vi.fn(async () => ({
      id: 42, isPDFAttachment: () => true, getField: () => "https://www.usenix.org/conference/osdi26/presentation/other"
    })) };
    const fetcher = vi.fn<typeof fetch>(async input => {
      expect(String(input)).toBe(landing);
      return new Response(`<meta name="citation_pdf_url" content="${file}"><div class="bibtex-text-entry">@inproceedings{318595,title={A paper}}</div>`);
    });
    const response = await searchItem(parent, new AbortController().signal, {
      settings: { ...defaultSettings, sourcePriority: ["usenix"] }, fetcher, readPdfFirstPage: vi.fn()
    });
    expect(response.sourceErrors).toEqual([]);
    expect(response.results).toMatchObject([{ url: landing, matchedQuery: "url" }]);
    expect(parent.getBestAttachment).not.toHaveBeenCalled();
  });

  it("uses the selected PDF's official page even when the parent identifies another paper", async () => {
    const url = "https://www.usenix.org/conference/osdi26/presentation/holmes";
    const parent = {
      ...item({ title: "Another paper", url: "https://www.usenix.org/conference/osdi26/presentation/other" }),
      getBestAttachment: vi.fn(async () => false as const)
    };
    const selectedPdf = { id: 42, isPDFAttachment: () => true, getField: () => "" };
    const readPdfFirstPage = vi.fn(async () => `This paper is included in the Proceedings of OSDI.\n${url}`);
    const fetcher = vi.fn<typeof fetch>(async input => {
      expect(String(input)).toBe(url);
      return new Response('<div class="bibtex-text-entry">@inproceedings{318595,title={A paper}}</div>');
    });
    const response = await searchItem(parent, new AbortController().signal, { selectedPdf, readPdfFirstPage, fetcher });
    expect(response.sourceErrors).toEqual([]);
    expect(response.results).toMatchObject([{ source: "usenix", url, sourceId: "318595", matchedQuery: "url" }]);
    expect(readPdfFirstPage).toHaveBeenCalledWith(selectedPdf.id);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(parent.getBestAttachment).not.toHaveBeenCalled();
  });

  it("verifies a selected attachment's official PDF URL without reading a missing local copy", async () => {
    const file = "https://www.usenix.org/system/files/osdi26-holmes.pdf";
    const url = "https://www.usenix.org/conference/osdi26/presentation/holmes";
    const selectedPdf = { id: 42, isPDFAttachment: () => true, getField: () => file };
    const readPdfFirstPage = vi.fn(async () => { throw new Error("PDF is not stored locally"); });
    const fetcher = vi.fn<typeof fetch>(async input => {
      expect(String(input)).toBe(url);
      return new Response(`<meta name="citation_pdf_url" content="${file}">
        <div class="bibtex-text-entry">@inproceedings{318595,title={A paper}}</div>`);
    });
    const response = await searchItem(item({ title: "Another paper", DOI: "10.1234/other" }), new AbortController().signal, {
      selectedPdf, readPdfFirstPage, fetcher
    });
    expect(response.sourceErrors).toEqual([]);
    expect(response.results).toMatchObject([{ source: "usenix", url, sourceId: "318595", matchedQuery: "url" }]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(readPdfFirstPage).not.toHaveBeenCalled();
  });

  it("keeps the printed title needed to resolve a selected archive PDF", async () => {
    const archive = "https://www.usenix.org/legacy/events/osdi04/papers/dean.pdf";
    const url = "https://www.usenix.org/conference/osdi-04/mapreduce-simplified-data-processing-large-clusters";
    const title = "MapReduce: Simplified Data Processing on Large Clusters";
    const selectedPdf = {
      id: 42, attachmentFilename: "dean.pdf", isPDFAttachment: () => true,
      getField: (field: string) => field === "url" ? archive : ""
    };
    const fetcher = vi.fn<typeof fetch>(async input => {
      expect(String(input)).toBe(url);
      return new Response(`<meta name="citation_pdf_url" content="${archive}">
        <div class="bibtex-text-entry">@inproceedings{269490,title={${title}},year={2004}}</div>`);
    });
    const response = await searchItem(undefined, new AbortController().signal, {
      selectedPdf, fetcher,
      settings: { ...defaultSettings, sourcePriority: ["usenix"] },
      readPdfFirstPage: async () => `${title}\nJeffrey Dean and Sanjay Ghemawat\njeff@example.org\nAbstract`
    });
    expect(response.sourceErrors).toEqual([]);
    expect(response.results).toMatchObject([{ source: "usenix", url, sourceId: "269490" }]);
  });

  it("leaves attachments alone when USENIX is disabled or the parent already identifies its paper", async () => {
    const getBestAttachment = vi.fn(async () => false as const);
    const url = "https://www.usenix.org/conference/osdi26/presentation/holmes";
    const readPdfFirstPage = vi.fn<() => Promise<string>>();
    for (const hasUrl of [true, false]) {
      await searchItem({ ...item({ title: "A paper", url: hasUrl ? url : "" }), getBestAttachment }, new AbortController().signal, {
        settings: { ...defaultSettings, sourcePriority: [hasUrl ? "usenix" : "crossref"] },
        fetcher: async () => hasUrl ? new Response('<div class="bibtex-text-entry">@misc{k,title={A paper}}</div>') : Response.json({ message: { items: [] } }),
        readPdfFirstPage
      });
    }
    expect(getBestAttachment).not.toHaveBeenCalled();
    expect(readPdfFirstPage).not.toHaveBeenCalled();
  });

  it.each([
    ["dean", "dean.pdf"],
    ["dean.pdf", "dean.pdf"],
    ["Dean 等 - 2004 - MAPREDUCE", "Dean 等  - 2004 - MapReduce.pdf"],
    ["PDF", "dean.pdf"],
    ["", "dean.pdf"],
    ["A carefully curated title", "A carefully curated title.pdf"]
  ])("uses the printed title for filename metadata %j only", async (title, attachmentFilename) => {
    const printed = "MapReduce: Simplified Data Processing on Large Clusters";
    const parent = { ...item({ title }), getBestAttachment: async () => ({
      id: 42, attachmentFilename, isPDFAttachment: () => true, getField: () => ""
    }) };
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ result: { hits: {} } }));
    const response = await searchItem(parent, new AbortController().signal, {
      settings: { ...defaultSettings, sourcePriority: ["usenix"] }, fetcher,
      readPdfFirstPage: async () => [printed, "Jeffrey Dean and Sanjay Ghemawat", "jeff@example.org", "Abstract"].join("\n")
    });
    expect(response.sourceErrors).toEqual([]);
    expect(new URL(String(fetcher.mock.calls[0][0])).searchParams.get("q")).toBe(title.startsWith("A carefully") ? title : printed);
  });

  it("reports attachment read failures alongside usable title search results", async () => {
    const parent = { ...item({ title: "A paper" }), getBestAttachment: async () => ({
      id: 42, isPDFAttachment: () => true, getField: () => ""
    }) };
    const response = await searchItem(parent, new AbortController().signal, {
      settings: { ...defaultSettings, sourcePriority: ["usenix", "crossref"] },
      fetcher: async input => new URL(String(input)).hostname === "dblp.org"
        ? Response.json({ result: { hits: {} } })
        : Response.json({ message: { items: [{ title: ["A paper"] }] } }),
      readPdfFirstPage: async () => { throw new Error("PDF is encrypted"); }
    });
    expect(response.sourceErrors).toMatchObject([{ source: "usenix", message: expect.stringContaining("PDF is encrypted") }]);
    expect(response.results).toMatchObject([{ source: "crossref", title: "A paper" }]);
  });

  it("runs the shared search and ranking and retains errors alongside usable BibTeX", async () => {
    const fetcher: typeof fetch = async url => {
      switch (new URL(String(url)).hostname) {
        case "export.arxiv.org": return new Response("", { status: 429, headers: { "Retry-After": "60" } });
        case "api.crossref.org": return Response.json({ message: { items: [
          { title: ["Another work"] },
          { title: ["A paper"], author: [{ given: "Ada", family: "Lovelace" }], issued: { "date-parts": [[2024]] } }
        ] } });
        case "dblp.org": return Response.json({ result: { hits: {} } });
        case "api.openalex.org": return Response.json({ results: [] });
        case "api.semanticscholar.org": return Response.json({ data: [] });
        default: throw new Error(`Unexpected test request: ${url}`);
      }
    };
    const { results, sourceErrors } = await searchItem(item({ title: "A paper", year: "2024" }), new AbortController().signal, { fetcher });
    expect(results.map(result => result.title)).toEqual(["A paper", "Another work"]);
    expect(formatBibtexText(results[0].bibtex)).toContain("author = {Ada Lovelace}");
    expect(sourceErrors).toEqual([expect.objectContaining({ source: "arxiv", status: 429 })]);
  });

  it("forwards configured API credentials to OpenAlex, Semantic Scholar, and Crossref", async () => {
    const requests = new Map<string, { url: URL; headers: Headers }>();
    const fetcher: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      requests.set(url.hostname, { url, headers: new Headers(init?.headers) });
      switch (url.hostname) {
        case "api.crossref.org": return Response.json({ message: { items: [] } });
        case "api.openalex.org": return Response.json({ results: [] });
        case "api.semanticscholar.org": return Response.json({ data: [] });
        default: throw new Error(`Unexpected URL ${url}`);
      }
    };

    await searchItem(item({ title: "A paper", year: "2024" }), new AbortController().signal, {
      settings: {
        ...defaultSettings,
        sourcePriority: ["crossref", "openalex", "semantic-scholar"],
        credentials: {
          openalexApiKey: " oa-key ",
          semanticScholarApiKey: " s2-key ",
          crossrefMailto: " user@example.org ",
          crossrefPlusApiToken: " plus-token "
        }
      },
      fetcher
    });

    expect(requests.get("api.crossref.org")?.url.searchParams.get("mailto")).toBe("user@example.org");
    expect(requests.get("api.crossref.org")?.headers.get("crossref-plus-api-token")).toBe("Bearer plus-token");
    expect(requests.get("api.openalex.org")?.headers.get("authorization")).toBe("Bearer oa-key");
    expect(requests.get("api.semanticscholar.org")?.headers.get("x-api-key")).toBe("s2-key");
  });

  it("cancels active requests when the search window closes", async () => {
    const controller = new AbortController();
    const signals: AbortSignal[] = [];
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      const signal = init!.signal!;
      signals.push(signal);
      return new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    });
    const pending = searchItem(item({ title: "A paper" }), controller.signal, { fetcher });
    expect(signals.length).toBeGreaterThan(0);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(signals.every(signal => signal.aborted)).toBe(true);
  });

  it("aborts immediately during 429 backoff sleep when the window closes", async () => {
    const controller = new AbortController();
    let calls = 0;
    const fetcher: typeof fetch = async () => {
      calls += 1;
      return new Response("slow down", { status: 429, headers: { "Retry-After": "2" } });
    };

    const start = Date.now();
    const pending = searchItem(item({ title: "A paper" }), controller.signal, {
      settings: { ...defaultSettings, sourcePriority: ["crossref"], timeoutSeconds: 10 },
      fetcher
    });

    setTimeout(() => controller.abort(), 20);
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(Date.now() - start).toBeLessThan(300);
    expect(calls).toBe(1);
  });

  it.each([true, false])("applies the configured timeout with parallel=%s", async parallel => {
    vi.useFakeTimers();
    try {
      const fetcher = vi.fn<typeof fetch>((_url, init) => new Promise((_resolve, reject) => {
        const signal = init!.signal!;
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      }));
      const settings = { ...defaultSettings, sourcePriority: ["crossref", "dblp"], timeoutSeconds: 1, parallel };
      const pending = searchItem(item({ title: "A paper" }), new AbortController().signal, { settings, fetcher });
      expect(fetcher).toHaveBeenCalledTimes(parallel ? 2 : 1);
      await vi.advanceTimersByTimeAsync(2000);
      const { results, sourceErrors } = await pending;
      expect(results).toEqual([]);
      expect(sourceErrors[0].message).toContain("timed out after 1s");
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads legacy settings without update field, saves update preferences, and restores defaults", () => {
    const store = new Map<string, string>();
    const prefs = {
      get(name: string) {
        return store.get(name);
      },
      set(name: string, value: string) {
        store.set(name, value);
      },
      clear(name: string) {
        store.delete(name);
      }
    };

    expect(readSettings(prefs)).toEqual(defaultSettings);

    store.set("extensions.zotero.search-bibtex.searchSettings", JSON.stringify({
      sourcePriority: ["dblp", "crossref"],
      limit: 5,
      timeoutSeconds: 15,
      parallel: false
    }));
    expect(readSettings(prefs)).toEqual({
      sourcePriority: ["dblp", "crossref"],
      limit: 5,
      timeoutSeconds: 15,
      parallel: false,
      credentials: { ...defaultCredentialsSettings },
      update: {
        mode: "overwrite",
        updateItemType: true,
        updateCitationKey: false
      }
    });

    saveSettings(prefs, {
      sourcePriority: ["crossref"],
      limit: 3,
      timeoutSeconds: 10,
      parallel: true,
      credentials: {
        openalexApiKey: "oa-123",
        semanticScholarApiKey: "s2-456",
        crossrefMailto: "user@example.org",
        crossrefPlusApiToken: "plus-789"
      },
      update: {
        mode: "fill-empty",
        updateItemType: false,
        updateCitationKey: true
      }
    });
    expect(readSettings(prefs)).toEqual({
      sourcePriority: ["crossref"],
      limit: 3,
      timeoutSeconds: 10,
      parallel: true,
      credentials: {
        openalexApiKey: "oa-123",
        semanticScholarApiKey: "s2-456",
        crossrefMailto: "user@example.org",
        crossrefPlusApiToken: "plus-789"
      },
      update: {
        mode: "fill-empty",
        updateItemType: false,
        updateCitationKey: true
      }
    });

    resetSettings(prefs);
    expect(readSettings(prefs)).toEqual(defaultSettings);

    // Partial update & credentials objects fill missing sub-fields with defaults
    store.set("extensions.zotero.search-bibtex.searchSettings", JSON.stringify({
      credentials: { openalexApiKey: "  oa-trimmed  " },
      update: { mode: "fill-empty" }
    }));
    expect(readSettings(prefs)).toEqual({
      ...defaultSettings,
      credentials: {
        ...defaultCredentialsSettings,
        openalexApiKey: "oa-trimmed"
      },
      update: {
        mode: "fill-empty",
        updateItemType: true,
        updateCitationKey: false
      }
    });

    // Invalid present fields must throw explicitly instead of falling back silently
    const invalidPayloads = [
      "{",
      "[]",
      "123",
      JSON.stringify({ sourcePriority: [] }),
      JSON.stringify({ sourcePriority: [123] }),
      JSON.stringify({ limit: 0 }),
      JSON.stringify({ limit: 1.5 }),
      JSON.stringify({ timeoutSeconds: -2 }),
      JSON.stringify({ parallel: "true" }),
      JSON.stringify({ credentials: "bad" }),
      JSON.stringify({ credentials: { openalexApiKey: 123 } }),
      JSON.stringify({ credentials: { crossrefMailto: "not-an-email" } }),
      JSON.stringify({ update: "bad" }),
      JSON.stringify({ update: [] }),
      JSON.stringify({ update: { mode: "replace-all" } }),
      JSON.stringify({ update: { updateItemType: "yes" } }),
      JSON.stringify({ update: { updateCitationKey: 1 } })
    ];
    for (const payload of invalidPayloads) {
      store.set("extensions.zotero.search-bibtex.searchSettings", payload);
      expect(() => readSettings(prefs)).toThrow();
    }
  });
});
