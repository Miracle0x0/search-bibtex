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
  function updatePreview() {
    preview.value = formatBibtexText(results[list.selectedIndex].bibtex);
    document.l10n.setAttributes(status, "search-bibtex-found", { count: results.length });
  }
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
