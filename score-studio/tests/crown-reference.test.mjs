import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { exportABC, importABC } from '../dist/abc.js';
import { validateProject, resolveTrackNotes, totalSteps } from '../dist/project.js';
import { barOverview, scoreGrid } from '../dist/score-grid.js';

const fixture = JSON.parse(await readFile(new URL('../dist/examples/crown-light.json', import.meta.url), 'utf8'));
const project = validateProject(fixture);
const notes = project.tracks.map(track => resolveTrackNotes(track, totalSteps(project)));
const midi = note => 62 + note.pitch + 12 * note.octave;
const ticks = value => Math.round(value * 24);
const canonical = source => source.map(([start, end, pitch]) => [ticks(start), ticks(end), pitch])
  .sort((a, b) => a[0] - b[0] || a[2] - b[2] || a[1] - b[1]);
const resolved = indices => canonical(indices.flatMap(index => notes[index]
  .map(note => [note.step, note.step + note.duration, midi(note)])));

test('冠光 pairs 27 source bars and a silent half-bar into 14 bars of 4/4', () => {
  assert.deepEqual(project, fixture);
  assert.equal(project.title, '冠光');
  assert.equal(project.bars, 14);
  assert.deepEqual(project.meter, { numerator: 4, denominator: 4 });
  assert.equal(project.tempo, 2);
  assert.equal(totalSteps(project) / project.tempo, 56);
  assert.equal(project.tracks.length, 9);
  assert.deepEqual(project.tracks.map(track => track.name),
    ['声筒 · 1', '声筒 · 2', '琴 · 1', '琴 · 2', '鼓 · 1', '鼓 · 2', '鼓 · 3', '鼓 · 4', '鼓 · 5']);
  assert.deepEqual(project.tracks.map(track => track.voice),
    ['piccolo', 'piccolo', 'plucked', 'plucked', 'conga', 'conga', 'conga', 'conga', 'conga']);
  assert.deepEqual(project.tracks.map(track => track.midiProgram), [73, 73, 107, 107, 0, 0, 0, 0, 0]);
  assert.deepEqual(notes.map(track => track.length), [31, 1, 32, 3, 80, 72, 54, 46, 38]);
  assert.deepEqual(notes.slice(0, 4).map(track => [Math.min(...track.map(midi)), Math.max(...track.map(midi))]),
    [[60, 74], [72, 72], [72, 86], [79, 84]]);
  const finalBar = totalSteps(project) - 8;
  for (const track of notes) {
    assert.ok(track.every((note, index) => note.duration > 0 && note.step + note.duration <= (track[index + 1]?.step ?? finalBar)));
  }
});

test('冠光 keeps split drum rolls and only the 琴 triplet needs a finer grid', () => {
  assert.deepEqual(project.tracks.map(track => scoreGrid(project, track).rowsPerBar),
    [8, 8, 24, 8, 8, 8, 8, 8, 8]);
  assert.deepEqual(project.tracks.map(track => track.splits?.length ?? 0), [0, 0, 7, 0, 28, 24, 20, 16, 12]);
  for (const track of project.tracks) {
    const grid = scoreGrid(project, track);
    const splits = track.events.filter(event => event.step % 1 === 0.5)
      .map(({ step }) => ({ step, divisor: grid.divisor }));
    assert.deepEqual(track.splits ?? [], splits);
    for (const { step } of track.events) {
      assert.equal(grid.cellAt(step), step, `${track.name} at ${step}`);
    }
  }
});

test('the 冠光 overview preserves every attack and stop across all nine parts', () => {
  const rows = Array.from({ length: project.bars }, (_, bar) => barOverview(project, bar)).flat();
  assert.ok(rows.every(row => row.cells.length === 9));
  for (const [index, part] of project.tracks.entries()) {
    const attacks = rows.filter(row => row.cells[index].event && !row.cells[index].held);
    assert.deepEqual(attacks.map(row => row.step), part.events.map(event => event.step));
    assert.deepEqual(attacks.map(row => row.cells[index].event), part.events);
  }
});

test('the committed preset reproduces its MuseScore source without lost pitches, ties, or rests', () => {
  const source = JSON.parse(execFileSync('python3',
    [fileURLToPath(new URL('../scripts/convert-crown-score.py', import.meta.url)), '--check', '--audit'],
    { encoding: 'utf8' }));
  assert.deepEqual(source.map(part => part.writtenNotes), [38, 38, 31]);
  assert.deepEqual(source.map(part => part.ties), [6, 3, 5]);
  assert.deepEqual(source.map(part => part.tuplets), [0, 1, 0]);
  assert.deepEqual(source[0].articulations, [[50, 'articMarcatoAbove']]);
  assert.deepEqual(source[0].dynamics, [[68, 'f', 96]]);
  assert.deepEqual(source[1].dynamics, [[46, 'mp', 64], [48, 'p', 49], [56, 'mp', 64], [68, 'f', 96], [96, 'p', 49]]);
  assert.deepEqual(source[2].dynamics, [[48, 'p', 49], [64, 'f', 96]]);
  for (const [part, indices] of [[0, [0, 1]], [1, [2, 3]], [2, [4]]]) {
    assert.deepEqual(resolved(indices), canonical(source[part].notes));
    for (const [start, end] of source[part].writtenRests) {
      assert.ok(indices.flatMap(index => notes[index]).every(note =>
        note.step + note.duration <= start || note.step >= end), `${source[part].part} rest ${start}–${end}`);
    }
  }
});

test('tied double notes sustain across bar lines and the koto triplet keeps exact subdivisions', () => {
  assert.deepEqual(resolved([0, 1]).filter(([step]) => step === 88 * 24), [[2112, 2304, 67], [2112, 2304, 72]]);
  assert.deepEqual(resolved([2, 3]).filter(([step]) => step === 60 * 24), [[1440, 1584, 76], [1440, 1584, 79]]);
  assert.ok(notes.slice(0, 4).every(track => track.every(note => note.step !== 64 && note.step !== 92)),
    'tie continuations never retrigger their sustained notes');
  assert.deepEqual(notes[2].filter(note => note.step >= 54 && note.step < 56)
    .map(note => [ticks(note.step), ticks(note.duration), midi(note)]),
  [[1296, 16, 81], [1312, 16, 81], [1328, 16, 81]]);
  assert.equal(notes[2][0].step, 46, 'koto enters on the last beat of bar six');
  assert.equal(notes[2].at(-1).step + notes[2].at(-1).duration, 104, 'the final bar remains silent');
});

test('the drum rolls rearticulate every sixteenth and the crescendo adds players every half-bar', () => {
  const players = notes.slice(4);
  for (const [start, end] of [[48, 68], [92, 100]]) {
    const roll = players[0].filter(note => note.step >= start && note.step < end);
    assert.deepEqual(roll.map(note => [note.step, note.duration]),
      Array.from({ length: (end - start) * 2 }, (_, index) => [start + index / 2, 0.5]));
  }
  const playerCountAt = step => players.filter(track => track.some(note => note.step === step)).length;
  assert.deepEqual([0, 48, 52, 56, 60, 64, 68, 100].map(playerCountAt), [2, 1, 2, 3, 4, 5, 5, 5]);
  assert.ok(project.tracks.slice(4).every(track => track.percussion && track.volume === 0.24));
  for (const player of players) {
    assert.ok(player.every(note => midi(note) === 41));
    assert.ok(player.every(note => players[0].some(original =>
      original.step === note.step && original.duration === note.duration)), 'additional players only double authored strikes');
  }
  // Measured source amplitude ratios: piano/opening .492; forte/opening 2.441.
  assert.ok(Math.abs(playerCountAt(48) / playerCountAt(0) / 0.492 - 1) < 0.03);
  assert.ok(Math.abs(playerCountAt(64) / playerCountAt(0) / 2.441 - 1) < 0.03);
});

test('冠光 survives ABC exchange with split chords, triplets, rolls, and all player entrances', () => {
  const exported = exportABC(project);
  assert.match(exported, /^M:4\/4$/m);
  const imported = importABC(exported);
  assert.deepEqual(imported.project, project);
  assert.deepEqual(imported.warnings, []);

  // A plain ABC player may discard the studio comment. Each part's notes
  // still determine its own compact grid.
  const plain = importABC(exported.split('\n').slice(1).join('\n')).project;
  assert.deepEqual(plain.meter, project.meter);
  assert.equal(plain.bars, project.bars);
  assert.deepEqual(plain.tracks.map(track => track.splits), project.tracks.map(track => track.splits));
  assert.deepEqual(plain.tracks.map(track => track.events), project.tracks.map(track => track.events));
});
