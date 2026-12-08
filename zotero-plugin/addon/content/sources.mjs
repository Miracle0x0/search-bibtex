export const SOURCE_LABELS = {
  usenix: "USENIX",
  dblp: "DBLP",
  arxiv: "arXiv",
  crossref: "Crossref",
  openalex: "OpenAlex",
  doi: "DOI",
  "semantic-scholar": "Semantic Scholar"
};

export function sourceLabel(source) {
  return Object.hasOwn(SOURCE_LABELS, source) ? SOURCE_LABELS[source] : source;
}
