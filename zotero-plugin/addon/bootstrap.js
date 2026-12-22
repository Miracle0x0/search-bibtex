const localeFile = "search-bibtex.ftl";
const preferencesID = "search-bibtex-preferences";
const menuID = "search-bibtex-item";
const windowSizePref = "extensions.zotero.search-bibtex.selectorSize";
const pluginIcon = "chrome://search-bibtex/content/search-bibtex.svg";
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

function createAbortError() {
  const error = new Error("Aborted");
  error.name = "AbortError";
  return error;
}

function normalizeRequestHeaders(rawHeaders) {
  const entries = [];
  if (!rawHeaders) return entries;
  if (Array.isArray(rawHeaders)) {
    for (const pair of rawHeaders) {
      if (Array.isArray(pair) && pair.length >= 2) {
        entries.push([String(pair[0]), String(pair[1])]);
      }
    }
    return entries;
  }
  if (typeof rawHeaders.entries === "function") {
    for (const [key, value] of rawHeaders.entries()) {
      entries.push([String(key), String(value)]);
    }
    return entries;
  }
  if (typeof rawHeaders.forEach === "function") {
    rawHeaders.forEach((value, key) => {
      entries.push([String(key), String(value)]);
    });
    return entries;
  }
  for (const [key, value] of Object.entries(rawHeaders)) {
    if (value !== undefined) {
      entries.push([key, String(value)]);
    }
  }
  return entries;
}

function buildResponseHeaders({ HeadersCtor, xhr, redirectStatus, redirectLocation, redirectChannel }) {
  const responseHeaders = new HeadersCtor();
  if (redirectStatus) {
    if (redirectChannel && typeof redirectChannel.visitResponseHeaders === "function") {
      try {
        redirectChannel.visitResponseHeaders({
          visitHeader(name, value) {
            try {
              responseHeaders.append(name, value);
            } catch {}
          }
        });
      } catch {}
    }
    if (redirectChannel && typeof redirectChannel.getResponseHeader === "function") {
      for (const name of ["Content-Type", "Retry-After"]) {
        if (!responseHeaders.has(name)) {
          try {
            const value = redirectChannel.getResponseHeader(name);
            if (typeof value === "string" && value !== "") {
              responseHeaders.set(name, value);
            }
          } catch {}
        }
      }
    }
    if (redirectLocation) {
      responseHeaders.set("Location", redirectLocation);
    }
    return responseHeaders;
  }
  if (typeof xhr.getAllResponseHeaders === "function") {
    const raw = xhr.getAllResponseHeaders() || "";
    for (const line of raw.split(/\r?\n/)) {
      const colonIndex = line.indexOf(":");
      if (colonIndex <= 0) continue;
      const name = line.slice(0, colonIndex).trim();
      const value = line.slice(colonIndex + 1).trim();
      if (name) {
        try {
          responseHeaders.append(name, value);
        } catch {}
      }
    }
  }
  return responseHeaders;
}

async function hostFetch(input, init = {}) {
  const isRequest = typeof input === "object" && input !== null && typeof input.url === "string";
  const isUrl = typeof input === "object" && input !== null && !isRequest && typeof input.href === "string";
  const url = typeof input === "string"
    ? input
    : isRequest
      ? input.url
      : isUrl
        ? input.href
        : String(input);
  const method = String(init?.method ?? (isRequest && input.method ? input.method : "GET"));
  const redirectMode = init?.redirect ?? (isRequest && input.redirect ? input.redirect : "follow");
  const rawHeaders = init && init.headers !== undefined
    ? init.headers
    : (isRequest && input.headers ? input.headers : undefined);
  const headerEntries = normalizeRequestHeaders(rawHeaders);
  const hasSignalOverride = init !== null && typeof init === "object" && "signal" in init;
  const signal = hasSignalOverride
    ? (init.signal === null ? undefined : (init.signal !== undefined ? init.signal : (isRequest ? input.signal : undefined)))
    : (isRequest ? input.signal : undefined);

  if (signal?.aborted) {
    throw signal.reason ?? createAbortError();
  }

  let body = null;
  if (init && init.body !== undefined) {
    body = init.body;
    if (body !== null && typeof body === "object" && "buffer" in body && typeof body.byteLength === "number") {
      body = Uint8Array.from(new Uint8Array(body.buffer, body.byteOffset ?? 0, body.byteLength));
    } else if (
      body !== null
      && typeof body === "object"
      && typeof body.byteLength === "number"
      && typeof body.slice === "function"
      && !("size" in body)
    ) {
      body = Uint8Array.from(new Uint8Array(body));
    }
  } else if (isRequest && !/^(GET|HEAD)$/i.test(method) && typeof input.arrayBuffer === "function") {
    const rawBytes = await input.arrayBuffer();
    if (rawBytes && rawBytes.byteLength > 0) {
      body = Uint8Array.from(new Uint8Array(rawBytes));
    }
  }

  if (signal?.aborted) {
    throw signal.reason ?? createAbortError();
  }

  const mainWindow = Zotero.getMainWindow();
  const XHRCtor = typeof XMLHttpRequest === "function" ? XMLHttpRequest : mainWindow?.XMLHttpRequest;
  const HeadersCtor = typeof Headers === "function" ? Headers : mainWindow?.Headers;
  const ResponseCtor = typeof Response === "function" ? Response : mainWindow?.Response;

  return await new Promise((resolve, reject) => {
    const xhr = new XHRCtor({ mozAnon: true });
    xhr.mozBackgroundRequest = true;
    xhr.timeout = 0;

    let settled = false;
    let aborted = false;
    let redirectError = false;
    let redirectStatus = 0;
    let redirectLocation = "";
    let redirectChannel = null;

    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort);
    };
    const settleResolve = value => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };
    const settleReject = error => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const onAbort = () => {
      aborted = true;
      try {
        xhr.abort();
      } catch {}
      settleReject(signal?.reason ?? createAbortError());
    };

    signal?.addEventListener("abort", onAbort, { once: true });

    try {
      xhr.open(method, url, true);
      xhr.responseType = "arraybuffer";
      if (xhr.channel instanceof Components.interfaces.nsIRequest) {
        xhr.channel.loadFlags |= Components.interfaces.nsIRequest.LOAD_ANONYMOUS;
      }
      if (
        (redirectMode === "manual" || redirectMode === "error")
        && xhr.channel instanceof Components.interfaces.nsIHttpChannelInternal
      ) {
        xhr.channel.notificationCallbacks = {
          QueryInterface: ChromeUtils.generateQI(["nsIInterfaceRequestor"]),
          getInterface(aIID) {
            if (aIID.equals(Ci.nsIChannelEventSink)) {
              return {
                asyncOnChannelRedirect(oldChannel, newChannel, flags, callback) {
                  if (redirectMode === "error") {
                    redirectError = true;
                    oldChannel.cancel(Cr.NS_BINDING_ABORTED);
                    callback.onRedirectVerifyCallback(Cr.NS_BINDING_ABORTED);
                    settleReject(new TypeError(`Unexpected redirect for ${url}`));
                    return;
                  }
                  try {
                    redirectChannel = oldChannel.QueryInterface(Ci.nsIHttpChannel);
                    const channelStatus = redirectChannel.responseStatus;
                    redirectStatus = channelStatus >= 300 && channelStatus < 400
                      ? channelStatus
                      : (flags & Ci.nsIChannelEventSink.REDIRECT_PERMANENT ? 301 : 302);
                  } catch {
                    redirectStatus = flags & Ci.nsIChannelEventSink.REDIRECT_PERMANENT ? 301 : 302;
                  }
                  redirectLocation = newChannel.URI.spec;
                  oldChannel.cancel(Cr.NS_BINDING_ABORTED);
                  callback.onRedirectVerifyCallback(Cr.NS_BINDING_ABORTED);
                }
              };
            }
            throw Components.Exception("No interface available", Cr.NS_ERROR_NO_INTERFACE);
          }
        };
      }
      for (const [name, value] of headerEntries) {
        xhr.setRequestHeader(name, value);
      }

      xhr.onloadend = () => {
        if (settled) return;
        if (aborted || signal?.aborted) {
          settleReject(signal?.reason ?? createAbortError());
          return;
        }
        if (redirectError) {
          settleReject(new TypeError(`Unexpected redirect for ${url}`));
          return;
        }
        const status = redirectStatus || xhr.status;
        if (!status || status < 100 || status > 599) {
          settleReject(new TypeError(`NetworkError when attempting to fetch resource: ${url}`));
          return;
        }
        const responseHeaders = buildResponseHeaders({
          HeadersCtor,
          xhr,
          redirectStatus,
          redirectLocation,
          redirectChannel
        });
        const nullBodyStatus = status === 101
          || status === 204
          || status === 205
          || status === 304
          || (status >= 301 && status <= 308);
        const rawResponse = xhr.response;
        const responseBody = !nullBodyStatus && rawResponse && typeof rawResponse.byteLength === "number"
          ? new Uint8Array(rawResponse)
          : null;
        const response = new ResponseCtor(responseBody, { status, headers: responseHeaders });
        if (!redirectStatus && typeof xhr.responseURL === "string" && xhr.responseURL) {
          try {
            Object.defineProperty(response, "url", { value: xhr.responseURL, enumerable: true });
          } catch {}
        }
        settleResolve(response);
      };

      if (signal?.aborted) {
        onAbort();
        return;
      }
      xhr.send(body);
    } catch (error) {
      if (aborted || signal?.aborted) {
        settleReject(signal?.reason ?? createAbortError());
        return;
      }
      settleReject(error);
    }
  });
}

function createHostBridge() {
  const schema = createSchemaAdapter();
  return {
    schema,
    fetch: hostFetch,
    openPreferences: () => Zotero.Utilities.Internal.openPreferences(preferencesID),
    openExternalUrl(value) {
      const url = new URL(value);
      if (url.protocol !== "https:" && url.protocol !== "http:") {
        throw new TypeError("Expected an HTTP(S) URL.");
      }
      return Zotero.launchURL(url.href);
    },
    async readPdfFirstPage(attachmentID) {
      const { text } = await Zotero.PDFWorker.getFullText(attachmentID, 1, true);
      return text;
    },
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

  const localization = new Localization([localeFile]);
  await Zotero.PreferencePanes.register({
    pluginID: id,
    id: preferencesID,
    src: "content/preferences.xhtml",
    stylesheets: ["content/tokens.css", "content/preferences.css"],
    image: "content/search-bibtex.svg",
    label: await localization.formatValue("search-bibtex-name")
  });
  for (const window of Zotero.getMainWindows()) onMainWindowLoad({ window });
  Zotero.MenuManager.registerMenu({
    menuID,
    pluginID: id,
    target: "main/library/item",
    menus: [{
      menuType: "menuitem",
      l10nID: "search-bibtex-menu",
      icon: pluginIcon,
      onShowing(_event, context) {
        context.setVisible(Boolean(searchTarget(context.items)));
      },
      onCommand(event, context) {
        const selected = searchTarget(context.items);
        if (selected) openSearch(event.target.ownerDocument.defaultView, selected);
      }
    }]
  });
}

function searchTarget(items) {
  if (items.length !== 1) return undefined;
  const [item] = items;
  if (item.isRegularItem() || item.isPDFAttachment()) return item;
  return undefined;
}

function openSearch(owner, selected) {
  const current = dialogs.get(owner);
  if (current && !current.window.closed) {
    if (current.itemID === selected.id || current.transaction) {
      current.window.focus();
      return;
    }
    current.window.close();
  }

  const hostBridge = Zotero.SearchBibtexHostBridge;
  if (!hostBridge) {
    throw new Error("Search BibTeX host bridge is not initialized.");
  }
  let savedSize = Zotero.Prefs.get(windowSizePref, true);
  const saved = /^(\d+)x(\d+)$/.exec(String(savedSize));
  // openDialog takes inner dimensions, so leave room for native window chrome.
  const width = Math.min(Math.max(520, saved ? Number(saved[1]) : 1120), owner.screen.availWidth - 32);
  const height = Math.min(Math.max(400, saved ? Number(saved[2]) : 740), owner.screen.availHeight - 64);
  const selectedPdf = selected.isPDFAttachment() ? selected : undefined;
  const item = selectedPdf ? selectedPdf.parentItem || undefined : selected;
  const entry = { itemID: selected.id };
  entry.window = owner.openDialog("chrome://search-bibtex/content/selector.xhtml", "",
    `chrome,centerscreen,resizable,width=${width},height=${height}`, {
      item,
      selectedPdf,
      prefs: Zotero.Prefs,
      copy: text => Zotero.Utilities.Internal.copyTextToClipboard(text),
      hostBridge,
      saveSize(width, height) {
        const size = `${width}x${height}`;
        if (size !== savedSize) {
          Zotero.Prefs.set(windowSizePref, size, true);
          savedSize = size;
        }
      },
      onBusyChange(busy) {
        if (busy) {
          entry.transaction ??= Promise.withResolvers();
        } else {
          entry.transaction?.resolve();
          entry.transaction = undefined;
        }
      },
      onClose(closed) {
        if (dialogs.get(owner)?.window === closed) dialogs.delete(owner);
      }
    });
  dialogs.set(owner, entry);
}

function onMainWindowLoad({ window }) {
  window.MozXULElement.insertFTLIfNeeded(localeFile);
}

function onMainWindowUnload({ window }) {
  const entry = dialogs.get(window);
  if (entry) void closeSelector(entry);
  dialogs.delete(window);
}

async function closeSelector(entry) {
  if (entry.transaction) await entry.transaction.promise;
  if (!entry.window.closed) entry.window.close();
}

async function shutdown(_data, reason) {
  if (reason === APP_SHUTDOWN) return;
  await Promise.all([...dialogs.values()].map(closeSelector));
  dialogs.clear();
  delete Zotero.SearchBibtexHostBridge;
  Zotero.MenuManager.unregisterMenu(menuID);
  for (const window of Zotero.getMainWindows()) {
    window.document.querySelector(`link[href="${localeFile}"]`)?.remove();
    // Zotero 8.0 leaves the rendered context menu in place until the next popup rebuild.
    window.document.querySelector('[data-l10n-id="search-bibtex-menu"]')?.remove();
  }
  chromeHandle.destruct();
}
