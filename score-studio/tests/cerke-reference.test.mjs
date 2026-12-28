import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { exportABC, importABC } from '../dist/abc.js';
import { recommendCapo } from '../dist/capo.js';
import { resolveTrackNotes, totalSteps, validateProject } from '../dist/project.js';
import { scoreGrid } from '../dist/score-grid.js';

async function preset(slug) {
  const data = await readFile(new URL(`../dist/examples/${slug}.json`, import.meta.url), 'utf8');
  return validateProject(JSON.parse(data));
}

const song = await preset('cerke-song');
const crown = await preset('cerke-song-crown');

function notes(project, tracks) {
  return tracks.flatMap(track => resolveTrackNotes(track, totalSteps(project)))
    .map(note => [note.step, note.step + note.duration, 62 + note.pitch + 12 * note.octave])
    .sort(([a], [b]) => a - b);
}

test('both 机戦之歌 presets reproduce the pitches, attacks and releases in their source archives', () => {
  const converter = fileURLToPath(new URL('../scripts/convert-cerke-scores.py', import.meta.url));
  const source = JSON.parse(execFileSync('python3', ['-B', converter, '--check', '--audit'], { encoding: 'utf8' }));
  for (const project of [song, crown]) {
    assert.equal(project.bars, 16);
    assert.deepEqual(project.meter, { numerator: 4, denominator: 4 });
    const [melody, accompaniment] = source[project.title];
    assert.equal(melody.writtenNotes, 46);
    assert.equal(melody.ties, 0);
    assert.equal(accompaniment.writtenNotes, project === song ? 47 : 46);
    assert.equal(accompaniment.ties, project === song ? 0 : 6);
    assert.deepEqual(notes(project, project.tracks.slice(0, 1)), melody.notes);
    assert.deepEqual(notes(project, project.tracks.slice(1)), accompaniment.notes);
  }
});

test('机戦之歌 ends after the last musical measure and keeps the original accompaniment rests', () => {
  assert.equal(song.tempo, 3.25);
  assert.deepEqual(song.tracks.map(track => track.voice), ['cavaquinho', 'plucked']);
  assert.deepEqual(song.tracks.map(track => track.name), ['琴', '衣糸之琴']);
  assert.deepEqual(song.tracks.map(track => track.midiProgram), [107, 106]);
  assert.deepEqual(song.tracks.map(track => track.events.at(-1)), [
    { step: 126, type: 'stop' }, { step: 94, type: 'stop' },
  ]);
  assert.deepEqual(song.tracks[0].events, crown.tracks[0].events);
});

test('机戦之歌加冠光 preserves the staggered three-note ending with one split and no retriggers', () => {
  assert.equal(crown.tempo, 3.25);
  assert.equal(crown.tracks[0].name, '金糸琴');
  assert.deepEqual(crown.tracks.map(track => track.midiProgram), [0, 107, 107, 107]);
  assert.deepEqual(crown.tracks.map(track => track.voice), ['cavaquinho', 'plucked', 'plucked', 'plucked']);
  const koto = crown.tracks.slice(1);
  assert.ok(koto.every(track => track.volume === crown.tracks[0].volume * (56 / 127)));
  assert.deepEqual(notes(crown, koto).slice(-3), [[120, 126, 48], [120.5, 126, 55], [121, 126, 60]]);
  assert.deepEqual(koto.flatMap(track => track.splits ?? []), [{ step: 120.5, divisor: 1 }]);
  assert.ok(crown.tracks.every(track => scoreGrid(crown, track).rowsPerBar === 8));
});

test('both presets support automatic capo and lossless studio ABC exchange', () => {
  for (const project of [song, crown]) {
    const capo = recommendCapo(project);
    assert.equal(capo, 1);
    const adjusted = { ...project, capo };
    assert.deepEqual(importABC(exportABC(adjusted)).project, adjusted);
  }
});
