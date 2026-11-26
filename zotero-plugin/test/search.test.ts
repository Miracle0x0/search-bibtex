import { describe, expect, it, vi } from "vitest";
import { formatBibtexText, itemMetadata, searchItem } from "../src/search.js";
import { defaultSettings, readSettings, resetSettings, saveSettings } from "../src/settings.js";

function item(fields: Record<string, string>) {
  return {
    key: "PAPER123",
    getField: (field: string) => fields[field] ?? "",
    getCreatorsJSON: () => [
      { creatorType: "author", firstName: "Ada", lastName: "Lovelace" },
      { creatorType: "editor", name: "Editor" },
      { creatorType: "author", name: "Research Group" }
    ]
  };
}

describe("Zotero library search", () => {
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

  it("runs the shared search and ranking and retains errors alongside usable BibTeX", async () => {
    const fetcher: typeof fetch = async url => {
      switch (new URL(String(url)).hostname) {
        case "export.arxiv.org": return new Response("", { status: 429 });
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
      update: {
        mode: "fill-empty",
        updateItemType: false,
        updateCitationKey: true
      }
    });

    resetSettings(prefs);
    expect(readSettings(prefs)).toEqual(defaultSettings);

    // Partial update object fills missing update sub-fields with defaults
    store.set("extensions.zotero.search-bibtex.searchSettings", JSON.stringify({
      update: { mode: "fill-empty" }
    }));
    expect(readSettings(prefs)).toEqual({
      ...defaultSettings,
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
