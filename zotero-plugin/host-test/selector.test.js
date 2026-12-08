import usenixCoverPdf from "./fixtures/usenix-cover.pdf.txt";
import { afterEach, beforeEach, describe, expect, it } from "zotero-plugin-scaffold/test";

function center(element) {
  const rect = element.getBoundingClientRect();
  return [rect.left + rect.width / 2, rect.top + rect.height / 2];
}

function clickAtCenter(win, element) {
  const [x, y] = center(element);
  win.windowUtils.sendMouseEvent("mousemove", x, y, 0, 0, 0);
  win.windowUtils.sendMouseEvent("mousedown", x, y, 0, 1, 0);
  win.windowUtils.sendMouseEvent("mouseup", x, y, 0, 1, 0);
}

function candidateOptions(doc) {
  return [...doc.querySelectorAll('#candidates [role="option"]')];
}

function selectedCandidateIndex(doc) {
  return candidateOptions(doc).findIndex(el => el.getAttribute("aria-selected") === "true");
}

async function openSettings() {
  const win = Zotero.Utilities.Internal.openPreferences("search-bibtex-preferences");
  if (!win.Zotero_Preferences) {
    await new Promise(resolve => win.addEventListener("load", resolve, { once: true }));
  }
  await win.Zotero_Preferences.waitForFirstPaneLoad();
  const form = win.document.querySelector("#search-bibtex-settings");
  expect(form).toBeTruthy();
  return { win, form };
}

async function closeWindow(win) {
  const closed = new Promise(resolve => win.addEventListener("unload", resolve, { once: true }));
  win.close();
  await closed;
}

async function waitForUpdateReady(doc) {
  const win = doc.defaultView;
  const statusEl = doc.getElementById("update-status");
  const settled = () => {
    const id = statusEl?.dataset.l10nId;
    return Boolean(id && id !== "search-bibtex-update-parsing");
  };
  if (settled()) return;
  await new Promise(resolve => {
    const observer = new win.MutationObserver(() => {
      if (settled()) {
        observer.disconnect();
        resolve();
      }
    });
    observer.observe(statusEl, { attributes: true, attributeFilter: ["data-l10n-id"] });
  });
}

async function clickAndWaitUpdateStatus(doc, button, pendingId) {
  const win = doc.defaultView;
  const statusEl = doc.getElementById("update-status");
  const done = new Promise(resolve => {
    const observer = new win.MutationObserver(() => {
      if (button.getAttribute("aria-busy") === "false" && statusEl.dataset.l10nId !== pendingId) {
        observer.disconnect();
        resolve();
      }
    });
    observer.observe(statusEl, { attributes: true, attributeFilter: ["data-l10n-id", "data-l10n-args"] });
    observer.observe(button, { attributes: true, attributeFilter: ["aria-busy"] });
  });
  clickAtCenter(win, button);
  await done;
}

describe("Search BibTeX in Zotero", () => {
  const pref = "extensions.zotero.search-bibtex.searchSettings";
  const title = "Offline Zotero integration fixture";
  const hosts = new Set();
  const capturedRequests = [];
  let main, item, clipboard, dialog, ready, sourcesUnavailable, mockedBridge, origHostFetch, useRealHostFetch;
  let crossrefItems, openalexWorks, arxivXml, dblpResponse, dblpSparqlResponse;
  const usenixUrl = "https://www.usenix.org/conference/osdi26/presentation/holmes";
  const doiEntries = new Map();
  const dblpEntries = new Map();
  const mockFetch = async (input, init) => {
    const parsedUrl = new URL(input);
    const host = parsedUrl.hostname;
    hosts.add(host);
    capturedRequests.push({
      host,
      url: parsedUrl.toString(),
      headers: new Headers(init?.headers)
    });
    if (sourcesUnavailable) return new Response("", { status: 503 });
    switch (host) {
      case "www.usenix.org":
        if (parsedUrl.href !== usenixUrl) throw Error(`Unexpected USENIX URL: ${parsedUrl.href}`);
        return new Response([
          '<div class="bibtex-text-entry">@inproceedings {318595,',
          'title = {Rethinking Process Snapshots for {Near-Warm} Serverless Cold Starts},',
          'author = {Ben Holmes and Baltasar Dinis and Lana Honcharuk and Adam Belay and Joshua Fried},',
          'booktitle = {20th USENIX Symposium on Operating Systems Design and Implementation (OSDI 26)},',
          'year = {2026}, isbn = {978-1-939133-55-7}, pages = {2007--2025},',
          `url = {${usenixUrl}}, publisher = {USENIX Association}, month = jul`,
          '}</div>'
        ].join("<br>"), { headers: { "Content-Type": "text/html" } });
      case "export.arxiv.org":
        if (arxivXml) return new Response(arxivXml, { status: 200, headers: { "Content-Type": "application/xml" } });
        return new Response("", { status: 429, headers: { "Retry-After": "60" } });
      case "api.crossref.org": return Response.json({ message: { items: crossrefItems } });
      case "api.openalex.org": return Response.json({ results: openalexWorks });
      case "doi.org": {
        const doi = decodeURIComponent(parsedUrl.pathname.slice(1));
        if (!doiEntries.has(doi)) throw Error(`Unexpected DOI: ${doi}`);
        return new Response(doiEntries.get(doi));
      }
      case "api.semanticscholar.org": return Response.json({ data: [] });
      case "sparql.dblp.org":
        if (dblpSparqlResponse instanceof Response) return dblpSparqlResponse.clone();
        return Response.json(dblpSparqlResponse ?? { results: { bindings: [] } });
      case "dblp.org": {
        if (parsedUrl.pathname.startsWith("/rec/")) {
          const key = parsedUrl.pathname.slice("/rec/".length);
          if (dblpEntries.has(key)) {
            const entry = dblpEntries.get(key);
            return entry instanceof Response ? entry : new Response(entry, { status: 200, headers: { "Content-Type": "application/x-bibtex" } });
          }
        }
        if (dblpResponse instanceof Response) return dblpResponse.clone();
        return Response.json(dblpResponse ?? { result: { hits: {} } });
      }
      default: throw Error(`Unexpected test request to ${host}`);
    }
  };
  const observe = doc => {
    if (doc.documentURI !== "chrome://search-bibtex/content/selector.xhtml") return;
    dialog = doc.defaultView;
    const observer = new dialog.MutationObserver(() => {
      const status = doc.getElementById("status")?.dataset.l10nId;
      if (status && status !== "search-bibtex-searching") {
        observer.disconnect();
        ready.resolve();
      }
    });
    observer.observe(doc, { subtree: true, attributes: true, attributeFilter: ["data-l10n-id"] });
    if (!useRealHostFetch) {
      dialog.fetch = mockFetch;
      if (Zotero.SearchBibtexHostBridge) {
        if (Zotero.SearchBibtexHostBridge !== mockedBridge) {
          mockedBridge = Zotero.SearchBibtexHostBridge;
          origHostFetch = mockedBridge.fetch;
        }
        mockedBridge.fetch = mockFetch;
      }
    }
  };
  async function openSearchMenu() {
    ready = Promise.withResolvers();
    await main.ZoteroPane.buildItemContextMenu();
    const menu = main.document.querySelector('[data-l10n-id="search-bibtex-menu"]');
    expect(menu).toBeTruthy();
    menu.doCommand();
    await ready.promise;
    return menu;
  }
  beforeEach(async () => {
    main = Zotero.getMainWindow();
    item = new Zotero.Item("case");
    item.setField("caseName", title);
    await item.saveTx();
    await main.ZoteroPane.selectItem(item.id);
    clipboard = Zotero.Utilities.Internal.copyTextToClipboard;
    hosts.clear();
    capturedRequests.length = 0;
    doiEntries.clear();
    dblpEntries.clear();
    dblpResponse = undefined;
    dblpSparqlResponse = undefined;
    crossrefItems = [
      { title: [title] },
      {
        title: ["Second candidate"],
        author: [
          { given: "Alice", family: "Smith" },
          { given: "Bob", family: "Jones" },
          { given: "Carol", family: "Lee" }
        ]
      }
    ];
    openalexWorks = [];
    arxivXml = undefined;
    sourcesUnavailable = false;
    Services.obs.addObserver(observe, "document-element-inserted");
  });

  afterEach(async () => {
    Services.obs.removeObserver(observe, "document-element-inserted");
    if (mockedBridge && origHostFetch && Zotero.SearchBibtexHostBridge === mockedBridge) {
      mockedBridge.fetch = origHostFetch;
    }
    mockedBridge = undefined;
    origHostFetch = undefined;
    useRealHostFetch = false;
    Zotero.Utilities.Internal.copyTextToClipboard = clipboard;
    Zotero.Prefs.clear(pref, true);
    if (dialog && !dialog.closed) await closeWindow(dialog);
    await item.eraseTx();
  });

  it("uses the selected PDF cover when another PDF is preferred by the parent", async () => {
    const file = Zotero.getTempDirectory();
    file.append(`usenix-cover-${Date.now()}.pdf`);
    await Zotero.File.putContentsAsync(file, usenixCoverPdf);
    try {
      const older = await Zotero.Attachments.importFromFile({ file, parentItemID: item.id });
      older.setField("dateAdded", "2020-01-01 00:00:00");
      older.setField("url", "https://www.usenix.org/conference/osdi26/presentation/srivatsan");
      await older.saveTx();
      const pdf = await Zotero.Attachments.importFromFile({ file, parentItemID: item.id });
      expect((await item.getBestAttachment()).id).toBe(older.id);
      expect(item.getField("url")).toBe("");
      expect(pdf.getField("url")).toBe("");
      await main.ZoteroPane.selectItem(pdf.id);
      Zotero.Prefs.set(pref, JSON.stringify({ sourcePriority: ["usenix"] }), true);
      await openSearchMenu();
      const doc = dialog.document;
      expect(doc.getElementById("issues").hidden).toBe(true);
      expect(doc.getElementById("search-basis").dataset.l10nId).toBe("search-bibtex-basis-pdf");
      expect(doc.querySelector('.badge-source[data-source="usenix"]')).toBeTruthy();
      expect(candidateOptions(doc).length).toBe(1);
      expect(doc.getElementById("bibtex").value).toContain("@inproceedings{318595");
      await waitForUpdateReady(doc);
      await clickAndWaitUpdateStatus(doc, doc.getElementById("apply-update"), "search-bibtex-update-ready");
      const updated = await Zotero.Items.getAsync(item.id);
      expect(updated.getField("pages")).toBe("2007–2025");
      expect(updated.getField("ISBN")).toBe("978-1-939133-55-7");
      expect(updated.getField("url")).toBe(usenixUrl);
      expect(updated.getAttachments()).toContain(pdf.id);
      expect(capturedRequests.map(request => request.url)).toEqual([usenixUrl]);
    } finally {
      file.remove(false);
    }
  });

  it("copies official BibTeX from a standalone PDF", async () => {
    const file = Zotero.getTempDirectory();
    file.append(`standalone-usenix-cover-${Date.now()}.pdf`);
    await Zotero.File.putContentsAsync(file, usenixCoverPdf);
    const pdf = await Zotero.Attachments.importFromFile({ file });
    try {
      await main.ZoteroPane.selectItem(pdf.id);
      Zotero.Prefs.set(pref, JSON.stringify({ sourcePriority: ["usenix"] }), true);
      await openSearchMenu();
      const doc = dialog.document;
      const bibtex = doc.getElementById("bibtex").value;
      expect(bibtex).toContain("@inproceedings{318595");
      expect(bibtex).toContain("{Near-Warm}");
      const copied = [];
      Zotero.Utilities.Internal.copyTextToClipboard = value => copied.push(value);
      expect(doc.getElementById("copy").disabled).toBe(false);
      clickAtCenter(dialog, doc.getElementById("copy"));
      expect(copied).toEqual([bibtex]);
      expect(doc.getElementById("apply-update").disabled).toBe(true);
      expect(pdf.parentItemID).toBe(false);
      expect(capturedRequests.map(request => request.url)).toEqual([usenixUrl]);
    } finally {
      await pdf.eraseTx();
      file.remove(false);
    }
  });

  it("updates a Zotero item from the official USENIX BibTeX at its URL", async () => {
    item.setField("url", usenixUrl);
    await item.saveTx();
    Zotero.Prefs.set(pref, JSON.stringify({ sourcePriority: ["usenix"] }), true);
    const menuWithIcon = await openSearchMenu();
    const doc = dialog.document;
    expect(menuWithIcon.style.getPropertyValue("--custom-menu-icon-light")).toContain("search-bibtex.svg");
    await waitForUpdateReady(doc);
    expect(candidateOptions(doc)[0].textContent).toContain("USENIX");
    expect(doc.getElementById("bibtex").value).toContain("{Near-Warm}");
    await clickAndWaitUpdateStatus(doc, doc.getElementById("apply-update"), "search-bibtex-update-ready");
    expect(doc.getElementById("update-status").dataset.l10nId).toBe("search-bibtex-update-applied");
    const updated = await Zotero.Items.getAsync(item.id);
    expect(Zotero.ItemTypes.getName(updated.itemTypeID)).toBe("conferencePaper");
    expect(updated.getField("pages")).toBe("2007–2025");
    expect(updated.getField("ISBN")).toBe("978-1-939133-55-7");
    expect(updated.getCreatorsJSON().length).toBe(5);
    expect(capturedRequests.map(request => request.url)).toEqual([usenixUrl]);
  });

  it("renders an opaque selector and selects, copies and closes by mouse", async () => {
    await openSearchMenu();
    const doc = dialog.document;
    expect(doc.getElementById("issues").textContent).toContain("429");
    const list = doc.getElementById("candidates");
    const options = candidateOptions(doc);
    expect(options.length).toBe(2);
    expect(doc.getElementById("title").textContent).toBe(title);
    expect(options[0].textContent).toContain(title);
    expect(options[0].querySelector(".badge-source").dataset.source).toBe("crossref");
    expect(["high", "medium", "low"]).toContain(options[0].querySelector(".badge-score").dataset.scoreTier);
    expect(options[1].querySelector(".meta-authors").dataset.l10nId).toBe("search-bibtex-authors-more");
    for (const scheme of ["light", "dark"]) {
      doc.documentElement.style.colorScheme = scheme;
      for (const el of [doc.documentElement, doc.body]) {
        const style = dialog.getComputedStyle(el);
        expect(style.backgroundColor).toMatch(/^rgb\(/);
        expect(style.color).not.toBe(style.backgroundColor);
      }
      const snapshot = await dialog.browsingContext.currentWindowGlobal.drawSnapshot(
        new dialog.DOMRect(0, 0, 1, 1), 1, "transparent"
      );
      const ctx = doc.createElement("canvas").getContext("2d");
      ctx.drawImage(snapshot, 0, 0);
      snapshot.close();
      expect(ctx.getImageData(0, 0, 1, 1).data[3]).toBe(255);
    }
    clickAtCenter(dialog, options[1]);
    expect(selectedCandidateIndex(doc)).toBe(1);
    expect(list.getAttribute("aria-activedescendant")).toBe(options[1].id);
    let copied;
    Zotero.Utilities.Internal.copyTextToClipboard = text => { copied = text; };
    clickAtCenter(dialog, doc.getElementById("copy"));
    expect(copied).toContain("title = {Second candidate}");
    expect(doc.getElementById("copy").dataset.l10nId).toBe("search-bibtex-copy-confirmed");
    clickAtCenter(dialog, options[0]);
    expect(doc.getElementById("copy").dataset.l10nId).toBe("search-bibtex-copy");
    expect(doc.getElementById("status").dataset.l10nId).toBe("search-bibtex-found");
    expect(hosts.size).toBe(4);

    const closed = new Promise(resolve => dialog.addEventListener("unload", resolve, { once: true }));
    clickAtCenter(dialog, doc.getElementById("close"));
    await closed;

    sourcesUnavailable = true;
    const menu = await openSearchMenu();
    expect(dialog.document.getElementById("status").dataset.l10nId).toBe("search-bibtex-failed");
    expect(dialog.document.getElementById("status").dataset.tone).toBe("error");
    expect(dialog.document.getElementById("issues").textContent).toContain("503");
    expect(dialog.document.getElementById("copy").disabled).toBe(true);

    const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
    const addon = await AddonManager.getAddonByID("search-bibtex@miracle0x0.github.io");
    const unloaded = new Promise(resolve => dialog.addEventListener("unload", resolve, { once: true }));
    await addon.disable();
    try {
      await unloaded;
      expect(menu.isConnected).toBe(false);
    } finally {
      await addon.enable();
    }
  });

  it("keeps the selected entry, preview and clipboard identical across mouse and keyboard changes", async () => {
    const doiA = "10.1234/zotero-a";
    const doiB = "10.1234/zotero-b";
    const entryA = `@article{editionA,\n  title = {${title}},\n  author = {王明},\n  doi = {${doiA}},\n}`;
    const entryB = `@book{editionB,\n  title = {${title}},\n  year = {2024},\n  doi = {${doiB}},\n}`;
    crossrefItems = [{ title: [title], DOI: doiA }, { title: [title], DOI: doiB }];
    openalexWorks = [{ title, doi: doiA }];
    doiEntries.set(doiA, entryA);
    doiEntries.set(doiB, entryB);
    await openSearchMenu();
    const doc = dialog.document;
    const list = doc.getElementById("candidates");
    const options = candidateOptions(doc);
    const preview = doc.getElementById("bibtex");
    const expected = [entryA, entryB, entryA];
    expect(options.length).toBe(3);
    expect(options[0].querySelector(".candidate-title").textContent).toBe(
      options[1].querySelector(".candidate-title").textContent
    );
    expect(options[0].textContent).toContain(doiA);
    expect(options[1].textContent).toContain(doiB);
    expect(options[2].textContent).toContain("OpenAlex");
    async function renderedPreview() {
      const rect = preview.getBoundingClientRect();
      const area = new dialog.DOMRect(rect.left + 6, rect.top + 4, 240, 60);
      const bitmap = await dialog.browsingContext.currentWindowGlobal.drawSnapshot(area, 1, "white");
      const canvas = doc.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext("2d").drawImage(bitmap, 0, 0);
      bitmap.close();
      return canvas.toDataURL();
    }
    function checkCopy(index) {
      expect(selectedCandidateIndex(doc)).toBe(index);
      const displayed = preview.value;
      expect(displayed).toBe(expected[index]);
      expect(doc.l10n.getAttributes(preview.labels[0]).args).toEqual({
        position: index + 1, count: 3, source: index === 2 ? "OpenAlex" : "Crossref"
      });
      clickAtCenter(dialog, doc.getElementById("copy"));
      expect(doc.getElementById("status").dataset.l10nId).toBe("search-bibtex-copied");
      expect(doc.getElementById("status").dataset.tone).toBe("copied");
      expect(Zotero.Utilities.Internal.getClipboard("text/plain")).toBe(displayed);
    }
    checkCopy(0);
    const firstImage = await renderedPreview();
    const point = center(options[1]);
    dialog.windowUtils.sendMouseEvent("mousemove", ...point, 0, 0, 0);
    dialog.windowUtils.sendMouseEvent("mousedown", ...point, 0, 1, 0);
    try {
      await new Promise(resolve => dialog.requestAnimationFrame(resolve));
      expect(selectedCandidateIndex(doc)).toBe(1);
      expect(preview.value).toBe(entryB);
      const dragTo = (x, y) => dialog.windowUtils.sendMouseEvent(
        "mousemove", x, y, 0, 0, 0, false, 0, dialog.MouseEvent.MOZ_SOURCE_MOUSE, true, false, 1
      );
      dragTo(...center(options[2]));
      await new Promise(resolve => dialog.requestAnimationFrame(resolve));
      expect(selectedCandidateIndex(doc)).toBe(2);
      expect(preview.value).toBe(entryA);
      dragTo(...point);
    } finally {
      dialog.windowUtils.sendMouseEvent("mouseup", ...point, 0, 1, 0);
    }
    checkCopy(1);
    expect(await renderedPreview()).not.toBe(firstImage);
    clickAtCenter(dialog, options[2]);
    checkCopy(2);
    expect(await renderedPreview()).toBe(firstImage);
    clickAtCenter(dialog, options[0]);
    checkCopy(0);
    list.focus();
    const input = Components.classes["@mozilla.org/text-input-processor;1"]
      .createInstance(Components.interfaces.nsITextInputProcessor);
    expect(input.beginInputTransactionForTests(dialog)).toBe(true);
    const key = new dialog.KeyboardEvent("", { key: "ArrowDown", code: "ArrowDown", keyCode: 40 });
    input.keydown(key);
    input.keyup(key);
    checkCopy(1);
  });

  it("saves, applies and resets settings through Zotero preferences", async () => {
    const { win, form } = await openSettings();
    try {
      expect(form.querySelectorAll("fieldset legend").length).toBe(4);
      const navigationIcon = win.Zotero_Preferences.navigation.selectedItem.querySelector("image");
      expect(navigationIcon.getAttribute("src")).toContain("search-bibtex.svg");
      const checkboxes = [...form.querySelectorAll("li input")];
      expect(checkboxes.length).toBe(7);
      expect(checkboxes.filter(box => box.checked).length).toBe(6);
      const save = form.querySelector('[type="submit"]');
      const status = form.querySelector('[role="status"]');
      expect(save.disabled).toBe(true);
      const actions = form.querySelector(".search-bibtex-actions");
      expect(win.getComputedStyle(actions).position).toBe("sticky");
      expect(actions.getBoundingClientRect().bottom)
        .toBeLessThanOrEqual(win.Zotero_Preferences.content.getBoundingClientRect().bottom + 1);
      const edit = (field, value) => {
        field.value = value;
        field.dispatchEvent(new win.Event("input", { bubbles: true }));
      };
      const [firstSource, secondSource] = checkboxes.map(box => box.closest("li"));
      const drag = (row, target, before, eventTarget = target) => {
        const rank = row.querySelector(".source-rank");
        const dataTransfer = new win.DataTransfer();
        const send = (element, type, props = {}) =>
          element.dispatchEvent(new win.DragEvent(type, { dataTransfer, bubbles: true, cancelable: true, ...props }));
        send(rank, "dragstart");
        expect(row.classList.contains("is-dragging")).toBe(true);
        expect(rank.dataset.l10nId).toBe("search-bibtex-drag-source");
        const bounds = target.getBoundingClientRect();
        const clientY = before ? bounds.top : bounds.bottom - 1;
        send(eventTarget, "dragover", { clientY });
        const marker = before ? "drop-before" : "drop-after";
        expect(target.classList.contains(marker)).toBe(true);
        send(eventTarget, "drop", { clientY });
        expect(target.classList.contains(marker)).toBe(false);
        expect(row.classList.contains("is-dragging")).toBe(false);
      };
      drag(firstSource, secondSource, false, secondSource.querySelector(".source-description span").firstChild);
      expect(secondSource.nextElementSibling).toBe(firstSource);
      drag(firstSource, secondSource, true);
      expect(firstSource.nextElementSibling).toBe(secondSource);
      const thirdSource = secondSource.nextElementSibling;
      const sourceList = firstSource.parentElement;
      const transfer = new win.DataTransfer();
      firstSource.querySelector(".source-rank").dispatchEvent(new win.DragEvent("dragstart", { dataTransfer: transfer }));
      const gapY = (secondSource.getBoundingClientRect().bottom + thirdSource.getBoundingClientRect().top) / 2;
      for (const type of ["dragover", "drop"]) {
        sourceList.dispatchEvent(new win.DragEvent(type, { dataTransfer: transfer, clientY: gapY, cancelable: true }));
      }
      expect(secondSource.nextElementSibling).toBe(firstSource);
      expect(firstSource.nextElementSibling).toBe(thirdSource);
      drag(firstSource, secondSource, true);

      for (const field of [form.elements.limit, form.elements.timeout]) {
        const initial = field.value;
        edit(field, "0");
        expect(status.dataset.l10nId).toBe("search-bibtex-unsaved");
        expect(form.checkValidity()).toBe(false);
        save.click();
        expect(status.dataset.tone).toBe("error");
        expect(field.getAttribute("aria-invalid")).toBe("true");
        expect(Zotero.Prefs.get(pref, true)).toBeUndefined();
        edit(field, initial);
        expect(field.hasAttribute("aria-invalid")).toBe(false);
      }

      // Invalid Crossref email blocks submit and sets email error status
      edit(form.elements.crossrefMailto, "not-an-email");
      form.querySelector('[type="submit"]').click();
      expect(form.querySelector('[role="status"]').dataset.l10nId).toBe("search-bibtex-invalid-email");
      expect(form.querySelector('[role="status"]').dataset.tone).toBe("error");
      expect(Zotero.Prefs.get(pref, true)).toBeUndefined();

      // Toggle showApiKeys reveals and masks secret inputs
      expect(form.elements.openalexApiKey.type).toBe("password");
      expect(form.elements.semanticScholarApiKey.type).toBe("password");
      expect(form.elements.crossrefPlusApiToken.type).toBe("password");
      form.elements.showApiKeys.click();
      expect(form.elements.openalexApiKey.type).toBe("text");
      expect(status.dataset.l10nId).toBe("search-bibtex-invalid-email");
      expect(form.elements.semanticScholarApiKey.type).toBe("text");
      expect(form.elements.crossrefPlusApiToken.type).toBe("text");
      form.elements.showApiKeys.click();
      expect(form.elements.openalexApiKey.type).toBe("password");

      const key = form.elements.openalexApiKey;
      const [toggleKey, clearKey] = key.parentElement.querySelectorAll("button");
      expect(clearKey.disabled).toBe(true);
      edit(key, " oa-host-key ");
      expect(clearKey.disabled).toBe(false);
      toggleKey.click();
      await win.document.l10n.translateElements([toggleKey, clearKey]);
      expect(toggleKey.dataset.l10nId).toBe("search-bibtex-hide-credential");
      expect(toggleKey.getAttribute("aria-label")).toContain("OpenAlex");
      expect(clearKey.getAttribute("aria-label")).toContain("OpenAlex");
      toggleKey.click();
      expect(toggleKey.dataset.l10nId).toBe("search-bibtex-show-credential");
      clearKey.click();
      expect(clearKey.disabled).toBe(true);
      edit(key, " oa-host-key ");
      form.elements.semanticScholarApiKey.value = " s2-host-key ";
      edit(form.elements.crossrefMailto, " host@example.org ");
      form.elements.crossrefPlusApiToken.value = " plus-host-token ";

      form.elements.limit.value = 1;
      form.elements.timeout.value = 5;
      form.elements.parallel.click();
      for (const box of checkboxes) {
        if (box.checked) box.click();
      }
      expect(checkboxes.every(box => box.closest("li").classList.contains("is-unchecked"))).toBe(true);
      expect([...form.querySelectorAll(".source-rank")].every(rank => rank.textContent === "—")).toBe(true);
      form.querySelector('[type="submit"]').click();
      expect(form.querySelector('[role="status"]').dataset.l10nId).toBe("search-bibtex-choose-source");
      expect(form.querySelector('[role="status"]').dataset.tone).toBe("error");
      expect(Zotero.Prefs.get(pref, true)).toBeUndefined();
      form.querySelector('[value="crossref"]').click();
      form.querySelector('[value="dblp"]').click();
      form.querySelector('[value="semantic-scholar"]').click();
      const crossref = form.querySelector('[value="crossref"]').closest("li");
      crossref.querySelector("button").click();
      crossref.querySelector("button").click();
      form.elements.updateMode.value = "fill-empty";
      form.elements.updateItemType.click();
      form.elements.updateCitationKey.click();
      form.querySelector('[type="submit"]').click();
      expect(form.querySelector('[role="status"]').dataset.tone).toBe("success");
      expect(JSON.parse(Zotero.Prefs.get(pref, true))).toEqual({
        sourcePriority: ["crossref", "dblp", "semantic-scholar"],
        limit: 1,
        timeoutSeconds: 5,
        parallel: false,
        credentials: {
          openalexApiKey: "oa-host-key",
          semanticScholarApiKey: "s2-host-key",
          crossrefMailto: "host@example.org",
          crossrefPlusApiToken: "plus-host-token"
        },
        update: {
          mode: "fill-empty",
          updateItemType: false,
          updateCitationKey: true
        }
      });
    } finally {
      await closeWindow(win);
    }
    hosts.clear();
    capturedRequests.length = 0;
    await openSearchMenu();
    expect([...hosts]).toEqual(["api.crossref.org", "dblp.org", "api.semanticscholar.org"]);
    const crossrefReq = capturedRequests.find(req => req.host === "api.crossref.org");
    const s2Req = capturedRequests.find(req => req.host === "api.semanticscholar.org");
    expect(new URL(crossrefReq.url).searchParams.get("mailto")).toBe("host@example.org");
    expect(crossrefReq.headers.get("crossref-plus-api-token")).toBe("Bearer plus-host-token");
    expect(s2Req.headers.get("x-api-key")).toBe("s2-host-key");
    expect(candidateOptions(dialog.document).length).toBe(1);
    expect(dialog.document.getElementById("update-mode").value).toBe("fill-empty");
    await waitForUpdateReady(dialog.document);
    expect(dialog.document.querySelector('[data-diff-kind="itemType"]')).toBeNull();
    await closeWindow(dialog);

    const reopened = await openSettings();
    try {
      expect(reopened.form.elements.limit.value).toBe("1");
      expect(reopened.form.querySelector("li input").value).toBe("crossref");
      expect(reopened.form.elements.openalexApiKey.value).toBe("oa-host-key");
      expect(reopened.form.elements.semanticScholarApiKey.value).toBe("s2-host-key");
      expect(reopened.form.elements.crossrefMailto.value).toBe("host@example.org");
      expect(reopened.form.elements.crossrefPlusApiToken.value).toBe("plus-host-token");
      expect(reopened.form.elements.showApiKeys.checked).toBe(false);
      expect(reopened.form.elements.openalexApiKey.type).toBe("password");
      expect(reopened.form.elements.updateMode.value).toBe("fill-empty");
      expect(reopened.form.elements.updateItemType.checked).toBe(false);
      expect(reopened.form.elements.updateCitationKey.checked).toBe(true);
      reopened.form.elements.defaults.click();
      expect(reopened.form.elements.openalexApiKey.value).toBe("oa-host-key");
      expect(JSON.parse(Zotero.Prefs.get(pref, true)).credentials.openalexApiKey).toBe("oa-host-key");
      expect(reopened.form.elements.limit.matches(":disabled")).toBe(true);
      reopened.win.document.documentElement.dispatchEvent(new reopened.win.KeyboardEvent("keydown", {
        key: "Escape", bubbles: true, cancelable: true
      }));
      expect(reopened.win.document.activeElement).toBe(reopened.form.elements.defaults);
      expect(reopened.form.elements.limit.matches(":disabled")).toBe(false);
      expect(reopened.form.elements.openalexApiKey.value).toBe("oa-host-key");
      const invalid = reopened.form.elements.limit;
      invalid.value = "0";
      invalid.dispatchEvent(new reopened.win.Event("input", { bubbles: true }));
      reopened.form.querySelector('[type="submit"]').click();
      expect(invalid.hasAttribute("aria-errormessage")).toBe(true);
      reopened.form.elements.defaults.click();
      reopened.form.elements.confirmDefaults.click();
      expect(invalid.hasAttribute("aria-errormessage")).toBe(false);
      expect(reopened.form.elements.limit.value).toBe("10");
      expect(reopened.form.elements.openalexApiKey.value).toBe("");
      expect(reopened.form.elements.semanticScholarApiKey.value).toBe("");
      expect(reopened.form.elements.crossrefMailto.value).toBe("");
      expect(reopened.form.elements.crossrefPlusApiToken.value).toBe("");
      expect(reopened.form.elements.updateMode.value).toBe("overwrite");
      expect(reopened.form.elements.updateItemType.checked).toBe(true);
      expect(reopened.form.elements.updateCitationKey.checked).toBe(false);
      expect(Zotero.Prefs.get(pref, true)).toBeUndefined();
    } finally {
      await closeWindow(reopened.win);
    }
  });

  it("reports preference write, reset and link failures while preserving the draft", async () => {
    const { win, form } = await openSettings();
    const originalSet = Zotero.Prefs.set;
    const originalClear = Zotero.Prefs.clear;
    const originalLaunch = Zotero.launchURL;
    try {
      const limit = form.elements.limit;
      limit.value = "12";
      limit.dispatchEvent(new win.Event("input", { bubbles: true }));
      const status = form.querySelector('[role="status"]');
      Zotero.Prefs.set = function (name, ...args) {
        if (name === pref) throw new Error("Test settings write failure");
        return originalSet.call(this, name, ...args);
      };
      form.querySelector('[type="submit"]').click();
      expect(status.dataset.l10nId).toBe("search-bibtex-settings-save-error");
      expect(limit.value).toBe("12");
      expect(Zotero.Prefs.get(pref, true)).toBeUndefined();
      expect(form.querySelector('[type="submit"]').disabled).toBe(false);

      Zotero.Prefs.clear = function (name, ...args) {
        if (name === pref) throw new Error("Test settings reset failure");
        return originalClear.call(this, name, ...args);
      };
      form.elements.defaults.click();
      form.elements.confirmDefaults.click();
      expect(status.dataset.l10nId).toBe("search-bibtex-settings-reset-error");
      expect(limit.value).toBe("12");
      expect(limit.matches(":disabled")).toBe(false);

      Zotero.launchURL = async () => { throw new Error("Test settings link failure"); };
      const reported = new Promise(resolve => {
        const observer = new win.MutationObserver(() => {
          if (status.dataset.l10nId !== "search-bibtex-settings-link-error") return;
          observer.disconnect();
          resolve();
        });
        observer.observe(status, { attributes: true, attributeFilter: ["data-l10n-id"] });
      });
      form.querySelector(".search-bibtex-credential-actions a").click();
      await reported;
      expect(status.dataset.tone).toBe("error");
    } finally {
      Zotero.Prefs.set = originalSet;
      Zotero.Prefs.clear = originalClear;
      Zotero.launchURL = originalLaunch;
      await closeWindow(win);
    }
  });

  it("removes the settings Escape handler when its form is detached during reset", async () => {
    const { win, form } = await openSettings();
    try {
      const confirmation = form.querySelector("#search-bibtex-reset-confirmation");
      form.elements.defaults.click();
      expect(confirmation.hidden).toBe(false);
      const parent = form.parentElement;
      form.remove();
      await new Promise(resolve => win.queueMicrotask(resolve));
      parent.append(form);
      const escape = new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      form.elements.cancelDefaults.dispatchEvent(escape);
      expect(escape.defaultPrevented).toBe(false);
      expect(confirmation.hidden).toBe(false);
    } finally {
      await closeWindow(win);
    }
  });

  it("locks candidate navigation and window closing while Zotero saves the item", async () => {
    crossrefItems[0].DOI = "10.1234/transaction-lock";
    doiEntries.set(crossrefItems[0].DOI, `@article{lock, title={${title}}, journal={New Journal}, year={2024}}`);
    await openSearchMenu();
    const doc = dialog.document;
    await waitForUpdateReady(doc);
    const apply = doc.getElementById("apply-update");
    expect(apply.disabled).toBe(false);
    const list = doc.getElementById("candidates");
    const before = doc.getElementById("bibtex").value;
    const started = Promise.withResolvers();
    const release = Promise.withResolvers();
    const save = Zotero.Item.prototype.save;
    Zotero.Item.prototype.save = async function (...args) {
      if (this.id === item.id) {
        started.resolve();
        await release.promise;
      }
      return save.apply(this, args);
    };
    const finished = clickAndWaitUpdateStatus(doc, apply, "search-bibtex-update-ready");
    try {
      await started.promise;
      expect(apply.getAttribute("aria-busy")).toBe("true");
      expect(list.getAttribute("aria-busy")).toBe("true");
      candidateOptions(doc)[1].click();
      list.dispatchEvent(new dialog.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      list.dispatchEvent(new dialog.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      expect(dialog.dispatchEvent(new dialog.Event("DOMWindowClose", { cancelable: true }))).toBe(false);
      dialog.close();
      expect(dialog.closed).toBe(false);
      expect(doc.getElementById("close").disabled).toBe(true);
      expect(selectedCandidateIndex(doc)).toBe(0);
      expect(doc.getElementById("bibtex").value).toBe(before);
    } finally {
      release.resolve();
      Zotero.Item.prototype.save = save;
      if (!dialog.closed) await finished;
    }
    expect(doc.getElementById("update-status").dataset.l10nId).toBe("search-bibtex-update-applied");
    expect(doc.getElementById("undo-update").dataset.l10nId).toBe("search-bibtex-undo-context");
    const escape = new dialog.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    escape.preventDefault();
    list.dispatchEvent(escape);
    expect(dialog.closed).toBe(false);
  });

  it("retries from the selector, accepts a custom title, and opens only web links", async () => {
    sourcesUnavailable = true;
    await openSearchMenu();
    const doc = dialog.document;
    const status = doc.getElementById("status");
    expect(status.dataset.l10nId).toBe("search-bibtex-failed");
    expect(doc.getElementById("candidates").tabIndex).toBe(-1);
    expect(doc.getElementById("issues").hidden).toBe(false);

    const waitForSearch = action => {
      const result = Promise.withResolvers();
      const observer = new dialog.MutationObserver(() => {
        if (status.dataset.l10nId === "search-bibtex-searching") return;
        observer.disconnect();
        result.resolve();
      });
      observer.observe(status, { attributes: true, attributeFilter: ["data-l10n-id"] });
      action();
      return result.promise;
    };
    sourcesUnavailable = false;
    const correctedTitle = "Corrected query title";
    const doi = "10.1234/custom-query";
    doiEntries.set(doi, `@article{corrected, title={${correctedTitle}}, doi={${doi}}}`);
    crossrefItems = [{ title: [correctedTitle], DOI: doi }];
    await waitForSearch(() => doc.getElementById("retry").click());
    expect(status.dataset.l10nId).toBe("search-bibtex-found");
    expect(doc.getElementById("issues").open).toBe(false);
    expect(doc.getElementById("open-settings").hidden).toBe(false);
    expect(doc.getElementById("open-settings").parentElement).toBe(doc.getElementById("issues").parentElement);
    expect(doc.getElementById("issues-announcement").dataset.l10nId).toBe("search-bibtex-source-issues");
    const bridge = Zotero.SearchBibtexHostBridge;
    const openPreferences = bridge.openPreferences;
    try {
      bridge.openPreferences = () => { throw new Error("Test open settings failure"); };
      doc.getElementById("open-settings").click();
      const failure = doc.getElementById("operation-error");
      expect(failure.hidden).toBe(false);
      expect(failure.textContent).toContain("Test open settings failure");
    } finally {
      bridge.openPreferences = openPreferences;
    }

    const input = doc.getElementById("query-value");
    const queryForm = doc.getElementById("query-form");
    doc.getElementById("custom-search").open = true;
    doc.getElementById("query-kind").value = "doi";
    input.value = "an invalid DOI";
    queryForm.requestSubmit();
    expect(input.getAttribute("aria-invalid")).toBe("true");
    doc.getElementById("query-kind").value = "title";
    input.value = correctedTitle;
    capturedRequests.length = 0;
    await waitForSearch(() => queryForm.requestSubmit());
    const crossref = capturedRequests.find(request => request.host === "api.crossref.org");
    expect(new URL(crossref.url).searchParams.get("query.title")).toBe(correctedTitle);
    const resetQuery = doc.getElementById("reset-query");
    expect(resetQuery.hidden).toBe(false);
    expect(doc.getElementById("custom-query-summary").dataset.l10nId).toBe("search-bibtex-custom-query-active");
    expect(item.getField("caseName")).toBe(title);
    expect(candidateOptions(doc)[0].querySelector(".badge-score").dataset.l10nId).toBe("search-bibtex-score");
    const originalLaunch = Zotero.launchURL;
    const opened = [];
    Zotero.launchURL = url => opened.push(url);
    try {
      doc.querySelector("#candidate-links a").click();
      expect(opened).toEqual([`https://doi.org/${doi}`]);
      expect(() => Zotero.SearchBibtexHostBridge.openExternalUrl("file:///tmp/test")).toThrow();
      expect(opened.length).toBe(1);
    } finally {
      Zotero.launchURL = originalLaunch;
    }

    await waitForUpdateReady(doc);
    const apply = doc.getElementById("apply-update");
    expect(apply.disabled).toBe(false);
    let attemptedUpdate = false;
    const preventUpdate = event => {
      attemptedUpdate = true;
      event.stopImmediatePropagation();
    };
    apply.addEventListener("click", preventUpdate, true);
    doc.getElementById("custom-search").open = true;
    const mac = dialog.navigator.platform.startsWith("Mac");
    input.dispatchEvent(new dialog.KeyboardEvent("keydown", {
      key: "Enter", ctrlKey: !mac, metaKey: mac, bubbles: true, cancelable: true
    }));
    expect(attemptedUpdate).toBe(false);
    apply.removeEventListener("click", preventUpdate, true);

    capturedRequests.length = 0;
    await waitForSearch(() => resetQuery.click());
    const originalQuery = capturedRequests.find(request => request.host === "api.crossref.org");
    expect(new URL(originalQuery.url).searchParams.get("query.title")).toBe(title);
    expect(input.value).toBe("");
    expect(resetQuery.hidden).toBe(true);
    expect(doc.getElementById("custom-query-summary").dataset.l10nId).toBe("search-bibtex-custom-search");
  });

  it("preserves focus during a search and leaves Escape to the native dropdown", async () => {
    await openSearchMenu();
    const doc = dialog.document;
    const status = doc.getElementById("status");
    const bridge = Zotero.SearchBibtexHostBridge;
    const fetch = bridge.fetch;
    const gate = Promise.withResolvers();
    bridge.fetch = async (...args) => {
      await gate.promise;
      return fetch(...args);
    };
    try {
      const settled = new Promise(resolve => {
        const observer = new dialog.MutationObserver(() => {
          if (status.dataset.l10nId !== "search-bibtex-found") return;
          observer.disconnect();
          resolve();
        });
        observer.observe(status, { attributes: true, attributeFilter: ["data-l10n-id"] });
      });
      doc.getElementById("retry").click();
      expect(doc.activeElement).toBe(status);
      expect(dialog.getComputedStyle(status).outlineStyle).toBe("none");
      const close = doc.getElementById("close");
      close.focus();
      gate.resolve();
      await settled;
      expect(doc.activeElement).toBe(close);
    } finally {
      gate.resolve();
      bridge.fetch = fetch;
    }

    const customSearch = doc.getElementById("custom-search");
    const select = doc.getElementById("query-kind");
    const pressEscape = () => {
      const escape = new dialog.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      doc.activeElement.dispatchEvent(escape);
      expect(escape.defaultPrevented).toBe(true);
    };
    customSearch.open = true;
    select.focus();
    const nativeKeyDriver = Services.env.get("SEARCH_BIBTEX_TEST_XDOTOOL");
    if (nativeKeyDriver) {
      await Zotero.Utilities.Internal.exec(nativeKeyDriver, [
        "search", "--onlyvisible", "--name", "^Search BibTeX", "windowfocus", "--sync", "%@"
      ]);
      clickAtCenter(dialog, select);
      expect(select.matches(":open")).toBe(true);
      await Zotero.Utilities.Internal.exec(nativeKeyDriver, ["key", "Escape"]);
      await new Promise(resolve => dialog.requestAnimationFrame(resolve));
      expect(select.matches(":open")).toBe(false);
      expect(customSearch.open).toBe(true);
      expect(dialog.closed).toBe(false);
      await Zotero.Utilities.Internal.exec(nativeKeyDriver, ["key", "Escape"]);
      await new Promise(resolve => dialog.requestAnimationFrame(resolve));
    } else {
      pressEscape();
    }
    expect(customSearch.open).toBe(false);
    expect(dialog.closed).toBe(false);
    expect(doc.activeElement).toBe(customSearch.querySelector("summary"));
    await waitForUpdateReady(doc);
    const mode = doc.getElementById("update-mode");
    mode.focus();
    expect(doc.activeElement).toBe(mode);
    const closed = new Promise(resolve => dialog.addEventListener("unload", resolve, { once: true }));
    pressEscape();
    await closed;
  });

  it("uses system disabled colors for primary buttons in forced-colors mode", async () => {
    await openSearchMenu();
    const doc = dialog.document;
    await waitForUpdateReady(doc);
    dialog.browsingContext.forcedColorsOverride = "active";
    try {
      expect(dialog.matchMedia("(forced-colors: active)").matches).toBe(true);
      const apply = doc.getElementById("apply-update");
      // Read the colors after each state change, outside the transition.
      apply.style.transition = "none";
      apply.disabled = true;
      const disabled = dialog.getComputedStyle(apply);
      expect(disabled.forcedColorAdjust).toBe("auto");
      expect(disabled.opacity).toBe("1");
      const reference = doc.createElement("span");
      reference.style.color = "GrayText";
      reference.style.forcedColorAdjust = "none";
      doc.body.append(reference);
      expect(disabled.color).toBe(dialog.getComputedStyle(reference).color);
      apply.disabled = false;
      const enabled = dialog.getComputedStyle(apply);
      expect(enabled.forcedColorAdjust).toBe("none");
      reference.style.color = "HighlightText";
      reference.style.backgroundColor = "Highlight";
      const activePalette = dialog.getComputedStyle(reference);
      expect(enabled.color).toBe(activePalette.color);
      expect(enabled.backgroundColor).toBe(activePalette.backgroundColor);
      reference.remove();
    } finally {
      dialog.browsingContext.forcedColorsOverride = "none";
    }
  });

  it("remembers the selector size and reflows narrow windows", async () => {
    const sizePref = "extensions.zotero.search-bibtex.selectorSize";
    const splitterPref = "extensions.zotero.search-bibtex.bibtex-splitter.percent";
    Zotero.Prefs.set(sizePref, "100x100", true);
    await openSearchMenu();
    try {
      expect(dialog.innerWidth).toBeGreaterThanOrEqual(520);
      expect(dialog.innerHeight).toBeGreaterThanOrEqual(400);
      const resizes = new Promise(resolve => dialog.addEventListener("resize", resolve, { once: true }));
      const previousSize = Zotero.Prefs.get(sizePref, true);
      dialog.resizeTo(780, 600);
      await resizes;
      const size = [dialog.innerWidth, dialog.innerHeight];
      expect(Zotero.Prefs.get(sizePref, true)).toBe(previousSize);
      const doc = dialog.document;
      const splitter = doc.getElementById("bibtex-splitter");
      const candidatePanel = doc.getElementById("candidates-panel");
      const leftPane = candidatePanel.closest(".left-pane");
      const oldPaneHeight = leftPane.getBoundingClientRect().height;
      const oldCandidateHeight = candidatePanel.getBoundingClientRect().height;
      splitter.dispatchEvent(new dialog.KeyboardEvent("keydown", { key: "ArrowDown", cancelable: true }));
      const savedRatio = splitter.getAttribute("aria-valuenow");
      expect(candidatePanel.getBoundingClientRect().height).toBeGreaterThan(oldCandidateHeight);
      expect(leftPane.getBoundingClientRect().height).toBe(oldPaneHeight);
      expect(Zotero.Prefs.get(splitterPref, true)).toBe(Number(savedRatio));
      expect(dialog.getComputedStyle(doc.getElementById("workspace-splitter")).display).toBe("none");
      expect(dialog.getComputedStyle(doc.getElementById("update-preview")).containerType).toBe("inline-size");
      const footerTop = doc.querySelector(".dialog-footer").getBoundingClientRect().top;
      expect(doc.querySelector(".workspace").getBoundingClientRect().bottom).toBeLessThanOrEqual(footerTop);
      expect(doc.getElementById("update-preview").getBoundingClientRect().bottom).toBeLessThanOrEqual(footerTop);
      await closeWindow(dialog);
      expect(Zotero.Prefs.get(sizePref, true)).toBe(size.join("x"));
      await openSearchMenu();
      expect([dialog.innerWidth, dialog.innerHeight]).toEqual(size);
      expect(dialog.document.getElementById("bibtex-splitter").getAttribute("aria-valuenow")).toBe(savedRatio);
    } finally {
      Zotero.Prefs.clear(sizePref, true);
      Zotero.Prefs.clear(splitterPref, true);
    }
  });

  it("keeps a valid splitter ratio at zero size and reports preference write failure", async () => {
    await openSearchMenu();
    const doc = dialog.document;
    const splitter = doc.getElementById("bibtex-splitter");
    const pane = splitter.parentElement;
    const splitterPref = "extensions.zotero.search-bibtex.bibtex-splitter.percent";
    const ratio = splitter.getAttribute("aria-valuenow");
    const [x, y] = center(splitter);
    dialog.windowUtils.sendMouseEvent("mousedown", x, y, 0, 1, 0);
    try {
      expect(doc.activeElement).toBe(splitter);
      pane.style.blockSize = "0px";
      expect(pane.getBoundingClientRect().height).toBe(0);
      dialog.windowUtils.sendMouseEvent("mousemove", x, y + 20, 0, 0, 0, false, 0,
        dialog.MouseEvent.MOZ_SOURCE_MOUSE, true, false, 1);
      expect(splitter.getAttribute("aria-valuenow")).toBe(ratio);
      expect(pane.style.getPropertyValue("--candidate-size")).toBe(`${ratio}%`);
    } finally {
      pane.style.removeProperty("block-size");
      dialog.windowUtils.sendMouseEvent("mouseup", x, y, 0, 1, 0);
    }

    const originalSet = Zotero.Prefs.set;
    const saved = Zotero.Prefs.get(splitterPref, true);
    try {
      Zotero.Prefs.set = function (name, ...args) {
        if (name === splitterPref) throw new Error("Test splitter preference failure");
        return originalSet.call(this, name, ...args);
      };
      splitter.dispatchEvent(new dialog.KeyboardEvent("keydown", { key: "End", cancelable: true }));
      expect(splitter.getAttribute("aria-valuenow")).toBe(splitter.getAttribute("aria-valuemax"));
      expect(Zotero.Prefs.get(splitterPref, true)).toBe(saved);
      expect(doc.getElementById("operation-error").textContent).toContain("Test splitter preference failure");
    } finally {
      Zotero.Prefs.set = originalSet;
    }
    splitter.dispatchEvent(new dialog.KeyboardEvent("keydown", { key: "ArrowUp", cancelable: true }));
    expect(Zotero.Prefs.get(splitterPref, true)).toBe(Number(splitter.getAttribute("aria-valuenow")));
    Zotero.Prefs.clear(splitterPref, true);
  });

  it("keeps the focused diff checkbox and scroll position while toggling changes", async () => {
    item.setType(Zotero.ItemTypes.getID("journalArticle"));
    item.setField("title", "2023 Symposium on Operating Systems");
    item.setCreators([
      { creatorType: "author", firstName: "Previous", lastName: "First" },
      { creatorType: "author", firstName: "Unchanged", lastName: "Middle" },
      { creatorType: "author", firstName: "Previous", lastName: "Last" }
    ]);
    await item.saveTx();
    const doi = "10.1234/diff-checkbox";
    doiEntries.set(doi, `@article{diff, title={2024 Symposium on Distributed Systems}, journal={Journal}, author={New First and Unchanged Middle and New Last}, year={2024}, volume={2}, number={3}, pages={1--8}, abstract={${"An abstract with several words. ".repeat(30)}}}`);
    crossrefItems = [{ title: [title], DOI: doi }];
    await openSearchMenu();
    const doc = dialog.document;
    await waitForUpdateReady(doc);
    const diff = doc.getElementById("diff-list");
    const getRows = () => [...diff.querySelectorAll("[data-diff-key]")].map(row => row.dataset.diffKey);
    const rows = getRows();
    expect(rows.slice(0, 3)).toEqual(["title", "author", "publicationTitle"]);
    const titleRow = () => diff.querySelector('[data-diff-key="title"]');
    const checkbox = titleRow().querySelector("input");
    checkbox.focus();
    diff.style.maxHeight = "150px";
    diff.scrollTop = 30;
    const originalScroll = diff.scrollTop;
    expect(originalScroll).toBeGreaterThan(0);
    checkbox.click();
    expect(getRows()).toEqual(rows);
    expect(doc.activeElement).toBe(titleRow().querySelector("input"));
    expect(diff.scrollTop).toBe(originalScroll);
    expect(titleRow().querySelector("input").checked).toBe(false);

    const value = titleRow().querySelector(".diff-after .diff-text");
    const range = doc.createRange();
    range.selectNodeContents(value);
    dialog.getSelection().addRange(range);
    expect(dialog.getSelection().toString()).toContain("Symposium on Distributed Systems");
    value.click();
    expect(titleRow().querySelector("input").checked).toBe(false);
    const highlighted = container => [...container.querySelectorAll("mark")].map(mark => mark.textContent);
    expect(highlighted(titleRow().querySelector(".diff-before"))).toEqual(["2023", "Operating"]);
    expect(highlighted(value)).toEqual(["2024", "Distributed"]);
    expect(highlighted(diff.querySelector('[data-diff-key="author"] .diff-after'))).toEqual(["New First", "New Last"]);
    dialog.getSelection().removeAllRanges();
    const abstract = diff.querySelector('[data-diff-key="abstractNote"]');
    expect(abstract.classList.contains("collapsed")).toBe(true);
    abstract.querySelector("button").click();
    expect(abstract.classList.contains("collapsed")).toBe(false);
    diff.querySelector("#diff-select-all").click();
    expect(diff.querySelector("#diff-select-all").checked).toBe(true);
    diff.querySelector("#diff-select-all").click();
    expect(doc.getElementById("apply-update").disabled).toBe(true);
  });

  it("locks type conversion when Extra has a conflicting arXiv identifier", async () => {
    Zotero.Prefs.set(pref, JSON.stringify({ sourcePriority: ["crossref"] }), true);
    item.setType(Zotero.ItemTypes.getID("preprint"));
    item.setField("title", title);
    item.setField("repository", "arXiv");
    item.setField("archiveID", "2405.00001v1");
    item.setField("extra", "arXiv: 2301.00001");
    await item.saveTx();
    const doi = "10.1234/extra-locked";
    doiEntries.set(doi, `@inproceedings{locked, title={${title}}, booktitle={Proceedings}, doi={${doi}}}`);
    crossrefItems = [{ title: [title], DOI: doi }];
    await openSearchMenu();
    const doc = dialog.document;
    await waitForUpdateReady(doc);
    const row = doc.querySelector('[data-diff-kind="itemType"]');
    const checkbox = row.querySelector("input");
    expect(checkbox.disabled).toBe(true);
    expect(checkbox.checked).toBe(false);
    const note = doc.getElementById(checkbox.getAttribute("aria-describedby"));
    expect(note.dataset.l10nId).toBe("search-bibtex-diff-type-locked");
    expect(doc.querySelector("#update-conflicts p").dataset.l10nId).toBe("search-bibtex-update-type-blocked-conflict");
  });

  it("excludes a preprint downgrade from bulk selection and includes it in bulk clearing", async () => {
    Zotero.Prefs.set(pref, JSON.stringify({ sourcePriority: ["crossref"] }), true);
    item.setType(Zotero.ItemTypes.getID("journalArticle"));
    item.setField("title", title);
    item.setField("publicationTitle", "Formal Journal");
    await item.saveTx();
    const doi = "10.48550/arXiv.2405.00001";
    doiEntries.set(doi.toLowerCase(), "@misc{preprint, title={Updated title}, archivePrefix={arXiv}, eprint={2405.00001}, url={https://arxiv.org/abs/2405.00001v1}}");
    crossrefItems = [{ title: ["Updated title"], DOI: doi }];
    await openSearchMenu();
    const doc = dialog.document;
    await waitForUpdateReady(doc);
    const type = () => doc.querySelector('[data-diff-kind="itemType"] input');
    const selectAll = () => doc.getElementById("diff-select-all");
    expect(type().checked).toBe(false);
    expect(type().closest(".diff-row").querySelector(".diff-note").dataset.l10nId).toBe("search-bibtex-diff-downgrade-hint");
    selectAll().click();
    expect(selectAll().checked).toBe(false);
    type().click();
    expect(type().checked).toBe(true);
    expect(selectAll().indeterminate).toBe(true);
    selectAll().click();
    expect(selectAll().checked).toBe(true);
    selectAll().click();
    expect(type().checked).toBe(false);

    const { renderDiff } = ChromeUtils.importESModule("chrome://search-bibtex/content/diff-view.mjs");
    const onlyType = doc.createElement("div");
    const placeholder = doc.createElement("p");
    const itemType = {
      beforeLabel: "Journal Article", afterLabel: "Preprint",
      selectable: true, selected: false, isDowngradeToPreprint: true
    };
    for (const selected of [false, true]) {
      itemType.selected = selected;
      renderDiff(onlyType, placeholder, { diff: { itemType, fields: [], creators: [] } }, null, new Set(), () => {});
      expect(onlyType.querySelector("#diff-select-all")).toBeNull();
      expect(onlyType.querySelector(".diff-row input").checked).toBe(selected);
    }
    expect(selectAll().checked).toBe(false);
    expect(doc.getElementById("apply-update").disabled).toBe(true);
    selectAll().click();
    expect(type().checked).toBe(false);
  });

  it("lets the user reset an unreadable preference and surfaces selector read errors cleanly", async () => {
    Zotero.Prefs.set(pref, "{", true);
    await openSearchMenu();
    expect(dialog.document.getElementById("status").dataset.l10nId).toBe("search-bibtex-failed");
    expect(dialog.document.getElementById("issues").textContent).toBeTruthy();
    expect(dialog.document.getElementById("open-settings").hidden).toBe(false);
    const closed = new Promise(resolve => dialog.addEventListener("unload", resolve, { once: true }));
    clickAtCenter(dialog, dialog.document.getElementById("close"));
    await closed;

    const { win, form } = await openSettings();
    try {
      expect(form.querySelector('[role="status"]').dataset.l10nId).toBe("search-bibtex-settings-read-error");
      expect(form.querySelector('[role="status"]').dataset.tone).toBe("error");
      expect(Zotero.Prefs.get(pref, true)).toBe("{");
      expect(form.querySelector('[type="submit"]').disabled).toBe(true);
      const password = form.elements.openalexApiKey;
      const [show, clear] = password.parentElement.querySelectorAll("button");
      await win.document.l10n.translateElements([show, clear]);
      expect(show.textContent.trim()).toBeTruthy();
      expect(show.getAttribute("aria-label")).toContain("OpenAlex");
      expect(clear.disabled).toBe(true);
      expect(Number(win.getComputedStyle(password.closest("fieldset")).opacity)).toBeLessThan(1);
      form.elements.defaults.click();
      form.elements.confirmDefaults.click();
      expect(form.querySelector('[role="status"]').dataset.tone).toBe("success");
      expect(form.querySelectorAll("li input:checked").length).toBe(6);
      expect(Zotero.Prefs.get(pref, true)).toBeUndefined();
    } finally {
      await closeWindow(win);
    }
  });

  it("stage 1 round-trip: upgrades arXiv preprint to conferencePaper and undoes cleanly", async () => {
    const bridge = Zotero.SearchBibtexHostBridge;
    expect(bridge).toBeTruthy();
    const updateMod = await bridge.getUpdateModule();

    const preprint = new Zotero.Item("preprint");
    preprint.setField("title", "Stage 1 Preprint");
    preprint.setField("repository", "arXiv");
    preprint.setField("archiveID", "2401.12345v2");
    preprint.setField("extra", "User Note: keep\nCitation Key: customKey");
    preprint.setCreators([{ creatorType: "author", firstName: "Ada", lastName: "Lovelace" }]);
    await preprint.saveTx();

    try {
      const initialCount = await Zotero.Items.getAllIDs(preprint.libraryID);
      const bibNoPublisher = [
        "@inproceedings{conf2024,",
        "  title = {Stage 1 Conference Paper},",
        "  booktitle = {Proc. ICML},",
        "  author = {Ada Lovelace},",
        "  year = {2024},",
        "  pages = {10--20},",
        "  doi = {10.1145/123456}",
        "}"
      ].join("\n");
      const parsed1 = await bridge.parseBibtex(bibNoPublisher);
      expect(parsed1).toEqual({ ok: true, parsed: expect.any(Object) });

      const patch1 = updateMod.normalizeCandidatePatch(parsed1.parsed, {
        source: "dblp",
        title: "Stage 1 Conference Paper",
        authors: ["Ada Lovelace"],
        year: 2024,
        doi: "10.1145/123456",
        matchedQuery: "title",
        score: 1,
        scoreBreakdown: { title: 1, author: 0, year: 0, identifier: 0, source: 0 },
        bibtex: bibNoPublisher
      }, bibNoPublisher);

      const beforeSnap = bridge.readItemSnapshot(preprint);
      const plan1 = updateMod.buildUpdatePlan(beforeSnap, patch1, bridge.schema);
      expect(plan1.effectiveItemType).toBe("conferencePaper");
      expect(plan1.projected.fields.publisher ?? "").toBe("");
      expect(plan1.projected.fields.extra).toBe("User Note: keep\nCitation Key: customKey\narXiv: 2401.12345v2");

      const applyRes1 = await bridge.applyUpdateTransaction({
        libraryID: preprint.libraryID,
        itemKey: preprint.key,
        patch: patch1,
        settings: { mode: "overwrite", updateItemType: true, updateCitationKey: false },
        selection: {},
        expectedPlan: plan1
      });
      expect(applyRes1).toEqual({ ok: true, snapshot: expect.any(Object), committed: expect.any(Object) });

      Zotero.Items.unload(preprint.id);
      const reloaded1 = await Zotero.Items.getAsync(preprint.id);
      await reloaded1.loadAllData();
      expect(bridge.readItemSnapshot(reloaded1)).toEqual(plan1.projected);
      expect((await Zotero.Items.getAllIDs(preprint.libraryID)).length).toBe(initialCount.length);

      const undoRes1 = await bridge.undoUpdateTransaction({ committed: applyRes1.committed });
      expect(undoRes1).toEqual(expect.objectContaining({ ok: true }));
      Zotero.Items.unload(preprint.id);
      const reloadedUndo = await Zotero.Items.getAsync(preprint.id);
      await reloadedUndo.loadAllData();
      expect(bridge.readItemSnapshot(reloadedUndo)).toEqual(beforeSnap);

      const bibWithPublisher = [
        "@inproceedings{conf2024pub,",
        "  title = {Stage 1 Conference Paper},",
        "  booktitle = {Proc. ICML},",
        "  publisher = {ACM},",
        "  author = {Ada Lovelace},",
        "  year = {2024}",
        "}"
      ].join("\n");
      const parsed2 = await bridge.parseBibtex(bibWithPublisher);
      expect(parsed2).toEqual({ ok: true, parsed: expect.any(Object) });
      const patch2 = updateMod.normalizeCandidatePatch(parsed2.parsed, {
        source: "dblp",
        title: "Stage 1 Conference Paper",
        authors: ["Ada Lovelace"],
        year: 2024,
        matchedQuery: "title",
        score: 1,
        scoreBreakdown: { title: 1, author: 0, year: 0, identifier: 0, source: 0 },
        bibtex: bibWithPublisher
      }, bibWithPublisher);
      const plan2 = updateMod.buildUpdatePlan(beforeSnap, patch2, bridge.schema);
      expect(plan2.projected.fields.publisher).toBe("ACM");
      const applyRes2 = await bridge.applyUpdateTransaction({
        libraryID: preprint.libraryID,
        itemKey: preprint.key,
        patch: patch2,
        settings: { mode: "overwrite", updateItemType: true, updateCitationKey: false },
        selection: {},
        expectedPlan: plan2
      });
      expect(applyRes2).toEqual({ ok: true, snapshot: expect.any(Object), committed: expect.any(Object) });
      Zotero.Items.unload(preprint.id);
      const reloaded2 = await Zotero.Items.getAsync(preprint.id);
      await reloaded2.loadAllData();
      expect(reloaded2.getField("publisher")).toBe("ACM");
    } finally {
      const live = await Zotero.Items.getByLibraryAndKeyAsync(preprint.libraryID, preprint.key);
      if (live) await live.eraseTx();
    }
  });

  it("shows linked migrations for book->bookSection and case->journalArticle and respects itemType checkbox", async () => {
    const bridge = Zotero.SearchBibtexHostBridge;
    const book = new Zotero.Item("book");
    book.setField("title", "Original Book");
    book.setField("shortTitle", "OrigShort");
    await book.saveTx();

    const legalCase = new Zotero.Item("case");
    legalCase.setField("caseName", "Doe v. Roe");
    legalCase.setField("court", "Supreme Court");
    legalCase.setField("docketNumber", "24-001");
    legalCase.setCreators([{ creatorType: "counsel", firstName: "Jane", lastName: "Counsel" }]);
    await legalCase.saveTx();

    try {
      const doiBookSec = "10.1234/booksec";
      doiEntries.set(doiBookSec, [
        "@incollection{ch1,",
        "  title = {Chapter One},",
        "  booktitle = {Original Book},",
        "  pages = {1--15},",
        `  doi = {${doiBookSec}}`,
        "}"
      ].join("\n"));
      crossrefItems = [{ title: ["Chapter One"], DOI: doiBookSec }];
      await main.ZoteroPane.selectItem(book.id);
      await openSearchMenu();
      const doc = dialog.document;
      await waitForUpdateReady(doc);

      const headerField = doc.querySelector('.diff-row.diff-header [data-l10n-id="search-bibtex-diff-field"]');
      expect(headerField).toBeTruthy();
      const typeRow = doc.querySelector('[data-diff-kind="itemType"]');
      expect(typeRow).toBeTruthy();
      expect(typeRow.dataset.changeKind).toBe("type");
      const movedRow = doc.querySelector('[data-diff-kind="field"][data-diff-key="bookTitle"]');
      expect(movedRow).toBeTruthy();
      expect(movedRow.dataset.changeKind).toBe("moved");
      const clearedRow = doc.querySelector('[data-diff-kind="field"][data-diff-key="shortTitle"]');
      expect(clearedRow).toBeTruthy();
      expect(clearedRow.dataset.changeKind).toBe("cleared");
      // Linked rows keep the same 4-column grid alignment as selectable rows
      expect(Math.abs(typeRow.querySelector(".diff-field").getBoundingClientRect().left -
        movedRow.querySelector(".diff-field").getBoundingClientRect().left)).toBeLessThan(2);

      // Uncheck itemType -> linked rows disappear
      doc.querySelector('[data-diff-kind="itemType"] input').click();
      expect(doc.querySelector('[data-diff-kind="field"][data-diff-key="bookTitle"]')).toBeNull();
      expect(doc.querySelector('[data-diff-kind="field"][data-diff-key="shortTitle"]')).toBeNull();

      // Recheck itemType & apply -> saved item matches projection
      doc.querySelector('[data-diff-kind="itemType"] input').click();
      expect(doc.querySelector('[data-diff-kind="field"][data-diff-key="bookTitle"]')).toBeTruthy();
      await clickAndWaitUpdateStatus(doc, doc.getElementById("apply-update"), "search-bibtex-update-ready");
      expect(doc.getElementById("update-status").dataset.l10nId).toBe("search-bibtex-update-applied");

      Zotero.Items.unload(book.id);
      const reloadedBook = await Zotero.Items.getAsync(book.id);
      await reloadedBook.loadAllData();
      expect(Zotero.ItemTypes.getName(reloadedBook.itemTypeID)).toBe("bookSection");
      expect(reloadedBook.getField("title")).toBe("Chapter One");
      expect(reloadedBook.getField("bookTitle")).toBe("Original Book");
      expect(reloadedBook.getField("shortTitle")).toBe("");
      await closeWindow(dialog);

      // case -> journalArticle with incompatible counsel role
      const doiArticle = "10.1234/case-to-article";
      doiEntries.set(doiArticle, [
        "@article{caseart,",
        "  title = {Case Analysis},",
        "  journal = {Law Review},",
        "  year = {2024},",
        `  doi = {${doiArticle}}`,
        "}"
      ].join("\n"));
      crossrefItems = [{ title: ["Case Analysis"], DOI: doiArticle }];
      await main.ZoteroPane.selectItem(legalCase.id);
      await openSearchMenu();
      const caseDoc = dialog.document;
      await waitForUpdateReady(caseDoc);
      expect(caseDoc.querySelector('[data-diff-kind="field"][data-diff-key="court"]')).toBeTruthy();
      expect(caseDoc.querySelector('[data-diff-kind="field"][data-diff-key="docketNumber"]')).toBeTruthy();
      expect(caseDoc.querySelector('[data-diff-kind="creator"][data-diff-key="counsel"]')).toBeTruthy();
      expect(caseDoc.querySelector('[data-diff-kind="creator"][data-diff-key="contributor"]')).toBeTruthy();

      await clickAndWaitUpdateStatus(caseDoc, caseDoc.getElementById("apply-update"), "search-bibtex-update-ready");
      expect(caseDoc.getElementById("update-status").dataset.l10nId).toBe("search-bibtex-update-applied");
      Zotero.Items.unload(legalCase.id);
      const reloadedCase = await Zotero.Items.getAsync(legalCase.id);
      await reloadedCase.loadAllData();
      expect(Zotero.ItemTypes.getName(reloadedCase.itemTypeID)).toBe("journalArticle");
      expect(reloadedCase.getField("court")).toBe("");
      expect(reloadedCase.getField("docketNumber")).toBe("");
      expect(bridge.readItemSnapshot(reloadedCase).creators).toEqual([
        { creatorType: "contributor", firstName: "Jane", lastName: "Counsel" }
      ]);
    } finally {
      for (const id of [book.id, legalCase.id]) {
        const live = await Zotero.Items.getAsync(id);
        if (live) await live.eraseTx();
      }
    }
  });

  it("updates via arXiv formal DOI with LaTeX accents while preserving attachments, annotations, notes, tags, collections and relations", async () => {
    const paper = new Zotero.Item("preprint");
    paper.setField("title", "Draft Neural Study");
    paper.setField("repository", "arXiv");
    paper.setField("archiveID", "2403.01234v1");
    paper.setField("callNumber", "QA76.7");
    paper.addTag("user-tag");
    await paper.saveTx();

    const relatedTarget = new Zotero.Item("document");
    relatedTarget.setField("title", "Related Work");
    await relatedTarget.saveTx();
    paper.addRelatedItem(relatedTarget);
    await paper.saveTx();

    const collection = new Zotero.Collection();
    collection.libraryID = paper.libraryID;
    collection.name = "Preserved Collection";
    await collection.saveTx();
    paper.addToCollection(collection.id);
    await paper.saveTx();

    const pdfFile = Zotero.getTempDirectory();
    pdfFile.append(`draft-${Date.now()}.pdf`);
    await Zotero.File.putContentsAsync(pdfFile, "%PDF-1.4\n%%EOF\n");
    const attachment = await Zotero.Attachments.importFromFile({
      file: pdfFile,
      parentItemID: paper.id,
      contentType: "application/pdf",
      title: "Draft PDF"
    });
    const annotation = new Zotero.Item("annotation");
    annotation.libraryID = attachment.libraryID;
    annotation.parentID = attachment.id;
    annotation.annotationType = "highlight";
    annotation.annotationText = "Key theorem";
    annotation.annotationPageLabel = "1";
    annotation.annotationSortIndex = "00000|000001|00000";
    annotation.annotationPosition = JSON.stringify({ pageIndex: 0, rects: [[0, 0, 10, 10]] });
    await annotation.saveTx();

    const note = new Zotero.Item("note");
    note.libraryID = paper.libraryID;
    note.parentID = paper.id;
    note.setNote("<p>Preserved child note</p>");
    await note.saveTx();

    try {
      const originalDateAdded = paper.dateAdded;
      const formalDoi = "10.1145/latex.accents";
      arxivXml = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">',
        "  <entry>",
        "    <id>http://arxiv.org/abs/2403.01234v1</id>",
        "    <published>2024-03-01T00:00:00Z</published>",
        "    <title>Neural Study</title>",
        "    <author><name>Kurt Gödel</name></author>",
        `    <arxiv:doi>${formalDoi}</arxiv:doi>`,
        "  </entry>",
        "</feed>"
      ].join("");
      doiEntries.set(formalDoi, [
        "@inproceedings{godel2024,",
        "  title = {Neural Study on {G{\\\"o}del} Logic},",
        "  booktitle = {Proceedings of STOC},",
        "  author = {Kurt G{\\\"o}del},",
        "  editor = {Ada Lovelace},",
        "  pages = {100--112},",
        "  year = {2024},",
        `  doi = {${formalDoi}}`,
        "}"
      ].join("\n"));
      crossrefItems = [];

      await main.ZoteroPane.selectItem(paper.id);
      await openSearchMenu();
      const doc = dialog.document;
      await waitForUpdateReady(doc);

      const titleRow = doc.querySelector('[data-diff-kind="field"][data-diff-key="title"]');
      expect(titleRow.textContent).toContain("Gödel");
      const typeRow = doc.querySelector('[data-diff-kind="itemType"]');
      expect(typeRow.textContent).toContain("Conference Paper");

      await clickAndWaitUpdateStatus(doc, doc.getElementById("apply-update"), "search-bibtex-update-ready");
      expect(doc.getElementById("update-status").dataset.l10nId).toBe("search-bibtex-update-applied");

      Zotero.Items.unload(paper.id);
      const reloaded = await Zotero.Items.getAsync(paper.id);
      await reloaded.loadAllData();
      expect(Zotero.ItemTypes.getName(reloaded.itemTypeID)).toBe("conferencePaper");
      expect(reloaded.getField("title")).toBe("Neural Study on Gödel Logic");
      expect(reloaded.getField("proceedingsTitle")).toBe("Proceedings of STOC");
      expect(reloaded.getField("pages")).toBe("100–112");
      expect(reloaded.getField("callNumber")).toBe("QA76.7");
      expect(reloaded.getField("extra")).toContain("arXiv: 2403.01234v1");
      expect(reloaded.dateAdded).toBe(originalDateAdded);
      expect(reloaded.getTags().map(t => t.tag)).toEqual(["user-tag"]);
      expect(reloaded.getCollections()).toEqual([collection.id]);
      expect(reloaded.relatedItems).toEqual([relatedTarget.key]);
      expect(reloaded.getAttachments()).toEqual([attachment.id]);
      expect(reloaded.getNotes()).toEqual([note.id]);
      const reloadedAttachment = await Zotero.Items.getAsync(attachment.id);
      await reloadedAttachment.loadAllData();
      expect(reloadedAttachment.getAnnotations().map(a => a.id)).toEqual([annotation.id]);
    } finally {
      await collection.eraseTx();
      for (const id of [paper.id, relatedTarget.id]) {
        const live = await Zotero.Items.getAsync(id);
        if (live) await live.eraseTx();
      }
    }
  });

  it("handles parse errors, empty/multiple translator results, and slow-vs-fast candidate switching", async () => {
    const initialIds = await Zotero.Items.getAllIDs(item.libraryID);
    const badDoi = "10.1234/bad-syntax";
    const emptyDoi = "10.1234/empty-bib";
    const multiDoi = "10.1234/multi-bib";
    const fastDoi = "10.1234/fast-valid";

    doiEntries.set(badDoi, "@article{broken, title = {unclosed");
    doiEntries.set(emptyDoi, "% only a comment, no entries");
    doiEntries.set(multiDoi, "@article{a, title={One}}\n@article{b, title={Two}}");
    doiEntries.set(fastDoi, `@article{fast,\n  title = {${title}},\n  journal = {Fast Journal},\n  year = {2025}\n}`);

    crossrefItems = [
      { title: [title], DOI: badDoi },
      { title: ["Empty Bib"], DOI: emptyDoi },
      { title: ["Multi Bib"], DOI: multiDoi },
      { title: ["Fast Valid"], DOI: fastDoi }
    ];

    await openSearchMenu();
    const doc = dialog.document;
    const options = candidateOptions(doc);
    const applyButton = doc.getElementById("apply-update");
    const updateStatus = doc.getElementById("update-status");
    const idxOf = needle => options.findIndex(option => option.textContent.includes(needle));
    const badIdx = idxOf(title);
    const emptyIdx = idxOf("Empty Bib");
    const multiIdx = idxOf("Multi Bib");
    const fastIdx = idxOf("Fast Valid");
    expect(Math.min(badIdx, emptyIdx, multiIdx, fastIdx)).toBeGreaterThanOrEqual(0);

    // Malformed BibTeX
    clickAtCenter(dialog, options[badIdx]);
    await waitForUpdateReady(doc);
    expect(["search-bibtex-update-parse-error", "search-bibtex-update-parse-empty"]).toContain(updateStatus.dataset.l10nId);
    expect(applyButton.disabled).toBe(true);
    expect(doc.getElementById("copy").disabled).toBe(false);

    // 0 items
    clickAtCenter(dialog, options[emptyIdx]);
    await waitForUpdateReady(doc);
    expect(updateStatus.dataset.l10nId).toBe("search-bibtex-update-parse-empty");
    expect(applyButton.disabled).toBe(true);

    // >1 items
    clickAtCenter(dialog, options[multiIdx]);
    await waitForUpdateReady(doc);
    expect(updateStatus.dataset.l10nId).toBe("search-bibtex-update-parse-multiple");
    expect(applyButton.disabled).toBe(true);

    // Slow vs fast switching: make parseBibtex slow for Empty Bib and fast for Fast Valid
    const bridge = dialog.arguments[0].hostBridge;
    const origParse = bridge.parseBibtex;
    let releaseSlow;
    const slowGate = new Promise(resolve => { releaseSlow = resolve; });
    bridge.parseBibtex = async bib => {
      if (bib.includes("% only a comment")) {
        await slowGate;
        return origParse(bib);
      }
      return origParse(bib);
    };

    try {
      clickAtCenter(dialog, options[emptyIdx]); // slow candidate
      expect(applyButton.disabled).toBe(true);
      clickAtCenter(dialog, options[fastIdx]); // fast candidate
      await waitForUpdateReady(doc);
      expect(updateStatus.dataset.l10nId).toBe("search-bibtex-update-ready");
      expect(applyButton.disabled).toBe(false);

      // Now resolve slow candidate; stale completion must not overwrite fast candidate
      releaseSlow();
      await new Promise(resolve => dialog.setTimeout(resolve, 30));
      expect(selectedCandidateIndex(doc)).toBe(fastIdx);
      expect(updateStatus.dataset.l10nId).toBe("search-bibtex-update-ready");
      expect(doc.getElementById("bibtex").value).toContain("Fast Journal");
      expect(applyButton.disabled).toBe(false);
    } finally {
      bridge.parseBibtex = origParse;
    }

    expect((await Zotero.Items.getAllIDs(item.libraryID)).length).toBe(initialIds.length);
  });

  it("refuses stale commits after external edits and handles readonly/deleted states on update and undo", async () => {
    const book = new Zotero.Item("book");
    book.setField("title", "Concurrent Book");
    await book.saveTx();

    try {
      const doi = "10.1234/concurrent-book";
      doiEntries.set(doi, `@incollection{conc,\n  title = {New Chapter},\n  booktitle = {Concurrent Book},\n  doi = {${doi}}\n}`);
      crossrefItems = [{ title: ["New Chapter"], DOI: doi }];
      await main.ZoteroPane.selectItem(book.id);
      await openSearchMenu();
      const doc = dialog.document;
      await waitForUpdateReady(doc);

      // External edit before commit: add shortTitle that book->bookSection will clear
      book.setField("shortTitle", "AddedExternally");
      await book.saveTx();

      await clickAndWaitUpdateStatus(doc, doc.getElementById("apply-update"), "search-bibtex-update-ready");
      expect(doc.getElementById("update-status").dataset.l10nId).toBe("search-bibtex-update-external-conflict");
      expect(doc.querySelector('[data-diff-kind="field"][data-diff-key="shortTitle"]')).toBeTruthy();

      // Reconfirming with refreshed preview succeeds
      await clickAndWaitUpdateStatus(doc, doc.getElementById("apply-update"), "search-bibtex-update-external-conflict");
      expect(doc.getElementById("update-status").dataset.l10nId).toBe("search-bibtex-update-applied");

      // Readonly item blocks undo and update
      const origIsEditable = Zotero.Item.prototype.isEditable;
      Zotero.Item.prototype.isEditable = function (...args) {
        if (this.id === book.id) return false;
        return origIsEditable.apply(this, args);
      };
      try {
        await clickAndWaitUpdateStatus(doc, doc.getElementById("undo-update"), "search-bibtex-update-applied");
        expect(doc.getElementById("update-status").dataset.l10nId).toBe("search-bibtex-update-readonly");
      } finally {
        Zotero.Item.prototype.isEditable = origIsEditable;
      }

      // Undo succeeds once editable, enabling apply-update again, then readonly blocks apply-update
      await clickAndWaitUpdateStatus(doc, doc.getElementById("undo-update"), "search-bibtex-update-readonly");
      expect(doc.getElementById("update-status").dataset.l10nId).toBe("search-bibtex-undo-applied");

      Zotero.Item.prototype.isEditable = function (...args) {
        if (this.id === book.id) return false;
        return origIsEditable.apply(this, args);
      };
      try {
        await clickAndWaitUpdateStatus(doc, doc.getElementById("apply-update"), "search-bibtex-undo-applied");
        expect(doc.getElementById("update-status").dataset.l10nId).toBe("search-bibtex-update-readonly");
      } finally {
        Zotero.Item.prototype.isEditable = origIsEditable;
      }

      // Reopen selector, apply, and verify deleted (trashed) item blocks both undo and update
      await closeWindow(dialog);
      await openSearchMenu();
      const doc2 = dialog.document;
      await waitForUpdateReady(doc2);
      await clickAndWaitUpdateStatus(doc2, doc2.getElementById("apply-update"), "search-bibtex-update-ready");
      expect(doc2.getElementById("update-status").dataset.l10nId).toBe("search-bibtex-update-applied");

      book.deleted = true;
      await book.saveTx();
      await clickAndWaitUpdateStatus(doc2, doc2.getElementById("undo-update"), "search-bibtex-update-applied");
      expect(doc2.getElementById("update-status").dataset.l10nId).toBe("search-bibtex-update-deleted");

      book.deleted = false;
      await book.saveTx();
      await clickAndWaitUpdateStatus(doc2, doc2.getElementById("undo-update"), "search-bibtex-update-deleted");
      expect(doc2.getElementById("update-status").dataset.l10nId).toBe("search-bibtex-undo-applied");

      book.deleted = true;
      await book.saveTx();
      await clickAndWaitUpdateStatus(doc2, doc2.getElementById("apply-update"), "search-bibtex-undo-applied");
      expect(doc2.getElementById("update-status").dataset.l10nId).toBe("search-bibtex-update-deleted");
    } finally {
      const live = await Zotero.Items.getAsync(book.id);
      if (live) await live.eraseTx();
    }
  });

  it("performs conditional partial undo and blocks reverse type switch when external fields would be cleared", async () => {
    const preprint = new Zotero.Item("preprint");
    preprint.setField("title", "Original Preprint");
    preprint.setField("repository", "arXiv");
    preprint.setField("archiveID", "2405.00001v1");
    preprint.setField("extra", "Initial Note");
    await preprint.saveTx();

    try {
      const doi = "10.1234/undo-partial";
      doiEntries.set(doi, `@inproceedings{u,\n  title = {Updated Title},\n  booktitle = {Proc. ACL},\n  pages = {1--9},\n  year = {2024},\n  doi = {${doi}}\n}`);
      crossrefItems = [{ title: ["Updated Title"], DOI: doi }];
      await main.ZoteroPane.selectItem(preprint.id);
      await openSearchMenu();
      const doc = dialog.document;
      await waitForUpdateReady(doc);

      await clickAndWaitUpdateStatus(doc, doc.getElementById("apply-update"), "search-bibtex-update-ready");
      expect(doc.getElementById("update-status").dataset.l10nId).toBe("search-bibtex-update-applied");

      // Post-update external edits: modify title, add abstractNote, add handwritten Extra line
      const live = await Zotero.Items.getAsync(preprint.id);
      await live.loadAllData();
      live.setField("title", "User Edited Title");
      live.setField("abstractNote", "User Abstract");
      live.setField("extra", `${live.getField("extra")}\nUser Later Note`);
      await live.saveTx();

      await clickAndWaitUpdateStatus(doc, doc.getElementById("undo-update"), "search-bibtex-update-applied");
      expect(doc.getElementById("update-status").dataset.l10nId).toBe("search-bibtex-undo-partial");

      Zotero.Items.unload(preprint.id);
      const afterPartial = await Zotero.Items.getAsync(preprint.id);
      await afterPartial.loadAllData();
      expect(Zotero.ItemTypes.getName(afterPartial.itemTypeID)).toBe("preprint");
      expect(afterPartial.getField("title")).toBe("User Edited Title");
      expect(afterPartial.getField("abstractNote")).toBe("User Abstract");
      expect(afterPartial.getField("extra")).toBe("Initial Note\nUser Later Note");
      expect(afterPartial.getField("archiveID")).toBe("2405.00001v1");

      // Now update again and externally edit proceedingsTitle (invalid in preprint) -> type rollback blocked
      await closeWindow(dialog);
      await openSearchMenu();
      const doc2 = dialog.document;
      await waitForUpdateReady(doc2);
      await clickAndWaitUpdateStatus(doc2, doc2.getElementById("apply-update"), "search-bibtex-update-ready");
      expect(doc2.getElementById("update-status").dataset.l10nId).toBe("search-bibtex-update-applied");

      const live2 = await Zotero.Items.getAsync(preprint.id);
      await live2.loadAllData();
      live2.setField("proceedingsTitle", "Edited Proceedings Name");
      await live2.saveTx();

      await clickAndWaitUpdateStatus(doc2, doc2.getElementById("undo-update"), "search-bibtex-update-applied");
      expect(["search-bibtex-undo-partial", "search-bibtex-undo-all-conflicted"]).toContain(
        doc2.getElementById("update-status").dataset.l10nId
      );
      const undoArgs = doc2.l10n.getAttributes(doc2.getElementById("update-status")).args;
      expect(undoArgs.linkedCount).toBeGreaterThan(0);
      expect(undoArgs.linked).toContain(await doc2.l10n.formatValue("search-bibtex-diff-item-type"));

      Zotero.Items.unload(preprint.id);
      const afterBlocked = await Zotero.Items.getAsync(preprint.id);
      await afterBlocked.loadAllData();
      expect(Zotero.ItemTypes.getName(afterBlocked.itemTypeID)).toBe("conferencePaper");
      expect(afterBlocked.getField("proceedingsTitle")).toBe("Edited Proceedings Name");
      expect(afterBlocked.getField("extra")).toContain("arXiv: 2405.00001v1");
    } finally {
      const live = await Zotero.Items.getAsync(preprint.id);
      if (live) await live.eraseTx();
    }
  });

  it("recovers cleanly after a pre-save exception and succeeds once on retry", async () => {
    const bridge = Zotero.SearchBibtexHostBridge;
    const preprint = new Zotero.Item("preprint");
    preprint.setField("title", "Pre-Fault Title");
    preprint.setField("repository", "arXiv");
    preprint.setField("archiveID", "2406.00001");
    await preprint.saveTx();

    const origSave = Zotero.Item.prototype.save;
    try {
      const doi = "10.1234/pre-save-fault";
      doiEntries.set(doi, `@inproceedings{fault2024,\n  title = {Post-Fault Title},\n  booktitle = {Proc. Fault},\n  year = {2024},\n  doi = {${doi}}\n}`);
      crossrefItems = [{ title: ["Post-Fault Title"], DOI: doi }];

      await main.ZoteroPane.selectItem(preprint.id);
      await openSearchMenu();
      const doc = dialog.document;
      await waitForUpdateReady(doc);

      const beforeSnap = bridge.readItemSnapshot(preprint);
      let failOnce = true;
      Zotero.Item.prototype.save = async function (...args) {
        if (this.id === preprint.id && failOnce) {
          failOnce = false;
          expect(Zotero.ItemTypes.getName(this.itemTypeID)).toBe("conferencePaper");
          throw new Error("Simulated save failure");
        }
        return origSave.apply(this, args);
      };

      try {
        await clickAndWaitUpdateStatus(doc, doc.getElementById("apply-update"), "search-bibtex-update-ready");
      } finally {
        Zotero.Item.prototype.save = origSave;
      }

      expect(doc.getElementById("update-status").dataset.l10nId).toBe("search-bibtex-update-tx-failed");
      expect(doc.l10n.getAttributes(doc.getElementById("update-status")).args.detail).toContain("Simulated save failure");
      expect(doc.getElementById("issues").textContent).not.toContain("Simulated save failure");
      expect(doc.getElementById("undo-update").disabled).toBe(true);
      // In-memory reference must have zero partial edits
      expect(bridge.readItemSnapshot(preprint)).toEqual(beforeSnap);

      // Independent DB reload must also have zero partial edits
      Zotero.Items.unload(preprint.id);
      const freshReload = await Zotero.Items.getAsync(preprint.id);
      await freshReload.loadAllData();
      expect(bridge.readItemSnapshot(freshReload)).toEqual(beforeSnap);

      // Retry with fresh preview commits once
      await clickAndWaitUpdateStatus(doc, doc.getElementById("apply-update"), "search-bibtex-update-tx-failed");
      expect(doc.getElementById("update-status").dataset.l10nId).toBe("search-bibtex-update-applied");
      expect(doc.l10n.getAttributes(doc.getElementById("update-status")).args.detail).toBeUndefined();
      expect(doc.getElementById("undo-update").disabled).toBe(false);

      Zotero.Items.unload(preprint.id);
      const afterRetry = await Zotero.Items.getAsync(preprint.id);
      await afterRetry.loadAllData();
      expect(Zotero.ItemTypes.getName(afterRetry.itemTypeID)).toBe("conferencePaper");
      expect(afterRetry.getField("title")).toBe("Post-Fault Title");
    } finally {
      Zotero.Item.prototype.save = origSave;
      const live = await Zotero.Items.getAsync(preprint.id);
      if (live) await live.eraseTx();
    }
  });

  it("handles DBLP HTTP 202 HTML challenge warnings, SPARQL fallback, and DBLP crossref pairs with 0001 suffixes", async () => {
    dblpResponse = new Response("<!doctype html><html><title>Making sure you're not a bot!</title></html>", {
      status: 202,
      headers: { "Content-Type": "text/html; charset=utf-8" }
    });
    dblpSparqlResponse = new Response("SPARQL unavailable", { status: 500 });
    crossrefItems = [{ title: [title] }];

    await openSearchMenu();
    let doc = dialog.document;
    expect(doc.getElementById("issues").textContent).toContain("202");
    expect(candidateOptions(doc).length).toBe(1);
    await closeWindow(dialog);

    // When SPARQL fallback succeeds, DBLP candidate is returned without 202 error
    dblpSparqlResponse = {
      results: {
        bindings: [{
          pub: { value: "https://dblp.org/rec/conf/acl/SparqlPaper24" },
          title: { value: `${title}.` },
          year: { value: "2024" },
          venue: { value: "ACL" },
          authors: { value: "Ada Lovelace 0001" }
        }]
      }
    };
    crossrefItems = [];
    await openSearchMenu();
    doc = dialog.document;
    expect(doc.getElementById("issues").textContent).not.toContain("202");
    expect(candidateOptions(doc).length).toBe(1);
    expect(candidateOptions(doc)[0].querySelector(".badge-source").dataset.source).toBe("dblp");
    await closeWindow(dialog);
    dblpSparqlResponse = undefined;

    const preprint = new Zotero.Item("preprint");
    preprint.setField("title", "Crossref DBLP Paper");
    await preprint.saveTx();
    try {
      dblpResponse = {
        result: {
          hits: {
            hit: [{
              info: {
                title: "Crossref DBLP Paper.",
                authors: { author: [{ text: "Yizhong Wang 0001" }] },
                venue: "ACL",
                year: "2023",
                key: "conf/acl/Wang23"
              }
            }]
          }
        }
      };
      dblpEntries.set("conf/acl/Wang23.bib", [
        "@inproceedings{DBLP:conf/acl/Wang23,",
        "  author    = {Yizhong Wang 0001},",
        "  title     = {Crossref DBLP Paper},",
        "  pages     = {1--10},",
        "  crossref  = {DBLP:conf/acl/2023}",
        "}",
        "@proceedings{DBLP:conf/acl/2023,",
        "  editor    = {Program Chair},",
        "  title     = {Proceedings of ACL 2023},",
        "  publisher = {ACL},",
        "  year      = {2023}",
        "}"
      ].join("\n"));
      crossrefItems = [];
      await main.ZoteroPane.selectItem(preprint.id);
      await openSearchMenu();
      doc = dialog.document;
      await waitForUpdateReady(doc);
      expect(doc.getElementById("update-status").dataset.l10nId).toBe("search-bibtex-update-ready");

      await clickAndWaitUpdateStatus(doc, doc.getElementById("apply-update"), "search-bibtex-update-ready");
      expect(doc.getElementById("update-status").dataset.l10nId).toBe("search-bibtex-update-applied");

      Zotero.Items.unload(preprint.id);
      const reloaded = await Zotero.Items.getAsync(preprint.id);
      await reloaded.loadAllData();
      expect(Zotero.ItemTypes.getName(reloaded.itemTypeID)).toBe("conferencePaper");
      expect(reloaded.getField("proceedingsTitle")).toBe("Proceedings of ACL 2023");
      expect(reloaded.getField("publisher")).toBe("ACL");
      expect(Zotero.SearchBibtexHostBridge.readItemSnapshot(reloaded).creators).toEqual([
        { creatorType: "author", firstName: "Yizhong", lastName: "Wang" }
      ]);
    } finally {
      const live = await Zotero.Items.getAsync(preprint.id);
      if (live) await live.eraseTx();
    }
  });

  it("enforces target-host cooldown without duplicate entry hits and strips cross-origin credentials over native Zotero HTTP", async () => {
    const { HttpServer } = ChromeUtils.importESModule("chrome://remote/content/server/httpd.sys.mjs");
    const { createSearchSession, fetchJson, fetchText } = ChromeUtils.importESModule("chrome://search-bibtex/content/search.mjs");
    const servers = [];
    let entryHits = 0;
    let coolingHits = 0;
    let healthyHits = 0;
    let headerHits = 0;

    function startServer() {
      const server = new HttpServer();
      server.start(-1);
      servers.push(server);
      const port = server.identity.primaryPort;
      server.identity.add("http", "127.0.0.1", port);
      server.identity.add("http", "localhost", port);
      return { server, port };
    }

    try {
      const cooling = startServer();
      cooling.server.registerPrefixHandler("/", (_request, response) => {
        coolingHits += 1;
        response.setStatusLine("1.1", 503, "Service Unavailable");
        response.setHeader("Retry-After", "60", false);
        response.setHeader("Content-Type", "text/plain", false);
        response.write("Cooling down");
      });

      const healthy = startServer();
      healthy.server.registerPathHandler("/ok", (_request, response) => {
        healthyHits += 1;
        response.setStatusLine("1.1", 200, "OK");
        response.setHeader("Content-Type", "application/x-bibtex", false);
        response.write("@article{ZoteroRedirectOk,\n  title = {Healthy Native Redirect}\n}");
      });
      healthy.server.registerPathHandler("/set-cookie", (_request, response) => {
        response.setStatusLine("1.1", 200, "OK");
        response.setHeader("Set-Cookie", "zotero_search_test=secret-session; Path=/", false);
        response.setHeader("Cache-Control", "no-store", false);
        response.setHeader("Content-Type", "text/plain", false);
        response.write("cookie set");
      });
      healthy.server.registerPathHandler("/echo-bytes", (request, response) => {
        const bis = Components.classes["@mozilla.org/binaryinputstream;1"]
          .createInstance(Components.interfaces.nsIBinaryInputStream);
        bis.setInputStream(request.bodyInputStream);
        const len = bis.available();
        const reqBytes = len > 0 ? bis.readByteArray(len) : [];
        response.setStatusLine("1.1", 200, "OK");
        response.setHeader("Content-Type", "application/octet-stream", false);
        if (reqBytes.length > 0) {
          const bos = Components.classes["@mozilla.org/binaryoutputstream;1"]
            .createInstance(Components.interfaces.nsIBinaryOutputStream);
          bos.setOutputStream(response.bodyOutputStream);
          bos.writeByteArray(reqBytes);
        }
      });
      healthy.server.registerPathHandler("/headers", (request, response) => {
        headerHits += 1;
        const seen = {
          authorization: request.hasHeader("Authorization"),
          xApiKey: request.hasHeader("x-api-key"),
          crossrefPlusToken: request.hasHeader("Crossref-Plus-API-Token"),
          accept: request.hasHeader("Accept") ? request.getHeader("Accept") : "",
          xCustomTuple: request.hasHeader("X-Custom-Tuple") ? request.getHeader("X-Custom-Tuple") : "",
          xFromRequest: request.hasHeader("X-From-Request") ? request.getHeader("X-From-Request") : "",
          cookie: request.hasHeader("Cookie") ? request.getHeader("Cookie") : "",
          userAgent: request.hasHeader("User-Agent") ? request.getHeader("User-Agent") : ""
        };
        response.setStatusLine("1.1", 200, "OK");
        response.setHeader("Cache-Control", "no-store", false);
        response.setHeader("Content-Type", "application/json", false);
        response.write(JSON.stringify(seen));
      });

      const entry = startServer();
      entry.server.registerPathHandler("/entry-1", (_request, response) => {
        entryHits += 1;
        response.setStatusLine("1.1", 302, "Found");
        response.setHeader("Location", `http://localhost:${cooling.port}/target-1`, false);
      });
      entry.server.registerPathHandler("/entry-2", (_request, response) => {
        entryHits += 1;
        response.setStatusLine("1.1", 302, "Found");
        response.setHeader("Location", `http://localhost:${cooling.port}/target-2`, false);
      });
      entry.server.registerPathHandler("/entry-ok", (_request, response) => {
        entryHits += 1;
        response.setStatusLine("1.1", 302, "Found");
        response.setHeader("Location", `http://127.0.0.1:${healthy.port}/ok`, false);
      });
      entry.server.registerPathHandler("/auth-redirect", (_request, response) => {
        response.setStatusLine("1.1", 302, "Found");
        response.setHeader("Location", `http://127.0.0.1:${healthy.port}/headers`, false);
      });

      sourcesUnavailable = true;
      await openSearchMenu();
      const bridge = dialog.arguments[0].hostBridge;
      bridge.fetch = origHostFetch;
      expect(typeof bridge.fetch).toBe("function");

      const session = createSearchSession({ retry: { maxRetries: 1, baseDelayMs: 5, maxDelayMs: 10 } });

      await expect(
        fetchText(bridge.fetch, `http://127.0.0.1:${entry.port}/entry-1`, "application/x-bibtex", { session })
      ).rejects.toMatchObject({ status: 503, kind: "server-error" });
      expect(entryHits).toBe(1);
      expect(coolingHits).toBe(1);

      // Second entry redirects to the cooling host (localhost): must hit entry once and stop before hitting localhost again
      await expect(
        fetchText(bridge.fetch, `http://127.0.0.1:${entry.port}/entry-2`, "application/x-bibtex", { session })
      ).rejects.toMatchObject({ status: 503, kind: "server-error" });
      expect(entryHits).toBe(2);
      expect(coolingHits).toBe(1);

      // Entry redirecting to a healthy host still resolves cleanly
      const okBib = await fetchText(bridge.fetch, `http://127.0.0.1:${entry.port}/entry-ok`, "application/x-bibtex", { session });
      expect(okBib).toContain("@article{ZoteroRedirectOk");
      expect(entryHits).toBe(3);
      expect(healthyHits).toBe(1);

      // Same-hostname port change (127.0.0.1:entryPort -> 127.0.0.1:healthyPort) is cross-origin and must strip secrets
      const forwarded = await fetchJson(bridge.fetch, `http://127.0.0.1:${entry.port}/auth-redirect`, {
        session,
        headers: {
          Authorization: "Bearer oa-secret",
          "x-api-key": "s2-secret",
          "Crossref-Plus-API-Token": "Bearer cr-secret"
        }
      });
      expect(forwarded).toMatchObject({
        authorization: false,
        xApiKey: false,
        crossrefPlusToken: false,
        userAgent: "search-bibtex/0.1"
      });

      const headersUrl = `http://127.0.0.1:${healthy.port}/headers`;

      // Seed Zotero cookie jar via non-anonymous XPCOM XHR (explicit mozAnon: false for 10.*, untouched notificationCallbacks for 8.0)
      const ControlXHR = Components.utils.getGlobalForObject(Zotero.CookieSandbox ?? Zotero.HTTP).XMLHttpRequest;
      const controlRequest = url => new Promise((resolve, reject) => {
        const xhr = new ControlXHR({ mozAnon: false });
        xhr.mozBackgroundRequest = true;
        xhr.open("GET", url, true);
        if (xhr.channel instanceof Components.interfaces.nsIHttpChannelInternal) {
          xhr.channel.forceAllowThirdPartyCookie = true;
        }
        if (xhr.channel instanceof Components.interfaces.nsIRequest) {
          xhr.channel.loadFlags |= Components.interfaces.nsIRequest.LOAD_BYPASS_CACHE;
        }
        xhr.onloadend = () => resolve(xhr.responseText);
        xhr.onerror = () => reject(new Error(`Control XHR failed for ${url}`));
        xhr.send(null);
      });
      await controlRequest(`http://127.0.0.1:${healthy.port}/set-cookie`);
      const plainHeaders = JSON.parse(await controlRequest(headersUrl));
      expect(plainHeaders.cookie).toContain("zotero_search_test=secret-session");

      const anonFollowHeaders = await (await bridge.fetch(headersUrl)).json();
      expect(anonFollowHeaders.cookie).toBe("");

      const anonManualHeaders = await (await bridge.fetch(headersUrl, { redirect: "manual" })).json();
      expect(anonManualHeaders.cookie).toBe("");

      // redirect: "error" must fail before hitting the redirect target
      const healthyBeforeErrorRedirect = healthyHits;
      await expect(
        bridge.fetch(`http://127.0.0.1:${entry.port}/entry-ok`, { redirect: "error" })
      ).rejects.toMatchObject({ name: "TypeError" });
      expect(healthyHits).toBe(healthyBeforeErrorRedirect);

      // Binary POST via Request preserves exact non-UTF-8 bytes in both request and response
      const rawPayload = new Uint8Array([0xff, 0x00, 0xfe, 0x80]);
      const postRequest = new dialog.Request(`http://127.0.0.1:${healthy.port}/echo-bytes`, {
        method: "POST",
        body: rawPayload
      });
      const echoResponse = await bridge.fetch(postRequest);
      expect(echoResponse.status).toBe(200);
      expect(Array.from(new Uint8Array(await echoResponse.arrayBuffer()))).toEqual([0xff, 0x00, 0xfe, 0x80]);

      // Standard Fetch [key, value] tuple headers
      const tupleHeaders = await (await bridge.fetch(headersUrl, {
        headers: [["Accept", "application/x-bibtex"], ["X-Custom-Tuple", "tuple-ok"]]
      })).json();
      expect(tupleHeaders.accept).toBe("application/x-bibtex");
      expect(tupleHeaders.xCustomTuple).toBe("tuple-ok");

      // Request object headers (inherited and overridden by init)
      const reqHeaders = await (await bridge.fetch(new dialog.Request(headersUrl, {
        headers: { Accept: "application/x-bibtex", "X-From-Request": "req-ok" }
      }))).json();
      expect(reqHeaders.accept).toBe("application/x-bibtex");
      expect(reqHeaders.xFromRequest).toBe("req-ok");

      const overriddenHeaders = await (await bridge.fetch(new dialog.Request(headersUrl, {
        headers: { Accept: "text/plain", "X-From-Request": "req-only" }
      }), {
        headers: [["Accept", "application/json"]]
      })).json();
      expect(overriddenHeaders.accept).toBe("application/json");
      expect(overriddenHeaders.xFromRequest).toBe("");

      // Pre-aborted Request signal must not hit the server
      const reqAbort = new dialog.AbortController();
      reqAbort.abort();
      const hitsBeforeAbort = headerHits;
      await expect(
        bridge.fetch(new dialog.Request(headersUrl, { signal: reqAbort.signal }))
      ).rejects.toMatchObject({ name: "AbortError" });
      expect(headerHits).toBe(hitsBeforeAbort);

      // Aborted AbortSignal in init is honored by hostBridge.fetch
      const abortedController = new AbortController();
      abortedController.abort();
      await expect(
        bridge.fetch(`http://127.0.0.1:${healthy.port}/ok`, { signal: abortedController.signal })
      ).rejects.toMatchObject({ name: "AbortError" });
    } finally {
      try {
        Services.cookies.remove("127.0.0.1", "zotero_search_test", "/", {});
      } catch {}
      await Promise.all(servers.map(server => server.stop()));
    }
  });
});
