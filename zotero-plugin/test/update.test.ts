import { describe, expect, it } from "vitest";
import type { SearchResult } from "../../src/types.js";
import { defaultUpdateSettings } from "../src/settings.js";
import {
  buildUndoPlan,
  buildUpdatePlan,
  findPlanConflicts,
  normalizeCandidatePatch,
  type HostSchemaAdapter,
  type ItemSnapshot,
  type ParsedTranslatorItem
} from "../src/update.js";

const TYPE_FIELDS: Record<string, string[]> = {
  preprint: ["title", "abstractNote", "genre", "repository", "archiveID", "place", "date", "series", "seriesNumber", "DOI", "citationKey", "url", "extra"],
  conferencePaper: ["title", "abstractNote", "proceedingsTitle", "conferenceName", "publisher", "place", "date", "eventPlace", "volume", "issue", "pages", "series", "DOI", "ISBN", "citationKey", "url", "extra"],
  journalArticle: ["title", "abstractNote", "publicationTitle", "journalAbbreviation", "publisher", "place", "date", "volume", "issue", "pages", "series", "DOI", "ISSN", "citationKey", "url", "extra"],
  book: ["title", "abstractNote", "shortTitle", "series", "seriesNumber", "volume", "edition", "date", "publisher", "place", "numPages", "ISBN", "DOI", "citationKey", "url", "extra"],
  bookSection: ["title", "abstractNote", "bookTitle", "shortTitle", "series", "seriesNumber", "volume", "edition", "date", "publisher", "place", "pages", "ISBN", "DOI", "citationKey", "url", "extra"],
  case: ["caseName", "abstractNote", "court", "dateDecided", "docketNumber", "reporter", "reporterVolume", "firstPage", "DOI", "citationKey", "url", "extra"],
  document: ["title", "abstractNote", "date", "publisher", "place", "DOI", "citationKey", "url", "extra"]
};

const BASE_MAPPINGS: Record<string, Record<string, string>> = {
  preprint: { title: "title", date: "date", publisher: "repository", type: "genre", number: "archiveID" },
  conferencePaper: { title: "title", date: "date", publicationTitle: "proceedingsTitle" },
  journalArticle: { title: "title", date: "date", publicationTitle: "publicationTitle" },
  book: { title: "title", date: "date" },
  bookSection: { title: "title", date: "date", publicationTitle: "bookTitle" },
  case: { title: "caseName", date: "dateDecided", authority: "court", number: "docketNumber", volume: "reporterVolume", pages: "firstPage" },
  document: { title: "title", date: "date" }
};

const CREATOR_ROLES: Record<string, string[]> = {
  preprint: ["author", "contributor"],
  conferencePaper: ["author", "editor", "translator", "contributor"],
  journalArticle: ["author", "editor", "translator", "contributor"],
  book: ["author", "editor", "translator", "contributor"],
  bookSection: ["author", "bookAuthor", "editor", "translator", "contributor"],
  case: ["author", "counsel", "contributor"],
  document: ["author", "editor", "translator", "contributor"]
};

function createMockSchema(): HostSchemaAdapter {
  const baseOfField = (itemType: string, field: string): string | undefined => {
    const map = BASE_MAPPINGS[itemType];
    if (!map) return undefined;
    for (const [base, specific] of Object.entries(map)) {
      if (specific === field) return base;
    }
    return field;
  };
  const resolveField = (itemType: string, fieldOrBase: string, sourceItemType?: string): string | undefined => {
    const allowed = TYPE_FIELDS[itemType];
    if (!allowed) return undefined;
    if (allowed.includes(fieldOrBase)) return fieldOrBase;
    const base = sourceItemType ? baseOfField(sourceItemType, fieldOrBase) : fieldOrBase;
    const mapped =
      (base ? BASE_MAPPINGS[itemType]?.[base] : undefined) ??
      BASE_MAPPINGS[itemType]?.[fieldOrBase] ??
      fieldOrBase;
    return allowed.includes(mapped) ? mapped : undefined;
  };
  return {
    isValidItemType: itemType => itemType in TYPE_FIELDS,
    resolveField,
    isValidFieldForType: (itemType, field) => Boolean(TYPE_FIELDS[itemType]?.includes(field)),
    isValidCreatorTypeForType: (itemType, role) => Boolean(CREATOR_ROLES[itemType]?.includes(role)),
    getItemTypeLabel: itemType => itemType,
    getFieldLabel: field => field,
    getCreatorTypeLabel: role => role,
    projectItem(base, targetItemType, fieldWrites, creators) {
      let currentType = base.itemType;
      let fields: Record<string, string> = { ...base.fields };
      let nextCreators = base.creators.map(c => ({ ...c }));

      if (targetItemType !== currentType) {
        const nextFields: Record<string, string> = {};
        if (currentType === "book" && targetItemType === "bookSection") {
          if (fields.title && !fields.bookTitle) {
            nextFields.bookTitle = fields.title;
            delete fields.title;
            delete fields.shortTitle;
          }
        } else if (currentType === "bookSection" && targetItemType === "book") {
          if (fields.bookTitle && !fields.title) {
            nextFields.title = fields.bookTitle;
            delete fields.bookTitle;
            delete fields.shortTitle;
          }
        }
        for (const [k, v] of Object.entries(fields)) {
          if (!v) continue;
          if (TYPE_FIELDS[targetItemType]?.includes(k)) {
            if (!(k in nextFields)) nextFields[k] = v;
            continue;
          }
          const baseName = baseOfField(currentType, k);
          const mapped = baseName ? resolveField(targetItemType, baseName) : undefined;
          if (mapped && !(mapped in nextFields)) {
            nextFields[mapped] = v;
          }
        }
        nextCreators = nextCreators.map(c => {
          if (CREATOR_ROLES[targetItemType]?.includes(c.creatorType)) return c;
          return { ...c, creatorType: "contributor" };
        });
        currentType = targetItemType;
        fields = nextFields;
      }

      for (const [k, v] of Object.entries(fieldWrites)) {
        if (!v) {
          delete fields[k];
        } else {
          fields[k] = v;
        }
      }
      if (creators !== undefined) {
        nextCreators = creators.map(c => ({ ...c }));
      }
      return { itemType: currentType, fields, creators: nextCreators };
    }
  };
}

function makeResult(overrides: Partial<SearchResult> = {}): SearchResult {
  return {
    source: "crossref",
    title: "A Paper",
    authors: ["Ada Lovelace"],
    year: 2024,
    matchedQuery: "title",
    score: 0.9,
    scoreBreakdown: { title: 0.45, author: 0.2, year: 0.1, identifier: 0.1, source: 0.05 },
    bibtex: "@article{k2024, title={A Paper}}",
    ...overrides
  };
}

describe("Zotero item update planner", () => {
  const host = createMockSchema();

  it("keeps fields and creator roles in semantic order when their checkboxes change", () => {
    const original: ItemSnapshot = {
      itemType: "journalArticle",
      fields: { abstractNote: "Old abstract", DOI: "10.1000/old", title: "Old title" },
      creators: [{ creatorType: "editor", name: "Old editor" }]
    };
    const patch = normalizeCandidatePatch({
      itemType: "journalArticle",
      fields: { abstractNote: "New abstract", volume: "2", title: "New title", publicationTitle: "Journal" },
      creators: [{ creatorType: "editor", name: "New editor" }, { creatorType: "author", name: "New author" }]
    }, makeResult({ doi: "10.1000/new" }), "@article{k}");
    const first = buildUpdatePlan(original, patch, host).diff;
    const toggled = buildUpdatePlan(original, patch, host, defaultUpdateSettings, {
      selectedFields: { title: false, volume: false },
      selectedCreatorRoles: { author: false }
    }).diff;
    expect(first.fields.map(({ field }) => field)).toEqual(["title", "publicationTitle", "volume", "DOI", "abstractNote"]);
    expect(toggled.fields.map(({ field }) => field)).toEqual(first.fields.map(({ field }) => field));
    expect(toggled.creators.map(({ role, selected }) => [role, selected])).toEqual([["author", false], ["editor", true]]);
  });

  it("uses the verified USENIX landing page when the BibTeX contains an internal URL", () => {
    const url = "https://www.usenix.org/conference/osdi12/technical-sessions/presentation/corbett";
    const parsed = { itemType: "conferencePaper", fields: { url: "http://web/conference/osdi12/technical-sessions/presentation/corbett" }, creators: [] };
    expect(normalizeCandidatePatch(parsed, makeResult({ source: "usenix", url })).fields.url).toBe(url);
    expect(normalizeCandidatePatch(parsed, makeResult({ source: "dblp", url })).fields.url).toBe(parsed.fields.url);
  });

  it("keeps formal publication types from arXiv/DOI and only classifies preprint-like records as preprint", () => {
    const confParsed: ParsedTranslatorItem = {
      itemType: "conferencePaper",
      fields: { title: "Published Conf", proceedingsTitle: "Proc. NeurIPS", date: "2024", DOI: "10.1000/conf" },
      creators: [{ creatorType: "author", firstName: "Ada", lastName: "Lovelace" }]
    };
    const confPatch = normalizeCandidatePatch(confParsed, makeResult({ source: "arxiv", arxivId: "2401.11111" }), "@inproceedings{a, title={Published Conf}}");
    expect(confPatch.itemType).toBe("conferencePaper");
    expect(confPatch.arxivId).toBe("2401.11111");

    const journalParsed: ParsedTranslatorItem = {
      itemType: "journalArticle",
      fields: { title: "Published Journal", publicationTitle: "IEEE TPAMI", date: "2024" },
      creators: []
    };
    const journalPatch = normalizeCandidatePatch(journalParsed, makeResult({ source: "arxiv", arxivId: "2401.22222" }), "@article{j, title={Published Journal}}");
    expect(journalPatch.itemType).toBe("journalArticle");

    const corrParsed: ParsedTranslatorItem = {
      itemType: "journalArticle",
      fields: { title: "Preprint Only", publicationTitle: "CoRR", volume: "abs/2401.33333", url: "https://arxiv.org/abs/2401.33333" },
      creators: []
    };
    const corrPatch = normalizeCandidatePatch(corrParsed, makeResult({ source: "dblp", arxivId: "2401.33333" }), "@article{c, journal={CoRR}}");
    expect(corrPatch.itemType).toBe("preprint");
    expect(corrPatch.fields.repository).toBe("arXiv");
    expect(corrPatch.fields.archiveID).toBe("2401.33333");
    expect(corrPatch.fields.publicationTitle).toBeUndefined();
    expect(corrPatch.fields.volume).toBeUndefined();

    // Formal publication kept formal when candidate is preprint (unless user explicitly opts in)
    const formalOrig: ItemSnapshot = {
      itemType: "journalArticle",
      fields: { title: "Published", publicationTitle: "Nature", DOI: "10.1038/123" },
      creators: []
    };
    const preprintParsed: ParsedTranslatorItem = {
      itemType: "preprint",
      fields: { title: "Published", repository: "arXiv", archiveID: "2401.44444", DOI: "10.48550/arXiv.2401.44444" },
      creators: []
    };
    const preprintPatch = normalizeCandidatePatch(preprintParsed, makeResult({ source: "arxiv", arxivId: "2401.44444" }), "@misc{p, eprint={2401.44444}}");
    const keptFormalPlan = buildUpdatePlan(formalOrig, preprintPatch, host, defaultUpdateSettings);
    expect(keptFormalPlan.effectiveItemType).toBe("journalArticle");
    expect(keptFormalPlan.itemTypeOption?.isDowngradeToPreprint).toBe(true);
    expect(keptFormalPlan.itemTypeOption?.selected).toBe(false);
    expect(keptFormalPlan.projected.fields.DOI).toBe("10.1038/123");

    const optInPreprintPlan = buildUpdatePlan(formalOrig, preprintPatch, host, defaultUpdateSettings, { updateItemType: true });
    expect(optInPreprintPlan.effectiveItemType).toBe("preprint");

    // Generic @misc preserves specific existing type
    const miscParsed: ParsedTranslatorItem = {
      itemType: "document",
      fields: { title: "Book Title", date: "2024" },
      creators: []
    };
    const miscPatch = normalizeCandidatePatch(miscParsed, makeResult(), "@misc{m, title={Book Title}}");
    const bookOrig: ItemSnapshot = { itemType: "book", fields: { title: "Old" }, creators: [] };
    const miscPlan = buildUpdatePlan(bookOrig, miscPatch, host, defaultUpdateSettings);
    expect(miscPlan.effectiveItemType).toBe("book");
    expect(miscPlan.itemTypeOption).toBeUndefined();

    // archivePrefix = {arXiv} in raw BibTeX classifies generated @article as preprint
    const archivePrefixParsed: ParsedTranslatorItem = {
      itemType: "journalArticle",
      fields: { title: "Generated Preprint" },
      creators: []
    };
    const archivePrefixPatch = normalizeCandidatePatch(
      archivePrefixParsed,
      makeResult({ source: "openalex", arxivId: "2407.00001" }),
      "@article{gen2024,\n  title = {Generated Preprint},\n  eprint = {2407.00001},\n  archivePrefix = {arXiv}\n}"
    );
    expect(archivePrefixPatch.itemType).toBe("preprint");

    // source: "arxiv" alone without preprint signals does not force @misc to preprint
    const arxivMiscPatch = normalizeCandidatePatch(
      miscParsed,
      makeResult({ source: "arxiv", doi: "10.1000/misc-doi" }),
      "@misc{m, title={Book Title}, doi={10.1000/misc-doi}}"
    );
    expect(arxivMiscPatch.itemType).toBe("document");

    // document -> preprint is suggested and checked without downgrade warning
    const docOrig: ItemSnapshot = { itemType: "document", fields: { title: "Doc" }, creators: [] };
    const docToPreprint = buildUpdatePlan(docOrig, preprintPatch, host, defaultUpdateSettings);
    expect(docToPreprint.effectiveItemType).toBe("preprint");
    expect(docToPreprint.itemTypeOption?.isDowngradeToPreprint).toBe(false);
    expect(docToPreprint.itemTypeOption?.selected).toBe(true);

    // Formal journalArticle rejects legacy CoRR/abs/arXiv-DOI fields even without modern arxivId
    const legacyCorrParsed: ParsedTranslatorItem = {
      itemType: "journalArticle",
      fields: {
        title: "Published",
        publicationTitle: "CoRR",
        volume: "abs/cs/0501001",
        DOI: "10.48550/arXiv.cs/0501001"
      },
      creators: []
    };
    const legacyCorrPatch = normalizeCandidatePatch(legacyCorrParsed, makeResult({ source: "dblp" }), "@article{c, journal={CoRR}}");
    const legacyGuardPlan = buildUpdatePlan(formalOrig, legacyCorrPatch, host, defaultUpdateSettings);
    expect(legacyGuardPlan.projected.fields.publicationTitle).toBe("Nature");
    expect(legacyGuardPlan.projected.fields.volume).toBeUndefined();
    expect(legacyGuardPlan.projected.fields.DOI).toBe("10.1038/123");
  });

  it("fills arXiv ID when archivePrefix was ignored, filters non-whitelisted fields, and gates citationKey", () => {
    const parsed = {
      itemType: "journalArticle",
      itemID: "Lovelace2024",
      fields: {
        title: "Quantum Notes",
        publicationTitle: "J. Math",
        tags: "ignored" as unknown as string,
        notes: "ignored" as unknown as string
      },
      creators: [{ creatorType: "author", firstName: "Ada", lastName: "Lovelace" }]
    } as ParsedTranslatorItem;
    const patch = normalizeCandidatePatch(parsed, makeResult({ arxivId: "2402.00001v3" }), "@article{Lovelace2024, title={Quantum Notes}}");
    expect(patch.fields).not.toHaveProperty("tags");
    expect(patch.fields).not.toHaveProperty("notes");

    const orig: ItemSnapshot = { itemType: "journalArticle", fields: { title: "Old", citationKey: "oldKey" }, creators: [] };
    const withoutCk = buildUpdatePlan(orig, patch, host, { ...defaultUpdateSettings, updateCitationKey: false });
    expect(withoutCk.projected.fields.citationKey).toBe("oldKey");
    expect(withoutCk.projected.fields.extra).toBe("arXiv: 2402.00001");

    const withCk = buildUpdatePlan(orig, patch, host, { ...defaultUpdateSettings, updateCitationKey: true });
    expect(withCk.projected.fields.citationKey).toBe("Lovelace2024");
  });

  it("respects overwrite vs fill-empty, date precision, abstract preservation, DOI URL guard, and field/type unchecking", () => {
    const orig: ItemSnapshot = {
      itemType: "preprint",
      fields: {
        title: "Draft Title",
        date: "2024-05-12",
        abstractNote: "Existing detailed abstract.",
        url: "https://publisher.example/paper",
        repository: "arXiv",
        archiveID: "2401.12345v2"
      },
      creators: []
    };
    const parsed: ParsedTranslatorItem = {
      itemType: "conferencePaper",
      fields: {
        title: "Published Title",
        date: "2024",
        proceedingsTitle: "Proc. ICML",
        url: "https://doi.org/10.1000/xyz",
        DOI: "https://doi.org/10.1000/XYZ"
      },
      creators: []
    };
    const patch = normalizeCandidatePatch(parsed, makeResult(), "@inproceedings{icml, title={Published Title}}");

    const overwritePlan = buildUpdatePlan(orig, patch, host, { ...defaultUpdateSettings, mode: "overwrite" });
    expect(overwritePlan.projected.fields.date).toBe("2024-05-12");
    expect(overwritePlan.projected.fields.abstractNote).toBe("Existing detailed abstract.");
    expect(overwritePlan.projected.fields.url).toBe("https://publisher.example/paper");
    expect(overwritePlan.projected.fields.DOI).toBe("10.1000/xyz");
    expect(overwritePlan.projected.fields.title).toBe("Published Title");

    const fillEmptyPlan = buildUpdatePlan(orig, patch, host, { ...defaultUpdateSettings, mode: "fill-empty" });
    expect(fillEmptyPlan.effectiveItemType).toBe("preprint");
    expect(fillEmptyPlan.projected.fields.title).toBe("Draft Title");
    expect(fillEmptyPlan.projected.fields.DOI).toBe("10.1000/xyz");

    // Unchecking itemType keeps preprint and removes proceedingsTitle / Extra arXiv migration
    const uncheckedType = buildUpdatePlan(orig, patch, host, defaultUpdateSettings, { updateItemType: false });
    expect(uncheckedType.effectiveItemType).toBe("preprint");
    expect(uncheckedType.projected.fields.proceedingsTitle).toBeUndefined();
    expect(uncheckedType.projected.fields.extra).toBeUndefined();
    expect(uncheckedType.projected.fields.archiveID).toBe("2401.12345v2");

    // Unchecking title keeps old title
    const uncheckedTitle = buildUpdatePlan(orig, patch, host, defaultUpdateSettings, { selectedFields: { title: false } });
    expect(uncheckedTitle.projected.fields.title).toBe("Draft Title");
    expect(uncheckedTitle.diff.fields.find(f => f.field === "title")?.selected).toBe(false);

    // Cross-type venue mapping: conferencePaper proceedingsTitle -> journalArticle publicationTitle when type update disabled
    const journalOrig: ItemSnapshot = { itemType: "journalArticle", fields: { title: "Published Title" }, creators: [] };
    const crossVenuePlan = buildUpdatePlan(journalOrig, patch, host, { ...defaultUpdateSettings, updateItemType: false });
    expect(crossVenuePlan.effectiveItemType).toBe("journalArticle");
    expect(crossVenuePlan.projected.fields.publicationTitle).toBe("Proc. ICML");

    // Linked reasons on arXiv preprint upgrade: repository->publisher-cleared and archiveID->arxiv-preserved
    const upgradePlan = buildUpdatePlan(orig, patch, host, defaultUpdateSettings);
    expect(upgradePlan.diff.fields.find(f => f.field === "repository")?.reason).toBe("publisher-cleared");
    expect(upgradePlan.diff.fields.find(f => f.field === "archiveID")?.reason).toBe("arxiv-preserved");
  });

  it("merges creators by role, respects DBLP conference rule, preserves institutional names and translators", () => {
    const orig: ItemSnapshot = {
      itemType: "conferencePaper",
      fields: { title: "Paper" },
      creators: [
        { creatorType: "translator", firstName: "Lin", lastName: "Wei" },
        { creatorType: "editor", firstName: "Old", lastName: "Editor" }
      ]
    };

    const dblpBoth: ParsedTranslatorItem = {
      itemType: "conferencePaper",
      fields: { title: "Paper", proceedingsTitle: "Proc." },
      creators: [
        { creatorType: "author", name: "OpenAI" } as ParsedTranslatorItem["creators"][number],
        { creatorType: "author", firstName: "Alan", lastName: "Turing" },
        { creatorType: "editor", firstName: "Conf", lastName: "Chair" }
      ]
    };
    const patchBoth = normalizeCandidatePatch(dblpBoth, makeResult({ source: "dblp" }), "@inproceedings{p, title={Paper}}");
    const planFill = buildUpdatePlan(orig, patchBoth, host, { ...defaultUpdateSettings, mode: "fill-empty" });
    expect(planFill.diff.creators.map(c => c.role)).toEqual(["author"]);
    expect(planFill.projected.creators).toEqual([
      { creatorType: "author", name: "OpenAI" },
      { creatorType: "author", firstName: "Alan", lastName: "Turing" },
      { creatorType: "translator", firstName: "Lin", lastName: "Wei" },
      { creatorType: "editor", firstName: "Old", lastName: "Editor" }
    ]);

    const dblpEditorsOnly: ParsedTranslatorItem = {
      itemType: "conferencePaper",
      fields: { title: "Edited Proc", proceedingsTitle: "Proc." },
      creators: [{ creatorType: "editor", firstName: "New", lastName: "Chair" }]
    };
    const patchEd = normalizeCandidatePatch(dblpEditorsOnly, makeResult({ source: "dblp" }), "@inproceedings{e, title={Edited Proc}}");
    const planEd = buildUpdatePlan(orig, patchEd, host, defaultUpdateSettings);
    expect(planEd.diff.creators.map(c => c.role)).toEqual(["editor"]);
    expect(planEd.projected.creators).toEqual([
      { creatorType: "translator", firstName: "Lin", lastName: "Wei" },
      { creatorType: "editor", firstName: "New", lastName: "Chair" }
    ]);
  });

  it("merges Extra lines safely, detects identifier conflicts, and blocks preprint upgrade on Extra conflict", () => {
    const baseExtra = "Handwritten note\nCitation Key: myKey\ntex.ids: foo";
    const parsedConf: ParsedTranslatorItem = {
      itemType: "conferencePaper",
      fields: { title: "Conf", proceedingsTitle: "ICLR" },
      creators: []
    };
    const patchConf = normalizeCandidatePatch(parsedConf, makeResult({ arxivId: "2401.12345v3" }), "@inproceedings{k, title={Conf}}");

    // Same arXiv ID (ignoring version) preserves exact original line
    const sameOrig: ItemSnapshot = {
      itemType: "conferencePaper",
      fields: { title: "Conf", extra: `${baseExtra}\narxiv: 2401.12345v1` },
      creators: []
    };
    const samePlan = buildUpdatePlan(sameOrig, patchConf, host, defaultUpdateSettings);
    expect(samePlan.conflicts).toHaveLength(0);
    expect(samePlan.projected.fields.extra).toBe(`${baseExtra}\narxiv: 2401.12345v1`);

    // Differing arXiv ID reports conflict and preserves original lines
    const diffOrig: ItemSnapshot = {
      itemType: "conferencePaper",
      fields: { title: "Conf", extra: `${baseExtra}\narXiv: 2301.99999` },
      creators: []
    };
    const diffPlan = buildUpdatePlan(diffOrig, patchConf, host, defaultUpdateSettings);
    expect(diffPlan.conflicts).toEqual([
      { key: "arXiv", existingValues: ["2301.99999"], candidateValue: "2401.12345", blocksTypeConversion: false }
    ]);
    expect(diffPlan.projected.fields.extra).toBe(`${baseExtra}\narXiv: 2301.99999`);

    // Duplicate conflicting arXiv lines report conflict and preserve both lines
    const dupOrig: ItemSnapshot = {
      itemType: "conferencePaper",
      fields: { title: "Conf", extra: `${baseExtra}\narXiv: 2301.00001\narXiv: 2301.00002` },
      creators: []
    };
    const dupPlan = buildUpdatePlan(dupOrig, patchConf, host, defaultUpdateSettings);
    expect(dupPlan.conflicts).toEqual([
      {
        key: "arXiv",
        existingValues: ["2301.00001", "2301.00002"],
        candidateValue: "2401.12345",
        blocksTypeConversion: false
      }
    ]);
    expect(dupPlan.projected.fields.extra).toBe(`${baseExtra}\narXiv: 2301.00001\narXiv: 2301.00002`);

    // book -> bookSection keeps candidate title selectable while bookTitle move & shortTitle clear stay linked
    const bookOrig: ItemSnapshot = {
      itemType: "book",
      fields: { title: "My Book", shortTitle: "Book" },
      creators: []
    };
    const incollParsed: ParsedTranslatorItem = {
      itemType: "bookSection",
      fields: { title: "Chapter One", bookTitle: "My Book", pages: "1-20" },
      creators: []
    };
    const incollPatch = normalizeCandidatePatch(incollParsed, makeResult(), "@incollection{c, title={Chapter One}}");
    const bookPlan = buildUpdatePlan(bookOrig, incollPatch, host, defaultUpdateSettings);
    expect(bookPlan.diff.fields.find(f => f.field === "title")?.selectable).toBe(true);
    expect(bookPlan.diff.fields.find(f => f.field === "bookTitle")?.linkedToItemType).toBe(true);
    expect(bookPlan.diff.fields.find(f => f.field === "shortTitle")?.linkedToItemType).toBe(true);

    // Unchecking title on book -> bookSection keeps linked cleared title row and unchecked candidate title row
    const uncheckedBookTitle = buildUpdatePlan(bookOrig, incollPatch, host, defaultUpdateSettings, { selectedFields: { title: false } });
    expect(uncheckedBookTitle.projected.fields.title).toBeUndefined();
    expect(uncheckedBookTitle.projected.fields.bookTitle).toBe("My Book");
    expect(uncheckedBookTitle.diff.fields.some(f => f.field === "title" && f.linkedToItemType && f.reason === "cleared")).toBe(true);
    expect(uncheckedBookTitle.diff.fields.some(f => f.field === "title" && !f.linkedToItemType && !f.selected && f.after === "Chapter One")).toBe(true);

    // Unchecking fallback-DOI Extra keeps unchecked extra diff row visible
    const noDoiHost: HostSchemaAdapter = {
      ...host,
      resolveField: (itemType, fieldOrBase, sourceItemType) =>
        fieldOrBase === "DOI" ? undefined : host.resolveField(itemType, fieldOrBase, sourceItemType),
      isValidFieldForType: (itemType, field) =>
        field === "DOI" ? false : host.isValidFieldForType(itemType, field)
    };
    const fallbackDoiPatch = normalizeCandidatePatch(
      { itemType: "journalArticle", fields: { title: "NoDOI", DOI: "10.1000/fallback" }, creators: [] },
      makeResult(),
      "@article{n, title={NoDOI}, doi={10.1000/fallback}}"
    );
    const uncheckedExtraDoi = buildUpdatePlan(
      { itemType: "journalArticle", fields: { title: "NoDOI" }, creators: [] },
      fallbackDoiPatch,
      noDoiHost,
      defaultUpdateSettings,
      { selectedFields: { extra: false } }
    );
    expect(uncheckedExtraDoi.projected.fields.extra).toBeUndefined();
    expect(uncheckedExtraDoi.diff.fields.find(f => f.field === "extra")).toMatchObject({
      selectable: true,
      selected: false,
      after: "DOI: 10.1000/fallback"
    });

    // Preprint upgrade blocked if Extra already has a conflicting arXiv line
    const blockedPreprint: ItemSnapshot = {
      itemType: "preprint",
      fields: { title: "Pre", repository: "arXiv", archiveID: "2401.12345v2", extra: `${baseExtra}\narXiv: 2301.99999` },
      creators: []
    };
    const blockedPlan = buildUpdatePlan(blockedPreprint, patchConf, host, defaultUpdateSettings);
    expect(blockedPlan.effectiveItemType).toBe("preprint");
    expect(blockedPlan.itemTypeOption?.blockedByConflict).toBe(true);
    expect(blockedPlan.diff.itemType).toMatchObject({ blockedByConflict: true, selectable: false, selected: false });
    expect(blockedPlan.conflicts.some(c => c.blocksTypeConversion)).toBe(true);
    const blockedWhileUnchecked = buildUpdatePlan(blockedPreprint, patchConf, host, defaultUpdateSettings, { updateItemType: false });
    expect(blockedWhileUnchecked.diff.itemType).toEqual(blockedPlan.diff.itemType);

    // Non-arXiv repository archiveID is never labeled arXiv:
    const zenodoPreprint: ItemSnapshot = {
      itemType: "preprint",
      fields: { title: "Pre", repository: "Zenodo", archiveID: "98765" },
      creators: []
    };
    const patchNoArxiv = normalizeCandidatePatch(parsedConf, makeResult({ arxivId: undefined }), "@inproceedings{k, title={Conf}}");
    const zenodoPlan = buildUpdatePlan(zenodoPreprint, patchNoArxiv, host, defaultUpdateSettings);
    expect(zenodoPlan.projected.fields.extra ?? "").not.toContain("arXiv:");
    expect(zenodoPlan.projected.fields.publisher).toBe("Zenodo");
  });

  it("strips DBLP 4-digit homonym suffixes from parsed creator names", () => {
    const parsed: ParsedTranslatorItem = {
      itemType: "conferencePaper",
      fields: { title: "Paper", proceedingsTitle: "Proc. ACL", date: "2023" },
      creators: [
        { creatorType: "author", firstName: "Yizhong Wang", lastName: "0001" },
        { creatorType: "author", firstName: "Wei Zhang 0002", lastName: "Chen" },
        { creatorType: "author", name: "Alice Smith 0003" }
      ]
    };
    const patch = normalizeCandidatePatch(parsed, makeResult({ source: "dblp" }), "@inproceedings{k, title={Paper}}");
    expect(patch.creators).toEqual([
      { creatorType: "author", firstName: "Yizhong", lastName: "Wang" },
      { creatorType: "author", firstName: "Wei Zhang", lastName: "Chen" },
      { creatorType: "author", name: "Alice Smith" }
    ]);
  });

  it("detects pre-commit conflicts and builds conditional partial/blocked undo plans", () => {
    const before: ItemSnapshot = {
      itemType: "preprint",
      fields: { title: "Old Preprint", repository: "arXiv", archiveID: "2401.12345v2", extra: "User line" },
      creators: [{ creatorType: "author", firstName: "Ada", lastName: "Lovelace" }]
    };
    const parsed: ParsedTranslatorItem = {
      itemType: "conferencePaper",
      fields: { title: "New Conf", proceedingsTitle: "Proc. ICML", date: "2024" },
      creators: [{ creatorType: "author", firstName: "Ada", lastName: "Lovelace" }]
    };
    const patch = normalizeCandidatePatch(parsed, makeResult(), "@inproceedings{k, title={New Conf}}");
    const expectedPlan = buildUpdatePlan(before, patch, host, defaultUpdateSettings);

    // External edit to planned field causes conflict
    const editedBeforeCommit: ItemSnapshot = {
      ...before,
      fields: { ...before.fields, title: "Manually Edited Title" }
    };
    const freshEditedPlan = buildUpdatePlan(editedBeforeCommit, patch, host, defaultUpdateSettings);
    expect(findPlanConflicts(expectedPlan, freshEditedPlan).length).toBeGreaterThan(0);

    // Unrelated edit (abstractNote) has zero conflicts
    const unrelatedEdited: ItemSnapshot = {
      ...before,
      fields: { ...before.fields, abstractNote: "User added abstract" }
    };
    const freshUnrelatedPlan = buildUpdatePlan(unrelatedEdited, patch, host, defaultUpdateSettings);
    expect(findPlanConflicts(expectedPlan, freshUnrelatedPlan)).toHaveLength(0);

    // Undo after external edits to title + added abstract + Extra line (all valid in preprint)
    const committed = {
      libraryID: 1,
      itemKey: "KEY1",
      before,
      after: expectedPlan.projected,
      diff: expectedPlan.diff
    };
    const postUpdateEdited: ItemSnapshot = {
      itemType: "conferencePaper",
      fields: {
        ...expectedPlan.projected.fields,
        title: "Post-Update User Title",
        abstractNote: "Post-Update Abstract",
        extra: `${expectedPlan.projected.fields.extra}\nHandwritten later`
      },
      creators: expectedPlan.projected.creators
    };
    const partialUndo = buildUndoPlan(committed, postUpdateEdited, host);
    expect(partialUndo.status).toBe("partial");
    expect(partialUndo.targetItemType).toBe("preprint");
    expect(partialUndo.projected.fields.title).toBe("Post-Update User Title");
    expect(partialUndo.projected.fields.abstractNote).toBe("Post-Update Abstract");
    expect(partialUndo.projected.fields.extra).toBe("User line\nHandwritten later");
    expect(partialUndo.projected.fields.repository).toBe("arXiv");
    expect(partialUndo.projected.fields.archiveID).toBe("2401.12345v2");
    expect(partialUndo.conflicts.some(c => c.key === "title")).toBe(true);

    // Adding an incompatible creator role (translator) blocks reverse switch to preprint
    const withTranslator: ItemSnapshot = {
      ...postUpdateEdited,
      creators: [
        ...postUpdateEdited.creators,
        { creatorType: "translator", firstName: "Han", lastName: "Mei" }
      ]
    };
    const blockedByRoleUndo = buildUndoPlan(committed, withTranslator, host);
    expect(blockedByRoleUndo.typeRollbackBlocked).toBe(true);
    expect(blockedByRoleUndo.targetItemType).toBe("conferencePaper");
    expect(blockedByRoleUndo.projected.creators).toContainEqual({
      creatorType: "translator",
      firstName: "Han",
      lastName: "Mei"
    });

    // Undo when an externally edited field (proceedingsTitle) is invalid in old preprint type blocks reverse type switch
    const editedProc: ItemSnapshot = {
      itemType: "conferencePaper",
      fields: {
        ...expectedPlan.projected.fields,
        proceedingsTitle: "User Fixed Proceedings Name"
      },
      creators: expectedPlan.projected.creators
    };
    const blockedUndo = buildUndoPlan(committed, editedProc, host);
    expect(blockedUndo.typeRollbackBlocked).toBe(true);
    expect(blockedUndo.targetItemType).toBe("conferencePaper");
    expect(blockedUndo.projected.fields.proceedingsTitle).toBe("User Fixed Proceedings Name");
    expect(blockedUndo.projected.fields.extra).toContain("arXiv: 2401.12345v2");
  });
});
