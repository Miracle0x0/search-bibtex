import { PassThrough, Writable } from "node:stream";
import { setImmediate as nextTurn } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";
import stringWidth from "string-width";
import { describe, expect, it, vi } from "vitest";

import { copyTextToClipboard } from "../src/clipboard.js";

import {
  createSelectionState,
  formatSelectedResult,
  keypressToSelectionEvent,
  renderSelection,
  runInteractiveSelection,
  selectedResultByIndex,
  updateSelectionState,
  visibleIndexes
} from "../src/selection.js";
import type { SearchResult } from "../src/types.js";

vi.mock("../src/clipboard.js", () => ({ copyTextToClipboard: vi.fn() }));

const results: SearchResult[] = [
  makeResult("dblp", "Self-Instruct: Aligning Language Models with Self-Generated Instructions", 0.91),
  makeResult("crossref", "Neuralink: Fast on-Device LLM Inference with Neuron Co-Activation Linking", 0.88),
  makeResult("openalex", "DFlash: Block Diffusion for Flash Speculative Decoding", 0.75)
];

describe("selection state", () => {
  it("supports Vim-style movement and selection", () => {
    let state = createSelectionState();
    state = updateSelectionState(state, { type: "down" }, results);
    state = updateSelectionState(state, { type: "down" }, results);
    expect(state.cursor).toBe(2);

    state = updateSelectionState(state, { type: "up" }, results);
    expect(state.cursor).toBe(1);

    state = updateSelectionState(state, { type: "home" }, results);
    expect(state.cursor).toBe(0);

    state = updateSelectionState(state, { type: "end" }, results);
    expect(state.cursor).toBe(2);

    state = updateSelectionState(state, { type: "enter" }, results);
    expect(state.selectedIndex).toBe(2);
  });

  it("marks cancellation without forcing an error path", () => {
    const state = updateSelectionState(createSelectionState(), { type: "cancel" }, results);
    expect(state.cancelled).toBe(true);
  });

  it("filters candidates and maps Enter to visible result indexes", () => {
    let state = createSelectionState();
    state = updateSelectionState(state, { type: "filter" }, results);
    state = updateSelectionState(state, { type: "char", value: "n" }, results);
    state = updateSelectionState(state, { type: "char", value: "e" }, results);
    state = updateSelectionState(state, { type: "char", value: "u" }, results);

    expect(visibleIndexes(results, state.filter)).toEqual([1]);

    state = updateSelectionState(state, { type: "enter" }, results);
    state = updateSelectionState(state, { type: "enter" }, results);
    expect(state.selectedIndex).toBe(1);
  });

  it("toggles preview mode even while filtering", () => {
    let state = createSelectionState();
    state = updateSelectionState(state, { type: "filter" }, results);
    state = updateSelectionState(state, { type: "char", value: "n" }, results);
    state = updateSelectionState(state, { type: "toggle-preview" }, results);

    expect(state.mode).toBe("filter");
    expect(state.filter).toBe("n");
    expect(state.previewMode).toBe("expanded");
  });

  it("maps keypresses to selection events", () => {
    expect(keypressToSelectionEvent("j", {})).toEqual({ type: "down" });
    expect(keypressToSelectionEvent("k", {})).toEqual({ type: "up" });
    expect(keypressToSelectionEvent("G", {})).toEqual({ type: "end" });
    expect(keypressToSelectionEvent("/", {})).toEqual({ type: "filter" });
    expect(keypressToSelectionEvent("\u000f", { name: "o", ctrl: true })).toEqual({ type: "toggle-preview" });
    expect(keypressToSelectionEvent("", { name: "return" })).toEqual({ type: "enter" });
  });

  it("keeps filter text editable and clears it back to the highlighted result", () => {
    let state = updateSelectionState(createSelectionState(), { type: "filter" }, results);
    for (const input of ["j", "k", "q", "g", "G", "/", "👩‍🔬"]) {
      expect(keypressToSelectionEvent(input, {}, state.mode)).toEqual({ type: "char", value: input });
    }
    state = updateSelectionState(state, { type: "char", value: "Neuralink👩‍🔬" }, results);
    state = updateSelectionState(state, { type: "backspace" }, results);
    expect(state.filter).toBe("Neuralink");
    state = updateSelectionState(state, { type: "enter" }, results);
    state = updateSelectionState(state, { type: "filter" }, results);
    expect(state.filter).toBe("Neuralink");
    state = updateSelectionState(state, { type: "escape" }, results);
    expect(state).toMatchObject({ cursor: 1, filter: "", mode: "browse", cancelled: false });
  });

  it("fits the highlighted result and preview inside resized terminals", () => {
    const papers = Array.from({ length: 50 }, (_, i) => ({
      ...results[0], title: `论文 ${i} ${"🔬é".repeat(80)}`, bibtex: "中👩‍🔬é".repeat(80)
    }));
    const last = updateSelectionState(createSelectionState(), { type: "end" }, papers);
    for (const rows of [1, 6, 14, 40]) {
      for (const columns of [9, 17, 80]) {
        const frame = renderSelection(papers, { ...last, previewMode: "expanded" }, [], { rows, columns, color: true });
        const lines = stripVTControlCharacters(frame).split("\n");
        expect(lines.length).toBeLessThanOrEqual(rows);
        expect(lines.every((line) => stringWidth(line) <= columns)).toBe(true);
        expect(lines.some((line) => line.startsWith("> [49]"))).toBe(true);
      }
    }
  });

  it("renders details and formats selected output", () => {
    const rendered = renderSelection(results, createSelectionState(), []);
    expect(rendered).toContain("search-bibtex candidate selection");
    expect(rendered).toContain("Self-Instruct");
    expect(rendered).toContain("BibTeX preview: compact");

    expect(selectedResultByIndex(results, 0).source).toBe("dblp");
    expect(formatSelectedResult(results[0], "bibtex")).toBe("@article{sample}\n");
    expect(formatSelectedResult(results[0], "json")).toContain("\"source\": \"dblp\"");
  });

  it("truncates long author lists in the preview", () => {
    const rendered = renderSelection([
      makeResult("dblp", "Large Author List Paper", 0.9, [
        "Alice Example",
        "Bob Example",
        "Carol Example",
        "Dan Example",
        "Eve Example",
        "Frank Example"
      ])
    ], createSelectionState(), []);

    expect(rendered).toContain("and ... (+3 more)");
  });

  it("keeps source issues at the top of the preview", () => {
    const rendered = renderSelection(results, createSelectionState(), [
      { source: "semantic-scholar", query: "title", message: "Too Many Requests", status: 429 }
    ]);
    const lines = rendered.split("\n");
    const bannerIndex = lines.findIndex((line) => line.includes("Source issues:"));
    const rowsIndex = lines.findIndex((line) => line.includes("> [0]"));

    expect(bannerIndex).toBeGreaterThanOrEqual(0);
    expect(rowsIndex).toBeGreaterThanOrEqual(0);
    expect(bannerIndex).toBeLessThan(rowsIndex);
    expect(rendered).toContain("semantic-scholar 429");
  });
});

class TerminalInput extends PassThrough {
  isTTY = true;
  isRaw = false;
  setRawMode(raw: boolean) { this.isRaw = raw; }
}

function terminal(writable = new Writable({ write(_data, _encoding, done) { done(); } })) {
  const input = new TerminalInput();
  const output = Object.assign(writable, { isTTY: true, rows: 24, columns: 80 });
  const write = vi.spyOn(output, "write");
  const start = (papers = results) => runInteractiveSelection(papers, {
    input: input as unknown as NodeJS.ReadStream,
    output: output as unknown as NodeJS.WriteStream,
    sourceErrors: [{ source: "arxiv", query: "title", status: 429, message: "Too Many Requests" }]
  });
  const frames = () => stripVTControlCharacters(write.mock.calls.map(([chunk]) => String(chunk)).join(""));
  return { input, output, write, start, frames };
}

describe("interactive TTY session", () => {
  it("leaves the caller's screen alone when raw mode setup fails", async () => {
    const tty = terminal();
    vi.spyOn(tty.input, "setRawMode").mockImplementation(() => {
      throw new Error("raw mode unavailable");
    });
    await expect(tty.start()).rejects.toThrow("raw mode unavailable");
    expect(tty.write).not.toHaveBeenCalled();
  });

  it("applies a burst of keys in order and redraws once, including a resize", async () => {
    const tty = terminal();
    const papers = Array.from({ length: 600 }, (_, i) => makeResult("dblp", `Paper ${i}`, 1));
    const exitListeners = process.listenerCount("SIGTERM");
    const session = tty.start(papers);
    expect(tty.frames()).toContain("arxiv 429");
    tty.write.mockClear();
    tty.input.write("j".repeat(500));
    tty.output.rows = 7;
    tty.output.emit("resize");
    await nextTurn();
    expect(tty.write).toHaveBeenCalledTimes(1);
    expect(tty.frames()).toContain("> [500]");
    expect(tty.frames()).toContain("501/600");
    tty.write.mockClear();
    tty.input.write("g");
    await nextTurn();
    expect(tty.frames()).toContain("> [0]");
    expect(tty.frames()).not.toContain("Source issues:");
    tty.write.mockClear();
    tty.input.write("kkkk");
    await nextTurn();
    expect(tty.write).not.toHaveBeenCalled();
    tty.input.write("\x03");
    await expect(session).resolves.toBeUndefined();
    expect(tty.input.isRaw).toBe(false);
    expect(tty.input.isPaused()).toBe(true);
    expect(tty.input.listenerCount("keypress")).toBe(0);
    expect(tty.output.listenerCount("resize")).toBe(0);
    expect(tty.output.listenerCount("drain")).toBe(0);
    expect(process.listenerCount("SIGTERM")).toBe(exitListeners);
  });

  it("waits for drain and draws the latest state after output congestion", async () => {
    let release!: () => void;
    let blocked = true;
    const tty = terminal(new Writable({
      highWaterMark: 1,
      write(_chunk, _encoding, done) {
        if (blocked) release = done;
        else done();
      }
    }));
    const session = tty.start();
    const writes = tty.write.mock.calls.length;
    tty.input.write("G");
    await nextTurn();
    expect(tty.write).toHaveBeenCalledTimes(writes);
    blocked = false;
    release();
    await nextTurn();
    expect(tty.frames()).toContain("> [2]");
    tty.input.write("q");
    await expect(session).resolves.toBeUndefined();
  });

  it("selects the filtered result with real key bytes and releases the TTY before copying", async () => {
    const tty = terminal();
    tty.input.resume();
    tty.input.setRawMode(true);
    vi.mocked(copyTextToClipboard).mockImplementationOnce(async () => {
      expect(tty.input.listenerCount("keypress")).toBe(0);
      expect(tty.input.isRaw).toBe(true);
      expect(tty.input.readableFlowing).toBe(true);
      return { copied: true, message: "copied" };
    });
    const target = makeResult("dblp", "jgG/kq 中文", 1);
    const session = tty.start([...results, target]);
    tty.input.write("/jgG/kq 中文👩‍🔬\x7f\x0f\r\r");
    await expect(session).resolves.toBe(target);
    expect(copyTextToClipboard).toHaveBeenCalledWith(target.bibtex);
    expect(tty.frames()).toContain("selection confirmed");
  });

  it("cleans up on EOF and propagates input errors", async () => {
    const eof = terminal();
    const ended = eof.start();
    eof.input.end();
    await expect(ended).resolves.toBeUndefined();
    expect(eof.input.isRaw).toBe(false);

    const tty = terminal();
    const failed = tty.start();
    tty.input.destroy(new Error("TTY disconnected"));
    await expect(failed).rejects.toThrow("TTY disconnected");
    expect(tty.input.isRaw).toBe(false);
    expect(tty.output.listenerCount("resize")).toBe(0);
  });

  it("ignores Enter on an empty match and cancels filtering with raw Ctrl-C", async () => {
    const tty = terminal();
    const session = tty.start();
    tty.input.write("/no-such-title\r\r");
    await nextTurn();
    expect(tty.frames()).toContain("No candidates match");
    tty.input.write("/\x03");
    await expect(session).resolves.toBeUndefined();
    expect(tty.frames()).not.toContain("selection confirmed");
  });
});

function makeResult(
  source: SearchResult["source"],
  title: string,
  score: number,
  authors: string[] = ["Yizhong Wang"]
): SearchResult {
  return {
    source,
    title,
    authors,
    year: 2023,
    venue: "ACL",
    matchedQuery: "title-author",
    score,
    scoreBreakdown: {
      title: 1,
      author: 1,
      year: 1,
      identifier: 0,
      source: 1
    },
    bibtex: "@article{sample}"
  };
}
