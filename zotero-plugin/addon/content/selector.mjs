import { formatBibtexText, searchItem } from "./search.mjs";

import { readSettings } from "./settings.mjs";

const { item, prefs, copy, onClose } = window.arguments[0];
const controller = new AbortController();
const list = document.getElementById("candidates");
const preview = document.getElementById("bibtex");
const copyButton = document.getElementById("copy");
const status = document.getElementById("status");
const issues = document.getElementById("issues");

window.addEventListener("unload", () => {
  controller.abort();
  onClose(window);
}, { once: true });
document.getElementById("close").addEventListener("click", () => window.close());
window.addEventListener("keydown", event => {
  if (event.key === "Escape") window.close();
});

function showError(message) {
  issues.hidden = false;
  issues.textContent = message;
}

async function load() {
  document.getElementById("title").textContent = item.getField("title", false, true) || item.getField("DOI");
  const { results, sourceErrors } = await searchItem(item, controller.signal, { settings: readSettings(prefs) });
  if (sourceErrors.length) {
    showError(sourceErrors.map(error => `${error.source}: ${error.message}`).join("\n"));
  }
  if (!results.length) {
    document.l10n.setAttributes(status, sourceErrors.length ? "search-bibtex-failed" : "search-bibtex-empty");
    return;
  }

  for (const result of results) {
    list.add(new Option(`${result.title} — ${result.source} (${result.score.toFixed(3)})`));
  }
  list.disabled = false;
  list.selectedIndex = 0;
  const previewLabel = preview.labels[0];
  let displayedIndex;
  let pendingFrame;
  function updatePreview() {
    const index = list.selectedIndex;
    if (index === displayedIndex) return;
    displayedIndex = index;
    const result = results[index];
    preview.value = formatBibtexText(result.bibtex);
    document.l10n.setAttributes(previewLabel, "search-bibtex-preview", {
      position: index + 1, count: results.length, source: result.source
    });
    document.l10n.setAttributes(status, "search-bibtex-found", { count: results.length });
  }
  // Gecko highlights rows during a press or drag, then emits input on release.
  function followPointer(event) {
    if (!(event.buttons & 1) || pendingFrame !== undefined) return;
    pendingFrame = requestAnimationFrame(() => {
      pendingFrame = undefined;
      updatePreview();
    });
  }
  list.addEventListener("pointerdown", followPointer);
  list.addEventListener("pointermove", followPointer);
  list.addEventListener("input", updatePreview);
  list.addEventListener("change", updatePreview);
  updatePreview();
  list.focus();
  copyButton.disabled = false;
  copyButton.addEventListener("click", () => {
    try {
      copy(preview.value);
      document.l10n.setAttributes(status, "search-bibtex-copied");
    } catch (error) {
      showError(String(error));
    }
  });
}

load().catch(error => {
  if (controller.signal.aborted) return;
  document.l10n.setAttributes(status, "search-bibtex-failed");
  showError(String(error));
});
