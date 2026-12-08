import { diffHighlights } from "./diff-parts.mjs";
import { formatCreatorsList, isDiffTitleField } from "./update.mjs";

const LINKED_REASON_L10N = {
  moved: "search-bibtex-diff-linked-moved",
  cleared: "search-bibtex-diff-linked-cleared",
  "role-remapped": "search-bibtex-diff-linked-role",
  "arxiv-preserved": "search-bibtex-diff-linked-arxiv-preserved",
  "publisher-cleared": "search-bibtex-diff-linked-publisher-cleared"
};

export function canToggleTypeInBulk(change, checked) {
  return change?.selectable && (!checked || !change.isDowngradeToPreprint);
}

export function renderDiff(list, placeholder, plan, schema, expanded, onToggle) {
  const doc = list.ownerDocument;
  const { itemType, fields, creators } = plan.diff;
  const scrollTop = list.scrollTop;
  const focusedId = list.contains(doc.activeElement) ? doc.activeElement.id : "";
  list.replaceChildren();
  const hasRows = Boolean(itemType || fields.length || creators.length);
  placeholder.hidden = hasRows;
  list.hidden = !hasRows;
  if (!hasRows) {
    doc.l10n.setAttributes(placeholder, "search-bibtex-diff-empty-list");
    return;
  }
  list.setAttribute("role", "table");
  list.setAttribute("aria-labelledby", "update-heading");

  function element(tag, role, className) {
    const el = doc.createElement(tag);
    if (role) el.setAttribute("role", role);
    if (className) el.className = className;
    return el;
  }

  const header = element("div", "row", "diff-row diff-header");
  const selectCol = element("span", "columnheader", "diff-check-slot");
  const selectable = [...fields, ...creators].filter(change => change.selectable);
  if (canToggleTypeInBulk(itemType, true)) selectable.push(itemType);
  if (selectable.length) {
    if (itemType?.isDowngradeToPreprint && itemType.selectable && itemType.selected) selectable.push(itemType);
    const box = element("input");
    box.id = "diff-select-all";
    box.type = "checkbox";
    box.checked = selectable.every(change => change.selected);
    box.indeterminate = !box.checked && selectable.some(change => change.selected);
    doc.l10n.setAttributes(box, "search-bibtex-diff-select-all");
    box.addEventListener("change", () => onToggle("all", undefined, box.checked));
    selectCol.append(box);
  }
  header.append(selectCol);
  for (const name of ["field", "before", "after"]) {
    const cell = element("span", "columnheader", `diff-column-${name}`);
    doc.l10n.setAttributes(cell, `search-bibtex-diff-${name}`);
    header.append(cell);
  }
  list.append(header);

  function appendRow({ kind, key, label, labelId, noteId, before, after, creators, changeKind, linked, selectable, checked, blocked }) {
    const rowId = `diff-${kind}-${key}${linked ? "-linked" : ""}`;
    const row = element("div", "row", "diff-row");
    row.classList.toggle("linked", Boolean(linked));
    row.classList.toggle("unchecked", Boolean(!checked && (selectable || blocked)));
    row.dataset.diffKind = kind;
    row.dataset.diffKey = key;
    row.dataset.changeKind = changeKind;

    const slot = element("span", "cell", "diff-check-slot");
    const field = element("div", "rowheader", "diff-field");
    const fieldLabel = element(selectable || blocked ? "label" : "span");
    if (labelId) doc.l10n.setAttributes(fieldLabel, labelId);
    else fieldLabel.textContent = label;
    field.append(fieldLabel);
    if (selectable || blocked) {
      const checkbox = element("input");
      checkbox.type = "checkbox";
      checkbox.id = rowId;
      checkbox.checked = checked;
      checkbox.disabled = Boolean(blocked);
      checkbox.toggleAttribute("data-type-blocked", Boolean(blocked));
      fieldLabel.htmlFor = rowId;
      if (noteId) checkbox.setAttribute("aria-describedby", `${rowId}-note`);
      if (selectable) checkbox.addEventListener("change", () => onToggle(kind, key, checkbox.checked));
      slot.append(checkbox);
    } else {
      const marker = element("span", null, "diff-linked-icon");
      marker.setAttribute("aria-hidden", "true");
      marker.textContent = "↳";
      slot.append(marker);
    }
    if (noteId) {
      const note = element("span", null, "diff-note");
      note.id = `${rowId}-note`;
      doc.l10n.setAttributes(note, noteId);
      field.append(note);
    }

    const canExpand = [before, after].some(value => value.length > 240 || value.split("\n").length > 4);
    const highlights = diffHighlights({ key, before, after, changeKind, canExpand, creators });
    const parts = highlights ?? [[[before, false]], [[after, false]]];
    const cells = [before, after].map((value, index) => {
      const direction = index ? "after" : "before";
      const cell = element("div", "cell", `diff-value diff-${direction}`);
      cell.id = `${rowId}-${direction}`;
      const caption = element("span", null, "diff-value-caption");
      caption.setAttribute("aria-hidden", "true");
      doc.l10n.setAttributes(caption, `search-bibtex-diff-${direction}`);
      const text = element("div", null, "diff-text");
      if (value) {
        for (const [part, changed] of parts[index]) {
          if (!part) continue;
          if (changed) {
            const mark = element("mark");
            mark.textContent = part;
            text.append(mark);
          } else {
            text.append(part);
          }
        }
      } else {
        cell.classList.add("diff-empty");
        doc.l10n.setAttributes(text, "search-bibtex-diff-empty");
      }
      cell.append(caption, text);
      return cell;
    });
    row.classList.toggle("detailed", Boolean(highlights));
    if (canExpand) {
      const button = element("button", null, "diff-expand");
      button.type = "button";
      button.id = `${rowId}-expand`;
      button.setAttribute("aria-controls", cells.map(cell => cell.id).join(" "));
      const syncExpansion = () => {
        const open = expanded.has(rowId);
        row.classList.toggle("collapsed", !open);
        button.setAttribute("aria-expanded", String(open));
        doc.l10n.setAttributes(button, open ? "search-bibtex-diff-collapse" : "search-bibtex-diff-expand");
      };
      button.addEventListener("click", () => {
        if (expanded.has(rowId)) expanded.delete(rowId);
        else expanded.add(rowId);
        syncExpansion();
      });
      syncExpansion();
      field.append(button);
    }
    row.append(slot, field, ...cells);
    list.append(row);
  }

  if (itemType) {
    appendRow({
      kind: "itemType", key: "itemType", changeKind: "type", labelId: "search-bibtex-diff-item-type",
      noteId: itemType.blockedByConflict ? "search-bibtex-diff-type-locked"
        : itemType.isDowngradeToPreprint ? "search-bibtex-diff-downgrade-hint" : undefined,
      before: itemType.beforeLabel, after: itemType.afterLabel, selectable: itemType.selectable,
      checked: itemType.selected, blocked: itemType.blockedByConflict
    });
  }
  const titleField = field => isDiffTitleField(field.field, itemType?.before ?? plan.effectiveItemType, plan.effectiveItemType, schema);
  const fieldRow = field => appendRow({
    kind: "field", key: field.field, changeKind: field.kind, label: field.label,
    noteId: LINKED_REASON_L10N[field.reason], before: field.before, after: field.after,
    selectable: field.selectable, checked: field.selected, linked: field.linkedToItemType
  });
  fields.filter(titleField).forEach(fieldRow);
  for (const creator of creators) {
    appendRow({
      kind: "creator", key: creator.role, changeKind: creator.kind, label: creator.label,
      noteId: LINKED_REASON_L10N[creator.reason], before: creator.beforeText, after: creator.afterText,
      creators: [creator.before, creator.after].map(side =>
        side.map(entry => formatCreatorsList([entry])).filter(Boolean)),
      selectable: creator.selectable, checked: creator.selected, linked: creator.linkedToItemType
    });
  }
  fields.filter(field => !titleField(field)).forEach(fieldRow);

  if (focusedId) doc.getElementById(focusedId)?.focus({ preventScroll: true });
  list.scrollTop = scrollTop;
}
