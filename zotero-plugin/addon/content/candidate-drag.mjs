export function bindCandidateDrag(list, { isBusy, select, finishPreview, signal }) {
  const doc = list.ownerDocument;
  const win = doc.defaultView;
  const listeners = { signal };
  let pointer;
  let pendingFrame;
  let point;

  function selectAtPoint() {
    if (!point) return;
    const option = doc.elementFromPoint(point.x, point.y)?.closest(".candidate-item");
    if (option && list.contains(option)) select(Number(option.dataset.index));
  }

  function cancel() {
    const captured = pointer;
    pointer = undefined;
    if (pendingFrame !== undefined) win.cancelAnimationFrame(pendingFrame);
    pendingFrame = undefined;
    point = undefined;
    if (captured !== undefined && list.hasPointerCapture(captured)) list.releasePointerCapture(captured);
  }

  function finish() {
    if (pointer === undefined) return;
    cancel();
    finishPreview();
  }

  list.addEventListener("pointerdown", event => {
    const option = event.target.closest(".candidate-item");
    if (isBusy() || pointer !== undefined || event.button !== 0 || !option) return;
    list.setPointerCapture(event.pointerId);
    pointer = event.pointerId;
    list.focus({ preventScroll: true });
    select(Number(option.dataset.index));
  }, listeners);

  list.addEventListener("pointermove", event => {
    if (pointer !== event.pointerId || !(event.buttons & 1)) return;
    point = { x: event.clientX, y: event.clientY };
    if (pendingFrame !== undefined) return;
    pendingFrame = win.requestAnimationFrame(() => {
      pendingFrame = undefined;
      selectAtPoint();
    });
  }, listeners);

  list.addEventListener("pointerup", event => {
    if (pointer !== event.pointerId) return;
    if (pendingFrame !== undefined) selectAtPoint();
    finish();
  }, listeners);
  for (const eventType of ["pointercancel", "lostpointercapture"]) {
    list.addEventListener(eventType, event => {
      if (pointer === event.pointerId) finish();
    }, listeners);
  }
  win.addEventListener("blur", finish, listeners);
  signal?.addEventListener("abort", cancel, { once: true });

  return cancel;
}
