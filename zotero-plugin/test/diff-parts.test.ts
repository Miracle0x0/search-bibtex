import { describe, expect, it } from "vitest";

import { diffHighlights } from "../src/diff-parts.js";

describe("selector diff highlighting", () => {
  it("highlights isolated word changes and keeps neighboring replacements together", () => {
    const parts = diffHighlights({
      key: "title", changeKind: "replaced", canExpand: false,
      before: "2023 Symposium on Old Local Systems", after: "2024 Symposium on New Distributed Systems"
    });
    const changes = parts!.map(side =>
      side.filter(([, changed]) => changed).map(([text]) => text));
    expect(changes).toEqual([["2023", "Old Local"], ["2024", "New Distributed"]]);
  });

  it("highlights two isolated changes in twelve thousand ordered authors", () => {
    const shared = Array.from({ length: 12_000 }, (_, i) => `Author ${i}`);
    const before = ["Old First", ...shared, "Old Last"];
    const after = ["New First", ...shared, "New Last"];
    const parts = diffHighlights({ changeKind: "replaced", creators: [before, after] });
    const changes = parts!.map(side =>
      side.filter(([, changed]) => changed).map(([text]) => text));
    expect(changes).toEqual([["Old First", "Old Last"], ["New First", "New Last"]]);
  });

  it("pairs repeated names by occurrence and still shows a changed order", () => {
    const before = ["Repeated", "Middle", "Repeated"];
    const after = ["Repeated", "Repeated", "Middle"];
    const parts = diffHighlights({ changeKind: "replaced", creators: [before, after] });
    expect(parts!.map(side => side.filter(([, changed]) => changed)))
      .toEqual([[["Repeated", true]], [["Repeated", true]]]);
  });

  it("uses whole-cell styling for empty Extra and highlights modified lines otherwise", () => {
    expect(diffHighlights({ key: "extra", changeKind: "added", before: "", after: "arXiv: 2410.00001" })).toBeUndefined();
    expect(diffHighlights({ key: "extra", changeKind: "cleared", before: "arXiv: 2410.00001", after: "" })).toBeUndefined();
    const parts = diffHighlights({
      key: "extra", changeKind: "replaced",
      before: "Personal note\nDOI: old", after: "Personal note\nDOI: new"
    });
    expect(parts!.map(side => side.filter(([, changed]) => changed)))
      .toEqual([[["DOI: old", true]], [["DOI: new", true]]]);
  });
});
