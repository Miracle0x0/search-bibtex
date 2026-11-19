import { defaultSearchParallel, defaultSearchPreferences, defaultSearchTimeoutSeconds } from "../../src/defaults.js";

export const defaultSettings = {
  sourcePriority: defaultSearchPreferences.sourcePriority,
  limit: defaultSearchPreferences.limit,
  timeoutSeconds: defaultSearchTimeoutSeconds,
  parallel: defaultSearchParallel
};

export type SearchSettings = typeof defaultSettings;
const pref = "extensions.zotero.search-bibtex.searchSettings";

interface ZoteroPrefs {
  get(name: string, global: true): unknown;
  set(name: string, value: string, global: true): void;
  clear(name: string, global: true): void;
}

export function readSettings(prefs: ZoteroPrefs): SearchSettings {
  const saved = prefs.get(pref, true);
  if (saved === undefined) return defaultSettings;
  return JSON.parse(String(saved));
}

export function saveSettings(prefs: ZoteroPrefs, settings: SearchSettings): void {
  prefs.set(pref, JSON.stringify(settings), true);
}

export function resetSettings(prefs: ZoteroPrefs): void {
  prefs.clear(pref, true);
}
