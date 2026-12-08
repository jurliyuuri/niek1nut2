import test from 'node:test';
import assert from 'node:assert/strict';
import { PALETTE_LAYOUTS, paletteNotes, noteForKey, shortcutForNote, octaveShiftForKey } from '../dist/palette.js';

const glyphs = ['一', '犬', '二', '猫', '三', '混', '叮', '四', '男', '五', '米', '六'];
const label = ({ pitch, octave }) => (octave < 0 ? '下' : '上').repeat(Math.abs(octave)) + glyphs[pitch];
const absolute = ({ pitch, octave }) => pitch + octave * 12;
const expectedShortcuts = [
  ['Q', '上四'], ['A', '上五'], ['Z', '上六'],
  ['W', '上一'], ['S', '上二'], ['X', '上三'],
  ['E', '四'], ['D', '五'], ['C', '六'],
  ['R', '一'], ['F', '二'], ['V', '三'],
  ['T', '下四'], ['G', '下五'], ['B', '下六'],
  ['Y', '上犬'], ['H', '上猫'], ['N', '上混'],
  ['U', '叮'], ['J', '男'], ['M', '米'],
  ['I', '犬'], ['K', '猫'], [',', '混'],
  ['O', '下叮'], ['L', '下男'], ['.', '下米'],
];
const codeFor = key => key === ',' ? 'Comma' : key === '.' ? 'Period' : `Key${key}`;

test('the three palette choices keep their specified names and order', () => {
  assert.deepEqual(PALETTE_LAYOUTS, [
    { id: 'chromatic', name: '傾道' },
    { id: 'split', name: '左豊右貧' },
    { id: 'lattice', name: '声網' },
  ]);
});

test('the chromatic palette contains five complete ascending octaves in one continuous row', () => {
  const notes = paletteNotes('chromatic');
  assert.equal(notes.length, 60);
  assert.equal(label(notes[0]), '下下一');
  assert.equal(label(notes[59]), '上上六');
  assert.equal(new Set(notes.map(absolute)).size, 60);
  notes.forEach((note, index) => {
    assert.equal(absolute(note), index - 24);
    assert.equal(note.row, 0);
    assert.equal(note.column, index);
    assert.equal(note.group, 'all');
  });
  for (let octave = -2; octave <= 2; octave++) {
    assert.deepEqual(notes.filter(note => note.octave === octave).map(note => note.pitch), glyphs.map((_, pitch) => pitch));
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

test('the global octave shift moves all notes while preserving the geometry of every layout', () => {
  for (const { id } of PALETTE_LAYOUTS) {
    const base = paletteNotes(id);
    for (let octaveShift = -4; octaveShift <= 4; octaveShift++) {
      const shifted = paletteNotes(id, octaveShift);
      assert.equal(shifted.length, base.length);
      shifted.forEach((note, index) => {
        assert.deepEqual(note, { ...base[index], octave: base[index].octave + octaveShift });
        assert.equal(absolute(note) - absolute(base[index]), octaveShift * 12);
      });
    }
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

test('the nine physical QWERTY columns map to all 27 split palette notes exactly once', () => {
  const notes = expectedShortcuts.map(([key, expectedLabel]) => {
    const note = noteForKey({ code: codeFor(key), key: key.toLowerCase() });
    assert.equal(label(note), expectedLabel, key);
    assert.deepEqual(Object.keys(note).sort(), ['octave', 'pitch']);
    assert.equal(shortcutForNote(note), key);
    return note;
  });
  assert.equal(new Set(notes.map(absolute)).size, 27);
  assert.deepEqual(notes.map(absolute), paletteNotes('split').map(absolute));
});

test('octave controls transpose every QWERTY note together without changing key assignments', () => {
  for (let octaveShift = -4; octaveShift <= 4; octaveShift++) {
    const notes = expectedShortcuts.map(([key]) => {
      const base = noteForKey({ code: codeFor(key) });
      const shifted = noteForKey({ code: codeFor(key) }, octaveShift);
      assert.deepEqual(shifted, { pitch: base.pitch, octave: base.octave + octaveShift });
      assert.equal(shortcutForNote(shifted, octaveShift), key);
      assert.deepEqual(noteForKey({ key: key.toLowerCase() }, octaveShift), shifted);
      return shifted;
    });
    assert.deepEqual(notes.map(absolute), paletteNotes('split', octaveShift).map(absolute));
    assert.equal(noteForKey({ code: 'Space' }, octaveShift), undefined);
  }
  assert.equal(label(noteForKey({ code: 'KeyF' }, 1)), '上二');
  assert.equal(label(noteForKey({ code: 'KeyF' }, -1)), '下二');
  assert.equal(label(noteForKey({ code: 'KeyF' })), '二', 'shifting does not mutate the default mapping');
});

test('physical key codes keep shifted and non-QWERTY key values on the same written notes', () => {
  for (const [key, expectedLabel] of expectedShortcuts) {
    assert.equal(label(noteForKey({ code: codeFor(key), key, shiftKey: true })), expectedLabel);
    assert.equal(label(noteForKey({ code: codeFor(key), key: 'あ' })), expectedLabel);
  }
  assert.equal(label(noteForKey({ code: 'Comma', key: '<', shiftKey: true })), '混');
  assert.equal(label(noteForKey({ code: 'Period', key: '>', shiftKey: true })), '下米');
  assert.equal(noteForKey({ code: 'KeyP', key: 'q' }), undefined);
  assert.equal(noteForKey({ code: 'Semicolon', key: ',' }), undefined);
  assert.equal(noteForKey({ code: 'Unidentified', key: 'q' }), undefined);
});

test('key-only events retain letter and punctuation fallbacks without assigning other keys', () => {
  for (const [key, expectedLabel] of expectedShortcuts) {
    assert.equal(label(noteForKey({ key: key.toLowerCase() })), expectedLabel);
    assert.equal(label(noteForKey({ code: '', key })), expectedLabel);
  }
  for (const key of ['p', ';', '/', '1', ' ', 'Enter', '<', '>', 'あ', '']) {
    assert.equal(noteForKey({ key }), undefined, key);
  }
  assert.equal(noteForKey({}), undefined);
  assert.equal(noteForKey(), undefined);
});

test('octave controls use physical 1 and 5 keys on both the number row and numpad', () => {
  for (const code of ['Digit1', 'Numpad1']) {
    assert.equal(octaveShiftForKey({ code, key: '1' }), 1);
    assert.equal(octaveShiftForKey({ code, key: '!', shiftKey: true }), 1);
    assert.equal(octaveShiftForKey({ code, key: 'End' }), 1);
  }
  for (const code of ['Digit5', 'Numpad5']) {
    assert.equal(octaveShiftForKey({ code, key: '5' }), -1);
    assert.equal(octaveShiftForKey({ code, key: '%', shiftKey: true }), -1);
    assert.equal(octaveShiftForKey({ code, key: 'Clear' }), -1);
  }
  for (const code of ['KeyF', 'Digit2', 'Numpad2', 'Unidentified']) {
    assert.equal(octaveShiftForKey({ code, key: '1' }), 0);
    assert.equal(octaveShiftForKey({ code, key: '5' }), 0);
  }
});

test('octave controls fall back to key values only when a physical code is unavailable', () => {
  assert.equal(octaveShiftForKey({ key: '1' }), 1);
  assert.equal(octaveShiftForKey({ code: '', key: '5' }), -1);
  for (const key of ['!', '%', '2', 'q', ' ', 'Enter', '']) assert.equal(octaveShiftForKey({ key }), 0);
  assert.equal(octaveShiftForKey({}), 0);
  assert.equal(octaveShiftForKey(), 0);
});

test('shortcut hints follow exact pitches and octaves across all three layouts', () => {
  const expectedByLabel = new Map(expectedShortcuts.map(([key, note]) => [note, key]));
  for (const { id } of PALETTE_LAYOUTS) {
    for (let octaveShift = -4; octaveShift <= 4; octaveShift++) {
      for (const note of paletteNotes(id, octaveShift)) {
        const shortcut = shortcutForNote(note, octaveShift);
        const baseNote = { pitch: note.pitch, octave: note.octave - octaveShift };
        assert.equal(shortcut, expectedByLabel.get(label(baseNote)) ?? '', `${id}: ${label(note)} at shift ${octaveShift}`);
        if (shortcut) assert.equal(absolute(noteForKey({ code: codeFor(shortcut) }, octaveShift)), absolute(note));
      }
    }
  }
  const repeatedLatticeNotes = paletteNotes('lattice').filter(note => label(note) === '一');
  assert.ok(repeatedLatticeNotes.length > 1, 'the lattice repeats written pitches');
  assert.ok(repeatedLatticeNotes.every(note => shortcutForNote(note) === 'R'));
  assert.equal(shortcutForNote({ pitch: 0, octave: -1 }), '');
  assert.equal(shortcutForNote({ pitch: 0, octave: 0 }), 'R');
  assert.equal(shortcutForNote({ pitch: 0, octave: 1 }), 'W');
  assert.equal(shortcutForNote({ pitch: 0, octave: 2 }), '');
  assert.equal(shortcutForNote({ pitch: 12, octave: 0 }), '');
  assert.equal(shortcutForNote({ pitch: 0, octave: 0.5 }), '');
  assert.equal(shortcutForNote(), '');
});
