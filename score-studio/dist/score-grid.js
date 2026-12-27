import { STEP_SUBDIVISIONS as TICKS, stepsPerBar, totalSteps } from './project.js';

const tick = step => Math.round(step * TICKS);
const gcd = (a, b) => b ? gcd(b, a % b) : a;

/** Give freshly imported parts the coarsest shared rows that fit notes and stops. */
export function addImportSplits(project) {
  // A bar must end on a row boundary. Events may also fall halfway through
  // a row, so its length must divide twice each event's position in ticks.
  let rowTicks = gcd(TICKS, tick(stepsPerBar(project)));
  for (const part of project.tracks) {
    for (const event of part.events) rowTicks = gcd(rowTicks, 2 * tick(event.step));
  }
  const divisor = TICKS / rowTicks;
  for (const part of project.tracks) {
    const splits = part.events.filter(event => tick(event.step) % rowTicks !== 0)
      .map(({ step }) => ({ step, divisor }));
    if (splits.length) part.splits = splits;
  }
}

/** The columns share row boundaries. Only the active part supplies local dividers. */
export function scoreGrid(project, active, choice = 1) {
  const barLength = stepsPerBar(project);
  const end = tick(totalSteps(project));
  let rowTicks = gcd(TICKS / choice, tick(barLength));
  const midpoints = new Set();
  for (const part of project.tracks) {
    const local = part === active ? midpoints : new Set();
    for (const split of part.splits ?? []) {
      rowTicks = gcd(rowTicks, TICKS / split.divisor);
      local.add(tick(split.step));
    }
    for (const event of part.events) {
      const at = tick(event.step);
      if (local.has(at)) continue;
      // Reserve one tick for halving even the finest row. A plain ABC import
      // can have a note on that tick without an explicit divider.
      if (at % 2) local.add(at);
      rowTicks = gcd(rowTicks, at % 2 ? at * 2 : at);
    }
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
