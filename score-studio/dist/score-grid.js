import { STEP_SUBDIVISIONS as TICKS, stepsPerBar, totalSteps } from './project.js';

const tick = step => Math.round(step * TICKS);
const gcd = (a, b) => b ? gcd(b, a % b) : a;

/** Fit the paper without changing musical rows. Read long bars down, then left. */
export function barLayout(rowsPerBar, beatsPerBar, width, height, deepRegister = false) {
  const target = Math.floor(height * (width <= 600 ? 0.60 : 0.65));
  const room = target - 30; // 26px bar heading plus the bar and paper borders.
  const preferred = deepRegister ? 84 : width >= 1450 ? 45 : 37;
  const minimum = deepRegister ? 84 : 28;
  const maxRows = Math.max(1, Math.floor((room - 16) / minimum));

  // Balance columns in whole beats. If a beat won't fit, prefer equal
  // subdivisions of it. The two halves of a split row always stay together.
  const rowsPerBeat = rowsPerBar / beatsPerBar;
  let group = Number.isInteger(rowsPerBeat) ? Math.min(rowsPerBeat, maxRows) : 1;
  while (group > 1 && rowsPerBeat % group) group--;
  const groups = rowsPerBar / group;
  const columns = Math.ceil(groups / Math.floor(maxRows / group));
  const rows = Math.ceil(groups / columns) * group;
  const cellHeight = Math.max(minimum, Math.min(preferred, Math.floor((room - 16) / rows)));
  const padding = Math.max(8, Math.min(width <= 800 ? 16 : 23, Math.floor((room - rows * cellHeight) / 2)));
  return { columns, rows, cellHeight, padding };
}

/** Give each imported part the coarsest rows that fit its notes and stops. */
export function addImportSplits(project) {
  // A bar must end on a row boundary. Events may also fall halfway through
  // a row, so its length must divide twice each event's position in ticks.
  const baseTicks = gcd(TICKS, tick(stepsPerBar(project)));
  for (const part of project.tracks) {
    let rowTicks = baseTicks;
    for (const event of part.events) rowTicks = gcd(rowTicks, 2 * tick(event.step));
    const divisor = TICKS / rowTicks;
    const splits = part.events.filter(event => tick(event.step) % rowTicks !== 0)
      .map(({ step }) => ({ step, divisor }));
    if (splits.length) part.splits = splits;
  }
}

/** Parts share bar lines and playback time. Each part sets its own row boundaries. */
export function scoreGrid(project, active, choice = 1) {
  const barLength = stepsPerBar(project);
  const end = tick(totalSteps(project));
  let rowTicks = gcd(TICKS / choice, tick(barLength));
  const midpoints = new Set();
  for (const split of active.splits ?? []) {
    rowTicks = gcd(rowTicks, TICKS / split.divisor);
    midpoints.add(tick(split.step));
  }
  for (const event of active.events) {
    const at = tick(event.step);
    if (midpoints.has(at)) continue;
    // Reserve one tick for halving even the finest row. Older projects
    // can have a note on that tick without an explicit divider.
    if (at % 2) midpoints.add(at);
    rowTicks = gcd(rowTicks, at % 2 ? at * 2 : at);
  }

  const divisor = TICKS / rowTicks;
  const rowsPerBar = tick(barLength) / rowTicks;
  const pageSize = Math.max(1, Math.min(16, Math.floor(1024 / rowsPerBar)));

  // Joining the last fine subdivision can put more bars on each page.
  // Keep a visible selection on screen when reflowing the columns.
  function pageFor(start, previousSize = 0, selection = -1) {
    const bar = Math.floor(selection / barLength);
    const anchor = bar >= start && bar < start + previousSize ? bar : start;
    return Math.floor(Math.min(anchor, project.bars - 1) / pageSize) * pageSize;
  }

  function rowAt(step) {
    const at = Math.min(end - 1, Math.max(0, Math.floor(step * TICKS + 1e-7)));
    const start = at - at % rowTicks;
    const middle = start + rowTicks / 2;
    // A finer view can already have an ordinary boundary at the midpoint.
    return { start: start / TICKS, midpoint: middle / TICKS, split: midpoints.has(middle) };
  }

  function cellAt(step) {
    const row = rowAt(step);
    return row.split && step + 1e-9 >= row.midpoint ? row.midpoint : row.start;
  }

  function move(step, key) {
    const row = rowAt(step);
    switch (key) {
      case 'ArrowDown':
        if (row.split && step < row.midpoint) return row.midpoint;
        return cellAt(row.start + 1 / divisor);
      case 'ArrowUp': return cellAt(step - 1 / TICKS);
      case 'ArrowLeft': return cellAt(step + barLength);
      case 'ArrowRight': return cellAt(step - barLength);
    }
  }

  return { divisor, rowsPerBar, pageSize, pageFor, rowAt, cellAt, move };
}

// Align a single bar by musical time, independent of each part's editing grid.
// Give a split its own instant across all parts without subdividing every row.
export function barOverview(project, bar) {
  const length = tick(stepsPerBar(project));
  const start = bar * length;
  const end = start + length;
  const beat = length / project.meter.numerator;
  const times = new Set();
  for (let at = start; at < end; at += Math.min(beat, TICKS)) times.add(at);

  const positions = project.tracks.map(part => {
    const previous = part.events.findLastIndex(event => tick(event.step) < start);
    for (let i = previous + 1; i < part.events.length; i++) {
      const at = tick(part.events[i].step);
      if (at >= end) break;
      times.add(at);
    }
    for (const split of part.splits ?? []) {
      const at = tick(split.step);
      if (at >= end) break;
      if (at >= start) times.add(at);
    }
    return previous;
  });

  return [...times].sort((a, b) => a - b).map(at => {
    const cells = project.tracks.map(({ events }, index) => {
      const next = events[positions[index] + 1];
      if (next && tick(next.step) === at) {
        positions[index]++;
        return { event: next, held: false };
      }
      const previous = events[positions[index]];
      return previous?.type === 'note'
        ? { event: previous, held: true }
        : { event: null, held: false };
    });
    return { step: at / TICKS, beat: (at - start) / beat + 1, cells };
  });
}

// Project a planned edit onto the current page. Keep the existing hit areas
// fixed even when the receiving part will need more rows after the paste.
export function previewRows(project, part, grid, pageStart, plan) {
  const result = new Map();
  const bar = tick(stepsPerBar(project));
  const pageEnd = Math.min(pageStart + grid.pageSize, project.bars) * bar;
  const start = tick(plan.start), end = tick(plan.end);
  if (start >= pageEnd || end < pageStart * bar) return result;

  const projected = scoreGrid({ ...project, bars: plan.bars }, plan, grid.divisor);
  const rowTicks = TICKS / grid.divisor;
  const stride = TICKS / projected.divisor;
  const events = new Map(plan.events.map(event => [tick(event.step), event]));
  // Paste can add a stop or resume a held pitch just outside the selection.
  const boundary = events.has(end) && !part.events.some(event => tick(event.step) === end);
  const first = Math.max(pageStart * bar, start - start % rowTicks);
  const limit = Math.min(pageEnd, end + (boundary ? 1 : 0));
  function cell(at) {
    return { event: events.get(at), target: at >= start && at < limit };
  }
  for (let row = first; row < limit; row += rowTicks) {
    const groups = [];
    for (let at = row; at < row + rowTicks; at += stride) {
      const { split } = projected.rowAt(at / TICKS);
      groups.push(split ? [cell(at), cell(at + stride / 2)] : [cell(at)]);
    }
    result.set(row / TICKS, groups);
  }
  return result;
}

// Keep the real hit areas in place. A split or join replaces the whole row,
// while a stroke or an erasure usually affects just the button under the pointer.
export function previewCellEdit(part, row, step, tool, brush) {
  if (tool === 'draw') return brush ? { wholeRow: false, events: [brush] } : null;
  if (tool === 'erase') {
    // Old scores can have a split inferred solely from an odd-tick onset.
    // Removing that onset also removes its divider.
    const inferred = row.split && step === row.midpoint &&
      !part.splits?.some(split => split.step === step);
    if (!inferred) return { wholeRow: false, events: [null] };
  } else if (tool !== 'split') return null;

  // An empty row can sustain an earlier note. Only copy an explicit symbol.
  const first = part.events.find(event => event.step === row.start) ?? null;
  return { wholeRow: true, events: row.split ? [first] : [first, null] };
}

/** Joining keeps the original onset. The editor confirms removal of a second symbol first. */
export function toggleSplit(part, row, divisor) {
  if (row.split) {
    part.splits = (part.splits ?? []).filter(split => split.step !== row.midpoint);
    part.events = part.events.filter(event => event.step !== row.midpoint);
    if (!part.splits.length) delete part.splits;
  } else {
    (part.splits ??= []).push({ step: row.midpoint, divisor });
  }
}
