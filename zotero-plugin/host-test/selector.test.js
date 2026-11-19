import { afterEach, beforeEach, describe, expect, it } from "zotero-plugin-scaffold/test";

function clickAtCenter(win, element) {
  const rect = element.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  win.windowUtils.sendMouseEvent("mousemove", x, y, 0, 0, 0);
  win.windowUtils.sendMouseEvent("mousedown", x, y, 0, 1, 0);
  win.windowUtils.sendMouseEvent("mouseup", x, y, 0, 1, 0);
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

describe("Search BibTeX in Zotero", () => {
  const pref = "extensions.zotero.search-bibtex.searchSettings";
  const title = "Offline Zotero integration fixture";
  const hosts = new Set();
  let main, item, clipboard, dialog, ready, sourcesUnavailable;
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
    dialog.fetch = async input => {
      const host = new URL(input).hostname;
      hosts.add(host);
      if (sourcesUnavailable) return new Response("", { status: 503 });
      switch (host) {
        case "export.arxiv.org": return new Response("", { status: 429 });
        case "api.crossref.org": return Response.json({ message: { items: [
          { title: [title] }, { title: ["Second candidate"] }
        ] } });
        case "api.openalex.org": return Response.json({ results: [] });
        case "api.semanticscholar.org": return Response.json({ data: [] });
        case "dblp.org": return Response.json({ result: { hits: {} } });
        default: throw Error(`Unexpected test request to ${host}`);
      }
    };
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
    sourcesUnavailable = false;
    Services.obs.addObserver(observe, "document-element-inserted");
  });

  afterEach(async () => {
    Services.obs.removeObserver(observe, "document-element-inserted");
    Zotero.Utilities.Internal.copyTextToClipboard = clipboard;
    Zotero.Prefs.clear(pref, true);
    if (dialog && !dialog.closed) await closeWindow(dialog);
    await item.eraseTx();
  });

  it("renders an opaque selector and selects, copies and closes by mouse", async () => {
    await openSearchMenu();
    const doc = dialog.document;
    expect(doc.getElementById("issues").textContent).toContain("429");
    const list = doc.getElementById("candidates");
    expect(list.length).toBe(2);
    expect(doc.getElementById("title").textContent).toBe(title);
    expect(list.options[0].textContent).toContain(title);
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
    clickAtCenter(dialog, list.options[1]);
    expect(list.selectedIndex).toBe(1);
    let copied;
    Zotero.Utilities.Internal.copyTextToClipboard = text => { copied = text; };
    clickAtCenter(dialog, doc.getElementById("copy"));
    expect(copied).toContain("title = {Second candidate}");
    expect(hosts.size).toBe(5);

    const closed = new Promise(resolve => dialog.addEventListener("unload", resolve, { once: true }));
    clickAtCenter(dialog, doc.getElementById("close"));
    await closed;

    sourcesUnavailable = true;
    const menu = await openSearchMenu();
    expect(dialog.document.getElementById("status").dataset.l10nId).toBe("search-bibtex-failed");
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

  it("saves, applies and resets settings through Zotero preferences", async () => {
    const { win, form } = await openSettings();
    try {
      const checkboxes = [...form.querySelectorAll("li input")];
      expect(checkboxes.filter(box => box.checked).length).toBe(6);
      for (const field of [form.elements.limit, form.elements.timeout]) {
        const initial = field.value;
        field.value = "0";
        expect(form.checkValidity()).toBe(false);
        form.querySelector('[type="submit"]').click();
        expect(Zotero.Prefs.get(pref, true)).toBeUndefined();
        field.value = initial;
      }
      form.elements.limit.value = 1;
      form.elements.timeout.value = 5;
      form.elements.parallel.click();
      for (const box of checkboxes) box.click();
      form.querySelector('[type="submit"]').click();
      expect(form.querySelector('[role="status"]').dataset.l10nId).toBe("search-bibtex-choose-source");
      expect(Zotero.Prefs.get(pref, true)).toBeUndefined();
      form.querySelector('[value="crossref"]').click();
      form.querySelector('[value="dblp"]').click();
      const crossref = form.querySelector('[value="crossref"]').closest("li");
      crossref.querySelector("button").click();
      crossref.querySelector("button").click();
      form.querySelector('[type="submit"]').click();
      expect(JSON.parse(Zotero.Prefs.get(pref, true))).toEqual({
        sourcePriority: ["crossref", "dblp"], limit: 1, timeoutSeconds: 5, parallel: false
      });
    } finally {
      await closeWindow(win);
    }
    hosts.clear();
    await openSearchMenu();
    expect([...hosts]).toEqual(["api.crossref.org", "dblp.org"]);
    expect(dialog.document.getElementById("candidates").length).toBe(1);
    await closeWindow(dialog);

    const reopened = await openSettings();
    try {
      expect(reopened.form.elements.limit.value).toBe("1");
      expect(reopened.form.querySelector("li input").value).toBe("crossref");
      reopened.form.elements.defaults.click();
      expect(reopened.form.elements.limit.value).toBe("10");
      expect(Zotero.Prefs.get(pref, true)).toBeUndefined();
    } finally {
      await closeWindow(reopened.win);
    }
  });

  it("lets the user reset an unreadable preference", async () => {
    Zotero.Prefs.set(pref, "{", true);
    const { win, form } = await openSettings();
    try {
      expect(form.querySelector('[role="status"]').dataset.l10nId).toBe("search-bibtex-settings-read-error");
      expect(Zotero.Prefs.get(pref, true)).toBe("{");
      form.elements.defaults.click();
      expect(form.querySelectorAll("li input:checked").length).toBe(6);
      expect(Zotero.Prefs.get(pref, true)).toBeUndefined();
    } finally {
      await closeWindow(win);
    }
  });
});
