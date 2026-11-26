import { defaultSearchParallel, defaultSearchPreferences, defaultSearchTimeoutSeconds } from "../../src/defaults.js";

export type UpdateMode = "overwrite" | "fill-empty";

export interface UpdateSettings {
  mode: UpdateMode;
  updateItemType: boolean;
  updateCitationKey: boolean;
}

export const defaultUpdateSettings: UpdateSettings = {
  mode: "overwrite",
  updateItemType: true,
  updateCitationKey: false
};

export interface SearchSettings {
  sourcePriority: string[];
  limit: number;
  timeoutSeconds: number;
  parallel: boolean;
  update: UpdateSettings;
}

export const defaultSettings: SearchSettings = {
  sourcePriority: [...defaultSearchPreferences.sourcePriority],
  limit: defaultSearchPreferences.limit,
  timeoutSeconds: defaultSearchTimeoutSeconds,
  parallel: defaultSearchParallel,
  update: { ...defaultUpdateSettings }
};

const pref = "extensions.zotero.search-bibtex.searchSettings";

interface ZoteroPrefs {
  get(name: string, global: true): unknown;
  set(name: string, value: string, global: true): void;
  clear(name: string, global: true): void;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeUpdateSettings(raw: unknown): UpdateSettings {
  if (raw === undefined) {
    return { ...defaultUpdateSettings };
  }
  if (!isPlainObject(raw)) {
    throw new Error("Invalid search settings: update must be an object.");
  }
  let mode: UpdateMode = defaultUpdateSettings.mode;
  if (raw.mode !== undefined) {
    if (raw.mode !== "overwrite" && raw.mode !== "fill-empty") {
      throw new Error("Invalid search settings: update.mode must be 'overwrite' or 'fill-empty'.");
    }
    mode = raw.mode;
  }
  let updateItemType = defaultUpdateSettings.updateItemType;
  if (raw.updateItemType !== undefined) {
    if (typeof raw.updateItemType !== "boolean") {
      throw new Error("Invalid search settings: update.updateItemType must be a boolean.");
    }
    updateItemType = raw.updateItemType;
  }
  let updateCitationKey = defaultUpdateSettings.updateCitationKey;
  if (raw.updateCitationKey !== undefined) {
    if (typeof raw.updateCitationKey !== "boolean") {
      throw new Error("Invalid search settings: update.updateCitationKey must be a boolean.");
    }
    updateCitationKey = raw.updateCitationKey;
  }
  return { mode, updateItemType, updateCitationKey };
}

export function readSettings(prefs: ZoteroPrefs): SearchSettings {
  const saved = prefs.get(pref, true);
  if (saved === undefined) {
    return {
      ...defaultSettings,
      sourcePriority: [...defaultSettings.sourcePriority],
      update: { ...defaultUpdateSettings }
    };
  }
  const parsed = JSON.parse(String(saved));
  if (!isPlainObject(parsed)) {
    throw new Error("Invalid search settings: expected JSON object.");
  }

  let sourcePriority = [...defaultSettings.sourcePriority];
  if (parsed.sourcePriority !== undefined) {
    if (
      !Array.isArray(parsed.sourcePriority) ||
      parsed.sourcePriority.length === 0 ||
      parsed.sourcePriority.some(source => typeof source !== "string" || !source)
    ) {
      throw new Error("Invalid search settings: sourcePriority must be a non-empty string array.");
    }
    sourcePriority = parsed.sourcePriority;
  }

  let limit = defaultSettings.limit;
  if (parsed.limit !== undefined) {
    if (typeof parsed.limit !== "number" || !Number.isInteger(parsed.limit) || parsed.limit < 1) {
      throw new Error("Invalid search settings: limit must be a positive integer.");
    }
    limit = parsed.limit;
  }

  let timeoutSeconds = defaultSettings.timeoutSeconds;
  if (parsed.timeoutSeconds !== undefined) {
    if (
      typeof parsed.timeoutSeconds !== "number" ||
      !Number.isInteger(parsed.timeoutSeconds) ||
      parsed.timeoutSeconds < 1
    ) {
      throw new Error("Invalid search settings: timeoutSeconds must be a positive integer.");
    }
    timeoutSeconds = parsed.timeoutSeconds;
  }

  let parallel = defaultSettings.parallel;
  if (parsed.parallel !== undefined) {
    if (typeof parsed.parallel !== "boolean") {
      throw new Error("Invalid search settings: parallel must be a boolean.");
    }
    parallel = parsed.parallel;
  }

  return {
    sourcePriority,
    limit,
    timeoutSeconds,
    parallel,
    update: normalizeUpdateSettings(parsed.update)
  };
}

export function saveSettings(prefs: ZoteroPrefs, settings: SearchSettings): void {
  prefs.set(pref, JSON.stringify(settings), true);
}

export function resetSettings(prefs: ZoteroPrefs): void {
  prefs.clear(pref, true);
}
