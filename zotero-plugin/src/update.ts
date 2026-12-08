import { normalizeDoi } from "../../src/bibtex.js";
import { extractArxivId, normalizeWhitespace, stripArxivVersion, usenixPresentationUrl } from "../../src/queries.js";
import type { SearchResult } from "../../src/types.js";

import { defaultUpdateSettings, type UpdateMode, type UpdateSettings } from "./settings.js";

export interface CreatorEntry {
  creatorType: string;
  name?: string;
  firstName?: string;
  lastName?: string;
}

export interface ItemSnapshot {
  itemType: string;
  fields: Record<string, string>;
  creators: CreatorEntry[];
}

export interface ParsedTranslatorItem {
  itemType: string;
  itemID?: string;
  fields: Record<string, string>;
  creators: CreatorEntry[];
  extra?: string;
}

export interface HostSchemaAdapter {
  isValidItemType(itemType: string): boolean;
  resolveField(itemType: string, fieldOrBase: string, sourceItemType?: string): string | undefined;
  isValidFieldForType(itemType: string, field: string): boolean;
  isValidCreatorTypeForType(itemType: string, creatorType: string): boolean;
  getItemTypeLabel(itemType: string): string;
  getFieldLabel(field: string): string;
  getCreatorTypeLabel(creatorType: string): string;
  projectItem(
    base: ItemSnapshot,
    targetItemType: string,
    fieldWrites: Record<string, string>,
    creators?: CreatorEntry[]
  ): ItemSnapshot;
}

export interface CandidatePatch {
  itemType: string;
  rawEntryType?: string;
  isGenericMisc: boolean;
  isDblpConference: boolean;
  isFormalPublication: boolean;
  fields: Record<string, string>;
  creators: CreatorEntry[];
  arxivId?: string;
  doi?: string;
  citationKey?: string;
}

export interface UpdateSelection {
  mode?: UpdateMode;
  updateItemType?: boolean;
  selectedFields?: Record<string, boolean>;
  selectedCreatorRoles?: Record<string, boolean>;
}

export type DiffChangeKind = "added" | "replaced" | "moved" | "cleared";

export type LinkedReason =
  | "moved"
  | "cleared"
  | "role-remapped"
  | "arxiv-preserved"
  | "publisher-cleared";

export interface DiffFieldChange {
  field: string;
  label: string;
  before: string;
  after: string;
  kind: DiffChangeKind;
  selectable: boolean;
  selected: boolean;
  linkedToItemType: boolean;
  reason?: LinkedReason;
}

export interface DiffCreatorChange {
  role: string;
  label: string;
  before: CreatorEntry[];
  after: CreatorEntry[];
  beforeText: string;
  afterText: string;
  kind: DiffChangeKind;
  selectable: boolean;
  selected: boolean;
  linkedToItemType: boolean;
  reason?: LinkedReason;
}

export interface DiffItemTypeChange {
  before: string;
  after: string;
  beforeLabel: string;
  afterLabel: string;
  selectable: boolean;
  selected: boolean;
  isDowngradeToPreprint: boolean;
  blockedByConflict: boolean;
}

export interface ExtraIdentifierConflict {
  key: "arXiv" | "DOI";
  existingValues: string[];
  candidateValue: string;
  blocksTypeConversion: boolean;
}

export interface SnapshotDiff {
  itemType?: DiffItemTypeChange;
  fields: DiffFieldChange[];
  creators: DiffCreatorChange[];
  hasChanges: boolean;
}

export interface UpdatePlan {
  candidateItemType: string;
  effectiveItemType: string;
  mode: UpdateMode;
  itemTypeOption?: {
    targetType: string;
    targetLabel: string;
    currentType: string;
    currentLabel: string;
    selectable: boolean;
    selected: boolean;
    isDowngradeToPreprint: boolean;
    blockedByConflict: boolean;
  };
  fieldWrites: Record<string, string>;
  nextCreators?: CreatorEntry[];
  diff: SnapshotDiff;
  conflicts: ExtraIdentifierConflict[];
  projected: ItemSnapshot;
}

export interface PlanConflictItem {
  kind: "itemType" | "field" | "creator";
  key: string;
  label: string;
  expectedBefore: string;
  expectedAfter: string;
  currentBefore: string;
  currentAfter: string;
}

export interface CommittedUpdateRecord {
  libraryID: number;
  itemKey: string;
  before: ItemSnapshot;
  after: ItemSnapshot;
  diff: SnapshotDiff;
}

export interface UndoItemSummary {
  kind: "itemType" | "field" | "creator" | "extra";
  key: string;
  label: string;
  blockedByType?: boolean;
}

export interface UndoPlan {
  status: "ready" | "partial" | "all-conflicted";
  targetItemType: string;
  fieldWrites: Record<string, string>;
  nextCreators?: CreatorEntry[];
  reverted: UndoItemSummary[];
  conflicts: UndoItemSummary[];
  typeRollbackBlocked: boolean;
  projected: ItemSnapshot;
}

export const WHITELISTED_CANDIDATE_FIELDS = [
  "title",
  "date",
  "publicationTitle",
  "proceedingsTitle",
  "bookTitle",
  "conferenceName",
  "journalAbbreviation",
  "volume",
  "issue",
  "pages",
  "numPages",
  "publisher",
  "place",
  "eventPlace",
  "series",
  "seriesNumber",
  "edition",
  "DOI",
  "ISBN",
  "ISSN",
  "url",
  "abstractNote",
  "repository",
  "archiveID"
] as const;

const GENERIC_ITEM_TYPES = new Set([
  "preprint",
  "document",
  "manuscript"
]);

const FORMAL_NON_JOURNAL_TYPES = new Set([
  "conferencePaper",
  "book",
  "bookSection",
  "thesis",
  "report"
]);

const EXTRA_LINE_PATTERN = /^\s*([A-Za-z][A-Za-z0-9 _-]*)\s*:\s*(.*)$/;
const PURE_DOI_URL_PATTERN = /^https?:\/\/(?:dx\.)?doi\.org\/.+$/i;
const ARXIV_URL_PATTERN = /^https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\/([^?#]+)/i;
const ARXIV_BIBTEX_SIGNAL_PATTERN = /\b(?:archiveprefix|eprinttype)\s*=\s*[{"']?\s*arxiv\b/i;
const PSEUDO_ARXIV_VENUE_PATTERN = /^(?:corr|arxiv(?:\s+preprint)?|arxiv\.org)$/i;
const ARXIV_ABS_VOLUME_PATTERN = /^(?:abs\/|arxiv:)/i;
const ARXIV_DOI_PATTERN = /^10\.48550\/arxiv\./i;

export function normalizeCreator(creator: CreatorEntry & { fieldMode?: number }): CreatorEntry {
  const creatorType = creator.creatorType || "author";
  if (creator.fieldMode === 1 || (creator.name && !creator.firstName)) {
    const name = normalizeWhitespace(creator.name ?? creator.lastName ?? "");
    return { creatorType, name };
  }
  const firstName = normalizeWhitespace(creator.firstName ?? "");
  const lastName = normalizeWhitespace(creator.lastName ?? "");
  if (!firstName && creator.name) {
    return { creatorType, name: normalizeWhitespace(creator.name) };
  }
  return { creatorType, firstName, lastName };
}

function cleanDblpCreator(creator: CreatorEntry): CreatorEntry {
  const stripSuffix = (value: string) => normalizeWhitespace(value).replace(/\s+\d{4}$/, "");
  if (creator.name !== undefined) {
    return { creatorType: creator.creatorType, name: stripSuffix(creator.name) };
  }
  const firstName = stripSuffix(creator.firstName ?? "");
  const lastName = (creator.lastName ?? "").trim();
  if (firstName && /^\d{4}$/.test(lastName)) {
    const parts = firstName.split(/\s+/);
    if (parts.length > 1) {
      return {
        creatorType: creator.creatorType,
        firstName: parts.slice(0, -1).join(" "),
        lastName: parts[parts.length - 1]
      };
    }
    return { creatorType: creator.creatorType, firstName: "", lastName: parts[0] };
  }
  return {
    creatorType: creator.creatorType,
    firstName,
    lastName: stripSuffix(lastName)
  };
}

export function formatCreatorsList(creators: CreatorEntry[]): string {
  return creators
    .map(c => c.name ? c.name : [c.firstName, c.lastName].filter(Boolean).join(" "))
    .filter(Boolean)
    .join("; ");
}

const diffFieldOrder = [
  "title",
  "publicationTitle", "conferenceName", "proceedingsTitle", "bookTitle", "seriesTitle", "series", "publisher", "institution", "place",
  "date", "volume", "issue", "pages", "edition", "numPages",
  "DOI", "ISBN", "ISSN", "url", "repository", "archiveID",
  "citationKey", "abstractNote", "extra"
];

export function isDiffTitleField(field: string, beforeType: string, afterType: string, host: HostSchemaAdapter): boolean {
  return field === "title" || [beforeType, afterType].some(type => host.resolveField(type, "title") === field);
}

function compareKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function creatorKey(creator: CreatorEntry): string {
  const norm = normalizeCreator(creator);
  if (norm.name !== undefined) {
    return `${norm.creatorType}|1|${norm.name}`;
  }
  return `${norm.creatorType}|0|${norm.firstName ?? ""}|${norm.lastName ?? ""}`;
}

export function creatorsEqual(a: CreatorEntry[], b: CreatorEntry[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (creatorKey(a[i]) !== creatorKey(b[i])) return false;
  }
  return true;
}

function extractRawBibtexEntryType(rawBibtex?: string): string | undefined {
  const match = rawBibtex?.trim().match(/^@([A-Za-z][A-Za-z0-9_-]*)\s*[({]/);
  return match?.[1].toLowerCase();
}

function isArxivRepository(value?: string): boolean {
  return /^arxiv$/i.test((value ?? "").trim());
}

function parseExtraLines(extraText: string): string[] {
  if (!extraText) return [];
  return extraText.replace(/\r\n/g, "\n").split("\n");
}

function getExtraManagedValues(extraText: string, key: "arXiv" | "DOI"): Array<{ index: number; value: string; line: string }> {
  const lines = parseExtraLines(extraText);
  const matches: Array<{ index: number; value: string; line: string }> = [];
  const lowerKey = key.toLowerCase();
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(EXTRA_LINE_PATTERN);
    if (!match) continue;
    if (match[1].trim().toLowerCase() === lowerKey) {
      matches.push({ index: i, value: match[2].trim(), line: lines[i] });
    }
  }
  return matches;
}

function normalizeManagedExtraValue(key: "arXiv" | "DOI", raw: string): string {
  if (key === "DOI") return normalizeDoi(raw);
  const extracted = extractArxivId(raw);
  return stripArxivVersion(extracted ?? raw.trim()).toLowerCase();
}

function mergeExtraManagedLine(
  extraText: string,
  key: "arXiv" | "DOI",
  desiredValue: string,
  blocksTypeConversion: boolean
): { nextExtra: string; conflict?: ExtraIdentifierConflict } {
  const lines = parseExtraLines(extraText);
  const matches = getExtraManagedValues(extraText, key);
  const normalizedDesired = normalizeManagedExtraValue(key, desiredValue);

  if (!normalizedDesired) {
    return { nextExtra: lines.join("\n") };
  }

  if (matches.length === 0) {
    const nextLines = lines.length === 1 && lines[0] === "" ? [] : [...lines];
    while (nextLines.length > 0 && nextLines[nextLines.length - 1] === "") {
      nextLines.pop();
    }
    nextLines.push(`${key}: ${desiredValue}`);
    return { nextExtra: nextLines.join("\n") };
  }

  if (matches.length === 1) {
    const existingNorm = normalizeManagedExtraValue(key, matches[0].value);
    if (existingNorm === normalizedDesired) {
      return { nextExtra: lines.join("\n") };
    }
  }

  return {
    nextExtra: lines.join("\n"),
    conflict: {
      key,
      existingValues: matches.map(m => m.value).filter(Boolean),
      candidateValue: desiredValue,
      blocksTypeConversion
    }
  };
}

function revertExtraManagedLine(
  currentExtra: string,
  beforeExtra: string,
  afterExtra: string,
  key: "arXiv" | "DOI"
): { nextExtra: string; status: "unchanged" | "reverted" | "conflict" } {
  const beforeMatches = getExtraManagedValues(beforeExtra, key);
  const afterMatches = getExtraManagedValues(afterExtra, key);
  const currentLines = parseExtraLines(currentExtra);
  const currentMatches = getExtraManagedValues(currentExtra, key);

  const beforeNorm = beforeMatches.map(m => normalizeManagedExtraValue(key, m.value)).join("|");
  const afterNorm = afterMatches.map(m => normalizeManagedExtraValue(key, m.value)).join("|");
  if (beforeNorm === afterNorm && beforeMatches.length === afterMatches.length) {
    return { nextExtra: currentExtra, status: "unchanged" };
  }

  const currentNorm = currentMatches.map(m => normalizeManagedExtraValue(key, m.value)).join("|");
  if (currentNorm !== afterNorm || currentMatches.length !== afterMatches.length) {
    return { nextExtra: currentExtra, status: "conflict" };
  }

  const nextLines = [...currentLines];
  if (beforeMatches.length === 0 && afterMatches.length === 1 && currentMatches.length === 1) {
    nextLines.splice(currentMatches[0].index, 1);
    return { nextExtra: nextLines.join("\n"), status: "reverted" };
  }
  if (beforeMatches.length === 1 && currentMatches.length === 1) {
    nextLines[currentMatches[0].index] = beforeMatches[0].line;
    return { nextExtra: nextLines.join("\n"), status: "reverted" };
  }
  return { nextExtra: currentExtra, status: "conflict" };
}

function dateYear(value: string): string | undefined {
  return value.trim().match(/\b(\d{4})\b/)?.[1];
}

function datePrecision(value: string): number {
  const v = value.trim();
  if (!v) return 0;
  if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(v) || /\b\d{1,2}\s+[A-Za-z]+\s+\d{4}\b/.test(v) || /\b[A-Za-z]+\s+\d{1,2},?\s+\d{4}\b/.test(v)) {
    return 3;
  }
  if (/^\d{4}[-/]\d{1,2}$/.test(v) || /\b[A-Za-z]+\s+\d{4}\b/.test(v)) {
    return 2;
  }
  return 1;
}

function shouldKeepExistingDate(existingDate: string, candidateDate: string): boolean {
  if (!existingDate || !candidateDate) return false;
  const existingYear = dateYear(existingDate);
  const candidateYear = dateYear(candidateDate);
  if (!existingYear || existingYear !== candidateYear) return false;
  return datePrecision(existingDate) > datePrecision(candidateDate);
}

export function normalizeCandidatePatch(
  parsed: ParsedTranslatorItem,
  result: SearchResult,
  rawBibtex?: string
): CandidatePatch {
  const fields: Record<string, string> = {};
  for (const field of WHITELISTED_CANDIDATE_FIELDS) {
    const raw = parsed.fields[field];
    if (typeof raw === "string") {
      const cleaned = raw.trim();
      if (cleaned) fields[field] = cleaned;
    }
  }

  if (result.source === "usenix") {
    const publisherPage = usenixPresentationUrl(result.url);
    if (publisherPage) fields.url = publisherPage;
  }

  const extraText = parsed.extra ?? parsed.fields.extra ?? "";
  const rawBibtexText = rawBibtex ?? result.bibtex;
  const rawEntryType = extractRawBibtexEntryType(rawBibtexText);

  const extraArxiv = getExtraManagedValues(extraText, "arXiv")[0]?.value;
  const urlArxiv = fields.url?.match(ARXIV_URL_PATTERN)?.[1];
  const archiveArxiv = isArxivRepository(fields.repository) ? fields.archiveID : undefined;
  const parsedArxiv =
    extractArxivId(archiveArxiv ?? "") ??
    extractArxivId(extraArxiv ?? "") ??
    extractArxivId(urlArxiv ?? "");
  const arxivId = parsedArxiv ?? (result.arxivId ? extractArxivId(result.arxivId) : undefined);

  const extraDoi = getExtraManagedValues(extraText, "DOI")[0]?.value;
  const rawDoi = fields.DOI ?? extraDoi ?? result.doi;
  const doi = rawDoi ? normalizeDoi(rawDoi) : undefined;
  if (fields.DOI) {
    fields.DOI = normalizeDoi(fields.DOI);
  } else if (doi) {
    fields.DOI = doi;
  }

  const venueName = fields.publicationTitle ?? fields.proceedingsTitle ?? "";
  const isFormalJournal =
    parsed.itemType === "journalArticle" &&
    Boolean(venueName) &&
    !PSEUDO_ARXIV_VENUE_PATTERN.test(venueName) &&
    !ARXIV_ABS_VOLUME_PATTERN.test(fields.volume ?? "");
  const isFormalPublication = FORMAL_NON_JOURNAL_TYPES.has(parsed.itemType) || isFormalJournal;

  const hasPreprintSignals =
    parsed.itemType === "preprint" ||
    PSEUDO_ARXIV_VENUE_PATTERN.test(venueName) ||
    ARXIV_ABS_VOLUME_PATTERN.test(fields.volume ?? "") ||
    isArxivRepository(fields.repository) ||
    ARXIV_URL_PATTERN.test(fields.url ?? "") ||
    ARXIV_BIBTEX_SIGNAL_PATTERN.test(rawBibtexText) ||
    ARXIV_DOI_PATTERN.test(doi ?? "");

  let itemType = parsed.itemType || "document";
  if (!isFormalPublication && arxivId && hasPreprintSignals) {
    itemType = "preprint";
    fields.repository = "arXiv";
    fields.archiveID = stripArxivVersion(arxivId);
    if (PSEUDO_ARXIV_VENUE_PATTERN.test(fields.publicationTitle ?? "")) {
      delete fields.publicationTitle;
    }
    if (ARXIV_ABS_VOLUME_PATTERN.test(fields.volume ?? "")) {
      delete fields.volume;
    }
  }

  const isGenericMisc = itemType === "document" && (rawEntryType === "misc" || !rawEntryType);
  const creators = parsed.creators.map(creator => {
    const normalized = normalizeCreator(creator);
    return result.source === "dblp" ? cleanDblpCreator(normalized) : normalized;
  });
  const isDblpConference = result.source === "dblp" && itemType === "conferencePaper";

  return {
    itemType,
    rawEntryType,
    isGenericMisc,
    isDblpConference,
    isFormalPublication,
    fields,
    creators,
    arxivId,
    doi,
    citationKey: parsed.itemID?.trim() || undefined
  };
}

function getCreatorRolesInOrder(creators: CreatorEntry[]): string[] {
  const roles: string[] = [];
  for (const creator of creators) {
    if (!roles.includes(creator.creatorType)) {
      roles.push(creator.creatorType);
    }
  }
  return roles;
}

function creatorsForRole(creators: CreatorEntry[], role: string): CreatorEntry[] {
  return creators.filter(c => c.creatorType === role);
}

function mergeCreatorsByRoles(
  migratedCreators: CreatorEntry[],
  candidateCreators: CreatorEntry[],
  selectedRoles: Set<string>
): CreatorEntry[] {
  const result = migratedCreators.map(c => ({ ...c }));
  for (const role of selectedRoles) {
    const replacement = creatorsForRole(candidateCreators, role).map(c => ({ ...c }));
    const firstIndex = result.findIndex(c => c.creatorType === role);
    if (firstIndex !== -1) {
      const kept = result.filter(c => c.creatorType !== role);
      const beforeCount = result.slice(0, firstIndex).filter(c => c.creatorType !== role).length;
      kept.splice(beforeCount, 0, ...replacement);
      result.splice(0, result.length, ...kept);
    } else if (role === "author") {
      result.unshift(...replacement);
    } else {
      result.push(...replacement);
    }
  }
  return result;
}

function determineDiffKind(before: string, after: string): DiffChangeKind {
  if (!before && after) return "added";
  if (before && !after) return "cleared";
  return "replaced";
}

export function diffSnapshots(
  before: ItemSnapshot,
  after: ItemSnapshot,
  host: HostSchemaAdapter,
  options: {
    linkedFieldReasons?: Map<string, LinkedReason>;
    linkedCreatorReasons?: Map<string, LinkedReason>;
    selectedFields?: Record<string, boolean>;
    selectedCreatorRoles?: Record<string, boolean>;
    itemTypeOption?: UpdatePlan["itemTypeOption"];
  } = {}
): SnapshotDiff {
  const itemType =
    before.itemType !== after.itemType
      ? {
          before: before.itemType,
          after: after.itemType,
          beforeLabel: host.getItemTypeLabel(before.itemType),
          afterLabel: host.getItemTypeLabel(after.itemType),
          selectable: options.itemTypeOption?.selectable ?? true,
          selected: options.itemTypeOption?.selected ?? true,
          isDowngradeToPreprint: options.itemTypeOption?.isDowngradeToPreprint ?? false,
          blockedByConflict: options.itemTypeOption?.blockedByConflict ?? false
        }
      : undefined;

  const allFields = Array.from(new Set([...Object.keys(before.fields), ...Object.keys(after.fields)]));
  const fields: DiffFieldChange[] = [];
  for (const field of allFields) {
    const bVal = before.fields[field] ?? "";
    const aVal = after.fields[field] ?? "";
    if (bVal === aVal) continue;
    const reason = options.linkedFieldReasons?.get(field);
    const linked = Boolean(reason);
    const kind: DiffChangeKind =
      reason === "moved" ? "moved" : determineDiffKind(bVal, aVal);
    fields.push({
      field,
      label: host.getFieldLabel(field),
      before: bVal,
      after: aVal,
      kind,
      selectable: !linked,
      selected: linked ? true : (options.selectedFields?.[field] ?? true),
      linkedToItemType: linked,
      reason
    });
  }

  const allRoles = Array.from(
    new Set([...getCreatorRolesInOrder(before.creators), ...getCreatorRolesInOrder(after.creators)])
  );
  const creators: DiffCreatorChange[] = [];
  for (const role of allRoles) {
    const bList = creatorsForRole(before.creators, role);
    const aList = creatorsForRole(after.creators, role);
    if (creatorsEqual(bList, aList)) continue;
    const reason = options.linkedCreatorReasons?.get(role);
    const linked = Boolean(reason);
    const bText = formatCreatorsList(bList);
    const aText = formatCreatorsList(aList);
    creators.push({
      role,
      label: host.getCreatorTypeLabel(role),
      before: bList,
      after: aList,
      beforeText: bText,
      afterText: aText,
      kind: determineDiffKind(bText, aText),
      selectable: !linked,
      selected: linked ? true : (options.selectedCreatorRoles?.[role] ?? true),
      linkedToItemType: linked,
      reason
    });
  }

  return {
    itemType,
    fields,
    creators,
    hasChanges: Boolean(itemType || fields.length > 0 || creators.length > 0)
  };
}

export function buildUpdatePlan(
  original: ItemSnapshot,
  patch: CandidatePatch,
  host: HostSchemaAdapter,
  settings: UpdateSettings = defaultUpdateSettings,
  selection: UpdateSelection = {}
): UpdatePlan {
  const mode = selection.mode ?? settings.mode;
  const allowItemTypePref = settings.updateItemType;
  const fieldRanks = new Map(diffFieldOrder.map((field, index) => [field, index]));
  for (const [index, field] of diffFieldOrder.entries()) {
    for (const type of [original.itemType, patch.itemType]) {
      const mapped = host.resolveField(type, field);
      if (mapped && !fieldRanks.has(mapped)) fieldRanks.set(mapped, index);
    }
  }

  const isOriginalFormal = !GENERIC_ITEM_TYPES.has(original.itemType);
  const isDowngradeToPreprint = patch.itemType === "preprint" && isOriginalFormal;
  const canSuggestTypeChange =
    allowItemTypePref &&
    host.isValidItemType(patch.itemType) &&
    patch.itemType !== original.itemType &&
    !(patch.isGenericMisc && original.itemType !== "document");

  let defaultTypeSelected = false;
  if (canSuggestTypeChange) {
    if (isDowngradeToPreprint) {
      defaultTypeSelected = false;
    } else if (mode === "fill-empty") {
      defaultTypeSelected = original.itemType === "document";
    } else {
      defaultTypeSelected = true;
    }
  }

  const typeSelected = canSuggestTypeChange
    ? (selection.updateItemType ?? defaultTypeSelected)
    : false;
  const computeForType = (targetType: string, isTypeSelected: boolean) => {
    const isSwitchingType = targetType !== original.itemType;
    const migrated = isSwitchingType
      ? host.projectItem(original, targetType, {})
      : {
          itemType: original.itemType,
          fields: { ...original.fields },
          creators: original.creators.map(c => ({ ...c }))
        };

    const linkedFieldReasons = new Map<string, LinkedReason>();
    const linkedCreatorReasons = new Map<string, LinkedReason>();
    if (isSwitchingType) {
      const allMigratedKeys = new Set([...Object.keys(original.fields), ...Object.keys(migrated.fields)]);
      for (const key of allMigratedKeys) {
        const origVal = original.fields[key] ?? "";
        const migVal = migrated.fields[key] ?? "";
        if (origVal === migVal) continue;
        if (!migVal) {
          linkedFieldReasons.set(key, "cleared");
        } else {
          linkedFieldReasons.set(key, "moved");
        }
      }
      const allMigratedRoles = new Set([
        ...getCreatorRolesInOrder(original.creators),
        ...getCreatorRolesInOrder(migrated.creators)
      ]);
      for (const role of allMigratedRoles) {
        if (!creatorsEqual(creatorsForRole(original.creators, role), creatorsForRole(migrated.creators, role))) {
          linkedCreatorReasons.set(role, "role-remapped");
        }
      }
    }

    const fieldWrites: Record<string, string> = {};
    const conflicts: ExtraIdentifierConflict[] = [];
    const proposedFields: Array<{ field: string; value: string }> = [];

    const keepFormalRejectPreprintFields = !isTypeSelected && isOriginalFormal && !patch.isFormalPublication;
    const candidateEntries = Object.entries(patch.fields);

    const resolveTargetField = (candidateField: string): string | undefined => {
      if (host.isValidFieldForType(targetType, candidateField)) return candidateField;
      return host.resolveField(targetType, candidateField, patch.itemType);
    };

    const isArxivPreprintUpgrade =
      isSwitchingType &&
      original.itemType === "preprint" &&
      targetType !== "preprint" &&
      isArxivRepository(original.fields.repository) &&
      Boolean(original.fields.archiveID?.trim());

    for (const [rawField, rawValue] of candidateEntries) {
      if (!rawValue) continue;
      if (keepFormalRejectPreprintFields && (rawField === "repository" || rawField === "archiveID")) {
        continue;
      }
      if (keepFormalRejectPreprintFields && rawField === "publicationTitle" && PSEUDO_ARXIV_VENUE_PATTERN.test(rawValue)) {
        continue;
      }
      if (keepFormalRejectPreprintFields && rawField === "volume" && ARXIV_ABS_VOLUME_PATTERN.test(rawValue)) {
        continue;
      }
      if (rawField === "DOI" && !host.resolveField(targetType, "DOI")) {
        continue;
      }
      if (rawField === "archiveID" && targetType !== "preprint") {
        continue;
      }
      if (rawField === "repository" && targetType !== "preprint") {
        continue;
      }

      const targetField = resolveTargetField(rawField);
      if (!targetField) continue;

      const existingVal = migrated.fields[targetField] ?? "";
      if (mode === "fill-empty" && existingVal) {
        continue;
      }

      if (rawField === "date" && shouldKeepExistingDate(existingVal, rawValue)) {
        continue;
      }
      if (rawField === "url" && existingVal && PURE_DOI_URL_PATTERN.test(rawValue)) {
        continue;
      }
      if (rawField === "DOI") {
        const normCand = normalizeDoi(rawValue);
        const normOrig = normalizeDoi(existingVal);
        if (normOrig && normOrig === normCand) continue;
        if (
          keepFormalRejectPreprintFields &&
          normOrig &&
          !ARXIV_DOI_PATTERN.test(normOrig) &&
          ARXIV_DOI_PATTERN.test(normCand)
        ) {
          continue;
        }
      }
      if (rawField === "archiveID" && existingVal) {
        const existingBase = stripArxivVersion(extractArxivId(existingVal) ?? existingVal).toLowerCase();
        const candBase = stripArxivVersion(extractArxivId(rawValue) ?? rawValue).toLowerCase();
        if (existingBase === candBase) continue;
      }
      if (existingVal === rawValue) continue;

      if (!proposedFields.some(item => item.field === targetField)) {
        proposedFields.push({ field: targetField, value: rawValue });
      }
    }

    if (settings.updateCitationKey && patch.citationKey) {
      const ckField = resolveTargetField("citationKey");
      if (ckField) {
        const existingCk = migrated.fields[ckField] ?? "";
        if ((mode === "overwrite" || !existingCk) && existingCk !== patch.citationKey) {
          proposedFields.push({ field: ckField, value: patch.citationKey });
        }
      }
    }

    // Apply user field checkboxes
    let candidateSuppliesRealPublisher = false;
    for (const proposal of proposedFields) {
      const checked = selection.selectedFields?.[proposal.field] ?? true;
      if (checked) {
        linkedFieldReasons.delete(proposal.field);
        fieldWrites[proposal.field] = proposal.value;
        if (proposal.field === "publisher") {
          candidateSuppliesRealPublisher = true;
        }
      }
    }

    // Handle linked publisher clearing on arXiv preprint upgrade
    if (
      isArxivPreprintUpgrade &&
      !candidateSuppliesRealPublisher &&
      isArxivRepository(migrated.fields.publisher) &&
      !original.fields.publisher
    ) {
      fieldWrites.publisher = "";
      linkedFieldReasons.set("repository", "publisher-cleared");
    }

    // Handle Extra managed lines (arXiv & fallback DOI)
    const baseExtra = migrated.fields.extra ?? "";
    let linkedExtra = baseExtra;
    let extraChangedByLink = false;
    let typeBlocked = false;

    const preservedArchiveId = isArxivPreprintUpgrade ? original.fields.archiveID.trim() : undefined;
    if (preservedArchiveId) {
      const merged = mergeExtraManagedLine(linkedExtra, "arXiv", preservedArchiveId, true);
      if (merged.conflict) {
        conflicts.push(merged.conflict);
        typeBlocked = true;
      } else {
        linkedExtra = merged.nextExtra;
        if (linkedExtra !== baseExtra) {
          extraChangedByLink = true;
        }
        if (linkedFieldReasons.get("archiveID") === "cleared") {
          linkedFieldReasons.set("archiveID", "arxiv-preserved");
        }
      }
    }

    let proposedExtra = linkedExtra;
    const candidateExtraArxiv =
      !preservedArchiveId && targetType !== "preprint" && patch.arxivId
        ? stripArxivVersion(patch.arxivId)
        : undefined;
    if (candidateExtraArxiv) {
      const existingArxivMatches = getExtraManagedValues(proposedExtra, "arXiv");
      if (mode === "overwrite" || existingArxivMatches.length === 0) {
        const merged = mergeExtraManagedLine(proposedExtra, "arXiv", candidateExtraArxiv, false);
        if (merged.conflict) {
          conflicts.push(merged.conflict);
        } else {
          proposedExtra = merged.nextExtra;
        }
      }
    }

    if (!host.resolveField(targetType, "DOI") && patch.doi) {
      const existingDoiMatches = getExtraManagedValues(proposedExtra, "DOI");
      if (mode === "overwrite" || existingDoiMatches.length === 0) {
        const merged = mergeExtraManagedLine(proposedExtra, "DOI", patch.doi, false);
        if (merged.conflict) {
          conflicts.push(merged.conflict);
        } else {
          proposedExtra = merged.nextExtra;
        }
      }
    }

    const extraProposedChange = proposedExtra !== linkedExtra;
    const extraChecked = selection.selectedFields?.extra ?? true;
    const workingExtra = extraProposedChange && extraChecked ? proposedExtra : linkedExtra;

    if (workingExtra !== baseExtra) {
      fieldWrites.extra = workingExtra;
      if (extraChangedByLink && !(extraProposedChange && extraChecked)) {
        linkedFieldReasons.set("extra", "arxiv-preserved");
      }
    }

    // Handle creators per role
    const candidateRoles = getCreatorRolesInOrder(patch.creators);
    const hasCandidateAuthor = candidateRoles.includes("author");
    const selectedCreatorRoles = new Set<string>();
    const eligibleRoles: string[] = [];

    for (const role of candidateRoles) {
      if (!host.isValidCreatorTypeForType(targetType, role)) continue;
      if (patch.isDblpConference && hasCandidateAuthor && role !== "author") continue;
      const existingOfRole = creatorsForRole(migrated.creators, role);
      const candidateOfRole = creatorsForRole(patch.creators, role);
      if (mode === "fill-empty" && existingOfRole.length > 0) continue;
      if (creatorsEqual(existingOfRole, candidateOfRole)) continue;
      eligibleRoles.push(role);
      if (selection.selectedCreatorRoles?.[role] ?? true) {
        selectedCreatorRoles.add(role);
      }
    }

    const nextCreators =
      selectedCreatorRoles.size > 0
        ? mergeCreatorsByRoles(migrated.creators, patch.creators, selectedCreatorRoles)
        : undefined;

    const projected = host.projectItem(original, targetType, fieldWrites, nextCreators);

    const itemTypeOption = canSuggestTypeChange
      ? {
          targetType: patch.itemType,
          targetLabel: host.getItemTypeLabel(patch.itemType),
          currentType: original.itemType,
          currentLabel: host.getItemTypeLabel(original.itemType),
          selectable: true,
          selected: isTypeSelected,
          isDowngradeToPreprint,
          blockedByConflict: false
        }
      : undefined;

    // Ensure non-selected fields/roles still show up in preview as unchecked so user can toggle them!
    // We build diff from projected for selected items, and also append unselected candidate proposals.
    const diff = diffSnapshots(original, projected, host, {
      linkedFieldReasons,
      linkedCreatorReasons,
      selectedFields: selection.selectedFields,
      selectedCreatorRoles: selection.selectedCreatorRoles,
      itemTypeOption
    });

    // Add unchecked selectable fields that aren't in `projected` diff so user can re-check them
    for (const proposal of proposedFields) {
      if (
        selection.selectedFields?.[proposal.field] === false &&
        !diff.fields.some(f => f.field === proposal.field && !f.linkedToItemType)
      ) {
        const beforeVal = migrated.fields[proposal.field] ?? "";
        diff.fields.push({
          field: proposal.field,
          label: host.getFieldLabel(proposal.field),
          before: beforeVal,
          after: proposal.value,
          kind: determineDiffKind(beforeVal, proposal.value),
          selectable: true,
          selected: false,
          linkedToItemType: false
        });
      }
    }
    for (const role of eligibleRoles) {
      if (selection.selectedCreatorRoles?.[role] === false && !diff.creators.some(c => c.role === role)) {
        const bList = creatorsForRole(migrated.creators, role);
        const aList = creatorsForRole(patch.creators, role);
        const bText = formatCreatorsList(bList);
        const aText = formatCreatorsList(aList);
        diff.creators.push({
          role,
          label: host.getCreatorTypeLabel(role),
          before: bList,
          after: aList,
          beforeText: bText,
          afterText: aText,
          kind: determineDiffKind(bText, aText),
          selectable: true,
          selected: false,
          linkedToItemType: false
        });
      }
    }

    // Also include Extra if unchecked
    if (
      extraProposedChange &&
      !extraChecked &&
      !diff.fields.some(f => f.field === "extra" && !f.linkedToItemType)
    ) {
      diff.fields.push({
        field: "extra",
        label: host.getFieldLabel("extra"),
        before: linkedExtra,
        after: proposedExtra,
        kind: determineDiffKind(linkedExtra, proposedExtra),
        selectable: true,
        selected: false,
        linkedToItemType: false
      });
    }

    // Also show itemType option in diff when unselected so UI has the toggle!
    if (itemTypeOption && !isTypeSelected && !diff.itemType) {
      diff.itemType = {
        before: original.itemType,
        after: patch.itemType,
        beforeLabel: host.getItemTypeLabel(original.itemType),
        afterLabel: host.getItemTypeLabel(patch.itemType),
        selectable: true,
        selected: false,
        isDowngradeToPreprint,
        blockedByConflict: false
      };
    }

    diff.fields.sort((a, b) => (fieldRanks.get(a.field) ?? diffFieldOrder.length) -
      (fieldRanks.get(b.field) ?? diffFieldOrder.length) || compareKeys(a.field, b.field));
    diff.creators.sort((a, b) => Number(b.role === "author") - Number(a.role === "author") || compareKeys(a.role, b.role));

    const hasActualWrite =
      projected.itemType !== original.itemType ||
      !creatorsEqual(projected.creators, original.creators) ||
      Object.keys(fieldWrites).some(k => (projected.fields[k] ?? "") !== (original.fields[k] ?? "")) ||
      diff.fields.some(f => f.selected) ||
      diff.creators.some(c => c.selected);
    diff.hasChanges = Boolean(
      (diff.itemType?.selected) ||
      diff.fields.some(f => f.selected) ||
      diff.creators.some(c => c.selected) ||
      hasActualWrite
    );

    return {
      typeBlocked,
      plan: {
        candidateItemType: patch.itemType,
        effectiveItemType: targetType,
        mode,
        itemTypeOption,
        fieldWrites,
        nextCreators,
        diff,
        conflicts,
        projected
      } satisfies UpdatePlan
    };
  };

  const checkPreprintUpgrade = canSuggestTypeChange && original.itemType === "preprint"
    && patch.itemType !== "preprint" && isArxivRepository(original.fields.repository)
    && Boolean(original.fields.archiveID?.trim());
  const proposedType = typeSelected || checkPreprintUpgrade ? computeForType(patch.itemType, true) : undefined;
  if (typeSelected && proposedType && !proposedType.typeBlocked) return proposedType.plan;

  const { plan } = computeForType(original.itemType, false);
  if (proposedType?.typeBlocked && plan.itemTypeOption && plan.diff.itemType) {
    plan.itemTypeOption.blockedByConflict = true;
    plan.itemTypeOption.selectable = false;
    plan.diff.itemType.blockedByConflict = true;
    plan.diff.itemType.selectable = false;
    plan.conflicts.push(...proposedType.plan.conflicts.filter(c => c.blocksTypeConversion));
  }

  return plan;
}

export function findPlanConflicts(
  expectedPlan: UpdatePlan,
  freshPlan: UpdatePlan,
  itemTypeLabel = "itemType"
): PlanConflictItem[] {
  const conflicts: PlanConflictItem[] = [];

  if (expectedPlan.effectiveItemType !== freshPlan.effectiveItemType) {
    conflicts.push({
      kind: "itemType",
      key: "itemType",
      label: itemTypeLabel,
      expectedBefore: expectedPlan.diff.itemType?.before ?? expectedPlan.effectiveItemType,
      expectedAfter: expectedPlan.effectiveItemType,
      currentBefore: freshPlan.diff.itemType?.before ?? freshPlan.effectiveItemType,
      currentAfter: freshPlan.effectiveItemType
    });
  }

  const expectedFields = new Map(
    expectedPlan.diff.fields.filter(f => f.selected).map(f => [f.field, f])
  );
  const freshFields = new Map(
    freshPlan.diff.fields.filter(f => f.selected).map(f => [f.field, f])
  );

  for (const [field, exp] of expectedFields) {
    const cur = freshFields.get(field);
    if (!cur || cur.before !== exp.before || cur.after !== exp.after || cur.kind !== exp.kind) {
      conflicts.push({
        kind: "field",
        key: field,
        label: exp.label,
        expectedBefore: exp.before,
        expectedAfter: exp.after,
        currentBefore: cur?.before ?? "",
        currentAfter: cur?.after ?? ""
      });
    }
  }

  for (const [field, cur] of freshFields) {
    if (!expectedFields.has(field)) {
      conflicts.push({
        kind: "field",
        key: field,
        label: cur.label,
        expectedBefore: "",
        expectedAfter: "",
        currentBefore: cur.before,
        currentAfter: cur.after
      });
    }
  }

  const expectedCreators = new Map(
    expectedPlan.diff.creators.filter(c => c.selected).map(c => [c.role, c])
  );
  const freshCreators = new Map(
    freshPlan.diff.creators.filter(c => c.selected).map(c => [c.role, c])
  );

  for (const [role, exp] of expectedCreators) {
    const cur = freshCreators.get(role);
    if (!cur || cur.beforeText !== exp.beforeText || cur.afterText !== exp.afterText) {
      conflicts.push({
        kind: "creator",
        key: role,
        label: exp.label,
        expectedBefore: exp.beforeText,
        expectedAfter: exp.afterText,
        currentBefore: cur?.beforeText ?? "",
        currentAfter: cur?.afterText ?? ""
      });
    }
  }

  for (const [role, cur] of freshCreators) {
    if (!expectedCreators.has(role)) {
      conflicts.push({
        kind: "creator",
        key: role,
        label: cur.label,
        expectedBefore: "",
        expectedAfter: "",
        currentBefore: cur.beforeText,
        currentAfter: cur.afterText
      });
    }
  }

  return conflicts;
}

export function buildUndoPlan(
  record: CommittedUpdateRecord,
  current: ItemSnapshot,
  host: HostSchemaAdapter
): UndoPlan {
  const { before, after, diff } = record;
  const reverted: UndoItemSummary[] = [];
  const conflicts: UndoItemSummary[] = [];
  const fieldWrites: Record<string, string> = {};

  const hadTypeChange = before.itemType !== after.itemType;
  let targetItemType = current.itemType;
  let typeRollbackBlocked = false;

  if (hadTypeChange) {
    if (current.itemType !== after.itemType) {
      typeRollbackBlocked = true;
      conflicts.push({ kind: "itemType", key: "itemType", label: host.getItemTypeLabel(before.itemType), blockedByType: true });
    } else {
      const dryRun = host.projectItem(current, before.itemType, {});
      // Check if reverting type loses or mutates any externally added/edited field
      let wouldDropExternalData = false;
      for (const [field, curVal] of Object.entries(current.fields)) {
        if (!curVal) continue;
        const afterVal = after.fields[field] ?? "";
        const isExternallyModified = curVal !== afterVal;
        if (isExternallyModified && !host.isValidFieldForType(before.itemType, field)) {
          wouldDropExternalData = true;
          break;
        }
        const dryVal = dryRun.fields[field] ?? "";
        if (isExternallyModified && dryVal !== curVal && !(dryVal === "" && host.resolveField(before.itemType, field))) {
          wouldDropExternalData = true;
          break;
        }
      }
      // Check if any creator role modified after update would be remapped by setType
      if (!wouldDropExternalData) {
        const currentRoles = getCreatorRolesInOrder(current.creators);
        for (const role of currentRoles) {
          const curRole = creatorsForRole(current.creators, role);
          const afterRole = creatorsForRole(after.creators, role);
          const dryRole = creatorsForRole(dryRun.creators, role);
          if (!creatorsEqual(curRole, afterRole) && !creatorsEqual(curRole, dryRole)) {
            wouldDropExternalData = true;
            break;
          }
        }
      }

      if (wouldDropExternalData) {
        typeRollbackBlocked = true;
        conflicts.push({ kind: "itemType", key: "itemType", label: host.getItemTypeLabel(before.itemType), blockedByType: true });
      } else {
        targetItemType = before.itemType;
        reverted.push({ kind: "itemType", key: "itemType", label: host.getItemTypeLabel(before.itemType) });
      }
    }
  }

  const migratedCurrent =
    targetItemType !== current.itemType
      ? host.projectItem(current, targetItemType, {})
      : {
          itemType: current.itemType,
          fields: { ...current.fields },
          creators: current.creators.map(c => ({ ...c }))
        };

  // Independent fields + migrated fields
  const changedFieldNames = new Set(diff.fields.filter(f => f.selected).map(f => f.field));
  for (const field of changedFieldNames) {
    if (field === "extra") continue;
    const beforeVal = before.fields[field] ?? "";
    const afterVal = after.fields[field] ?? "";
    const currentVal = current.fields[field] ?? "";

    if (typeRollbackBlocked && !host.isValidFieldForType(targetItemType, field)) {
      conflicts.push({ kind: "field", key: field, label: host.getFieldLabel(field), blockedByType: true });
      continue;
    }
    // If typeRollbackBlocked and this field was moved/cleared by forward type switch, skip restoring
    const diffEntry = diff.fields.find(f => f.field === field);
    if (typeRollbackBlocked && diffEntry?.linkedToItemType) {
      conflicts.push({ kind: "field", key: field, label: host.getFieldLabel(field), blockedByType: true });
      continue;
    }

    if (currentVal === afterVal) {
      const migratedVal = migratedCurrent.fields[field] ?? "";
      if (migratedVal !== beforeVal) {
        fieldWrites[field] = beforeVal;
      }
      reverted.push({ kind: "field", key: field, label: host.getFieldLabel(field) });
    } else {
      conflicts.push({ kind: "field", key: field, label: host.getFieldLabel(field) });
    }
  }

  // Managed Extra lines undo
  if (changedFieldNames.has("extra")) {
    let workingExtra = current.fields.extra ?? "";
    const beforeExtra = before.fields.extra ?? "";
    const afterExtra = after.fields.extra ?? "";
    const extraDiffEntry = diff.fields.find(f => f.field === "extra");
    const extraLabel = host.getFieldLabel("extra");
    const keysToUndo: Array<"arXiv" | "DOI"> =
      typeRollbackBlocked && extraDiffEntry?.linkedToItemType
        ? ["DOI"]
        : ["arXiv", "DOI"];
    if (typeRollbackBlocked && extraDiffEntry?.linkedToItemType) {
      conflicts.push({ kind: "extra", key: "extra:arXiv", label: `${extraLabel} (arXiv)`, blockedByType: true });
    }
    for (const key of keysToUndo) {
      const res = revertExtraManagedLine(workingExtra, beforeExtra, afterExtra, key);
      if (res.status === "reverted") {
        workingExtra = res.nextExtra;
        reverted.push({ kind: "extra", key: `extra:${key}`, label: `${extraLabel} (${key})` });
      } else if (res.status === "conflict") {
        conflicts.push({ kind: "extra", key: `extra:${key}`, label: `${extraLabel} (${key})` });
      }
    }
    if (workingExtra !== (migratedCurrent.fields.extra ?? "")) {
      fieldWrites.extra = workingExtra;
    }
  }

  // Creators undo per role
  const changedCreatorRoles = new Set(diff.creators.filter(c => c.selected).map(c => c.role));
  const revertRoles = new Set<string>();
  for (const role of changedCreatorRoles) {
    const creatorDiffEntry = diff.creators.find(c => c.role === role);
    if (typeRollbackBlocked && creatorDiffEntry?.linkedToItemType) {
      conflicts.push({ kind: "creator", key: role, label: host.getCreatorTypeLabel(role), blockedByType: true });
      continue;
    }
    const beforeRole = creatorsForRole(before.creators, role);
    const afterRole = creatorsForRole(after.creators, role);
    const currentRole = creatorsForRole(current.creators, role);
    if (!host.isValidCreatorTypeForType(targetItemType, role)) {
      conflicts.push({ kind: "creator", key: role, label: host.getCreatorTypeLabel(role), blockedByType: typeRollbackBlocked });
      continue;
    }
    if (creatorsEqual(currentRole, afterRole)) {
      revertRoles.add(role);
      reverted.push({ kind: "creator", key: role, label: host.getCreatorTypeLabel(role) });
    } else {
      conflicts.push({ kind: "creator", key: role, label: host.getCreatorTypeLabel(role) });
    }
  }

  let nextCreators: CreatorEntry[] | undefined;
  if (revertRoles.size > 0) {
    nextCreators = mergeCreatorsByRoles(migratedCurrent.creators, before.creators, revertRoles);
  }

  const projected = host.projectItem(current, targetItemType, fieldWrites, nextCreators);
  const status: UndoPlan["status"] =
    reverted.length === 0 ? "all-conflicted" : conflicts.length > 0 ? "partial" : "ready";

  return {
    status,
    targetItemType,
    fieldWrites,
    nextCreators,
    reverted,
    conflicts,
    typeRollbackBlocked,
    projected
  };
}
