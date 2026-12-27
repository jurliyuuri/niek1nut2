import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyProject, resolveTrackNotes, totalSteps } from '../dist/project.js';
import { scoreGrid, toggleSplit } from '../dist/score-grid.js';

const note = step => ({ type: 'note', step, pitch: 2, octave: 0 });
const stop = step => ({ type: 'stop', step });

test('splitting one row leaves the held note and neighboring rows intact', () => {
  const project = emptyProject();
  const [part, other] = project.tracks;
  part.events = [note(0), stop(4)];
  const held = () => resolveTrackNotes(part, totalSteps(project));
  const before = held();
  const grid = scoreGrid(project, part);
  toggleSplit(part, grid.rowAt(1), grid.divisor);
  const split = scoreGrid(project, part);
  assert.deepEqual(held(), before);
  assert.equal(split.rowsPerBar, 8);
  assert.equal(split.cellAt(0.75), 0);
  assert.equal(split.cellAt(1.49), 1);
  assert.equal(split.cellAt(1.5), 1.5);
  assert.equal(split.cellAt(2.75), 2);

  part.events.splice(1, 0, stop(1.5));
  assert.equal(held()[0].duration, 1.5);
  const otherGrid = scoreGrid(project, other);
  assert.equal(otherGrid.rowsPerBar, 8);
  assert.equal(otherGrid.cellAt(1.5), 1);
  assert.equal(otherGrid.move(1, 'ArrowDown'), 2);

  const edited = scoreGrid(project, part);
  toggleSplit(part, edited.rowAt(1.5), edited.divisor);
  assert.deepEqual(held(), before);
  assert.deepEqual(part.events, [note(0), stop(4)]);
  assert.equal(scoreGrid(project, part).cellAt(1.5), 1);
});

test('vertical arrows visit both halves across bar lines and horizontal arrows follow time', () => {
  const project = emptyProject();
  const [part] = project.tracks;
  const base = scoreGrid(project, part);
  for (const step of [7, 8, 15, 31]) toggleSplit(part, base.rowAt(step), base.divisor);
  const { move } = scoreGrid(project, part);
  const sequence = [6, 7, 7.5, 8, 8.5, 9];
  for (const [index, step] of sequence.slice(1).entries()) {
    assert.equal(move(sequence[index], 'ArrowDown'), step);
    assert.equal(move(step, 'ArrowUp'), sequence[index]);
  }
  assert.equal(move(7.5, 'ArrowLeft'), 15.5);
  assert.equal(move(15.5, 'ArrowRight'), 7.5);
  assert.equal(move(15.5, 'ArrowLeft'), 23);
  assert.equal(move(0, 'ArrowUp'), 0);
  assert.equal(move(31.5, 'ArrowDown'), 31.5);
});

test('a finer view uses an existing boundary for the midpoint and restores the split on return', () => {
  const project = emptyProject();
  const [part] = project.tracks;
  const grid = scoreGrid(project, part);
  toggleSplit(part, grid.rowAt(0), grid.divisor);
  part.events = [note(0.5)];
  for (const choice of [2, 4]) {
    const finer = scoreGrid(project, part, choice);
    assert.equal(finer.rowAt(0).split, false);
    assert.equal(finer.rowAt(0.5).start, 0.5);
    assert.equal(finer.move(0, 'ArrowDown'), 1 / choice);
  }
  const automatic = scoreGrid(project, part);
  assert.equal(automatic.rowAt(0).split, true);
  assert.equal(automatic.move(0, 'ArrowDown'), 0.5);
});

test('a split in a triplet row keeps both halves reachable on the automatic grid', () => {
  const project = emptyProject();
  const [part] = project.tracks;
  const triplets = scoreGrid(project, part, 3);
  toggleSplit(part, triplets.rowAt(2 / 3), triplets.divisor);
  part.events = [note(2 / 3), stop(5 / 6)];
  const grid = scoreGrid(project, part);
  assert.equal(grid.divisor, 3);
  assert.equal(grid.move(2 / 3, 'ArrowDown'), 5 / 6);
  assert.equal(grid.move(5 / 6, 'ArrowDown'), 1);
  assert.equal(grid.move(1, 'ArrowUp'), 5 / 6);
  assert.equal(grid.move(5 / 6, 'ArrowUp'), 2 / 3);
});

test('odd-tick imported onsets without split metadata remain reachable on their own track', () => {
  const project = emptyProject();
  const [part, other] = project.tracks;
  part.events = [note(1 / 48), stop(2 / 48), note(5 / 48)];
  const grid = scoreGrid(project, part);
  assert.equal(grid.divisor, 24);
  assert.equal(grid.move(0, 'ArrowDown'), 1 / 48);
  assert.equal(grid.move(1 / 48, 'ArrowDown'), 2 / 48);
  assert.equal(grid.move(2 / 48, 'ArrowDown'), 4 / 48);
  assert.equal(grid.move(4 / 48, 'ArrowDown'), 5 / 48);
  assert.equal(grid.move(6 / 48, 'ArrowUp'), 5 / 48);
  assert.equal(scoreGrid(project, other).cellAt(1 / 48), 0);
  assert.equal(part.splits, undefined);
});

test('joining the last fine split restores all bars when the score fits on one page', () => {
  const project = emptyProject();
  project.bars = 12;
  const [part] = project.tracks;
  part.splits = [{ step: 80 + 1 / 48, divisor: 24 }];
  const dense = scoreGrid(project, part);
  const start = dense.pageFor(10);
  assert.equal(start, 10);
  toggleSplit(part, dense.rowAt(80), dense.divisor);
  const joined = scoreGrid(project, part);
  assert.equal(joined.pageFor(start, dense.pageSize, 80), 0);
  assert.equal(dense.pageFor(0, joined.pageSize, 80), start);
});
