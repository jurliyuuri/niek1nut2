import { STEP_SUBDIVISIONS as TICKS } from './project.js';

// A range includes its first position and ends just after its last cell.
// grid.move clamps at the score end, so use the full duration of that cell.
export function scoreUnit(grid, barLength, step, kind) {
  if (kind === 'bar') {
    const start = Math.floor(step / barLength) * barLength;
    return { start, end: start + barLength, kind };
  }
  const row = grid.rowAt(step);
  const start = grid.cellAt(step);
  const ticks = TICKS / grid.divisor / (row.split ? 2 : 1);
  return { start, end: (Math.round(start * TICKS) + ticks) / TICKS, kind };
}

export function span(anchor, target = anchor) {
  return {
    anchor, kind: anchor.kind,
    start: Math.min(anchor.start, target.start),
    end: Math.max(anchor.end, target.end),
  };
}

export function destination(start, phrase) {
  const end = (Math.round(start * TICKS) + Math.round(phrase.duration * TICKS)) / TICKS;
  return { start, end };
}

// Decide on pointer-down, before focus moves or a modifier is released.
export function gestureFor(source, { shiftKey }, { pasting, tool, selection, cursor }) {
  if (pasting) return { action: 'paste' };
  if (source.kind === 'cell' && tool !== 'select' && !shiftKey) return null;
  let anchor = source;
  if (shiftKey) {
    if (selection?.kind === source.kind) anchor = selection.anchor;
    else if (cursor) anchor = cursor;
  }
  return { action: 'select', anchor };
}

// The grid is rebuilt on edits and page changes. Capture on its stable parent
// and hit-test the visible trapezoids, even when dragging in reverse order.
export function bindScoreGestures(score, { begin, preview, finish, hover, write }) {
  const viewport = score.closest('.paper-viewport');
  const item = el => el?.closest('.bar-label, .note-cell');
  let drag, frame, hovered = null, consumed = false;

  function targetAt(x, y) {
    const node = document.elementFromPoint(x, y);
    if (!node || !score.contains(node)) return null;
    if (drag.bars) return node.closest('.bar')?.querySelector('.bar-label') ?? null;
    return item(node);
  }

  function move() {
    frame = null;
    const { x, y } = drag;
    const target = targetAt(x, y);
    if (drag.target !== target) {
      drag.target = target;
      preview(drag.operation, target);
    }
    if (!drag.moved) return;
    const rect = viewport.getBoundingClientRect();
    if (y < rect.top || y > rect.bottom || x < rect.left || x > rect.right) return;
    const speed = x < rect.left + 28 ? -8 : x > rect.right - 28 ? 8 : 0;
    if (!speed) return;
    const before = viewport.scrollLeft;
    viewport.scrollLeft += speed;
    if (before !== viewport.scrollLeft) frame = requestAnimationFrame(move);
  }

  function cancel() {
    if (!drag) return;
    cancelAnimationFrame(frame);
    const { id, operation } = drag;
    drag = null;
    if (score.hasPointerCapture(id)) score.releasePointerCapture(id);
    preview(operation, null);
  }

  function refreshHover() {
    if (drag || !hovered) return;
    // An edit can rebuild the grid while the pointer stays still.
    hovered = score.querySelector('.note-cell:hover, .bar-label:hover');
    if (hovered) hover(hovered);
  }

  score.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || drag) return;
    consumed = false;
    const source = item(event.target);
    const operation = source && begin(source, event);
    if (!operation) return;
    hovered = null;
    event.preventDefault();
    consumed = true;
    drag = { id: event.pointerId, operation, target: source, bars: source.matches('.bar-label') };
    score.setPointerCapture(event.pointerId);
    preview(operation, source);
  });
  score.addEventListener('pointermove', event => {
    if (!drag) {
      // Hover is visual only. Do not draw tentative notes while panning,
      // extending a selection, or holding down a mouse button.
      const target = event.buttons || event.shiftKey || event.pointerType === 'touch'
        ? null : item(event.target);
      if (hovered !== target) hover(target);
      hovered = target;
      return;
    }
    if (event.pointerId !== drag.id) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    drag.moved = true;
    cancelAnimationFrame(frame);
    move();
  });
  score.addEventListener('pointerleave', () => {
    hovered = null;
    if (!drag) hover(null);
  });
  score.addEventListener('pointerup', event => {
    if (!drag || drag.id !== event.pointerId) return;
    const { operation } = drag;
    const target = targetAt(event.clientX, event.clientY);
    cancel();
    if (target) finish(operation, target);
  });
  score.addEventListener('pointercancel', cancel);
  score.addEventListener('lostpointercapture', cancel);
  window.addEventListener('blur', () => {
    cancel();
    hovered = null;
    hover(null);
  });

  // Native button activation (Enter or assistive technology) has no preceding
  // pointer gesture. Normal Draw, Erase and Split clicks stay on this path too.
  score.addEventListener('click', event => {
    if (event.detail && consumed) return;
    const source = item(event.target);
    if (!source) return;
    const operation = begin(source, event);
    if (operation) finish(operation, source);
    else write(Number(source.dataset.step));
  });
  return { cancel, refreshHover };
}
