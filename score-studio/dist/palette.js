export const PALETTE_LAYOUTS = Object.freeze([
  Object.freeze({ id: 'chromatic', name: '傾道' }),
  Object.freeze({ id: 'split', name: '左豊右貧' }),
  Object.freeze({ id: 'lattice', name: '声網' }),
]);

const splitColumns = {
  left: [[19, 21, 23], [12, 14, 16], [7, 9, 11], [0, 2, 4], [-5, -3, -1]],
  right: [[13, 15, 17], [6, 8, 10], [1, 3, 5], [-6, -4, -2]],
};

function position(semitones, row, column, group) {
  const octave = Math.floor(semitones / 12);
  return { pitch: semitones - octave * 12, octave, row, column, group };
}

/** Notes are written pitches; the caller applies the composition's capo. */
export function paletteNotes(layout = 'chromatic', octave = 0) {
  if (layout === 'split') {
    return Object.entries(splitColumns).flatMap(([group, columns]) =>
      columns.flatMap((notes, column) =>
        notes.map((semitones, row) => position(semitones, row, column, group))));
  }
  if (layout === 'lattice') {
    return Array.from({ length: 64 }, (_, index) => {
      const row = Math.floor(index / 8);
      const column = index % 8;
      return position(-19 + 2 * row + 5 * (7 - column), row, column, 'all');
    });
  }
  return Array.from({ length: 12 }, (_, pitch) => ({ pitch, octave, row: 0, column: pitch, group: 'all' }));
}
