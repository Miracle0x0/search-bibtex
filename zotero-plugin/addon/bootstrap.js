const localeFile = "search-bibtex.ftl";
const dialogs = new Map();
let chromeHandle;

function install() {}
function uninstall() {}

async function startup({ id, rootURI }) {
  await Zotero.initializationPromise;
  const registrar = Components.classes["@mozilla.org/addons/addon-manager-startup;1"]
    .getService(Components.interfaces.amIAddonManagerStartup);
  chromeHandle = registrar.registerChrome(Services.io.newURI(rootURI + "manifest.json"), [
    ["content", "search-bibtex", rootURI + "content/"]
  ]);

  await Zotero.PreferencePanes.register({
    pluginID: id,
    id: "search-bibtex-preferences",
    src: "content/preferences.xhtml",
    stylesheets: ["content/preferences.css"],
    label: "Search BibTeX"
  });
  for (const window of Zotero.getMainWindows()) onMainWindowLoad({ window });
  Zotero.MenuManager.registerMenu({
    menuID: "search-bibtex-item",
    pluginID: id,
    target: "main/library/item",
    menus: [{
      menuType: "menuitem",
      l10nID: "search-bibtex-menu",
      onShowing(_event, context) {
        const [item] = context.items;
        context.setVisible(context.items.length === 1 && item.isRegularItem());
      },
      onCommand(event, context) {
        openSearch(event.target.ownerGlobal, context.items[0]);
      }
    }]
  });
}

function openSearch(owner, item) {
  const current = dialogs.get(owner);
  if (current && !current.window.closed) {
    if (current.itemID === item.id) {
      current.window.focus();
      return;
    }
    current.window.close();
  }

  const window = owner.openDialog("chrome://search-bibtex/content/selector.xhtml", "",
    "chrome,centerscreen,resizable,width=720,height=540", {
      item,
      prefs: Zotero.Prefs,
      copy: text => Zotero.Utilities.Internal.copyTextToClipboard(text),
      onClose(closed) {
        if (dialogs.get(owner)?.window === closed) dialogs.delete(owner);
      }
    });
  dialogs.set(owner, { itemID: item.id, window });
}

function onMainWindowLoad({ window }) {
  window.MozXULElement.insertFTLIfNeeded(localeFile);
}

function onMainWindowUnload({ window }) {
  dialogs.get(window)?.window.close();
  dialogs.delete(window);
}

function shutdown(_data, reason) {
  if (reason === APP_SHUTDOWN) return;
  for (const { window } of dialogs.values()) window.close();
  dialogs.clear();
  for (const window of Zotero.getMainWindows()) {
    window.document.querySelector(`link[href="${localeFile}"]`)?.remove();
  }
  chromeHandle.destruct();
}
