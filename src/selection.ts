import readline from "node:readline";
import { onExit } from "signal-exit";

import { formatBibtexText } from "./bibtex.js";
import { copyTextToClipboard } from "./clipboard.js";
import {
  createSelectionState,
  keypressToSelectionEvent,
  updateSelectionState,
  type KeypressKey
} from "./selection-state.js";
import { renderSelection, renderSelectionConfirmation } from "./selection-view.js";
import type { SearchResult, SearchSourceError } from "./types.js";

export * from "./selection-state.js";
export { renderSelection, type RenderSelectionOptions } from "./selection-view.js";

export interface InteractiveSelectionOptions {
  sourceErrors?: SearchSourceError[];
  input?: NodeJS.ReadStream;
  output?: NodeJS.WriteStream;
}

export async function runInteractiveSelection(
  results: SearchResult[],
  options: InteractiveSelectionOptions = {}
): Promise<SearchResult | undefined> {
  if (results.length === 0) throw new Error("No search results to select from.");

  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stderr;
  if (!input.isTTY || !output.isTTY || typeof input.setRawMode !== "function") {
    throw new Error("Interactive selection requires a TTY. Use --select-index for non-interactive selection.");
  }

  const wasRaw = input.isRaw;
  const wasFlowing = input.readableFlowing;
  let state = createSelectionState();
  let previous: string[] | undefined;
  let pending: NodeJS.Immediate | undefined;
  let dirty = false;
  let enteredScreen = false;

  const restoreTerminal = () => {
    try {
      if (input.isRaw !== wasRaw) input.setRawMode(wasRaw);
    } finally {
      if (!wasFlowing) input.pause();
      if (enteredScreen && !output.destroyed) output.write("\x1b[?25h\x1b[?1049l");
    }
  };
  const removeExitHook = onExit(restoreTerminal);
  let cleanup: () => void;
  const selected = await new Promise<SearchResult | undefined>((resolve, reject) => {
    const draw = () => {
      pending = undefined;
      if (output.writableNeedDrain) return;
      dirty = false;
      try {
        const lines = renderSelection(results, state, options.sourceErrors, {
          color: true, columns: output.columns, rows: output.rows
        }).split("\n");
        let frame = previous ? "" : "\x1b[H\x1b[2J";
        for (const [index, line] of lines.entries()) {
          if (line !== previous?.[index]) frame += `\x1b[${index + 1};1H\x1b[2K${line}`;
        }
        if (previous && lines.length < previous.length) frame += `\x1b[${lines.length + 1};1H\x1b[J`;
        previous = lines;
        if (frame) output.write(frame);
      } catch (error) {
        reject(error);
      }
    };
    const schedule = () => {
      dirty = true;
      if (!pending && !output.writableNeedDrain) pending = setImmediate(draw);
    };
    const onDrain = () => { if (dirty) schedule(); };
    const onResize = () => {
      previous = undefined;
      schedule();
    };
    const onKeypress = (text: string | undefined, key: KeypressKey) => {
      if (state.cancelled || state.selectedIndex !== undefined) return;
      const event = keypressToSelectionEvent(text, key, state.mode);
      if (!event) return;
      const next = updateSelectionState(state, event, results);
      if (next === state) return;
      state = next;
      if (state.cancelled) resolve(undefined);
      else if (state.selectedIndex !== undefined) resolve(results[state.selectedIndex]);
      else schedule();
    };
    const onEnd = () => resolve(undefined);

    cleanup = () => {
      if (pending) clearImmediate(pending);
      output.off("resize", onResize);
      output.off("drain", onDrain);
      output.off("error", reject);
      output.off("close", onEnd);
      input.off("keypress", onKeypress);
      input.off("end", onEnd);
      input.off("close", onEnd);
      input.off("error", reject);
      removeExitHook();
      restoreTerminal();
    };

    readline.emitKeypressEvents(input);
    if (!wasRaw) input.setRawMode(true);
    input.on("keypress", onKeypress);
    input.on("end", onEnd);
    input.on("close", onEnd);
    input.on("error", reject);
    output.on("resize", onResize);
    output.on("drain", onDrain);
    output.on("error", reject);
    output.on("close", onEnd);
    input.resume();
    output.write("\x1b[?1049h\x1b[?25l");
    enteredScreen = true;
    dirty = true;
    draw();
  }).finally(() => cleanup());

  if (selected) {
    const bibtex = formatBibtexText(selected.bibtex);
    const clipboard = await copyTextToClipboard(bibtex);
    output.write(`\n${renderSelectionConfirmation(selected, bibtex, clipboard, true)}\n`);
  }
  return selected;
}

export function selectedResultByIndex(results: SearchResult[], index: number): SearchResult {
  const selected = results[index];
  if (!selected) {
    throw new Error(`Selection index ${index} is out of range. Received ${results.length} result(s).`);
  }
  return selected;
}

export function formatSelectedResult(result: SearchResult, format: "bibtex" | "json"): string {
  if (format === "json") {
    return `${JSON.stringify(result, null, 2)}\n`;
  }
  return `${formatBibtexText(result.bibtex)}\n`;
}
