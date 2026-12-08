import { allBuiltinSources, defaultSettings, readSettings, resetSettings, saveSettings } from "./settings.mjs";
import { SOURCE_LABELS, sourceLabel } from "./sources.mjs";

const credentialPages = {
  openalexApiKey: "https://help.openalex.org/api/authentication/",
  semanticScholarApiKey: "https://www.semanticscholar.org/product/api#api-key-form",
  crossrefMailto: "https://www.crossref.org/documentation/retrieve-metadata/rest-api/access-and-authentication",
  crossrefPlusApiToken: "https://www.crossref.org/services/metadata-retrieval/metadata-plus/"
};
const keysBySource = {
  openalex: ["openalexApiKey"],
  "semantic-scholar": ["semanticScholarApiKey"],
  crossref: ["crossrefMailto", "crossrefPlusApiToken"]
};

export function initSettings(form, prefs, openExternalUrl) {
  const doc = form.ownerDocument;
  const element = tag => doc.createElementNS("http://www.w3.org/1999/xhtml", tag);
  const list = form.querySelector("ol");
  const status = form.querySelector('[role="status"]');
  const save = form.querySelector('[type="submit"]');
  const confirmation = form.querySelector("#search-bibtex-reset-confirmation");
  const { limit, timeout, parallel, openalexApiKey, semanticScholarApiKey, crossrefMailto,
    crossrefPlusApiToken, showApiKeys, updateMode, updateItemType, updateCitationKey,
    defaults, confirmDefaults, cancelDefaults } = form.elements;
  const credentials = [openalexApiKey, semanticScholarApiKey, crossrefMailto, crossrefPlusApiToken];
  const secretInputs = [openalexApiKey, semanticScholarApiKey, crossrefPlusApiToken];
  const secretToggles = new Map();
  const clearButtons = new Map();
  const fieldsets = form.querySelectorAll("fieldset");
  const resetObserver = new doc.defaultView.MutationObserver(() => {
    if (!form.isConnected) stopResetEscape();
  });
  let saved;
  let draggedRow;
  let dropTarget;

  function setStatus(id, tone, args) {
    if (tone) status.dataset.tone = tone;
    else delete status.dataset.tone;
    if (id) {
      doc.l10n.setAttributes(status, id, args);
    } else {
      status.removeAttribute("data-l10n-id");
      status.removeAttribute("data-l10n-args");
      status.replaceChildren();
    }
  }

  function setSecretVisible(input, visible) {
    input.type = visible ? "text" : "password";
    doc.l10n.setAttributes(secretToggles.get(input),
      visible ? "search-bibtex-hide-credential" : "search-bibtex-show-credential", { field: input.name });
  }

  function syncClearButtons() {
    for (const [input, button] of clearButtons) button.disabled = !input.value;
  }

  function syncSecretToggle() {
    const visible = secretInputs.filter(input => input.type === "text").length;
    showApiKeys.checked = visible === secretInputs.length;
    showApiKeys.indeterminate = visible > 0 && visible < secretInputs.length;
  }

  function addCredentialActions() {
    for (const input of credentials) {
      const group = element("div");
      group.className = "search-bibtex-credential";
      const actions = element("div");
      actions.className = "search-bibtex-credential-actions";
      const fieldId = input.dataset.l10nId.replace(/-input$/, "");
      const clear = element("button");
      clear.type = "button";
      clear.setAttribute("aria-controls", input.id);
      doc.l10n.setAttributes(clear, "search-bibtex-clear-credential", { field: input.name });
      clearButtons.set(input, clear);
      clear.addEventListener("click", () => {
        input.value = "";
        input.focus();
        onEdit(input);
      });
      if (secretInputs.includes(input)) {
        const toggle = element("button");
        toggle.type = "button";
        toggle.setAttribute("aria-controls", input.id);
        toggle.addEventListener("click", () => {
          setSecretVisible(input, input.type === "password");
          syncSecretToggle();
        });
        secretToggles.set(input, toggle);
        setSecretVisible(input, false);
        actions.append(toggle);
      }
      const help = element("a");
      help.href = credentialPages[input.name];
      doc.l10n.setAttributes(help, `${fieldId}-help`);
      help.addEventListener("click", async event => {
        event.preventDefault();
        try {
          await openExternalUrl(help.href);
        } catch (error) {
          setStatus("search-bibtex-settings-link-error", "error", { detail: String(error) });
        }
      });
      actions.append(clear, help);
      input.before(group);
      group.append(input, actions);
    }
    syncClearButtons();
  }

  function updateOrder() {
    let rank = 1;
    for (const row of list.children) {
      const checkbox = row.querySelector("input");
      row.querySelector(".source-rank").textContent = checkbox.checked ? String(rank++) : "—";
      row.classList.toggle("is-unchecked", !checkbox.checked);
      const [up, down] = row.querySelectorAll("button");
      up.disabled = !row.previousElementSibling;
      down.disabled = !row.nextElementSibling;
    }
  }

  function syncSourceCredentials() {
    for (const badge of list.querySelectorAll(".source-credentials")) {
      const names = keysBySource[badge.dataset.source];
      const configured = names.some(name => form.elements[name].value.trim());
      doc.l10n.setAttributes(badge, configured ? "search-bibtex-credential-set"
        : badge.dataset.source === "crossref" ? "search-bibtex-contact-recommended" : "search-bibtex-key-recommended");
    }
  }

  function clearDropMarker() {
    dropTarget?.classList.remove("drop-before", "drop-after");
    dropTarget = undefined;
  }

  function endSourceDrag() {
    draggedRow?.classList.remove("is-dragging");
    draggedRow = undefined;
    clearDropMarker();
  }

  function isBeforeRow(row, event) {
    const bounds = row.getBoundingClientRect();
    return event.clientY < bounds.top + bounds.height / 2;
  }

  function dropLocation(event) {
    const target = event.target instanceof doc.defaultView.Element ? event.target : event.target.parentElement;
    const row = target?.closest("li");
    if (row) return row === draggedRow ? undefined : { row, before: isBeforeRow(row, event) };
    const destinations = [...list.children].filter(item => item !== draggedRow);
    const next = destinations.find(item => isBeforeRow(item, event));
    return next ? { row: next, before: true } : { row: destinations.at(-1), before: false };
  }

  list.addEventListener("dragover", event => {
    if (!draggedRow) return;
    const destination = dropLocation(event);
    if (!destination?.row) {
      clearDropMarker();
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const { row, before } = destination;
    if (dropTarget !== row) clearDropMarker();
    dropTarget = row;
    row.classList.toggle("drop-before", before);
    row.classList.toggle("drop-after", !before);
  });
  list.addEventListener("dragleave", event => {
    if (!list.contains(event.relatedTarget)) clearDropMarker();
  });
  list.addEventListener("drop", event => {
    if (!draggedRow) return;
    const destination = dropLocation(event);
    if (!destination?.row) return;
    event.preventDefault();
    const { row, before } = destination;
    if (before) row.before(draggedRow);
    else row.after(draggedRow);
    endSourceDrag();
    onEdit();
  });

  function show(settings) {
    limit.value = settings.limit;
    timeout.value = settings.timeoutSeconds;
    parallel.checked = settings.parallel;
    for (const input of credentials) input.value = settings.credentials[input.name];
    syncClearButtons();
    for (const input of secretInputs) setSecretVisible(input, false);
    syncSecretToggle();
    updateMode.value = settings.update.mode;
    updateItemType.checked = settings.update.updateItemType;
    updateCitationKey.checked = settings.update.updateCitationKey;

    list.replaceChildren();
    for (const source of new Set([...settings.sourcePriority, ...allBuiltinSources])) {
      const row = element("li");
      const rank = element("span");
      rank.className = "source-rank";
      rank.draggable = true;
      doc.l10n.setAttributes(rank, "search-bibtex-drag-source", { source: sourceLabel(source) });
      rank.addEventListener("dragstart", event => {
        draggedRow = row;
        row.classList.add("is-dragging");
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", source);
      });
      rank.addEventListener("dragend", endSourceDrag);

      const label = element("label");
      const checkbox = element("input");
      checkbox.type = "checkbox";
      checkbox.value = source;
      checkbox.checked = settings.sourcePriority.includes(source);
      const description = element("span");
      description.className = "source-description";
      const title = element("span");
      title.id = `search-bibtex-source-${source}-name`;
      title.textContent = sourceLabel(source);
      checkbox.setAttribute("aria-labelledby", title.id);
      description.append(title);
      if (Object.hasOwn(SOURCE_LABELS, source)) {
        const detail = element("small");
        detail.id = `search-bibtex-source-${source}-description`;
        doc.l10n.setAttributes(detail, `search-bibtex-source-${source}-help`);
        checkbox.setAttribute("aria-describedby", detail.id);
        description.append(detail);
      }
      if (Object.hasOwn(keysBySource, source)) {
        const badge = element("small");
        badge.className = "source-credentials";
        badge.dataset.source = source;
        description.append(badge);
      }
      label.append(checkbox, description);
      row.append(rank, label);
      for (const direction of ["up", "down"]) {
        const button = element("button");
        button.type = "button";
        doc.l10n.setAttributes(button, `search-bibtex-move-${direction}`, { source: sourceLabel(source) });
        button.addEventListener("click", () => {
          if (direction === "up") row.previousElementSibling?.before(row);
          else row.nextElementSibling?.after(row);
          onEdit();
          (button.disabled ? checkbox : button).focus();
        });
        row.append(button);
      }
      list.append(row);
    }
    updateOrder();
    syncSourceCredentials();
  }

  function draft() {
    return {
      sourcePriority: Array.from(list.querySelectorAll("input:checked"), input => input.value),
      limit: limit.valueAsNumber,
      timeoutSeconds: timeout.valueAsNumber,
      parallel: parallel.checked,
      credentials: Object.fromEntries(credentials.map(input => [input.name, input.value.trim()])),
      update: {
        mode: updateMode.value,
        updateItemType: updateItemType.checked,
        updateCitationKey: updateCitationKey.checked
      }
    };
  }

  function updateSave() {
    const dirty = Boolean(saved && JSON.stringify(draft()) !== JSON.stringify(saved));
    save.disabled = !dirty || !confirmation.hidden;
    save.classList.toggle("primary", dirty);
    return dirty;
  }

  function onEdit(target) {
    if (target === showApiKeys || !saved) return;
    if (target?.matches("input, select")) clearFieldError(target);
    if (target?.closest("li")) clearSourceInvalid();
    syncClearButtons();
    updateOrder();
    syncSourceCredentials();
    const dirty = updateSave();
    if (!form.querySelector('[aria-invalid="true"]')) {
      setStatus(dirty ? "search-bibtex-unsaved" : undefined);
    }
  }

  function clearSourceInvalid() {
    list.removeAttribute("aria-invalid");
    for (const input of list.querySelectorAll("input[aria-invalid]")) clearFieldError(input);
  }

  function clearFieldError(field) {
    field.removeAttribute("aria-invalid");
    field.removeAttribute("aria-errormessage");
  }

  function showValidation(field, id, args) {
    field.setAttribute("aria-invalid", "true");
    field.setAttribute("aria-errormessage", status.id);
    setStatus(id, "error", args);
    field.focus();
  }

  function syncConfirmation(open) {
    confirmation.hidden = !open;
    status.hidden = open;
    defaults.disabled = open;
    defaults.classList.toggle("primary", !saved);
    for (const fieldset of fieldsets) {
      fieldset.disabled = !saved || open;
      fieldset.inert = fieldset.disabled;
    }
    if (open) {
      doc.addEventListener("keydown", onResetEscape, true);
      resetObserver.observe(doc, { childList: true, subtree: true });
    } else {
      stopResetEscape();
    }
    updateSave();
  }

  function stopResetEscape() {
    doc.removeEventListener("keydown", onResetEscape, true);
    resetObserver.disconnect();
  }

  function cancelReset() {
    syncConfirmation(false);
    defaults.focus();
  }

  function onResetEscape(event) {
    if (event.key !== "Escape" || event.defaultPrevented || !form.isConnected || form.closest("[hidden]")) return;
    event.preventDefault();
    event.stopPropagation();
    cancelReset();
  }

  addCredentialActions();
  showApiKeys.addEventListener("change", () => {
    for (const input of secretInputs) setSecretVisible(input, showApiKeys.checked);
    syncSecretToggle();
  });
  form.addEventListener("input", event => onEdit(event.target));
  form.addEventListener("change", event => onEdit(event.target));
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!updateSave()) return;
    const settings = draft();
    for (const field of [limit, timeout]) {
      if (!field.validity.valid) {
        showValidation(field, field === limit ? "search-bibtex-invalid-limit" : "search-bibtex-invalid-timeout", { max: Number(field.max) });
        return;
      }
    }
    const mail = settings.credentials.crossrefMailto;
    if (!crossrefMailto.validity.valid || (mail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail))) {
      showValidation(crossrefMailto, "search-bibtex-invalid-email");
      return;
    }
    if (!settings.sourcePriority.length) {
      list.setAttribute("aria-invalid", "true");
      showValidation(list.querySelector("input"), "search-bibtex-choose-source");
      return;
    }
    try {
      saveSettings(prefs, settings);
    } catch (error) {
      setStatus("search-bibtex-settings-save-error", "error", { detail: String(error) });
      return;
    }
    saved = settings;
    for (const input of credentials) input.value = settings.credentials[input.name];
    syncClearButtons();
    updateSave();
    setStatus("search-bibtex-saved", "success");
  });
  defaults.addEventListener("click", () => {
    syncConfirmation(true);
    cancelDefaults.focus();
  });
  cancelDefaults.addEventListener("click", cancelReset);
  confirmDefaults.addEventListener("click", () => {
    try {
      resetSettings(prefs);
    } catch (error) {
      cancelReset();
      setStatus("search-bibtex-settings-reset-error", "error", { detail: String(error) });
      return;
    }
    saved = structuredClone(defaultSettings);
    for (const field of form.querySelectorAll("[aria-invalid], [aria-errormessage]")) clearFieldError(field);
    show(saved);
    syncConfirmation(false);
    setStatus("search-bibtex-restored", "success");
    defaults.focus();
  });

  try {
    saved = readSettings(prefs);
  } catch (error) {
    syncConfirmation(false);
    setStatus("search-bibtex-settings-read-error", "error", { detail: String(error) });
    return;
  }
  show(saved);
  syncConfirmation(false);
}
