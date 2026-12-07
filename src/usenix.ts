import { parse } from "node-html-parser";

import { fetchUsenixPaper } from "./bibtex.js";
import { fetchText, HttpRequestError, toSourceError } from "./http.js";
import { usenixPresentationUrl } from "./queries.js";
import { paperTitleKey } from "./ranking.js";
import type { SearchSource, SourceSearchContext } from "./source.js";

// Schedule parsing adapted from olo-dot-io/Uni-CLI, src/adapters/usenix/proceedings.ts
// (892a33814e0c7723e04945befc9ea5a2b401bcb3). Apache-2.0. Adapted for BibTeX
// discovery, including conference papers whose schedule has no PDF icon.
const seriesAliases: Array<[string, RegExp]> = [
  ["osdi", /\b(?:osdi|operating systems design and implementation)\b/i],
  ["nsdi", /\b(?:nsdi|networked systems design and implementation)\b/i],
  ["fast", /^fast(?:\s*['’]?\d{2,4})?$|\bfile and storage technologies\b/i],
  ["usenixsecurity", /\busenix[ -]?security\b/i],
  ["atc", /\b(?:usenix atc|usenix annual technical conference)\b|^atc$/i]
];

async function searchSchedule(
  event: string, context: SourceSearchContext
): Promise<string[]> {
  const url = `https://www.usenix.org/conference/${event}/technical-sessions`;
  const readSchedule = async (signal?: AbortSignal) => {
    const html = await fetchText(context.fetcher, url, "text/html", { ...context, signal });
    const articles = parse(html).querySelectorAll("article.node-paper");
    if (!articles.length) {
      throw new HttpRequestError(`No paper rows in USENIX schedule at ${url}.`, url, 200, { kind: "invalid-response" });
    }
    const papers = [];
    for (const article of articles) {
      const link = article.querySelectorAll('a[href*="/presentation/"]').find(a => a.textContent.trim());
      if (!link) continue;
      const page = usenixPresentationUrl(new URL(link.getAttribute("href")!, url).href);
      if (page) papers.push({ title: paperTitleKey(link.textContent), url: page });
    }
    return papers;
  };
  const papers = context.session
    ? await context.session.usenixSchedules.get(url, context.signal, readSchedule)
    : await readSchedule(context.signal);
  const title = paperTitleKey(context.metadata.title ?? "");
  return papers.filter(paper => paper.title === title).map(paper => paper.url);
}

async function discoverPapers(
  context: SourceSearchContext, findDblp: SearchSource["search"]
): Promise<string[]> {
  const { metadata } = context;
  if (!metadata.title) return [];
  const series = seriesAliases.find(([, pattern]) => pattern.test(metadata.venue ?? ""))?.[0];
  if (series && metadata.year) {
    return searchSchedule(series + String(metadata.year).slice(-2), context);
  }
  // Look up the title even when a preprint DOI identifies a different DBLP record.
  const hits = await findDblp({ ...context, metadata: { ...metadata, doi: undefined } });
  const title = paperTitleKey(metadata.title);
  return hits.flatMap(hit => {
    const page = usenixPresentationUrl(hit.url);
    return page && paperTitleKey(hit.title) === title ? [page] : [];
  });
}

export function createUsenixSource(findDblp: SearchSource["search"]): SearchSource {
  return {
    name: "usenix",
    async search(context) {
      const url = usenixPresentationUrl(context.metadata.url);
      if (url) return [await fetchUsenixPaper(url, context.fetcher, context)];
      const urls = new Set(await discoverPapers(context, findDblp));
      const papers = [];
      for (const page of urls) {
        try {
          const paper = await fetchUsenixPaper(page, context.fetcher, context);
          if (paperTitleKey(paper.title) !== paperTitleKey(context.metadata.title!)) {
            throw new HttpRequestError(`Official BibTeX title at ${page} differs from "${context.metadata.title}".`, page, 200, { kind: "invalid-response" });
          }
          papers.push(paper);
        } catch (error) {
          if (urls.size === 1 || context.signal?.aborted || !context.onCandidateError) throw error;
          context.onCandidateError(toSourceError("usenix", page, error));
        }
      }
      return papers;
    },
    async fetchBibtex(record, context) {
      return (await fetchUsenixPaper(record.url, context.fetcher, context)).bibtex;
    }
  };
}
