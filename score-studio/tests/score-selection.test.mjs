import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyProject, stepsPerBar, totalSteps } from '../dist/project.js';
import { scoreGrid } from '../dist/score-grid.js';
import { scoreUnit, span, destination, gestureFor, bindScoreGestures } from '../dist/score-selection.js';
import { copyPhrase } from '../dist/phrases.js';

function units(project, divisor = 1) {
  const grid = scoreGrid(project, project.tracks[0], divisor);
  return (step, kind = 'cell') => scoreUnit(grid, stepsPerBar(project), step, kind);
}

test('Shift extends from the original anchor in either direction, including across pages', () => {
  const project = emptyProject();
  project.bars = 40;
  const unit = units(project);
  const anchor = unit(16 * 8, 'bar');
  const left = unit(18 * 8, 'bar');
  const right = unit(14 * 8 + 4, 'bar');
  const selection = span(anchor, left);
  assert.equal(selection.start, 16 * 8);
  assert.equal(selection.end, 19 * 8);
  const gesture = gestureFor(right, { shiftKey: true }, { selection, cursor: left });
  assert.equal(gesture.action, 'select');
  assert.deepEqual(span(gesture.anchor, right), { kind: 'bar', start: 14 * 8, end: 17 * 8, anchor });
});

test('a phrase can include only the two halves on either side of a bar line', () => {
  const project = emptyProject();
  project.tracks[0].splits = [{ step: 7.5, divisor: 1 }, { step: 8.5, divisor: 1 }];
  const unit = units(project);
  const range = span(unit(8), unit(7.5));
  assert.equal(range.start, 7.5);
  assert.equal(range.end, 8.5);
  assert.equal(unit(totalSteps(project) - 1).end, totalSteps(project));
  const phrase = copyPhrase(project.tracks[0], range.start, range.end);
  assert.deepEqual(destination(31.5, phrase), { start: 31.5, end: 32.5 });
});

test('triplet and finest half-cell endpoints stay exact, including the last cell', () => {
  const project = emptyProject();
  assert.equal(units(project, 3)(1 / 3).end, 2 / 3);
  const end = totalSteps(project);
  project.tracks[0].splits = [{ step: end - 1 / 48, divisor: 24 }];
  const unit = units(project);
  const first = unit(end - 2 / 48);
  const last = unit(end - 1 / 48);
  assert.equal(first.end, last.start);
  assert.equal(last.end, end);
  assert.equal(destination(1 / 3, { duration: 1 / 48 }).end, 17 / 48);
});

test('ordinary click stays with the active tool, Shift-click safely extends a cell selection', () => {
  const unit = units(emptyProject());
  const cursor = unit(3);
  for (const tool of ['draw', 'split', 'erase']) {
    assert.equal(gestureFor(unit(5), {}, { tool, cursor }), null);
    assert.equal(gestureFor(unit(5), { shiftKey: true }, { tool, cursor }).anchor, cursor);
    assert.equal(gestureFor(unit(5, 'bar'), {}, { tool, cursor }).action, 'select');
  }
  assert.equal(gestureFor(unit(1), {}, { tool: 'select' }).action, 'select');
  assert.equal(gestureFor(unit(1), {}, { tool: 'draw', pasting: true }).action, 'paste');
});

test('dragging headings only selects bars, including with Alt held', t => {
  const project = emptyProject();
  project.bars = 5;
  const unit = units(project);
  const label = step => ({
    unit: unit(step, 'bar'),
    matches: selector => selector === '.bar-label',
    closest(selector) { return selector === '.bar' ? { querySelector: () => this } : this; },
  });
  const fourth = label(24), fifth = label(32);
  const handlers = {};
  const score = {
    closest: () => ({ getBoundingClientRect: () => ({ left: 0, right: 500, top: 0, bottom: 300 }) }),
    addEventListener: (name, handler) => { handlers[name] = handler; },
    setPointerCapture() {}, hasPointerCapture: () => false, contains: () => true,
  };
  globalThis.window = { addEventListener() {} };
  globalThis.document = { elementFromPoint: x => x < 250 ? fifth : fourth };
  globalThis.cancelAnimationFrame = () => {};
  t.after(() => { delete globalThis.window; delete globalThis.document; delete globalThis.cancelAnimationFrame; });
  const selections = [];
  const { cancel } = bindScoreGestures(score, {
    begin: (button, event) => gestureFor(button.unit, event, { tool: 'draw' }),
    preview() {},
    finish({ action, anchor }, target) {
      assert.equal(action, 'select');
      selections.push(span(anchor, target.unit));
    },
    write: () => assert.fail('a consumed drag must not write a note'),
  });
  const down = { isPrimary: true, pointerId: 1, button: 0, altKey: true, target: fourth, preventDefault() {} };
  const release = { pointerId: 1, clientX: 120, clientY: 20, altKey: false };
  handlers.pointerdown(down);
  handlers.pointermove(release);
  cancel();
  handlers.pointerup(release);
  assert.equal(selections.length, 0);
  handlers.pointerdown(down);
  handlers.pointermove(release);
  handlers.pointerup(release);
  handlers.click({ target: fifth, detail: 1 });
  assert.deepEqual(selections, [span(fourth.unit, fifth.unit)]);
});

test('hover refreshes a stationary brush, skips touch and clears on pointer exit', t => {
  const handlers = {};
  let underPointer;
  const score = {
    closest: () => null,
    querySelector: () => underPointer,
    addEventListener(name, handler) { handlers[name] = handler; },
  };
  const cell = step => ({ dataset: { step }, closest() { return this; } });
  const right = cell('0'), left = cell('0.5');
  underPointer = right;
  globalThis.window = { addEventListener(name, handler) { handlers[name] = handler; } };
  t.after(() => { delete globalThis.window; });
  const marks = [];
  const writes = [];
  const { refreshHover } = bindScoreGestures(score, {
    hover: button => marks.push(button?.dataset.step ?? null),
    begin: () => null,
    write: step => writes.push(step),
  });
  handlers.pointermove({ target: right, pointerType: 'touch' });
  handlers.pointermove({ target: right, buttons: 1 });
  handlers.pointermove({ target: right, shiftKey: true });
  handlers.pointermove({ target: right });
  handlers.pointermove({ target: right });
  refreshHover();
  handlers.pointermove({ target: left });
  handlers.pointerleave();
  refreshHover();
  assert.deepEqual(marks, ['0', '0', '0.5', null]);
  handlers.pointermove({ target: right });
  handlers.pointerdown({ target: right, isPrimary: true, button: 0 });
  handlers.pointermove({ target: left, buttons: 1 });
  handlers.pointermove({ target: right });
  underPointer = null;
  refreshHover();
  handlers.blur();
  assert.deepEqual(marks.slice(4), ['0', null, '0', null]);
  assert.deepEqual(writes, []);
  handlers.pointermove({ target: left });
  handlers.pointerdown({ target: left, isPrimary: true, button: 0 });
  handlers.click({ target: left, detail: 1 });
  assert.deepEqual(writes, [0.5]);
  underPointer = cell('1');
  refreshHover();
  assert.equal(marks.at(-1), '1');
});
