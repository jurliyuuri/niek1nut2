import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyProject, resolveTrackNotes, totalSteps } from '../dist/project.js';
import { barLayout, barOverview, previewCellEdit, scoreGrid, toggleSplit } from '../dist/score-grid.js';

const note = step => ({ type: 'note', step, pitch: 2, octave: 0 });
const stop = step => ({ type: 'stop', step });

test('the bar view aligns exact instants, includes empty splits and leaves other bars alone', () => {
  const project = emptyProject();
  const [a, b] = project.tracks;
  a.events = [note(1 / 48), note(8 + 1 / 3), note(8.5), stop(16)];
  b.events = [note(8.5), stop(8.5 + 1 / 48)];
  b.splits = [{ step: 8.5, divisor: 1 }, { step: 10.5, divisor: 1 }];
  b.muted = true;
  const before = structuredClone(project);
  const rows = barOverview(project, 1);
  assert.deepEqual(rows.map(row => row.step),
    [8, 8 + 1 / 3, 8.5, 8.5 + 1 / 48, 9, 10, 10.5, 11, 12, 13, 14, 15]);
  assert.deepEqual(rows[2].cells.map(cell => cell.event), [note(8.5), note(8.5)]);
  assert.deepEqual(rows[3].cells[1], { event: stop(8.5 + 1 / 48), held: false });
  assert.equal(rows[4].cells[1].event, null);
  assert.deepEqual(project, before);
});

test('the bar view distinguishes carry-in, reattack, stop and silence', () => {
  const project = emptyProject();
  const [a, b] = project.tracks;
  a.events = [note(7), note(9), stop(10)];
  b.events = [note(6), stop(7), note(16)];
  const rows = barOverview(project, 1);
  assert.deepEqual(rows[0].cells[0], { event: note(7), held: true });
  assert.deepEqual(rows[1].cells[0], { event: note(9), held: false });
  assert.deepEqual(rows[2].cells[0], { event: stop(10), held: false });
  assert.equal(rows[3].cells[0].event, null);
  assert.ok(rows.every(row => row.cells[1].event === null));
  assert.deepEqual(rows.filter(row => Number.isInteger(row.beat)).map(row => row.step), [8, 10, 12, 14]);
});

test('the last bar includes every beat in meters with fractional eighth-note lengths', () => {
  const project = emptyProject();
  project.meter = { numerator: 3, denominator: 16 };
  project.tracks[0].events = [note(6 - 1 / 48)];
  const rows = barOverview(project, 3);
  assert.deepEqual(rows.map(row => row.step), [4.5, 5, 5.5, 6 - 1 / 48]);
  assert.deepEqual(rows.slice(0, 3).map(row => row.beat), [1, 2, 3]);
  assert.equal(rows.at(-1).cells[0].held, false);
});

test('each 4/4 bar of the 冠光 triplet part fits two columns on laptops and portrait phones', () => {
  for (const [width, height] of [[1024, 600], [1280, 720], [1536, 768], [1920, 1080], [390, 844]]) {
    const { columns, rows, cellHeight, padding } = barLayout(24, 4, width, height);
    assert.equal(columns, 2);
    assert.equal(rows, 12);
    assert.ok(cellHeight >= 28);
    assert.ok(rows * cellHeight + 2 * padding + 30 <= height * (width <= 600 ? 0.6 : 0.65));
  }
});

test('short displays and dense scores wrap down then left on beat boundaries', () => {
  const landscape = barLayout(12, 2, 844, 390);
  assert.equal(landscape.columns, 2);
  assert.equal(landscape.rows, 6);
  const dense = barLayout(32, 4, 1280, 720);
  assert.equal(dense.rows, 8);
  assert.equal(dense.columns, 4);
  const oddMeter = barLayout(21, 7, 1280, 720);
  assert.equal(oddMeter.rows, 12);
  assert.equal(oddMeter.columns, 2);
  const fine = barLayout(48, 2, 844, 390);
  assert.equal(fine.rows, 6, 'each dense beat flows across four equal columns');
  assert.equal(fine.columns, 8);
});

test('every row fits, even with tall octave prefixes or beats longer than one column', () => {
  for (const [count, beats] of [[1, 1], [3, 6], [12, 2], [24, 4], [96, 1], [1536, 16]]) {
    for (const height of [320, 600, 768, 900, 1080]) {
      for (const deep of [true, false]) {
        const { columns, rows, cellHeight, padding } = barLayout(count, beats, 1280, height, deep);
        assert.equal(Math.ceil(count / rows), columns);
        assert.ok(cellHeight >= (deep ? 84 : 28));
        assert.ok(rows * cellHeight + 2 * padding + 30 <= height * 0.65);
      }
    }
  }
});

test('split and join previews keep only the right onset, including 止 and held blanks', () => {
  const project = emptyProject();
  const [part] = project.tracks;
  part.events = [note(0), stop(2)];
  for (const [step, symbol] of [[0, note(0)], [1, null], [2, stop(2)]]) {
    const before = structuredClone(part);
    const grid = scoreGrid(project, part);
    const row = grid.rowAt(step);
    assert.deepEqual(previewCellEdit(part, row, step, 'split'),
      { wholeRow: true, events: [symbol, null] });
    assert.deepEqual(part, before);

    toggleSplit(part, row, grid.divisor);
    part.events.push(note(row.midpoint));
    const split = scoreGrid(project, part);
    const pending = structuredClone(part);
    for (const half of [step, row.midpoint]) {
      assert.deepEqual(previewCellEdit(part, split.rowAt(half), half, 'split'),
        { wholeRow: true, events: [symbol] });
    }
    assert.deepEqual(part, pending);
    toggleSplit(part, split.rowAt(step), grid.divisor);
    assert.deepEqual(part, before);
  }
});

test('erasing previews a blank only in the targeted cell or half, without writing', () => {
  const project = emptyProject();
  const [part] = project.tracks;
  part.splits = [{ step: 0.5, divisor: 1 }];
  part.events = [note(0), stop(0.5), note(1)];
  const before = structuredClone(part);
  const grid = scoreGrid(project, part);
  for (const step of [0, 0.5, 1]) {
    const row = grid.rowAt(step);
    assert.deepEqual(previewCellEdit(part, row, step, 'erase'), { wholeRow: false, events: [null] });
    assert.deepEqual(previewCellEdit(part, row, step, 'draw', stop(step)), { wholeRow: false, events: [stop(step)] });
    assert.equal(previewCellEdit(part, row, step, 'select'), null);
  }
  assert.deepEqual(part, before);
});

test('erasing an inferred midpoint previews the disappearing divider', () => {
  const project = emptyProject();
  const [part] = project.tracks;
  const step = 1 / 48;
  part.events = [note(0), stop(step)];
  const row = scoreGrid(project, part).rowAt(step);
  assert.deepEqual(previewCellEdit(part, row, step, 'erase'), { wholeRow: true, events: [note(0)] });
  part.events.pop();
  assert.equal(scoreGrid(project, part).rowAt(step).split, false);
});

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

test('a fine divider affects only its own part, including page size and manual grid choices', () => {
  const project = emptyProject();
  project.bars = 32;
  const [dense, plain] = project.tracks;
  dense.splits = [{ step: 1 / 48, divisor: 24 }];
  const fine = scoreGrid(project, dense);
  const coarse = scoreGrid(project, plain);
  assert.equal(fine.rowsPerBar, 192);
  assert.equal(fine.pageSize, 5);
  assert.equal(coarse.rowsPerBar, 8);
  assert.equal(coarse.pageSize, 16);
  assert.equal(scoreGrid(project, plain, 2).rowsPerBar, 16);
  assert.equal(scoreGrid(project, dense, 2).rowsPerBar, 192);
  const bar = 21;
  assert.equal(fine.pageFor(bar), 20);
  assert.equal(coarse.pageFor(bar), 16);
  assert.equal(fine.cellAt(bar * 8 + 0.25), bar * 8 + 0.25);
  assert.equal(coarse.cellAt(bar * 8 + 0.25), bar * 8);
});
