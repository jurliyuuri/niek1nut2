import test from 'node:test';
import assert from 'node:assert/strict';
import { PALETTE_LAYOUTS, paletteNotes } from '../dist/palette.js';

const glyphs = ['一', '犬', '二', '猫', '三', '混', '叮', '四', '男', '五', '米', '六'];
const label = ({ pitch, octave }) => (octave < 0 ? '下' : '上').repeat(Math.abs(octave)) + glyphs[pitch];
const absolute = ({ pitch, octave }) => pitch + octave * 12;

test('the three palette choices keep their specified names and order', () => {
  assert.deepEqual(PALETTE_LAYOUTS, [
    { id: 'chromatic', name: '傾道' },
    { id: 'split', name: '左豊右貧' },
    { id: 'lattice', name: '声網' },
  ]);
});

test('the chromatic palette contains each pitch once and preserves the selected octave', () => {
  for (let octave = -4; octave <= 4; octave++) {
    assert.deepEqual(paletteNotes('chromatic', octave), glyphs.map((_, pitch) => ({
      pitch, octave, row: 0, column: pitch, group: 'all',
    })));
  }
  assert.deepEqual(paletteNotes(), paletteNotes('chromatic', 0));
});

test('the split palette places every specified note in its correct column and row', () => {
  const expected = {
    left: [['上四', '上五', '上六'], ['上一', '上二', '上三'], ['四', '五', '六'], ['一', '二', '三'], ['下四', '下五', '下六']],
    right: [['上犬', '上猫', '上混'], ['叮', '男', '米'], ['犬', '猫', '混'], ['下叮', '下男', '下米']],
  };
  const notes = paletteNotes('split');
  assert.equal(notes.length, 27);
  for (const [group, columns] of Object.entries(expected)) {
    columns.forEach((rows, column) => rows.forEach((glyph, row) => {
      const matches = notes.filter(note => note.group === group && note.column === column && note.row === row);
      assert.equal(matches.length, 1, `${group} column ${column}, row ${row}`);
      assert.equal(label(matches[0]), glyph);
    }));
  }
});

test('the lattice is an eight-by-eight grid with the specified corner notes', () => {
  const notes = paletteNotes('lattice');
  assert.equal(notes.length, 64);
  notes.forEach((note, index) => {
    assert.equal(note.row, Math.floor(index / 8));
    assert.equal(note.column, index % 8);
    assert.equal(note.group, 'all');
  });
  assert.equal(label(notes[7]), '下下混');
  assert.equal(label(notes[56]), '上上叮');
  assert.equal(label(notes[0]), '上三');
  assert.equal(label(notes[63]), '下四');
});

test('every lattice step down raises a whole tone and every step left raises a perfect fourth', () => {
  const notes = paletteNotes('lattice');
  for (let row = 0; row < 8; row++) {
    for (let column = 0; column < 8; column++) {
      const pitch = absolute(notes[row * 8 + column]);
      if (row < 7) assert.equal(absolute(notes[(row + 1) * 8 + column]) - pitch, 2);
      if (column > 0) assert.equal(absolute(notes[row * 8 + column - 1]) - pitch, 5);
    }
  }
});

test('fixed palettes preserve their registers regardless of the selected chromatic octave', () => {
  for (const layout of ['split', 'lattice']) {
    const expected = paletteNotes(layout);
    for (let octave = -4; octave <= 4; octave++) assert.deepEqual(paletteNotes(layout, octave), expected);
  }
});

test('negative written pitches normalize to nonnegative pitch classes with the correct lower octave', () => {
  for (const layout of ['split', 'lattice']) {
    const notes = paletteNotes(layout);
    for (const note of notes) {
      assert.ok(Number.isInteger(note.pitch) && note.pitch >= 0 && note.pitch < 12);
      assert.ok(Number.isInteger(note.octave));
    }
    assert.ok(notes.some(note => note.octave < 0));
  }
  const lattice = paletteNotes('lattice');
  assert.deepEqual(lattice[7], { pitch: 5, octave: -2, row: 0, column: 7, group: 'all' });
  assert.deepEqual(lattice[63], { pitch: 7, octave: -1, row: 7, column: 7, group: 'all' });
});
