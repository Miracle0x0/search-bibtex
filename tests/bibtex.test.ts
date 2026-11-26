import { describe, expect, it } from "vitest";

import { formatBibtexText } from "../src/bibtex.js";

describe("BibTeX formatting", () => {
  it("formats entries for confirmation display while preserving field separators", () => {
    expect(formatBibtexText("@article{Example,\n  title = {A Study},\n  author = {Alice and Bob},\n  year = {2024}\n}")).toBe(
      "@article{Example,\n  title = {A Study},\n  author = {Alice and Bob},\n  year = {2024},\n}"
    );
  });

  it("normalizes DBLP multi-line wrapped fields and preserves multi-entry BibTeX intact", () => {
    const wrapped = [
      "@inproceedings{DBLP:conf/acl/Wang23,",
      "  author       = {Yizhong Wang and",
      "                  Yeganeh Kordi},",
      "  title        = {Self-Instruct},",
      "  booktitle    = {Proceedings of",
      "                  {ACL} 2023},",
      "  year         = {2023}",
      "}"
    ].join("\n");
    expect(formatBibtexText(wrapped)).toBe(
      "@inproceedings{DBLP:conf/acl/Wang23,\n  author = {Yizhong Wang and Yeganeh Kordi},\n  title = {Self-Instruct},\n  booktitle = {Proceedings of {ACL} 2023},\n  year = {2023},\n}"
    );

    const multi = "@inproceedings{a,\n  title = {One},\n  crossref = {proc}\n}\n@proceedings{proc,\n  title = {Proc. ACL},\n  year = {2023}\n}";
    expect(formatBibtexText(multi)).toBe(multi);
  });
});
