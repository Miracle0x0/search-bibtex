import { formatBibtexText, searchItem } from "./search.mjs";
import { readSettings } from "./settings.mjs";
import { buildUpdatePlan, normalizeCandidatePatch } from "./update.mjs";

const { item, prefs, copy, hostBridge, onClose } = window.arguments[0];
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

const SOURCE_LABELS = {
  usenix: "USENIX",
  dblp: "DBLP",
  arxiv: "arXiv",
  crossref: "Crossref",
  openalex: "OpenAlex",
  doi: "DOI",
  "semantic-scholar": "Semantic Scholar"
};

const LINKED_REASON_L10N = {
  moved: "search-bibtex-diff-linked-moved",
  cleared: "search-bibtex-diff-linked-cleared",
  "role-remapped": "search-bibtex-diff-linked-role",
  "arxiv-preserved": "search-bibtex-diff-linked-arxiv-preserved",
  "publisher-cleared": "search-bibtex-diff-linked-publisher-cleared"
};

window.addEventListener("unload", () => {
  lastCommit = undefined;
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
  const hasReadyChanges = Boolean(
    !busy &&
    currentPlan &&
    currentCandidateIndex === selectedCandidateIndex &&
    currentPlan.diff.hasChanges
  );
  applyButton.disabled = !hasReadyChanges;
  undoButton.disabled = busy || !lastCommit;
  updateModeSelect.disabled = busy || !currentPatch;
  for (const box of diffList.querySelectorAll('input[type="checkbox"]')) {
    box.disabled = busy;
  }
}

function clearDiffDisplay() {
  diffList.replaceChildren();
  updateConflicts.hidden = true;
  updateConflicts.replaceChildren();
}
function renderValueCell(value, roleClass) {
  const cell = document.createElement("span");
  cell.className = roleClass ? `diff-value ${roleClass}` : "diff-value";
  if (value) {
    cell.textContent = value;
  } else {
    cell.classList.add("diff-empty");
    document.l10n.setAttributes(cell, "search-bibtex-diff-empty");
  }
  return cell;
}

function countSelectedChanges(diff) {
  let count = diff.itemType?.selected ? 1 : 0;
  count += diff.fields.filter(field => field.selected).length;
  count += diff.creators.filter(creator => creator.selected).length;
  return count;
}

function renderPlan(plan, { preserveStatus = false } = {}) {
  currentPlan = plan;
  clearDiffDisplay();

  if (plan.conflicts.length || plan.itemTypeOption?.blockedByConflict) {
    updateConflicts.hidden = false;
    for (const conflict of plan.conflicts) {
      const line = document.createElement("p");
      if (conflict.blocksTypeConversion) {
        document.l10n.setAttributes(line, "search-bibtex-update-type-blocked-conflict", {
          key: conflict.key
        });
      } else {
        document.l10n.setAttributes(line, "search-bibtex-update-identifier-conflict", {
          key: conflict.key,
          existing: conflict.existingValues.join(", "),
          candidate: conflict.candidateValue
        });
      }
      updateConflicts.append(line);
    }
  }

  const makeRow = ({ kind, key, changeKind, labelText, labelL10nId, noteL10nId, before, after, selectable, checked, linked, onToggle }) => {
    const row = document.createElement("label");
    row.className = "diff-row";
    if (linked) row.classList.add("linked");
    if (selectable && !checked) row.classList.add("unchecked");
    row.dataset.diffKind = kind;
    row.dataset.diffKey = key;
    if (changeKind) row.dataset.changeKind = changeKind;

    const slot = document.createElement("span");
    slot.className = "diff-check-slot";
    if (selectable) {
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = checked;
      checkbox.addEventListener("change", () => onToggle(checkbox.checked));
      slot.append(checkbox);
    } else {
      const marker = document.createElement("span");
      marker.className = "diff-linked-icon";
      marker.setAttribute("aria-hidden", "true");
      marker.textContent = "↳";
      slot.append(marker);
    }

    const fieldCell = document.createElement("span");
    fieldCell.className = "diff-field";
    if (labelL10nId) {
      const labelSpan = document.createElement("span");
      document.l10n.setAttributes(labelSpan, labelL10nId);
      fieldCell.append(labelSpan);
    } else {
      fieldCell.textContent = labelText;
    }
    if (noteL10nId) {
      const note = document.createElement("span");
      note.className = "diff-note";
      document.l10n.setAttributes(note, noteL10nId);
      fieldCell.append(note);
    }

    row.append(slot, fieldCell, renderValueCell(before, "diff-before"), renderValueCell(after, "diff-after"));
    diffList.append(row);
  };

  const hasDiffRows = Boolean(plan.diff.itemType || plan.diff.fields.length || plan.diff.creators.length);
  if (hasDiffRows) {
    const header = document.createElement("div");
    header.className = "diff-row diff-header";
    const spacer = document.createElement("span");
    spacer.className = "diff-check-slot";
    const fieldCol = document.createElement("span");
    document.l10n.setAttributes(fieldCol, "search-bibtex-diff-field");
    const beforeCol = document.createElement("span");
    document.l10n.setAttributes(beforeCol, "search-bibtex-diff-before");
    const afterCol = document.createElement("span");
    document.l10n.setAttributes(afterCol, "search-bibtex-diff-after");
    header.append(spacer, fieldCol, beforeCol, afterCol);
    diffList.append(header);
  } else {
    const empty = document.createElement("p");
    empty.className = "diff-empty-list";
    document.l10n.setAttributes(empty, "search-bibtex-diff-empty-list");
    diffList.append(empty);
  }
  if (plan.diff.itemType) {
    const typeChange = plan.diff.itemType;
    makeRow({
      kind: "itemType",
      key: "itemType",
      changeKind: "type",
      labelL10nId: "search-bibtex-diff-item-type",
      noteL10nId: typeChange.isDowngradeToPreprint ? "search-bibtex-diff-downgrade-hint" : undefined,
      before: typeChange.beforeLabel,
      after: typeChange.afterLabel,
      selectable: typeChange.selectable,
      checked: typeChange.selected,
      linked: false,
      onToggle: checked => {
        selectionState.updateItemType = checked;
        recomputePlan();
      }
    });
  }

  for (const field of plan.diff.fields) {
    makeRow({
      kind: "field",
      key: field.field,
      changeKind: field.kind,
      labelText: field.label,
      noteL10nId: field.reason ? LINKED_REASON_L10N[field.reason] : undefined,
      before: field.before,
      after: field.after,
      selectable: field.selectable,
      checked: field.selected,
      linked: field.linkedToItemType,
      onToggle: checked => {
        selectionState.selectedFields[field.field] = checked;
        recomputePlan();
      }
    });
  }

  for (const creator of plan.diff.creators) {
    makeRow({
      kind: "creator",
      key: creator.role,
      changeKind: creator.kind,
      labelText: creator.label,
      noteL10nId: creator.reason ? LINKED_REASON_L10N[creator.reason] : undefined,
      before: creator.beforeText,
      after: creator.afterText,
      selectable: creator.selectable,
      checked: creator.selected,
      linked: creator.linkedToItemType,
      onToggle: checked => {
        selectionState.selectedCreatorRoles[creator.role] = checked;
        recomputePlan();
      }
    });
  }

  if (!preserveStatus) {
    if (plan.diff.hasChanges) {
      setUpdateStatus("search-bibtex-update-ready", { count: countSelectedChanges(plan.diff) }, "ready");
    } else {
      setUpdateStatus("search-bibtex-update-no-changes", undefined, "neutral");
    }
  }
  syncActionButtons();
}

function recomputePlan(options) {
  if (!hostBridge) {
    throw new Error("Search BibTeX host bridge is missing.");
  }
  if (!currentPatch || !currentSnapshot) return;
  const plan = buildUpdatePlan(
    currentSnapshot,
    currentPatch,
    hostBridge.schema,
    settings.update,
    selectionState
  );
  renderPlan(plan, options);
}

async function refreshCandidatePreview(index, result) {
  if (!hostBridge) {
    throw new Error("Search BibTeX host bridge is missing.");
  }
  const seq = ++previewRequestSeq;
  currentCandidateIndex = index;
  currentPatch = undefined;
  currentPlan = undefined;
  selectionState = {
    mode: updateModeSelect.value === "fill-empty" ? "fill-empty" : "overwrite",
    updateItemType: undefined,
    selectedFields: {},
    selectedCreatorRoles: {}
  };
  clearDiffDisplay();
  syncActionButtons();

  setUpdateStatus("search-bibtex-update-parsing", undefined, "neutral");
  try {
    const [parseRes, editRes] = await Promise.all([
      hostBridge.parseBibtex(result.bibtex),
      hostBridge.checkItemEditable(item.libraryID, item.key)
    ]);
    if (seq !== previewRequestSeq || controller.signal.aborted || selectedCandidateIndex !== index) return;

    if (!editRes.ok) {
      setUpdateStatus(`search-bibtex-update-${editRes.reason}`, undefined, "warning");
      syncActionButtons();
      return;
    }

    if (!parseRes.ok) {
      if (parseRes.reason === "count") {
        if (parseRes.count === 0) setUpdateStatus("search-bibtex-update-parse-empty", undefined, "warning");
        else setUpdateStatus("search-bibtex-update-parse-multiple", { count: parseRes.count }, "warning");
      } else if (parseRes.reason === "not-regular") {
        setUpdateStatus("search-bibtex-update-parse-non-regular", { itemType: parseRes.itemType }, "warning");
      } else {
        setUpdateStatus("search-bibtex-update-parse-error", { detail: parseRes.message || "" }, "error");
      }
      syncActionButtons();
      return;
    }

    currentSnapshot = editRes.snapshot;
    currentPatch = normalizeCandidatePatch(parseRes.parsed, result, result.bibtex);
    recomputePlan();
  } catch (error) {
    if (seq !== previewRequestSeq || controller.signal.aborted) return;
    setUpdateStatus("search-bibtex-update-parse-error", { detail: String(error) }, "error");
    syncActionButtons();
  }
}

function renderCandidatePlaceholder(l10nId) {
  list.replaceChildren();
  const placeholder = document.createElement("p");
  placeholder.className = "candidate-placeholder";
  document.l10n.setAttributes(placeholder, l10nId);
  list.append(placeholder);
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
  titleWrap.append(rank, titleEl);

  const badges = document.createElement("div");
  badges.className = "candidate-badges";
  const sourceBadge = document.createElement("span");
  sourceBadge.className = "badge badge-source";
  sourceBadge.dataset.source = result.source;
  sourceBadge.textContent = SOURCE_LABELS[result.source] ?? result.source;
  const scoreBadge = document.createElement("span");
  scoreBadge.className = "badge badge-score";
  scoreBadge.dataset.scoreTier = result.score >= 0.85 ? "high" : result.score >= 0.6 ? "medium" : "low";
  scoreBadge.textContent = result.score.toFixed(3);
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
async function load() {
  if (!hostBridge) {
    throw new Error("Search BibTeX host bridge is missing.");
  }
  settings = readSettings(prefs);
  updateModeSelect.value = settings.update.mode;
  selectionState.mode = settings.update.mode;
  const itemTitle = item.getField("title", false, true) || item.getField("DOI");
  titleHeading.textContent = itemTitle;
  titleHeading.title = itemTitle;
  renderCandidatePlaceholder("search-bibtex-loading-candidates");

  const { results, sourceErrors } = await searchItem(item, controller.signal, {
    settings,
    fetcher: hostBridge.fetch,
    readPdfFirstPage: hostBridge.readPdfFirstPage
  });
  if (sourceErrors.length) {
    showError(sourceErrors.map(error => `${error.source}: ${error.message}`).join("\n"));
  }
  if (!results.length) {
    renderCandidatePlaceholder("search-bibtex-empty-candidates");
    setSearchStatus(
      sourceErrors.length ? "search-bibtex-failed" : "search-bibtex-empty",
      sourceErrors.length ? "error" : "empty"
    );
    return;
  }

  const options = results.map((result, index) => renderCandidateOption(result, index));
  list.replaceChildren(...options);
  list.setAttribute("aria-disabled", "false");
  document.l10n.setAttributes(candidatesCount, "search-bibtex-candidates-count", { count: results.length });

  const previewLabel = preview.labels[0];
  let displayedIndex;
  let pendingFrame;
  let lastPointer;
  let fallbackOption;

  function updatePreview() {
    const index = selectedCandidateIndex;
    if (index < 0 || index === displayedIndex) return;
    displayedIndex = index;
    const result = results[index];
    preview.value = formatBibtexText(result.bibtex);
    document.l10n.setAttributes(previewLabel, "search-bibtex-preview", {
      position: index + 1, count: results.length, source: result.source
    });
    setSearchStatus("search-bibtex-found", "found", { count: results.length });
    void refreshCandidatePreview(index, result);
  }

  function selectCandidate(index, { scroll = true } = {}) {
    const clamped = Math.max(0, Math.min(results.length - 1, index));
    if (clamped === selectedCandidateIndex) return;
    if (selectedCandidateIndex >= 0 && options[selectedCandidateIndex]) {
      options[selectedCandidateIndex].setAttribute("aria-selected", "false");
    }
    selectedCandidateIndex = clamped;
    const selectedEl = options[clamped];
    selectedEl.setAttribute("aria-selected", "true");
    list.setAttribute("aria-activedescendant", selectedEl.id);
    if (scroll && typeof selectedEl.scrollIntoView === "function") {
      selectedEl.scrollIntoView({ block: "nearest" });
    }
    updatePreview();
  }

  function optionFromEvent(event) {
    return event.target?.closest?.(".candidate-item");
  }

  list.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    list.focus({ preventScroll: true });
    const option = optionFromEvent(event);
    if (option) {
      selectCandidate(Number(option.dataset.index), { scroll: false });
    }
  });

  list.addEventListener("pointermove", event => {
    if (!(event.buttons & 1)) return;
    lastPointer = { x: event.clientX, y: event.clientY };
    fallbackOption = optionFromEvent(event);
    if (pendingFrame !== undefined) return;
    pendingFrame = requestAnimationFrame(() => {
      pendingFrame = undefined;
      const hit = lastPointer
        ? document.elementFromPoint(lastPointer.x, lastPointer.y)?.closest?.(".candidate-item")
        : undefined;
      const target = hit ?? fallbackOption;
      if (target) {
        selectCandidate(Number(target.dataset.index), { scroll: false });
      }
    });
  });

  list.addEventListener("click", event => {
    const option = optionFromEvent(event);
    if (option) {
      selectCandidate(Number(option.dataset.index), { scroll: false });
    }
  });
  list.addEventListener("keydown", event => {
    const pageStep = 5;
    let next;
    switch (event.key) {
      case "ArrowDown": next = selectedCandidateIndex + 1; break;
      case "ArrowUp": next = selectedCandidateIndex - 1; break;
      case "PageDown": next = selectedCandidateIndex + pageStep; break;
      case "PageUp": next = selectedCandidateIndex - pageStep; break;
      case "Home": next = 0; break;
      case "End": next = results.length - 1; break;
      default: return;
    }
    event.preventDefault();
    selectCandidate(next);
  });

  selectCandidate(0, { scroll: false });
  list.focus();
  copyButton.disabled = false;
  copyButton.addEventListener("click", () => {
    try {
      copy(preview.value);
      setSearchStatus("search-bibtex-copied", "copied");
    } catch (error) {
      showError(String(error));
    }
  });

  updateModeSelect.addEventListener("change", () => {
    selectionState.mode = updateModeSelect.value === "fill-empty" ? "fill-empty" : "overwrite";
    selectionState.updateItemType = undefined;
    selectionState.selectedFields = {};
    selectionState.selectedCreatorRoles = {};
    recomputePlan();
  });

  applyButton.addEventListener("click", async () => {
    if (busy || !currentPlan || !currentPatch || selectedCandidateIndex !== currentCandidateIndex) return;
    const expectedPlan = currentPlan;
    const appliedCount = countSelectedChanges(expectedPlan.diff);
    busy = true;
    syncActionButtons();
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
        lastCommit = res.committed;
        currentSnapshot = res.snapshot;
        const nextTitle = res.snapshot.fields.title || res.snapshot.fields.caseName || res.snapshot.fields.DOI || titleHeading.textContent;
        titleHeading.textContent = nextTitle;
        titleHeading.title = nextTitle;
        setUpdateStatus("search-bibtex-update-applied", { count: appliedCount }, "success");
        recomputePlan({ preserveStatus: true });
      } else if (res.reason === "conflict") {
        currentSnapshot = res.snapshot;
        const itemTypeLabel = res.conflicts.some(c => c.kind === "itemType")
          ? await document.l10n.formatValue("search-bibtex-diff-item-type")
          : undefined;
        if (controller.signal.aborted) return;
        setUpdateStatus("search-bibtex-update-external-conflict", {
          fields: res.conflicts.map(c => (c.kind === "itemType" ? itemTypeLabel : c.label)).join(", ")
        }, "warning");
        recomputePlan({ preserveStatus: true });
      } else if (res.reason === "no-changes") {
        currentSnapshot = res.snapshot;
        recomputePlan();
      } else if (res.reason === "readonly" || res.reason === "deleted" || res.reason === "not-regular") {
        currentPlan = undefined;
        clearDiffDisplay();
        setUpdateStatus(`search-bibtex-update-${res.reason}`, undefined, "warning");
      } else {
        const msg = res.message || res.reason || "";
        showError(msg);
        setUpdateStatus("search-bibtex-update-tx-failed", { detail: msg }, "error");
        if (res.snapshot) {
          currentSnapshot = res.snapshot;
          recomputePlan({ preserveStatus: true });
        }
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        const msg = String(error?.message || error);
        showError(msg);
        setUpdateStatus("search-bibtex-update-tx-failed", { detail: msg }, "error");
      }
    } finally {
      busy = false;
      syncActionButtons();
    }
  });
  undoButton.addEventListener("click", async () => {
    if (busy || !lastCommit) return;
    busy = true;
    syncActionButtons();
    try {
      const res = await hostBridge.undoUpdateTransaction({ committed: lastCommit });
      if (controller.signal.aborted) return;
      if (res.ok) {
        lastCommit = undefined;
        currentSnapshot = res.snapshot;
        const nextTitle = res.snapshot.fields.title || res.snapshot.fields.caseName || res.snapshot.fields.DOI || titleHeading.textContent;
        titleHeading.textContent = nextTitle;
        titleHeading.title = nextTitle;
        if (res.status === "partial") {
          setUpdateStatus("search-bibtex-undo-partial", {
            undone: res.reverted.length,
            conflicts: res.conflicts.map(c => c.label).join(", ")
          }, "warning");
        } else {
          setUpdateStatus("search-bibtex-undo-applied", { count: res.reverted.length }, "success");
        }
        recomputePlan({ preserveStatus: true });
      } else if (res.reason === "all-conflicted") {
        currentSnapshot = res.snapshot;
        setUpdateStatus("search-bibtex-undo-all-conflicted", {
          conflicts: res.undoPlan.conflicts.map(c => c.label).join(", ")
        }, "warning");
        recomputePlan({ preserveStatus: true });
      } else if (res.reason === "readonly" || res.reason === "deleted" || res.reason === "not-regular") {
        setUpdateStatus(`search-bibtex-update-${res.reason}`, undefined, "warning");
      } else {
        const msg = res.message || res.reason || "";
        showError(msg);
        setUpdateStatus("search-bibtex-undo-failed", { detail: msg }, "error");
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        const msg = String(error?.message || error);
        showError(msg);
        setUpdateStatus("search-bibtex-undo-failed", { detail: msg }, "error");
      }
    } finally {
      busy = false;
      syncActionButtons();
    }
  });
}

load().catch(error => {
  if (controller.signal.aborted) return;
  setSearchStatus("search-bibtex-failed", "error");
  showError(String(error));
});
