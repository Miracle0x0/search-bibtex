import { candidateLinks, formatBibtexText, parseSearchOverride, searchItem } from "./search.mjs";
import { readSettings } from "./settings.mjs";
import { buildUpdatePlan, normalizeCandidatePatch } from "./update.mjs";

import { bindCandidateDrag } from "./candidate-drag.mjs";
import { canToggleTypeInBulk, renderDiff } from "./diff-view.mjs";
import { sourceLabel } from "./sources.mjs";
import { installSplitter } from "./splitter.mjs";

const { item, selectedPdf, prefs, copy, hostBridge, saveSize, onBusyChange, onClose } = window.arguments[0];
const controller = new AbortController();
const titleHeading = document.getElementById("title");
const list = document.getElementById("candidates");
const candidatesCount = document.getElementById("candidates-count");
const preview = document.getElementById("bibtex");
const copyButton = document.getElementById("copy");
const applyButton = document.getElementById("apply-update");
const undoButton = document.getElementById("undo-update");
const updateModeSelect = document.getElementById("update-mode");
const updateStatus = document.getElementById("update-status");
const updateConflicts = document.getElementById("update-conflicts");
const diffList = document.getElementById("diff-list");
const status = document.getElementById("status");
const issues = document.getElementById("issues");
const operationError = document.getElementById("operation-error");
const diffPlaceholder = document.getElementById("diff-placeholder");
const retryButton = document.getElementById("retry");
const resetQueryButton = document.getElementById("reset-query");
const customSearch = document.getElementById("custom-search");
const settingsButton = document.getElementById("open-settings");
const closeButton = document.getElementById("close");
const queryForm = document.getElementById("query-form");
const queryInput = document.getElementById("query-value");
const queryKind = document.getElementById("query-kind");
const queryError = document.getElementById("query-error");
const searchBasis = document.getElementById("search-basis");
const optionLinks = document.getElementById("candidate-links");
const expandedRows = new Set();
const modifier = navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl";
let results = [];
let options = [];
let searching = false;
let searchOverride;
let previewTimer;
let copyTimer;
let sizeTimer;
let resizedSize;

let settings;
let previewRequestSeq = 0;
let selectedCandidateIndex = -1;
let currentCandidateIndex;
let currentPatch;
let currentSnapshot;
let currentPlan;
let lastCommit;
let busy = false;
let selectionState = {
  mode: "overwrite",
  updateItemType: undefined,
  selectedFields: {},
  selectedCreatorRoles: {}
};

window.addEventListener("unload", () => {
  controller.abort();
  clearTimeout(previewTimer);
  clearTimeout(copyTimer);
  clearTimeout(sizeTimer);
  saveResizedSize();
  onClose(window);
}, { once: true });

function saveResizedSize() {
  if (!resizedSize) return;
  saveSize(...resizedSize);
  resizedSize = undefined;
}

window.addEventListener("resize", () => {
  const { innerWidth, innerHeight, windowState, STATE_NORMAL } = window;
  if (windowState !== STATE_NORMAL) return;
  resizedSize = [innerWidth, innerHeight];
  clearTimeout(sizeTimer);
  sizeTimer = setTimeout(saveResizedSize, 150);
});

function closeDialog() {
  if (!busy) window.close();
}

closeButton.addEventListener("click", closeDialog);
for (const type of ["close", "DOMWindowClose"]) {
  window.addEventListener(type, event => {
    if (busy) event.preventDefault();
  });
}

function setOperationError(message = "") {
  operationError.hidden = !message;
  operationError.textContent = message;
}

function updateTitle(snapshot) {
  const schema = hostBridge.schema;
  let value;
  if (snapshot) {
    const mapped = schema.resolveField(snapshot.itemType, "title");
    value = snapshot.fields[mapped] || snapshot.fields.DOI || snapshot.fields.archiveID || snapshot.fields.url;
  } else if (item) {
    value = item.getField("title", false, true) || item.getField("DOI") || item.getField("archiveID") || item.getField("url");
  } else {
    value = selectedPdf.getField("title") || selectedPdf.attachmentFilename;
  }
  const windowTitle = document.querySelector("title");
  if (value) {
    titleHeading.removeAttribute("data-l10n-id");
    titleHeading.textContent = value;
    titleHeading.title = value;
    document.l10n.setAttributes(windowTitle, "search-bibtex-window-item", { item: value });
  } else {
    titleHeading.removeAttribute("title");
    document.l10n.setAttributes(titleHeading, "search-bibtex-unnamed-item");
    document.l10n.setAttributes(windowTitle, "search-bibtex-name");
  }
}

function setSearchStatus(l10nId, tone, args) {
  if (tone) status.dataset.tone = tone;
  else delete status.dataset.tone;
  document.l10n.setAttributes(status, l10nId, args);
}

function setUpdateStatus(l10nId, args, tone = "neutral") {
  if (!l10nId) {
    updateStatus.removeAttribute("data-l10n-id");
    updateStatus.removeAttribute("data-l10n-args");
    delete updateStatus.dataset.tone;
    updateStatus.replaceChildren();
    return;
  }
  updateStatus.dataset.tone = tone;
  document.l10n.setAttributes(updateStatus, l10nId, args);
}

function syncActionButtons() {
  const changes = currentPlan ? countSelectedChanges(currentPlan.diff) : 0;
  applyButton.disabled = busy || !currentPlan?.diff.hasChanges || currentCandidateIndex !== selectedCandidateIndex;
  document.l10n.setAttributes(applyButton, "search-bibtex-apply-update", { count: changes, modifier });
  undoButton.disabled = busy || searching || !lastCommit;
  document.l10n.setAttributes(undoButton, lastCommit ? "search-bibtex-undo-context" : "search-bibtex-undo-update", {
    modifier, count: lastCommit?.count ?? 0, source: lastCommit?.source ?? ""
  });
  copyButton.disabled = !preview.value || busy;
  retryButton.disabled = busy || searching;
  resetQueryButton.disabled = busy || searching;
  for (const control of queryForm.elements) control.disabled = busy || searching;
  closeButton.disabled = busy;
  updateModeSelect.disabled = busy || !currentPatch;
  list.setAttribute("aria-disabled", String(busy || !results.length));
  list.setAttribute("aria-busy", String(busy || searching));
  list.tabIndex = results.length && !busy ? 0 : -1;
  for (const box of diffList.querySelectorAll('input[type="checkbox"]')) {
    box.disabled = busy || box.hasAttribute("data-type-blocked");
  }
}

function clearDiffDisplay() {
  diffList.hidden = true;
  diffList.replaceChildren();
  diffPlaceholder.hidden = false;
  document.l10n.setAttributes(diffPlaceholder, item ? "search-bibtex-update-placeholder" : "search-bibtex-update-not-regular");
  updateConflicts.hidden = true;
  updateConflicts.replaceChildren();
}

function countSelectedChanges(diff) {
  return Number(Boolean(diff.itemType?.selected))
    + diff.fields.filter(field => field.selected).length + diff.creators.filter(creator => creator.selected).length;
}

function buildPlan() {
  return buildUpdatePlan(currentSnapshot, currentPatch, hostBridge.schema, settings.update, selectionState);
}

function toggleChange(kind, key, checked) {
  if (busy) return;
  if (kind === "all") {
    const { diff } = currentPlan;
    const diffs = [diff];
    if (canToggleTypeInBulk(diff.itemType, checked) && diff.itemType.selected !== checked) {
      selectionState.updateItemType = checked;
      diffs.push(buildPlan().diff);
    }
    for (const { fields, creators } of diffs) {
      for (const field of fields) {
        if (field.selectable) selectionState.selectedFields[field.field] = checked;
      }
      for (const creator of creators) {
        if (creator.selectable) selectionState.selectedCreatorRoles[creator.role] = checked;
      }
    }
  } else if (kind === "itemType") {
    selectionState.updateItemType = checked;
  } else if (kind === "field") {
    selectionState.selectedFields[key] = checked;
  } else {
    selectionState.selectedCreatorRoles[key] = checked;
  }
  recomputePlan();
}

function recomputePlan({ preserveStatus = false } = {}) {
  if (!currentPatch || !currentSnapshot) return;
  const plan = buildPlan();
  currentPlan = plan;
  updateConflicts.replaceChildren();
  updateConflicts.hidden = plan.conflicts.length === 0;
  for (const conflict of plan.conflicts) {
    const line = document.createElement("p");
    if (conflict.blocksTypeConversion) {
      document.l10n.setAttributes(line, "search-bibtex-update-type-blocked-conflict", { key: conflict.key });
    } else {
      document.l10n.setAttributes(line, "search-bibtex-update-identifier-conflict", {
        key: conflict.key, existing: conflict.existingValues.join(", "), candidate: conflict.candidateValue
      });
    }
    updateConflicts.append(line);
  }
  renderDiff(diffList, diffPlaceholder, plan, hostBridge.schema, expandedRows, toggleChange);
  if (!preserveStatus) {
    if (plan.diff.hasChanges) {
      setUpdateStatus("search-bibtex-update-ready", { count: countSelectedChanges(plan.diff) }, "ready");
    } else {
      setUpdateStatus("search-bibtex-update-no-changes", undefined, "neutral");
    }
  }
  syncActionButtons();
}

function clearCandidatePreview() {
  ++previewRequestSeq;
  clearTimeout(previewTimer);
  currentCandidateIndex = undefined;
  currentPatch = undefined;
  currentPlan = undefined;
  expandedRows.clear();
  clearDiffDisplay();
  setUpdateStatus();
}

async function refreshCandidatePreview(index, result, { preserveStatus = false } = {}) {
  const seq = ++previewRequestSeq;
  currentCandidateIndex = index;
  selectionState = {
    mode: updateModeSelect.value === "fill-empty" ? "fill-empty" : "overwrite",
    updateItemType: undefined,
    selectedFields: {},
    selectedCreatorRoles: {}
  };
  if (!preserveStatus) setUpdateStatus("search-bibtex-update-parsing");
  const showPreviewProblem = (id, args, tone) => {
    if (preserveStatus) document.l10n.setAttributes(diffPlaceholder, id, args);
    else setUpdateStatus(id, args, tone);
    syncActionButtons();
  };
  try {
    const [parseRes, editRes] = await Promise.all([
      hostBridge.parseBibtex(result.bibtex),
      hostBridge.checkItemEditable(item.libraryID, item.key)
    ]);
    if (seq !== previewRequestSeq || controller.signal.aborted || selectedCandidateIndex !== index) return;

    if (!editRes.ok) {
      showPreviewProblem(`search-bibtex-update-${editRes.reason}`, undefined, "warning");
      return;
    }

    if (!parseRes.ok) {
      if (parseRes.reason === "count") {
        if (parseRes.count === 0) showPreviewProblem("search-bibtex-update-parse-empty", undefined, "warning");
        else showPreviewProblem("search-bibtex-update-parse-multiple", { count: parseRes.count }, "warning");
      } else if (parseRes.reason === "not-regular") {
        showPreviewProblem("search-bibtex-update-parse-non-regular", { itemType: parseRes.itemType }, "warning");
      } else {
        showPreviewProblem("search-bibtex-update-parse-error", { detail: parseRes.message || "" }, "error");
      }
      return;
    }

    currentSnapshot = editRes.snapshot;
    currentPatch = normalizeCandidatePatch(parseRes.parsed, result, result.bibtex);
    recomputePlan({ preserveStatus });
  } catch (error) {
    if (seq !== previewRequestSeq || controller.signal.aborted) return;
    showPreviewProblem("search-bibtex-update-parse-error", { detail: String(error) }, "error");
  }
}

function renderCandidatePlaceholder(l10nId) {
  const placeholder = document.getElementById("candidate-placeholder");
  placeholder.hidden = !l10nId;
  list.hidden = Boolean(l10nId);
  if (l10nId) document.l10n.setAttributes(placeholder, l10nId);
}

function renderCandidateOption(result, index) {
  const option = document.createElement("div");
  option.className = "candidate-item";
  option.id = `candidate-option-${index}`;
  option.setAttribute("role", "option");
  option.setAttribute("aria-selected", "false");
  option.dataset.index = String(index);

  const mainRow = document.createElement("div");
  mainRow.className = "candidate-main";

  const titleWrap = document.createElement("div");
  titleWrap.className = "candidate-title-wrap";
  const rank = document.createElement("span");
  rank.className = "candidate-rank";
  rank.textContent = `#${index + 1}`;
  const titleEl = document.createElement("span");
  titleEl.className = "candidate-title";
  titleEl.textContent = result.title;
  titleEl.title = result.title;
  titleWrap.append(rank, titleEl);

  const badges = document.createElement("div");
  badges.className = "candidate-badges";
  const sourceBadge = document.createElement("span");
  sourceBadge.className = "badge badge-source";
  sourceBadge.dataset.source = result.source;
  sourceBadge.textContent = sourceLabel(result.source);
  const scoreBadge = document.createElement("span");
  scoreBadge.className = "badge badge-score";
  scoreBadge.dataset.scoreTier = result.score >= 0.85 ? "high" : result.score >= 0.6 ? "medium" : "low";
  scoreBadge.textContent = result.score.toFixed(3);
  const scores = Object.fromEntries(Object.entries(result.scoreBreakdown).map(([name, value]) => [name, value.toFixed(3)]));
  document.l10n.setAttributes(scoreBadge, "search-bibtex-score", { ...scores, query: result.matchedQuery });
  badges.append(sourceBadge, scoreBadge);

  mainRow.append(titleWrap, badges);
  option.append(mainRow);

  const metaItems = [];
  if (result.year) {
    const yearEl = document.createElement("span");
    yearEl.className = "candidate-meta-item meta-year";
    yearEl.textContent = String(result.year);
    metaItems.push(yearEl);
  }
  if (result.venue) {
    const venueEl = document.createElement("span");
    venueEl.className = "candidate-meta-item meta-venue";
    venueEl.textContent = result.venue;
    metaItems.push(venueEl);
  }
  if (result.authors?.length) {
    const authorsEl = document.createElement("span");
    authorsEl.className = "candidate-meta-item meta-authors";
    const firstTwo = result.authors.slice(0, 2).join(", ");
    if (result.authors.length > 2) {
      document.l10n.setAttributes(authorsEl, "search-bibtex-authors-more", { authors: firstTwo });
    } else {
      authorsEl.textContent = firstTwo;
    }
    metaItems.push(authorsEl);
  }
  if (result.doi || result.arxivId) {
    const idEl = document.createElement("span");
    idEl.className = "candidate-meta-item meta-id";
    idEl.textContent = result.doi ? `DOI: ${result.doi}` : `arXiv: ${result.arxivId}`;
    metaItems.push(idEl);
  }

  if (metaItems.length) {
    const metaRow = document.createElement("div");
    metaRow.className = "candidate-meta";
    metaRow.append(...metaItems);
    option.append(metaRow);
  }
  return option;
}

function showSearchIssues(errors, { detail = "", settingsFailed = false } = {}) {
  const sourceIssues = document.getElementById("source-issues");
  const searchError = document.getElementById("search-error");
  const summary = document.getElementById("issues-summary");
  const announcement = document.getElementById("issues-announcement");
  sourceIssues.replaceChildren();
  for (const error of errors) {
    const line = document.createElement("li");
    line.textContent = `${sourceLabel(error.source)}: ${error.message}`;
    sourceIssues.append(line);
  }
  sourceIssues.hidden = !errors.length;
  searchError.textContent = detail;
  searchError.hidden = !detail;
  issues.hidden = !errors.length && !detail;
  issues.parentElement.hidden = issues.hidden;
  if (errors.length) {
    document.l10n.setAttributes(announcement, "search-bibtex-source-issues", { count: errors.length });
  } else {
    announcement.removeAttribute("data-l10n-id");
    announcement.removeAttribute("data-l10n-args");
    announcement.replaceChildren();
  }
  if (!issues.hidden) {
    document.l10n.setAttributes(summary, errors.length ? "search-bibtex-source-issues" : "search-bibtex-search-issue", {
      count: errors.length
    });
  } else {
    summary.removeAttribute("data-l10n-id");
    summary.removeAttribute("data-l10n-args");
    summary.replaceChildren();
  }
  issues.open = Boolean(detail);
  settingsButton.hidden = !settingsFailed && !errors.some(error =>
    ["rate-limit", "auth-required", "budget-exhausted"].includes(error.kind));
}

function showSearchBasis(metadata, readPdf) {
  const values = [
    metadata.title,
    metadata.doi && `DOI ${metadata.doi}`,
    metadata.arxivId && `arXiv ${metadata.arxivId}`,
    metadata.year,
    metadata.url
  ].filter(Boolean);
  document.l10n.setAttributes(searchBasis,
    readPdf ? "search-bibtex-basis-pdf" : values.length ? "search-bibtex-basis" : "search-bibtex-basis-pending",
    { values: values.join(" · "), count: values.length });
}

async function runSearch() {
  if (busy || searching) return;
  searching = true;
  showSearchIssues([]);
  setOperationError();
  clearCandidatePreview();
  resetCopyFeedback();
  cancelDrag();
  selectedCandidateIndex = -1;
  results = [];
  options = [];
  preview.value = "";
  document.l10n.setAttributes(preview.labels[0], "search-bibtex-bibtex");
  optionLinks.replaceChildren();
  list.replaceChildren();
  list.removeAttribute("aria-activedescendant");
  candidatesCount.replaceChildren();
  candidatesCount.removeAttribute("data-l10n-id");
  searchBasis.replaceChildren();
  searchBasis.removeAttribute("data-l10n-id");
  setSearchStatus("search-bibtex-searching", "searching");
  renderCandidatePlaceholder("search-bibtex-loading-candidates");
  syncActionButtons();
  let settingsFailed = true;
  try {
    const previousDefault = settings?.update.mode;
    settings = readSettings(prefs);
    settingsFailed = false;
    if (!previousDefault || updateModeSelect.value === previousDefault) updateModeSelect.value = settings.update.mode;
    const response = await searchItem(item, controller.signal, {
      settings,
      selectedPdf,
      fetcher: hostBridge.fetch,
      readPdfFirstPage: hostBridge.readPdfFirstPage,
      override: searchOverride,
      onMetadata: showSearchBasis
    });
    results = response.results;
    showSearchIssues(response.sourceErrors);
    if (!results.length) {
      renderCandidatePlaceholder("search-bibtex-empty-candidates");
      setSearchStatus(response.sourceErrors.length ? "search-bibtex-failed" : "search-bibtex-empty",
        response.sourceErrors.length ? "error" : "empty");
      return;
    }
    options = results.map(renderCandidateOption);
    list.replaceChildren(...options);
    renderCandidatePlaceholder();
    document.l10n.setAttributes(candidatesCount, "search-bibtex-candidates-count", { count: results.length });
    selectCandidate(0, { scroll: false });
  } catch (error) {
    if (controller.signal.aborted) return;
    setSearchStatus("search-bibtex-failed", "error");
    renderCandidatePlaceholder("search-bibtex-search-unavailable");
    showSearchIssues([], { detail: String(error), settingsFailed });
  } finally {
    searching = false;
    if (!controller.signal.aborted) {
      syncActionButtons();
      const focus = document.activeElement;
      if (results.length && (focus === status || focus === document.body)) list.focus({ preventScroll: true });
      else if (focus === status && !results.length) retryButton.focus({ preventScroll: true });
    }
  }
}

function renderCandidateLinks(result) {
  optionLinks.replaceChildren();
  for (const { label, url } of candidateLinks(result)) {
    const link = document.createElement("a");
    link.href = url;
    link.title = url;
    if (label) link.textContent = label;
    else document.l10n.setAttributes(link, "search-bibtex-paper-page");
    link.addEventListener("click", async event => {
      event.preventDefault();
      try {
        await hostBridge.openExternalUrl(url);
      } catch (error) {
        setOperationError(String(error));
      }
    });
    optionLinks.append(link);
  }
}

function selectCandidate(index, { scroll = true, deferPreview = false } = {}) {
  if (busy || !options.length) return;
  const clamped = Math.max(0, Math.min(options.length - 1, index));
  if (clamped === selectedCandidateIndex) return;
  options[selectedCandidateIndex]?.setAttribute("aria-selected", "false");
  selectedCandidateIndex = clamped;
  const selected = options[clamped];
  selected.setAttribute("aria-selected", "true");
  list.setAttribute("aria-activedescendant", selected.id);
  if (scroll) selected.scrollIntoView({ block: "nearest" });

  const result = results[clamped];
  preview.value = formatBibtexText(result.bibtex);
  document.l10n.setAttributes(preview.labels[0], "search-bibtex-preview", {
    position: clamped + 1, count: results.length, source: sourceLabel(result.source)
  });
  renderCandidateLinks(result);
  resetCopyFeedback();
  setSearchStatus("search-bibtex-found", "found", { count: results.length });
  clearCandidatePreview();
  syncActionButtons();
  if (deferPreview) previewTimer = setTimeout(startCandidatePreview, 100);
  else startCandidatePreview();
}

function startCandidatePreview(options) {
  clearTimeout(previewTimer);
  if (item && !busy && selectedCandidateIndex >= 0 && currentCandidateIndex !== selectedCandidateIndex) {
    void refreshCandidatePreview(selectedCandidateIndex, results[selectedCandidateIndex], options);
  }
}

const cancelDrag = bindCandidateDrag(list, {
  signal: controller.signal,
  isBusy: () => busy,
  select: index => selectCandidate(index, { scroll: false, deferPreview: true }),
  finishPreview: startCandidatePreview
});

list.addEventListener("click", event => {
  const option = event.target.closest(".candidate-item");
  if (option) selectCandidate(Number(option.dataset.index), { scroll: false });
});

list.addEventListener("keydown", event => {
  if (event.defaultPrevented || busy || event.ctrlKey || event.metaKey || event.altKey) return;
  const pageStep = 5;
  let next;
  switch (event.key) {
    case "ArrowDown": next = selectedCandidateIndex + 1; break;
    case "ArrowUp": next = selectedCandidateIndex - 1; break;
    case "PageDown": next = selectedCandidateIndex + pageStep; break;
    case "PageUp": next = selectedCandidateIndex - pageStep; break;
    case "Home": next = 0; break;
    case "End": next = results.length - 1; break;
    case "Enter":
      event.preventDefault();
      copyButton.click();
      return;
    default: return;
  }
  event.preventDefault();
  selectCandidate(next);
});

window.addEventListener("keydown", event => {
  if (event.defaultPrevented || event.isComposing) return;
  if (event.key === "Escape") {
    if (event.target.closest?.("select:open")) return;
    event.preventDefault();
    if (busy) return;
    const details = event.target.closest?.("details[open]");
    if (details) {
      details.open = false;
      details.querySelector("summary").focus();
    } else {
      closeDialog();
    }
    return;
  }
  const accel = modifier === "⌘" ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!accel || event.altKey || event.shiftKey || event.repeat) return;
  const key = event.key.toLowerCase();
  let action;
  if (key === "enter" && !event.target.closest?.("#query-form")) action = applyButton;
  else if (key === "c" && event.target === list && window.getSelection().isCollapsed) action = copyButton;
  else if (key === "z" && !event.target.matches?.("input:not([type=checkbox]), select, textarea") &&
    !event.target.isContentEditable) action = undoButton;
  if (action && !action.disabled) {
    event.preventDefault();
    action.click();
  }
});

function resetCopyFeedback() {
  clearTimeout(copyTimer);
  document.l10n.setAttributes(copyButton, "search-bibtex-copy", { modifier });
}

copyButton.addEventListener("click", () => {
  try {
    copy(preview.value);
    setOperationError();
    setSearchStatus("search-bibtex-copied", "copied");
    document.l10n.setAttributes(copyButton, "search-bibtex-copy-confirmed", { modifier });
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      resetCopyFeedback();
      if (status.dataset.l10nId === "search-bibtex-copied") {
        setSearchStatus("search-bibtex-found", "found", { count: results.length });
      }
    }, 1800);
  } catch (error) {
    setOperationError(String(error));
  }
});

function clearQueryError() {
  queryError.hidden = true;
  queryInput.removeAttribute("aria-invalid");
  queryInput.removeAttribute("aria-describedby");
}

function setSearchOverride(query) {
  searchOverride = query;
  resetQueryButton.hidden = !query;
  document.l10n.setAttributes(customSearch.querySelector("summary"),
    query ? "search-bibtex-custom-query-active" : "search-bibtex-custom-search");
}

function searchFromControls() {
  status.focus({ preventScroll: true });
  void runSearch();
}

resetQueryButton.addEventListener("click", () => {
  queryInput.value = "";
  clearQueryError();
  setSearchOverride(undefined);
  customSearch.open = false;
  searchFromControls();
});

queryForm.addEventListener("input", clearQueryError);
queryForm.addEventListener("submit", event => {
  event.preventDefault();
  if (busy || searching) return;
  const text = queryInput.value.trim();
  const query = text && parseSearchOverride(queryKind.value, text);
  if (text && !query) {
    queryInput.setAttribute("aria-invalid", "true");
    queryInput.setAttribute("aria-describedby", queryError.id);
    queryError.hidden = false;
    document.l10n.setAttributes(queryError, `search-bibtex-query-invalid-${queryKind.value}`);
    queryInput.focus();
    return;
  }
  clearQueryError();
  setSearchOverride(query || undefined);
  customSearch.open = false;
  searchFromControls();
});
retryButton.addEventListener("click", searchFromControls);
settingsButton.addEventListener("click", async () => {
  try {
    await hostBridge.openPreferences();
  } catch (error) {
    setOperationError(String(error));
  }
});

updateModeSelect.addEventListener("change", () => {
  selectionState = {
    mode: updateModeSelect.value === "fill-empty" ? "fill-empty" : "overwrite",
    updateItemType: undefined, selectedFields: {}, selectedCreatorRoles: {}
  };
  recomputePlan();
});

function setTransaction(button, operation) {
  busy = Boolean(operation);
  onBusyChange(busy);
  button.setAttribute("aria-busy", String(busy));
  if (busy) {
    setOperationError();
    cancelDrag();
    setUpdateStatus(`search-bibtex-update-${operation}`, undefined, "working");
  }
  syncActionButtons();
}

function transactionError(reason, detail) {
  setUpdateStatus(reason, { detail }, "error");
}

async function conflictLabels(conflicts) {
  const typeLabel = conflicts.some(conflict => conflict.kind === "itemType")
    ? await document.l10n.formatValue("search-bibtex-diff-item-type") : undefined;
  return conflicts.map(conflict => ({
    ...conflict, label: conflict.kind === "itemType" ? typeLabel : conflict.label
  }));
}

applyButton.addEventListener("click", async () => {
  if (busy || !currentPlan?.diff.hasChanges || selectedCandidateIndex !== currentCandidateIndex) return;
  const expectedPlan = currentPlan;
  const appliedCount = countSelectedChanges(expectedPlan.diff);
  const source = results[selectedCandidateIndex].source;
  setTransaction(applyButton, "applying");
  try {
    const res = await hostBridge.applyUpdateTransaction({
      libraryID: item.libraryID,
      itemKey: item.key,
      patch: currentPatch,
      settings: settings.update,
      selection: selectionState,
      expectedPlan
    });
    if (controller.signal.aborted) return;
    if (res.ok) {
      lastCommit = { record: res.committed, count: appliedCount, source: sourceLabel(source) };
      currentSnapshot = res.snapshot;
      updateTitle(res.snapshot);
      setUpdateStatus("search-bibtex-update-applied", { count: appliedCount }, "success");
      recomputePlan({ preserveStatus: true });
    } else if (res.reason === "conflict") {
      currentSnapshot = res.snapshot;
      const labels = await conflictLabels(res.conflicts);
      if (controller.signal.aborted) return;
      setUpdateStatus("search-bibtex-update-external-conflict", { fields: labels.map(c => c.label).join(", ") }, "warning");
      recomputePlan({ preserveStatus: true });
    } else if (res.reason === "no-changes") {
      currentSnapshot = res.snapshot;
      recomputePlan();
    } else if (["readonly", "deleted", "not-regular"].includes(res.reason)) {
      currentPlan = undefined;
      clearDiffDisplay();
      setUpdateStatus(`search-bibtex-update-${res.reason}`, undefined, "warning");
    } else {
      transactionError("search-bibtex-update-tx-failed", res.message || res.reason);
      if (res.snapshot) {
        currentSnapshot = res.snapshot;
        recomputePlan({ preserveStatus: true });
      }
    }
  } catch (error) {
    if (!controller.signal.aborted) transactionError("search-bibtex-update-tx-failed", String(error?.message || error));
  } finally {
    setTransaction(applyButton);
  }
});

async function showUndoConflicts(undoPlan) {
  const labels = await conflictLabels(undoPlan.conflicts);
  if (controller.signal.aborted) return;
  const external = labels.filter(conflict => !conflict.blockedByType).map(conflict => conflict.label);
  const linked = labels.filter(conflict => conflict.blockedByType).map(conflict => conflict.label);
  const args = {
    undone: undoPlan.reverted.length, conflicts: external.join(", "), linked: linked.join(", "),
    externalCount: external.length, linkedCount: linked.length
  };
  setUpdateStatus(undoPlan.status === "partial" ? "search-bibtex-undo-partial" : "search-bibtex-undo-all-conflicted",
    args, "warning");
}

undoButton.addEventListener("click", async () => {
  if (busy || searching || !lastCommit) return;
  const restartPreview = selectedCandidateIndex >= 0 && !currentPatch;
  if (restartPreview) clearCandidatePreview();
  setTransaction(undoButton, "undoing");
  try {
    const res = await hostBridge.undoUpdateTransaction({ committed: lastCommit.record });
    if (controller.signal.aborted) return;
    if (res.ok) {
      lastCommit = undefined;
      currentSnapshot = res.snapshot;
      updateTitle(res.snapshot);
      if (res.status === "partial") await showUndoConflicts(res);
      else setUpdateStatus("search-bibtex-undo-applied", { count: res.reverted.length }, "success");
      if (!controller.signal.aborted) recomputePlan({ preserveStatus: true });
    } else if (res.reason === "all-conflicted") {
      currentSnapshot = res.snapshot;
      await showUndoConflicts(res.undoPlan);
      if (!controller.signal.aborted) recomputePlan({ preserveStatus: true });
    } else if (["readonly", "deleted", "not-regular"].includes(res.reason)) {
      setUpdateStatus(`search-bibtex-update-${res.reason}`, undefined, "warning");
    } else {
      transactionError("search-bibtex-undo-failed", res.message || res.reason);
    }
  } catch (error) {
    if (!controller.signal.aborted) transactionError("search-bibtex-undo-failed", String(error?.message || error));
  } finally {
    setTransaction(undoButton);
    if (restartPreview && !controller.signal.aborted) startCandidatePreview({ preserveStatus: true });
  }
});

function showSplitterError(error) {
  setOperationError(String(error));
}

installSplitter(document.getElementById("workspace-splitter"), prefs,
  { axis: "x", initial: 41, min: 27, max: 60, property: "--left-size", onSaveError: showSplitterError });
installSplitter(document.getElementById("bibtex-splitter"), prefs,
  { axis: "y", initial: 57, min: 25, max: 75, property: "--candidate-size", onSaveError: showSplitterError });
updateTitle();
document.l10n.setAttributes(copyButton, "search-bibtex-copy", { modifier });
void runSearch();
