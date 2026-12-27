import { MAX_BARS, STEP_SUBDIVISIONS as TICKS, stepsPerBar, totalSteps } from './project.js';
import { formatInteger } from './numerals.js';

const tick = step => Math.round(step * TICKS);
const byStep = (a, b) => a.step - b.step;
const sameSound = (a, b) => a?.pitch === b?.pitch && a?.octave === b?.octave;
const snapshot = items => Object.freeze(items.map(item => Object.freeze(item)));

function position(step) {
  const at = tick(step);
  if (!Number.isFinite(step) || step < 0 || Math.abs(at / TICKS - step) > 1e-7) {
    throw new RangeError('Choose a position on the score grid.');
  }
  return at;
}

/** Snapshot [start, end) in musical time, independent of either grid's row count. */
export function copyPhrase(part, start, end) {
  const from = position(start);
  const to = position(end);
  if (to <= from) throw new RangeError('Select at least one cell to copy.');
  const relative = item => ({ ...item, step: (tick(item.step) - from) / TICKS });
  const events = part.events.filter(e => tick(e.step) >= from && tick(e.step) < to);
  const previous = part.events.findLast(e => tick(e.step) < from);
  // A divider on an edge describes a selected half-cell, even if it is blank.
  const splits = (part.splits ?? []).filter(s => tick(s.step) >= from && tick(s.step) <= to);
  return Object.freeze({
    duration: (to - from) / TICKS,
    events: snapshot(events.map(relative)),
    splits: snapshot(splits.map(relative)),
    held: previous?.type === 'note' ? Object.freeze({ ...previous, step: 0 }) : null,
  });
}

// Moving a midpoint onto a new beat can change its divisor. If it falls on an
// ordinary row boundary, the score already has a cell there without a split.
function splitAt(at, preferred, limit) {
  const fits = divisor => {
    const row = TICKS / divisor;
    return at % row === row / 2 && at + row / 2 <= limit;
  };
  if (fits(preferred)) return { step: at / TICKS, divisor: preferred };
  for (let divisor = 1; divisor <= TICKS / 2; divisor++) {
    if (TICKS % (2 * divisor) === 0 && fits(divisor)) return { step: at / TICKS, divisor };
  }
}

function pasteSplits(original, phrase, from, to, limit) {
  // A shared edge also belongs to the untouched half of the destination cell.
  const result = new Map();
  for (const split of original) {
    const at = tick(split.step);
    if (at <= from || at >= to) result.set(at, split);
  }
  function add(at, divisor) {
    if (result.has(at)) return;
    const split = splitAt(at, divisor, limit);
    if (split) result.set(at, split);
  }
  let missingEdge;
  for (const split of phrase.splits) {
    const at = from + tick(split.step);
    add(at, split.divisor);
    if (!result.has(at) && (at === from || at === to)) {
      missingEdge = { opposite: at === from ? to : from, divisor: split.divisor };
    }
  }
  // When a second half becomes a first half, the divider moves to the
  // opposite edge. Never change an existing edge or another copied divider.
  if (missingEdge) add(missingEdge.opposite, missingEdge.divisor);
  return result;
}

/** Calculate a complete, undoable replacement without modifying the project. */
export function planPaste(project, part, step, phrase) {
  const from = position(step);
  const to = from + position(phrase.duration);
  const bar = tick(stepsPerBar(project));
  const bars = Math.max(project.bars, Math.ceil(to / bar));
  if (bars > MAX_BARS) throw new RangeError(`This passage would exceed the ${formatInteger(MAX_BARS)}-bar limit.`);

  const before = part.events.findLast(e => tick(e.step) < from);
  const incoming = phrase.events.map(e => ({ ...e, step: (from + tick(e.step)) / TICKS }));
  const boundary = (at, note) => note?.type === 'note'
    ? { ...note, step: at / TICKS } : { type: 'stop', step: at / TICKS };

  // Blank cells can mean a sustain or a rest. Supply only the changes in
  // sound needed to preserve both the copied passage and the following music.
  if (phrase.events[0]?.step !== 0 && !sameSound(before, phrase.held)) {
    incoming.unshift(boundary(from, phrase.held));
  }
  if (to < bars * bar && !part.events.some(e => tick(e.step) === to)) {
    const after = to < tick(totalSteps(project)) ? part.events.findLast(e => tick(e.step) < to) : null;
    if (!sameSound(incoming.at(-1) ?? before, after)) incoming.push(boundary(to, after));
  }

  const dividers = pasteSplits(part.splits ?? [], phrase, from, to, bars * bar);
  const replacements = new Map(incoming.map(e => [tick(e.step), e]));
  let overwrite = (part.splits ?? []).some(s => dividers.get(tick(s.step))?.divisor !== s.divisor);
  const outside = part.events.filter(e => {
    const at = tick(e.step);
    if (at < from || at >= to) return true;
    const next = replacements.get(at);
    // A stop at the insertion point simply releases the preceding passage.
    // Repeated Duplicate should advance without confirming that stop each time.
    if (!(at === from && e.type === 'stop') && (!next || !sameSound(e, next))) overwrite = true;
    return false;
  });
  return {
    start: from / TICKS, end: to / TICKS, bars, overwrite,
    events: outside.concat(incoming).sort(byStep),
    splits: [...dividers.values()].sort(byStep),
  };
}

/** Apply the passage and any score extension together in one history entry. */
export function applyPaste(draft, activeTrackId, plan) {
  const target = draft.tracks.find(part => part.id === activeTrackId);
  target.events = plan.events;
  if (plan.splits.length) target.splits = plan.splits;
  else delete target.splits;

  if (plan.bars > draft.bars) {
    // The old score boundary implicitly released every held tone. Preserve
    // that release in parts that are not receiving the new passage.
    const oldEnd = totalSteps(draft);
    for (const part of draft.tracks) {
      if (part !== target && part.events.at(-1)?.type === 'note') {
        part.events.push({ type: 'stop', step: oldEnd });
      }
    }
    draft.bars = plan.bars;
  }
}
