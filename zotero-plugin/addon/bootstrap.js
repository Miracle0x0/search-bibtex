const localeFile = "search-bibtex.ftl";
const BIBTEX_TRANSLATOR_ID = "9cb70025-a888-4a29-a210-93ec52da40d4";
const dialogs = new Map();
let chromeHandle;

function install() {}
function uninstall() {}

async function getUpdateModule() {
  return ChromeUtils.importESModule("chrome://search-bibtex/content/update.mjs");
}

function readItemSnapshot(item) {
  const itemType = Zotero.ItemTypes.getName(item.itemTypeID);
  const fields = {};
  for (const fieldName of item.getUsedFields(true)) {
    const value = item.getField(fieldName, false, false);
    if (typeof value === "string" && value !== "") {
      fields[fieldName] = value;
    }
  }
  const creators = toZoteroCreators(item.getCreatorsJSON());
  return { itemType, fields, creators };
}

function toZoteroCreators(creators) {
  return creators.map(creator => (
    creator.name !== undefined
      ? { creatorType: creator.creatorType, name: creator.name }
      : {
          creatorType: creator.creatorType,
          firstName: creator.firstName ?? "",
          lastName: creator.lastName ?? ""
        }
  ));
}

function applyMutationsToItem(item, targetItemType, fieldWrites, creators) {
  const currentType = Zotero.ItemTypes.getName(item.itemTypeID);
  if (targetItemType && targetItemType !== currentType) {
    const targetTypeID = Zotero.ItemTypes.getID(targetItemType);
    if (!targetTypeID) {
      throw new Error(`Invalid Zotero itemType: ${targetItemType}`);
    }
    item.setType(targetTypeID);
  }
  for (const [field, value] of Object.entries(fieldWrites || {})) {
    if (value === "" || value === null || value === undefined || value === false) {
      item.setField(field, "");
    } else {
      item.setField(field, value);
    }
  }
  if (creators !== undefined) {
    item.setCreators(toZoteroCreators(creators));
  }
}

function createSchemaAdapter() {
  return {
    isValidItemType(itemType) {
      return Boolean(Zotero.ItemTypes.getID(itemType));
    },
    resolveField(itemType, fieldOrBase, sourceItemType) {
      const typeID = Zotero.ItemTypes.getID(itemType);
      const fieldID = Zotero.ItemFields.getID(fieldOrBase);
      if (!typeID || !fieldID) return undefined;
      if (Zotero.ItemFields.isValidForType(fieldID, typeID)) {
        return Zotero.ItemFields.getName(fieldID) || undefined;
      }
      let baseID = fieldID;
      if (!Zotero.ItemFields.isBaseField(fieldID) && sourceItemType) {
        const sourceTypeID = Zotero.ItemTypes.getID(sourceItemType);
        if (sourceTypeID && Zotero.ItemFields.isValidForType(fieldID, sourceTypeID)) {
          baseID = Zotero.ItemFields.getBaseIDFromTypeAndField(sourceTypeID, fieldID) || fieldID;
        }
      }
      const mappedID = Zotero.ItemFields.getFieldIDFromTypeAndBase(typeID, baseID) || baseID;
      if (!Zotero.ItemFields.isValidForType(mappedID, typeID)) return undefined;
      return Zotero.ItemFields.getName(mappedID) || undefined;
    },
    isValidFieldForType(itemType, field) {
      const typeID = Zotero.ItemTypes.getID(itemType);
      const fieldID = Zotero.ItemFields.getID(field);
      if (!typeID || !fieldID) return false;
      return Boolean(Zotero.ItemFields.isValidForType(fieldID, typeID));
    },
    isValidCreatorTypeForType(itemType, creatorType) {
      const typeID = Zotero.ItemTypes.getID(itemType);
      const creatorTypeID = Zotero.CreatorTypes.getID(creatorType);
      if (!typeID || !creatorTypeID) return false;
      return Boolean(Zotero.CreatorTypes.isValidForItemType(creatorTypeID, typeID));
    },
    getItemTypeLabel(itemType) {
      return Zotero.ItemTypes.getID(itemType)
        ? Zotero.ItemTypes.getLocalizedString(itemType) || itemType
        : itemType;
    },
    getFieldLabel(field) {
      return Zotero.ItemFields.getID(field)
        ? Zotero.ItemFields.getLocalizedString(field) || field
        : field;
    },
    getCreatorTypeLabel(creatorType) {
      return Zotero.CreatorTypes.getID(creatorType)
        ? Zotero.CreatorTypes.getLocalizedString(creatorType) || creatorType
        : creatorType;
    },
    projectItem(base, targetItemType, fieldWrites, creators) {
      const temp = new Zotero.Item(base.itemType);
      for (const [field, value] of Object.entries(base.fields || {})) {
        if (value !== undefined && value !== "") {
          temp.setField(field, value);
        }
      }
      if (base.creators?.length) {
        temp.setCreators(toZoteroCreators(base.creators));
      }
      applyMutationsToItem(temp, targetItemType, fieldWrites, creators);
      return readItemSnapshot(temp);
    }
  };
}

function resolveDblpCrossrefPair(items, bibtexString) {
  if (!Array.isArray(items) || items.length !== 2) return items;
  const [child, parent] = items;
  if (!child || !parent || typeof parent.itemID !== "string") return items;
  const crossrefMatch = String(bibtexString ?? "").match(/\bcrossref\s*=\s*[{"']?\s*([^},"\s]+)/i);
  if (!crossrefMatch || crossrefMatch[1].toLowerCase() !== parent.itemID.trim().toLowerCase()) {
    return items;
  }
  const merged = { ...child };
  if (merged.itemType === "conferencePaper" && !merged.proceedingsTitle) {
    merged.proceedingsTitle = parent.proceedingsTitle || parent.bookTitle || parent.title;
  }
  if (merged.itemType === "bookSection" && !merged.bookTitle) {
    merged.bookTitle = parent.bookTitle || parent.title;
  }
  for (const field of ["publisher", "place", "eventPlace", "series", "seriesNumber", "volume", "date", "ISBN", "ISSN", "conferenceName"]) {
    if (!merged[field] && parent[field]) {
      merged[field] = parent[field];
    }
  }
  return [merged];
}

async function parseBibtex(bibtexString) {
  try {
    await Zotero.Translators.init();
    const translate = new Zotero.Translate.Import();
    translate.setTranslator(BIBTEX_TRANSLATOR_ID);
    translate.setString(String(bibtexString ?? ""));
    const rawItems = await translate.translate({ libraryID: false, saveAttachments: false });
    const items = resolveDblpCrossrefPair(rawItems, bibtexString);
    if (!Array.isArray(items) || items.length !== 1) {
      return { ok: false, reason: "count", count: Array.isArray(items) ? items.length : 0 };
    }
    const raw = items[0];
    if (
      !raw ||
      typeof raw !== "object" ||
      !raw.itemType ||
      raw.itemType === "attachment" ||
      raw.itemType === "note" ||
      raw.itemType === "annotation"
    ) {
      return { ok: false, reason: "not-regular", itemType: String(raw?.itemType ?? "") };
    }
    const updateMod = await getUpdateModule();
    const fields = {};
    for (const key of updateMod.WHITELISTED_CANDIDATE_FIELDS) {
      const val = raw[key];
      if (typeof val === "string" && val.trim()) {
        fields[key] = val.trim();
      } else if (typeof val === "number") {
        fields[key] = String(val);
      }
    }
    const creators = Array.isArray(raw.creators)
      ? raw.creators.map(updateMod.normalizeCreator)
      : [];
    const extra = typeof raw.extra === "string" ? raw.extra : "";
    return {
      ok: true,
      parsed: {
        itemType: raw.itemType,
        itemID: typeof raw.itemID === "string" ? raw.itemID : undefined,
        fields,
        creators,
        extra
      }
    };
  } catch (error) {
    return { ok: false, reason: "parse-error", message: String(error?.message || error) };
  }
}

async function loadEditableLiveItem(libraryID, itemKey) {
  const live = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, itemKey);
  if (!live) return { ok: false, reason: "deleted" };
  await live.loadAllData();
  if (live.deleted) return { ok: false, reason: "deleted" };
  if (!live.isRegularItem()) return { ok: false, reason: "not-regular" };
  if (!live.isEditable()) return { ok: false, reason: "readonly" };
  return { ok: true, item: live };
}

async function recoverInMemoryItem(live, preTxTypeID, preTxSnapshot) {
  try {
    if (live.itemTypeID !== preTxTypeID) {
      live.setType(preTxTypeID);
    }
    if (preTxSnapshot) {
      for (const usedField of live.getUsedFields(true)) {
        if (!(usedField in preTxSnapshot.fields)) {
          live.setField(usedField, "");
        }
      }
      for (const [field, value] of Object.entries(preTxSnapshot.fields || {})) {
        live.setField(field, value);
      }
      live.setCreators(toZoteroCreators(preTxSnapshot.creators || []));
    }
    if (typeof live._clearChanged === "function") {
      live._clearChanged();
    }
    await live.loadAllData(true);
  } catch (recoveryError) {
    Zotero.logError(recoveryError);
  }
}

function snapshotsMatch(a, b) {
  if (a.itemType !== b.itemType) return false;
  const keysA = Object.keys(a.fields).filter(k => a.fields[k] !== "");
  const keysB = Object.keys(b.fields).filter(k => b.fields[k] !== "");
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (a.fields[key] !== b.fields[key]) return false;
  }
  if (a.creators.length !== b.creators.length) return false;
  for (let i = 0; i < a.creators.length; i += 1) {
    const ca = a.creators[i];
    const cb = b.creators[i];
    if (
      ca.creatorType !== cb.creatorType ||
      (ca.name ?? "") !== (cb.name ?? "") ||
      (ca.firstName ?? "") !== (cb.firstName ?? "") ||
      (ca.lastName ?? "") !== (cb.lastName ?? "")
    ) {
      return false;
    }
  }
  return true;
}

async function runItemTransaction(libraryID, itemKey, callback) {
  let outcome;
  let txError;
  try {
    await Zotero.DB.executeTransaction(async () => {
      const checked = await loadEditableLiveItem(libraryID, itemKey);
      if (!checked.ok) {
        outcome = { ok: false, reason: checked.reason };
        return;
      }
      const live = checked.item;
      const preTxTypeID = live.itemTypeID;
      const currentSnapshot = readItemSnapshot(live);
      try {
        outcome = await callback(live, currentSnapshot);
      } catch (innerError) {
        await recoverInMemoryItem(live, preTxTypeID, currentSnapshot);
        throw innerError;
      }
    });
  } catch (error) {
    txError = error;
  }
  if (txError) {
    const refreshed = await loadEditableLiveItem(libraryID, itemKey);
    return {
      ok: false,
      reason: "transaction-error",
      message: String(txError?.message || txError),
      snapshot: refreshed.ok ? readItemSnapshot(refreshed.item) : undefined
    };
  }
  return outcome;
}

function createHostBridge() {
  const schema = createSchemaAdapter();
  return {
    schema,
    getUpdateModule,
    parseBibtex,
    readItemSnapshot,
    async checkItemEditable(libraryID, itemKey) {
      const checked = await loadEditableLiveItem(libraryID, itemKey);
      if (!checked.ok) return checked;
      return { ok: true, snapshot: readItemSnapshot(checked.item) };
    },
    async applyUpdateTransaction({
      libraryID,
      itemKey,
      patch,
      settings,
      selection,
      expectedPlan
    }) {
      const updateMod = await getUpdateModule();
      return runItemTransaction(libraryID, itemKey, async (live, currentSnapshot) => {
        const freshPlan = updateMod.buildUpdatePlan(currentSnapshot, patch, schema, settings, selection);
        const conflicts = updateMod.findPlanConflicts(expectedPlan, freshPlan);
        if (conflicts.length > 0) {
          return { ok: false, reason: "conflict", conflicts, freshPlan, snapshot: currentSnapshot };
        }
        if (!freshPlan.diff.hasChanges) {
          return { ok: false, reason: "no-changes", freshPlan, snapshot: currentSnapshot };
        }
        applyMutationsToItem(live, freshPlan.effectiveItemType, freshPlan.fieldWrites, freshPlan.nextCreators);
        const afterApplySnapshot = readItemSnapshot(live);
        if (!snapshotsMatch(afterApplySnapshot, freshPlan.projected)) {
          throw new Error("Applied item state diverged from confirmed preview.");
        }
        await live.save();
        const committedSnapshot = readItemSnapshot(live);
        return {
          ok: true,
          snapshot: committedSnapshot,
          committed: {
            libraryID,
            itemKey,
            before: currentSnapshot,
            after: committedSnapshot,
            diff: freshPlan.diff
          }
        };
      });
    },
    async undoUpdateTransaction({ committed }) {
      const updateMod = await getUpdateModule();
      return runItemTransaction(committed.libraryID, committed.itemKey, async (live, currentSnapshot) => {
        const undoPlan = updateMod.buildUndoPlan(committed, currentSnapshot, schema);
        if (undoPlan.status === "all-conflicted") {
          return {
            ok: false,
            reason: "all-conflicted",
            undoPlan,
            snapshot: currentSnapshot
          };
        }
        applyMutationsToItem(live, undoPlan.targetItemType, undoPlan.fieldWrites, undoPlan.nextCreators);
        await live.save();
        const restoredSnapshot = readItemSnapshot(live);
        return {
          ok: true,
          status: undoPlan.status,
          reverted: undoPlan.reverted,
          conflicts: undoPlan.conflicts,
          typeRollbackBlocked: undoPlan.typeRollbackBlocked,
          snapshot: restoredSnapshot
        };
      });
    }
  };
}

async function startup({ id, rootURI }) {
  await Zotero.initializationPromise;
  const registrar = Components.classes["@mozilla.org/addons/addon-manager-startup;1"]
    .getService(Components.interfaces.amIAddonManagerStartup);
  chromeHandle = registrar.registerChrome(Services.io.newURI(rootURI + "manifest.json"), [
    ["content", "search-bibtex", rootURI + "content/"]
  ]);
  Zotero.SearchBibtexHostBridge = createHostBridge();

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

  const hostBridge = Zotero.SearchBibtexHostBridge;
  if (!hostBridge) {
    throw new Error("Search BibTeX host bridge is not initialized.");
  }
  const window = owner.openDialog("chrome://search-bibtex/content/selector.xhtml", "",
    "chrome,centerscreen,resizable,width=1120,height=740", {
      item,
      prefs: Zotero.Prefs,
      copy: text => Zotero.Utilities.Internal.copyTextToClipboard(text),
      hostBridge,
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
  delete Zotero.SearchBibtexHostBridge;
  for (const window of Zotero.getMainWindows()) {
    window.document.querySelector(`link[href="${localeFile}"]`)?.remove();
  }
  chromeHandle.destruct();
}
