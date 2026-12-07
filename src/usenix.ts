import { parse } from "node-html-parser";

import { fetchUsenixPaper } from "./bibtex.js";
import { bibtexDisplayText } from "./bibtex-syntax.js";
import { fetchText, HttpRequestError, toSourceError } from "./http.js";
import { usenixArchivePaper, usenixDownload, usenixPdfKey, usenixPaperUrl, usenixPresentationUrl } from "./usenix-url.js";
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
  ["soups", /\b(?:soups|symposium on usable privacy and security)\b/i],
  ["hotstorage", /\b(?:hotstorage|hot topics in storage)\b/i],
  ["hotcloud", /\b(?:hotcloud|hot topics in cloud computing)\b/i],
  ["atc", /\b(?:usenix atc|usenix annual technical conference)\b|^atc$/i]
];

async function searchSchedule(url: string, context: SourceSearchContext): Promise<string[]> {
  const readSchedule = async (signal?: AbortSignal) => {
    const html = await fetchText(context.fetcher, url, "text/html", { ...context, signal });
    const articles = parse(html).querySelectorAll(".node-paper");
    if (!articles.length) {
      throw new HttpRequestError(`No paper rows in USENIX schedule at ${url}.`, url, 200, { kind: "invalid-response" });
    }
    const eventUrl = new URL("./", url).href;
    const papers = [];
    for (const article of articles) {
      for (const link of article.querySelectorAll("a[href]")) {
        const title = link.textContent.trim();
        const href = link.getAttribute("href");
        if (!title || !href || !URL.canParse(href, url)) continue;
        const page = usenixPresentationUrl(new URL(href, url).href);
        if (page?.startsWith(eventUrl)) papers.push({ title: paperTitleKey(title), url: page });
      }
    }
    return papers;
  };
  const papers = context.session
    ? await context.session.usenixSchedules.get(url, context.signal, readSchedule)
    : await readSchedule(context.signal);
  const title = paperTitleKey(context.metadata.title ?? "");
  return [...new Set(papers.filter(paper => paper.title === title).map(paper => paper.url))];
}

interface PaperLocation {
  url: string;
  title?: string;
  edition?: string;
  year?: number;
  lookupUrl?: string;
}

function migratedPaper(series: string, edition: string, title: string): PaperLocation {
  // Historical USENIX aliases omit common words from the paper title.
  // An alias is only a locator: verify the publisher's title and edition after fetching it.
  const slug = paperTitleKey(title).normalize("NFKD").replace(/\p{M}/gu, "")
    .split(/[^a-z0-9]+/).filter(word => word && !/^(?:a|an|as|at|by|for|from|in|into|is|of|on|the|to|with)$/.test(word)).join("-");
  const event = /^(sec|usenixsecurity)$/.test(series) ? `usenixsecurity${edition}`
    : `${series === "atc" ? "usenix" : series}-${edition}`;
  return { url: `https://www.usenix.org/conference/${event}/${slug}`, title, edition };
}

async function directLocation(url: string, context: SourceSearchContext): Promise<PaperLocation> {
  const archive = usenixArchivePaper(url);
  if (!archive) return usenixDownload(url) ? { url, lookupUrl: url } : { url };
  let title = context.metadata.title;
  const isPdf = /\.pdf$/i.test(archive.url);
  // Old proceedings link /tech/<author>.html to /tech/full_papers/<author>/<file>.pdf.
  const path = archive.url.match(/^(.*\/tech)\/full_papers\/([\w-]+)\/[\w.-]+\.pdf$/i);
  let abstractUrl: string | undefined;
  if (!isPdf) abstractUrl = archive.url;
  else if (path) abstractUrl = `${path[1]}/${path[2]}.html`;
  if (abstractUrl) {
    const html = parse(await fetchText(context.fetcher, abstractUrl, "text/html", context));
    if (isPdf && !html.querySelectorAll("a[href]").some(link =>
      usenixPdfKey(new URL(link.getAttribute("href")!, abstractUrl).href) === usenixPdfKey(archive.url))) {
      throw new HttpRequestError(`USENIX abstract at ${abstractUrl} does not link to ${url}.`, abstractUrl, 200, { kind: "invalid-response" });
    }
    title = (html.querySelector("h1") ?? html.querySelector("h2"))?.textContent.trim();
  }
  if (!title) throw new Error(`A paper title is required to locate the migrated USENIX record for ${url}.`);
  return { ...migratedPaper(archive.series, archive.edition, title), lookupUrl: url };
}

async function discoverPapers(
  context: SourceSearchContext, findDblp: SearchSource["search"]
): Promise<PaperLocation[]> {
  const { metadata } = context;
  const input = usenixPaperUrl(metadata.url);
  if (input) return [await directLocation(input, context)];
  if (!metadata.title) return [];
  const title = bibtexDisplayText(metadata.title);
  const venue = metadata.venue?.trim() ?? "";
  const series = seriesAliases.find(([, pattern]) => pattern.test(venue))?.[0];
  let schedule = venue.match(/^https?:\/\/(?:www\.)?usenix\.org(\/conference\/[\w-]+\/(?:technical-sessions|workshop-program|conference-program))\/?$/i)?.[1];
  if (!schedule && series && metadata.year) {
    const edition = String(metadata.year).slice(-2);
    if (metadata.year <= 2010 && ["osdi", "nsdi", "fast", "atc", "usenixsecurity"].includes(series)) {
      return [{ ...migratedPaper(series, edition, title), year: metadata.year }];
    }
    const event = series === "soups" ? `soups${metadata.year}` : `${series}${edition}`;
    const program = /^(hotstorage|hotcloud)$/.test(series) ? "workshop-program" : "technical-sessions";
    schedule = `/conference/${event}/${program}`;
  }
  if (schedule) {
    const pages = await searchSchedule(`https://www.usenix.org${schedule}`, context);
    return pages.map(url => ({ url, title }));
  }
  // Look up the title even when a preprint DOI identifies a different DBLP record.
  const titleQuery = { ...context, metadata: { ...metadata, title, doi: undefined } };
  const hits = await findDblp(titleQuery);
  const key = paperTitleKey(title);
  const pages = new Map<string, PaperLocation>();
  for (const hit of hits) {
    const page = usenixPaperUrl(hit.url);
    if (!page || paperTitleKey(hit.title) !== key) continue;
    const archive = usenixArchivePaper(page);
    const location = archive
      ? { ...migratedPaper(archive.series, archive.edition, hit.title), lookupUrl: page }
      : { url: page, title };
    pages.set(location.url, location);
  }
  return [...pages.values()];
}

export function createUsenixSource(findDblp: SearchSource["search"]): SearchSource {
  return {
    name: "usenix",
    async search(context) {
      const locations = await discoverPapers(context, findDblp);
      const papers = [];
      for (const { url, title, edition, year, lookupUrl } of locations) {
        try {
          const paper = await fetchUsenixPaper(url, context.fetcher, {
            ...context, linkedPdf: lookupUrl && usenixPdfKey(lookupUrl) ? lookupUrl : undefined
          });
          if (title && paperTitleKey(paper.title) !== paperTitleKey(title)) {
            throw new HttpRequestError(`Official BibTeX title at ${url} differs from "${title}".`, url, 200, { kind: "invalid-response" });
          }
          if ((year && paper.year !== year) || (edition && String(paper.year).slice(-2) !== edition)) {
            throw new HttpRequestError(`Official BibTeX year at ${url} differs from the archive edition ${year ?? edition}.`, url, 200, { kind: "invalid-response" });
          }
          papers.push(lookupUrl ? { ...paper, lookupUrl } : paper);
        } catch (error) {
          if (locations.length === 1 || context.signal?.aborted || !context.onCandidateError) throw error;
          context.onCandidateError(toSourceError("usenix", url, error));
        }
      }
      return papers;
    },
    async fetchBibtex(record, context) {
      return (await fetchUsenixPaper(record.url, context.fetcher, context)).bibtex;
    }
  };
}
