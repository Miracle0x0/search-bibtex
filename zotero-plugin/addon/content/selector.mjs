import { formatBibtexText, searchItem } from "./search.mjs";
import { readSettings } from "./settings.mjs";
import { buildUpdatePlan, normalizeCandidatePatch } from "./update.mjs";

const { item, prefs, copy, hostBridge, onClose } = window.arguments[0];
const controller = new AbortController();
const titleHeading = document.getElementById("title");
const list = document.getElementById("candidates");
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

function setUpdateStatus(l10nId, args) {
  if (!l10nId) {
    updateStatus.removeAttribute("data-l10n-id");
    updateStatus.removeAttribute("data-l10n-args");
    updateStatus.replaceChildren();
    return;
  }
  document.l10n.setAttributes(updateStatus, l10nId, args);
}

function syncActionButtons() {
  const hasReadyChanges = Boolean(
    !busy &&
    currentPlan &&
    currentCandidateIndex === list.selectedIndex &&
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

function renderValueCell(value) {
  const cell = document.createElement("span");
  cell.className = "diff-value";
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

  const makeRow = ({ kind, key, labelText, labelL10nId, noteL10nId, before, after, selectable, checked, linked, onToggle }) => {
    const row = document.createElement("label");
    row.className = linked ? "diff-row linked" : "diff-row";
    row.dataset.diffKind = kind;
    row.dataset.diffKey = key;

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = checked;
    if (!selectable) {
      checkbox.disabled = true;
      checkbox.hidden = true;
    } else {
      checkbox.addEventListener("change", () => onToggle(checkbox.checked));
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

    row.append(checkbox, fieldCell, renderValueCell(before), renderValueCell(after));
    diffList.append(row);
  };

  if (plan.diff.itemType || plan.diff.fields.length || plan.diff.creators.length) {
    const header = document.createElement("div");
    header.className = "diff-row diff-header";
    const spacer = document.createElement("span");
    const fieldCol = document.createElement("span");
    document.l10n.setAttributes(fieldCol, "search-bibtex-diff-field");
    const beforeCol = document.createElement("span");
    document.l10n.setAttributes(beforeCol, "search-bibtex-diff-before");
    const afterCol = document.createElement("span");
    document.l10n.setAttributes(afterCol, "search-bibtex-diff-after");
    header.append(spacer, fieldCol, beforeCol, afterCol);
    diffList.append(header);
  }

  if (plan.diff.itemType) {
    const typeChange = plan.diff.itemType;
    makeRow({
      kind: "itemType",
      key: "itemType",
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
      setUpdateStatus("search-bibtex-update-ready", { count: countSelectedChanges(plan.diff) });
    } else {
      setUpdateStatus("search-bibtex-update-no-changes");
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

  setUpdateStatus("search-bibtex-update-parsing");

  try {
    const [parseRes, editRes] = await Promise.all([
      hostBridge.parseBibtex(result.bibtex),
      hostBridge.checkItemEditable(item.libraryID, item.key)
    ]);
    if (seq !== previewRequestSeq || controller.signal.aborted || list.selectedIndex !== index) return;

    if (!editRes.ok) {
      setUpdateStatus(`search-bibtex-update-${editRes.reason}`);
      syncActionButtons();
      return;
    }

    if (!parseRes.ok) {
      if (parseRes.reason === "count") {
        if (parseRes.count === 0) setUpdateStatus("search-bibtex-update-parse-empty");
        else setUpdateStatus("search-bibtex-update-parse-multiple", { count: parseRes.count });
      } else if (parseRes.reason === "not-regular") {
        setUpdateStatus("search-bibtex-update-parse-non-regular", { itemType: parseRes.itemType });
      } else {
        setUpdateStatus("search-bibtex-update-parse-error", { detail: parseRes.message || "" });
      }
      syncActionButtons();
      return;
    }

    currentSnapshot = editRes.snapshot;
    currentPatch = normalizeCandidatePatch(parseRes.parsed, result, result.bibtex);
    recomputePlan();
  } catch (error) {
    if (seq !== previewRequestSeq || controller.signal.aborted) return;
    setUpdateStatus("search-bibtex-update-parse-error", { detail: String(error) });
    syncActionButtons();
  }
}

async function load() {
  if (!hostBridge) {
    throw new Error("Search BibTeX host bridge is missing.");
  }
  settings = readSettings(prefs);
  updateModeSelect.value = settings.update.mode;
  selectionState.mode = settings.update.mode;
  titleHeading.textContent = item.getField("title", false, true) || item.getField("DOI");

  const { results, sourceErrors } = await searchItem(item, controller.signal, { settings });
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
    void refreshCandidatePreview(index, result);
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

  updateModeSelect.addEventListener("change", () => {
    selectionState.mode = updateModeSelect.value === "fill-empty" ? "fill-empty" : "overwrite";
    selectionState.updateItemType = undefined;
    selectionState.selectedFields = {};
    selectionState.selectedCreatorRoles = {};
    recomputePlan();
  });

  applyButton.addEventListener("click", async () => {
    if (busy || !currentPlan || !currentPatch || list.selectedIndex !== currentCandidateIndex) return;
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
        titleHeading.textContent = res.snapshot.fields.title || res.snapshot.fields.caseName || res.snapshot.fields.DOI || titleHeading.textContent;
        setUpdateStatus("search-bibtex-update-applied", { count: appliedCount });
        recomputePlan({ preserveStatus: true });
      } else if (res.reason === "conflict") {
        currentSnapshot = res.snapshot;
        const itemTypeLabel = res.conflicts.some(c => c.kind === "itemType")
          ? await document.l10n.formatValue("search-bibtex-diff-item-type")
          : undefined;
        if (controller.signal.aborted) return;
        setUpdateStatus("search-bibtex-update-external-conflict", {
          fields: res.conflicts.map(c => (c.kind === "itemType" ? itemTypeLabel : c.label)).join(", ")
        });
        recomputePlan({ preserveStatus: true });
      } else if (res.reason === "no-changes") {
        currentSnapshot = res.snapshot;
        recomputePlan();
      } else if (res.reason === "readonly" || res.reason === "deleted" || res.reason === "not-regular") {
        currentPlan = undefined;
        clearDiffDisplay();
        setUpdateStatus(`search-bibtex-update-${res.reason}`);
      } else {
        const msg = res.message || res.reason || "";
        showError(msg);
        setUpdateStatus("search-bibtex-update-tx-failed", { detail: msg });
        if (res.snapshot) {
          currentSnapshot = res.snapshot;
          recomputePlan({ preserveStatus: true });
        }
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        const msg = String(error?.message || error);
        showError(msg);
        setUpdateStatus("search-bibtex-update-tx-failed", { detail: msg });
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
        titleHeading.textContent = res.snapshot.fields.title || res.snapshot.fields.caseName || res.snapshot.fields.DOI || titleHeading.textContent;
        if (res.status === "partial") {
          setUpdateStatus("search-bibtex-undo-partial", {
            undone: res.reverted.length,
            conflicts: res.conflicts.map(c => c.label).join(", ")
          });
        } else {
          setUpdateStatus("search-bibtex-undo-applied", { count: res.reverted.length });
        }
        recomputePlan({ preserveStatus: true });
      } else if (res.reason === "all-conflicted") {
        currentSnapshot = res.snapshot;
        setUpdateStatus("search-bibtex-undo-all-conflicted", {
          conflicts: res.undoPlan.conflicts.map(c => c.label).join(", ")
        });
        recomputePlan({ preserveStatus: true });
      } else if (res.reason === "readonly" || res.reason === "deleted" || res.reason === "not-regular") {
        setUpdateStatus(`search-bibtex-update-${res.reason}`);
      } else {
        const msg = res.message || res.reason || "";
        showError(msg);
        setUpdateStatus("search-bibtex-undo-failed", { detail: msg });
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        const msg = String(error?.message || error);
        showError(msg);
        setUpdateStatus("search-bibtex-undo-failed", { detail: msg });
      }
    } finally {
      busy = false;
      syncActionButtons();
    }
  });
}

load().catch(error => {
  if (controller.signal.aborted) return;
  document.l10n.setAttributes(status, "search-bibtex-failed");
  showError(String(error));
});
