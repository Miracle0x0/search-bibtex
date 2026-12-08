export function installSplitter(splitter, prefs, { axis, initial, min, max, property, onSaveError }) {
  const container = splitter.parentElement;
  const horizontal = axis === "x";
  const pref = `extensions.zotero.search-bibtex.${splitter.id}.percent`;
  const saved = prefs.get(pref, true);
  let persisted = Number.isFinite(saved) ? saved : initial;
  let ratio;

  function move(value) {
    ratio = Math.round(Math.max(min, Math.min(max, value)));
    container.style.setProperty(property, `${ratio}%`);
    splitter.setAttribute("aria-valuenow", String(ratio));
  }

  function save() {
    if (ratio === persisted) return;
    try {
      prefs.set(pref, ratio, true);
    } catch (error) {
      onSaveError(error);
      return;
    }
    persisted = ratio;
  }

  splitter.setAttribute("aria-valuemin", String(min));
  splitter.setAttribute("aria-valuemax", String(max));
  move(persisted);
  splitter.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    event.preventDefault();
    splitter.setPointerCapture(event.pointerId);
    splitter.focus({ preventScroll: true });
  });
  splitter.addEventListener("pointermove", event => {
    if (!splitter.hasPointerCapture(event.pointerId)) return;
    const rect = container.getBoundingClientRect();
    const size = horizontal ? rect.width : rect.height;
    if (size <= 0) return;
    const offset = horizontal ? event.clientX - rect.left : event.clientY - rect.top;
    move(100 * offset / size);
  });
  splitter.addEventListener("lostpointercapture", save);
  splitter.addEventListener("keydown", event => {
    const key = event.key;
    if (key === "Home") move(min);
    else if (key === "End") move(max);
    else if (key === (horizontal ? "ArrowLeft" : "ArrowUp")) move(ratio - 5);
    else if (key === (horizontal ? "ArrowRight" : "ArrowDown")) move(ratio + 5);
    else return;
    event.preventDefault();
    save();
  });
}
