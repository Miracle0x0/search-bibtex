import { expect, it } from "zotero-plugin-scaffold/test";

it("searches a mapped item title, copies a candidate, and reports source failures", async () => {
  const main = Zotero.getMainWindow();
  const title = "Offline Zotero integration fixture";
  const item = new Zotero.Item("case");
  item.setField("caseName", title);
  await item.saveTx();

  let dialog;
  const hosts = new Set();
  let ready;
  let sourcesUnavailable = false;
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
  const clipboard = Zotero.Utilities.Internal.copyTextToClipboard;
  Services.obs.addObserver(observe, "document-element-inserted");
  try {
    await main.ZoteroPane.selectItem(item.id);
    await openSearchMenu();
    const doc = dialog.document;
    expect(doc.getElementById("issues").textContent).toContain("429");
    const list = doc.getElementById("candidates");
    expect(list.length).toBe(2);
    expect(doc.getElementById("title").textContent).toBe(title);
    expect(list.options[0].textContent).toContain(title);
    list.selectedIndex = 1;
    list.dispatchEvent(new dialog.Event("change"));
    let copied;
    Zotero.Utilities.Internal.copyTextToClipboard = text => { copied = text; };
    doc.getElementById("copy").click();
    expect(copied).toContain("title = {Second candidate}");
    expect(hosts.size).toBe(5);

    const closed = new Promise(resolve => dialog.addEventListener("unload", resolve, { once: true }));
    dialog.close();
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
  } finally {
    Services.obs.removeObserver(observe, "document-element-inserted");
    Zotero.Utilities.Internal.copyTextToClipboard = clipboard;
    dialog?.close();
    await item.eraseTx();
  }
});
