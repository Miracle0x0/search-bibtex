import {
  allBuiltinSources,
  defaultCredentialsSettings,
  defaultSettings,
  readSettings,
  resetSettings,
  saveSettings
} from "./settings.mjs";

const sourceLabels = {
  usenix: "USENIX", dblp: "DBLP", arxiv: "arXiv", crossref: "Crossref", openalex: "OpenAlex",
  doi: "DOI", "semantic-scholar": "Semantic Scholar"
};

export function initSettings(form, prefs) {
  const doc = form.ownerDocument;
  const element = tag => doc.createElementNS("http://www.w3.org/1999/xhtml", tag);
  const list = form.querySelector("ol");
  const status = form.querySelector('[role="status"]');
  const {
    limit,
    timeout,
    parallel,
    openalexApiKey,
    semanticScholarApiKey,
    crossrefMailto,
    crossrefPlusApiToken,
    showApiKeys,
    updateMode,
    updateItemType,
    updateCitationKey,
    defaults
  } = form.elements;
  const secretInputs = [openalexApiKey, semanticScholarApiKey, crossrefPlusApiToken];

  function syncSecretInputs() {
    const inputType = showApiKeys.checked ? "text" : "password";
    for (const input of secretInputs) {
      input.type = inputType;
    }
  }

  function clearStatus() {
    status.removeAttribute("data-l10n-id");
    delete status.dataset.tone;
    status.replaceChildren();
  }

  function setStatus(l10nId, tone, args) {
    if (tone) status.dataset.tone = tone;
    else delete status.dataset.tone;
    doc.l10n.setAttributes(status, l10nId, args);
  }

  function syncRowChecked(row, checked) {
    row.classList.toggle("is-unchecked", !checked);
  }

  function updateOrder() {
    let rank = 1;
    for (const row of list.children) {
      const rankEl = row.querySelector(".source-rank");
      if (rankEl) rankEl.textContent = String(rank);
      rank += 1;
      const [up, down] = row.querySelectorAll("button");
      up.disabled = !row.previousElementSibling;
      down.disabled = !row.nextElementSibling;
    }
  }

  function show(settings) {
    limit.value = settings.limit;
    timeout.value = settings.timeoutSeconds;
    parallel.checked = settings.parallel;
    const creds = settings.credentials ?? defaultCredentialsSettings;
    openalexApiKey.value = creds.openalexApiKey ?? "";
    semanticScholarApiKey.value = creds.semanticScholarApiKey ?? "";
    crossrefMailto.value = creds.crossrefMailto ?? "";
    crossrefPlusApiToken.value = creds.crossrefPlusApiToken ?? "";
    showApiKeys.checked = false;
    syncSecretInputs();
    updateMode.value = settings.update.mode;
    updateItemType.checked = settings.update.updateItemType;
    updateCitationKey.checked = settings.update.updateCitationKey;
    list.replaceChildren();
    const ordered = new Set([...settings.sourcePriority, ...allBuiltinSources]);
    for (const source of ordered) {
      const row = element("li");
      const rank = element("span");
      rank.className = "source-rank";
      const label = element("label");
      const checkbox = element("input");
      checkbox.type = "checkbox";
      checkbox.value = source;
      checkbox.checked = settings.sourcePriority.includes(source);
      syncRowChecked(row, checkbox.checked);
      checkbox.addEventListener("change", () => syncRowChecked(row, checkbox.checked));
      label.append(checkbox, sourceLabels[source] ?? source);
      row.append(rank, label);
      for (const direction of ["up", "down"]) {
        const button = element("button");
        button.type = "button";
        doc.l10n.setAttributes(button, `search-bibtex-move-${direction}`, { source: sourceLabels[source] ?? source });
        button.addEventListener("click", () => {
          if (direction === "up") row.previousElementSibling.before(row);
          else row.nextElementSibling.after(row);
          updateOrder();
          (button.disabled ? checkbox : button).focus();
          clearStatus();
        });
        row.append(button);
      }
      list.append(row);
    }
    updateOrder();
  }

  showApiKeys.addEventListener("change", syncSecretInputs);
  form.addEventListener("input", clearStatus);
  form.addEventListener("change", clearStatus);
  form.addEventListener("submit", event => {
    event.preventDefault();
    const trimmedMailto = crossrefMailto.value.trim();
    crossrefMailto.value = trimmedMailto;
    if (!form.checkValidity() || (trimmedMailto && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedMailto))) {
      if (!crossrefMailto.validity.valid || (trimmedMailto && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedMailto))) {
        setStatus("search-bibtex-invalid-email", "error");
        crossrefMailto.focus();
      } else {
        setStatus("search-bibtex-invalid-number", "error");
        form.querySelector("input:invalid").focus();
      }
      return;
    }
    const sourcePriority = Array.from(list.querySelectorAll("input:checked"), input => input.value);
    if (!sourcePriority.length) {
      setStatus("search-bibtex-choose-source", "error");
      list.querySelector("input").focus();
      return;
    }
    saveSettings(prefs, {
      sourcePriority,
      limit: limit.valueAsNumber,
      timeoutSeconds: timeout.valueAsNumber,
      parallel: parallel.checked,
      credentials: {
        openalexApiKey: openalexApiKey.value.trim(),
        semanticScholarApiKey: semanticScholarApiKey.value.trim(),
        crossrefMailto: trimmedMailto,
        crossrefPlusApiToken: crossrefPlusApiToken.value.trim()
      },
      update: {
        mode: updateMode.value === "fill-empty" ? "fill-empty" : "overwrite",
        updateItemType: updateItemType.checked,
        updateCitationKey: updateCitationKey.checked
      }
    });
    setStatus("search-bibtex-saved", "success");
  });
  defaults.addEventListener("click", () => {
    resetSettings(prefs);
    show(defaultSettings);
    setStatus("search-bibtex-restored", "success");
  });

  try {
    show(readSettings(prefs));
  } catch (error) {
    setStatus("search-bibtex-settings-read-error", "error", { detail: String(error) });
  }
}
