import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPaste, copyPhrase, planPaste } from '../dist/phrases.js';
import { emptyProject, MAX_BARS, resolveTrackNotes, totalSteps, validateProject } from '../dist/project.js';
import { scoreGrid, previewRows } from '../dist/score-grid.js';
import { exportABC, importABC } from '../dist/abc.js';

const note = (step, pitch = 0) => ({ type: 'note', step, pitch, octave: 0 });
const stop = step => ({ type: 'stop', step });
const split = (step, divisor = 1) => ({ step, divisor });

test('hover substitutes blanks, stops, and a split pair without changing the score', () => {
  const project = emptyProject();
  const [source, target] = project.tracks;
  source.events = [note(0), note(0.5, 2), stop(2)];
  source.splits = [split(0.5)];
  target.events = [note(8, 7), note(9, 8), note(11, 4)];
  target.splits = [split(9.5)];
  const before = structuredClone(project);
  const grid = scoreGrid(project, target);
  const phrase = copyPhrase(source, 0, 3);
  const plan = planPaste(project, target, 8, phrase);
  const rows = previewRows(project, target, grid, 0, plan);
  assert.equal(plan.overwrite, true);
  assert.deepEqual([...rows.keys()], [8, 9, 10]);
  assert.deepEqual(rows.get(8)[0].map(cell => cell.event), [note(8), note(8.5, 2)]);
  assert.deepEqual(rows.get(9), [[{ event: undefined, target: true }]]);
  assert.deepEqual(rows.get(10), [[{ event: stop(10), target: true }]]);
  assert.deepEqual(project, before);
  assert.deepEqual(grid.rowAt(9), { start: 9, midpoint: 9.5, split: true });
});

test('preview preserves the untouched half and shows synthesized boundary symbols', () => {
  const project = emptyProject();
  const [source, target] = project.tracks;
  source.events = [note(0, 5)];
  source.splits = [split(0.5)];
  target.events = [note(4, 3), note(4.5, 7)];
  target.splits = [split(4.5)];
  const plan = planPaste(project, target, 4.5, copyPhrase(source, 0.5, 1));
  const rows = previewRows(project, target, scoreGrid(project, target), 0, plan);
  assert.deepEqual(rows.get(4), [[
    { event: note(4, 3), target: false },
    { event: note(4.5, 5), target: true },
  ]]);
  assert.deepEqual(rows.get(5), [[{ event: note(5, 7), target: true }]]);
  const inSilence = planPaste(project, target, 0, copyPhrase(source, 0, 0.5));
  const preview = previewRows(project, target, scoreGrid(project, target), 0, inSilence);
  assert.deepEqual(preview.get(0)[0].map(cell => cell.event), [note(0, 5), stop(0.5)]);
});

test('a triplet preview fits the existing four rows and matches the eventual twelve-row paste', () => {
  const project = emptyProject();
  project.meter = { numerator: 2, denominator: 4 };
  const [source, target] = project.tracks;
  source.events = [note(0), note(2 / 3, 3), note(4 / 3, 4), stop(2)];
  const grid = scoreGrid(project, target);
  const plan = planPaste(project, target, 4, copyPhrase(source, 0, 4));
  const rows = previewRows(project, target, grid, 0, plan);
  assert.deepEqual([...rows.keys()], [4, 5, 6, 7]);
  assert.equal(rows.get(4).length, 3);
  assert.equal(grid.rowsPerBar, 4);
  apply(project, target, plan);
  assert.equal(scoreGrid(project, target).rowsPerBar, 12);
  assert.deepEqual([...rows.values()].flat(2).map(slot => slot.event).filter(Boolean), target.events);
});

test('previews are clipped to the displayed page and never grow the score on hover', () => {
  const project = emptyProject();
  project.bars = 17;
  const [part] = project.tracks;
  part.events = [note(0), stop(1)];
  const plan = planPaste(project, part, 127, copyPhrase(part, 0, 16));
  const grid = scoreGrid(project, part);
  assert.deepEqual([...previewRows(project, part, grid, 0, plan).keys()], [127]);
  const second = previewRows(project, part, grid, 16, plan);
  assert.equal(second.size, 8);
  assert.deepEqual(second.get(128)[0][0].event, stop(128));
  assert.equal(plan.bars, 18);
  assert.equal(project.bars, 17);
});

function apply(project, part, plan) {
  applyPaste(project, part.id, plan);
  assert.deepEqual(validateProject(project), project);
  const grid = scoreGrid(project, part);
  for (const e of part.events) assert.equal(grid.cellAt(e.step), e.step);
}

test('copy is an independent, immutable snapshot and excludes the next onset', () => {
  const project = emptyProject();
  const [source, target] = project.tracks;
  source.events = [note(6), note(7.5, 4), stop(8), note(10)];
  source.splits = [split(7.5), split(9.5)];
  const phrase = copyPhrase(source, 6, 10);
  source.events[1].pitch = 8;
  source.splits[0].divisor = 3;
  assert.throws(() => { phrase.events[0].pitch = 3; }, TypeError);
  assert.throws(() => { phrase.splits.pop(); }, TypeError);
  assert.equal(phrase.duration, 4);
  const before = structuredClone(project);
  const plan = planPaste(project, target, 15, phrase);
  assert.deepEqual(project, before);
  assert.deepEqual(plan.events, [note(15), note(16.5, 4), stop(17)]);
  assert.deepEqual(plan.splits, [split(16.5), split(18.5)]);
  assert.equal(plan.start, 15);
  assert.equal(plan.end, 19);
  assert.equal(plan.overwrite, false);
  apply(project, target, plan);
});

test('overlapping paste uses the original phrase, keeping both ends outside intact', () => {
  const project = emptyProject();
  const [part] = project.tracks;
  part.events = [note(0), note(1, 2), note(2, 4), note(3, 7), stop(5)];
  const plan = planPaste(project, part, 1, copyPhrase(part, 0, 3));
  assert.equal(plan.overwrite, true);
  assert.deepEqual(plan.events, [note(0), note(1), note(2, 2), note(3, 4), note(4, 7), stop(5)]);
  apply(project, part, plan);
});

test('a phrase beginning with silence or a held note preserves sound outside the edit', () => {
  const project = emptyProject();
  const [source, target] = project.tracks;
  source.events = [note(2), stop(6)];
  target.events = [note(0, 3), stop(16)];
  const silent = planPaste(project, target, 8, copyPhrase(source, 0, 4));
  assert.deepEqual(silent.events, [note(0, 3), stop(8), note(10), note(12, 3), stop(16)]);
  const held = planPaste(project, target, 8, copyPhrase(source, 3, 7));
  assert.deepEqual(held.events, [note(0, 3), note(8), stop(11), note(12, 3), stop(16)]);
  const exactEnd = planPaste(project, target, 12, copyPhrase(source, 2, 6));
  assert.deepEqual(exactEnd.events, [note(0, 3), note(12), stop(16)]);
  apply(project, target, exactEnd);
});

test('pasting onto the source does not reattack its held notes or prompt for unchanged data', () => {
  const project = emptyProject();
  const [part] = project.tracks;
  part.events = [note(0), note(2, 5), stop(8)];
  part.splits = [split(2.5), split(3.25, 2)];
  const plan = planPaste(project, part, 1.5, copyPhrase(part, 1.5, 3.25));
  assert.equal(plan.overwrite, false);
  assert.deepEqual(plan.events, part.events);
  assert.deepEqual(plan.splits, part.splits);
});

test('repeated pasting advances over a boundary stop and adds bars as needed', () => {
  const project = emptyProject();
  project.bars = 2;
  const [part] = project.tracks;
  part.events = [note(0), stop(4)];
  for (let from = 0; from < 20; from += 4) {
    const plan = planPaste(project, part, from + 4, copyPhrase(part, from, from + 4));
    assert.equal(plan.overwrite, false);
    apply(project, part, plan);
  }
  assert.equal(project.bars, 3);
  assert.deepEqual(part.events, [0, 4, 8, 12, 16, 20].map(step => note(step)));
});

test('extending the score releases other sustained parts once at the old end', () => {
  const project = emptyProject();
  project.bars = 1;
  const [part, held] = project.tracks;
  const resting = { ...held, id: 'resting', events: [note(0), stop(1)] };
  const empty = { ...held, id: 'empty', events: [] };
  project.tracks.push(resting, empty);
  part.events = [note(0)];
  held.events = [note(4, 3)];
  const sounding = resolveTrackNotes(held, totalSteps(project));
  const phrase = copyPhrase(part, 0, 8);
  for (const step of [8, 16]) apply(project, part, planPaste(project, part, step, phrase));
  assert.equal(project.bars, 3);
  assert.deepEqual(part.events, [note(0), note(8), note(16)]);
  assert.deepEqual(held.events, [note(4, 3), stop(8)]);
  assert.deepEqual(resolveTrackNotes(held, totalSteps(project)), sounding);
  assert.deepEqual(resting.events, [note(0), stop(1)]);
  assert.deepEqual(empty.events, []);
});

test('replacing a different note, an internal stop or a blank divider needs confirmation', () => {
  const project = emptyProject();
  const [source, target] = project.tracks;
  const blank = copyPhrase(source, 0, 4);
  for (const existing of [{ events: [note(0)] }, { events: [stop(1)] }, { splits: [split(1.5)] }]) {
    assert.equal(planPaste(project, { ...target, ...existing }, 0, blank).overwrite, true);
  }
});

test('both halves can be copied separately without destroying a shared boundary', () => {
  const project = emptyProject();
  const [source, target] = project.tracks;
  source.splits = [split(0.5)];
  source.events = [note(0), note(0.5, 2)];
  const first = copyPhrase(source, 0, 0.5);
  const second = copyPhrase(source, 0.5, 1);
  apply(project, target, planPaste(project, target, 3, second));
  assert.deepEqual(target.splits, [split(3.5)]);
  assert.deepEqual(target.events, [note(3, 2), stop(3.5)]);
  const plan = planPaste(project, target, 3.5, first);
  assert.equal(plan.overwrite, false);
  apply(project, target, plan);
  assert.deepEqual(target.events, [note(3, 2), note(3.5), stop(4)]);
  assert.deepEqual(target.splits, [split(3.5)]);
  assert.equal(scoreGrid(project, target).rowsPerBar, 8);
});

test('a displaced midpoint changes divisor or becomes a normal row without rounding', () => {
  const project = emptyProject();
  const [source, target] = project.tracks;
  source.splits = [split(0.5)];
  source.events = [note(0), stop(0.5)];
  const phrase = copyPhrase(source, 0, 1);
  const shifted = planPaste(project, target, 1 / 3, phrase);
  assert.deepEqual(shifted.events, [note(1 / 3), stop(5 / 6)]);
  assert.deepEqual(shifted.splits, [split(5 / 6, 3)]);
  apply(project, target, shifted);
  const shiftedAgain = planPaste(project, target, 2.5, phrase);
  assert.deepEqual(shiftedAgain.splits, [split(5 / 6, 3)]);
  assert.deepEqual(shiftedAgain.events.slice(-2), [note(2.5), stop(3)]);
  apply(project, target, shiftedAgain);
});

test('triplets pasted into a simpler part retain exact timing, empty splits and ABC exchange', () => {
  const project = emptyProject();
  project.meter = { numerator: 2, denominator: 4 };
  const [source, target] = project.tracks;
  source.events = [note(0), note(2 / 3, 3), note(4 / 3, 4), stop(2)];
  source.splits = [split(5 / 6, 3)];
  target.events = [note(0), stop(0.5)];
  target.splits = [split(0.5)];
  assert.equal(scoreGrid(project, target).rowsPerBar, 4);
  const plan = planPaste(project, target, 4, copyPhrase(source, 0, 4));
  apply(project, target, plan);
  assert.equal(scoreGrid(project, target).rowsPerBar, 12);
  assert.deepEqual(target.events.slice(2), [note(4), note(14 / 3, 3), note(16 / 3, 4), stop(6)]);
  assert.deepEqual(target.splits, [split(0.5), split(29 / 6, 3)]);
  assert.deepEqual(importABC(exportABC(project)).project, {
    ...project, meter: { numerator: 4, denominator: 4 }, bars: project.bars / 2,
  });
});

test('the finest split can be pasted at the old end without exceeding the new bar', () => {
  const project = emptyProject();
  project.meter = { numerator: 3, denominator: 16 };
  const [part] = project.tracks;
  part.events = [note(0)];
  part.splits = [split(1 / 48, 24)];
  const plan = planPaste(project, part, totalSteps(project), copyPhrase(part, 0, 1 / 48));
  assert.equal(plan.bars, 5);
  assert.deepEqual(plan.events, [note(0), note(6), stop(289 / 48)]);
  assert.deepEqual(plan.splits, [split(1 / 48, 24), split(289 / 48, 24)]);
  apply(project, part, plan);
});

test('invalid boundaries and pastes beyond the bar limit fail without truncation', () => {
  const project = emptyProject();
  const [part] = project.tracks;
  project.bars = MAX_BARS;
  for (const [from, to] of [[0, 0], [3, 2], [0, 0.1], [-1, 1], [0, Infinity]]) {
    assert.throws(() => copyPhrase(part, from, to), RangeError);
  }
  const phrase = copyPhrase(part, 0, 1);
  assert.throws(() => planPaste(project, part, totalSteps(project), phrase), /bar limit/);
  assert.throws(() => planPaste(project, part, -0.5, phrase), RangeError);
  assert.deepEqual(part.events, []);
});
