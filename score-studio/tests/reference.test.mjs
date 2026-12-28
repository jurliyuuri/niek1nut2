import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { validateProject, resolveTrackNotes, totalSteps, tempoToBpm } from '../dist/project.js';

const fixture = JSON.parse(await readFile(new URL('../dist/examples/pai2hia1ket0aim2mua2.json', import.meta.url), 'utf8'));

test('the complete MuseScore reference fits the project model without lost notes or rests', () => {
  const project = validateProject(fixture);
  assert.deepEqual(project, { ...fixture, capo: 0, tempo: 4 });
  assert.equal(project.title, '我心常在汝');
  assert.equal(project.version, 3);
  assert.equal(project.bars, 54);
  assert.deepEqual(project.meter, { numerator: 4, denominator: 4 });
  assert.equal(totalSteps(project), 432);
  assert.equal(project.tuning, 'qing');
  assert.ok(Math.abs(tempoToBpm(fixture.tempo) - 148.2798) < 1e-9);
  assert.deepEqual(project.tracks.map(track => track.name), ['金糸琴', '小横笛', '金縦笛', '高鼓']);
  assert.deepEqual(project.tracks.map(track => track.voice), ['cavaquinho', 'piccolo', 'tin-whistle', 'conga']);
  assert.deepEqual(project.tracks.map(track => track.midiProgram), [25, 72, 78, 48]);
  assert.deepEqual(project.tracks.map(track => track.percussion), [false, false, false, true]);
  assert.deepEqual(project.tracks.map(track => track.events.filter(event => event.type === 'note').length), [278, 104, 56, 104]);
  assert.deepEqual(project.tracks.map(track => track.events.filter(event => event.type === 'stop').length), [11, 0, 25, 100]);
  assert.deepEqual(project.tracks.map(track => {
    const pitches = track.events.filter(event => event.type === 'note').map(event => 62 + event.pitch + 12 * event.octave);
    return [Math.min(...pitches), Math.max(...pitches)];
  }), [[53, 77], [72, 86], [72, 89], [62, 64]]);
  assert.deepEqual(project.tracks.map(track => {
    const last = resolveTrackNotes(track, totalSteps(project)).at(-1);
    return [last.step, last.step + last.duration];
  }), [[424, 430], [424, 432], [424, 432], [424, 432]]);
  assert.equal(project.tracks[1].volume, 33 / 127);
  assert.equal(project.tracks[2].volume, 33 / 127);
  assert.ok(project.tracks[0].volume > project.tracks[1].volume);
});

test('the reference dotted notes and delayed whistle entrance retain their timings', () => {
  const notes = fixture.tracks.map(track => resolveTrackNotes(track, totalSteps(fixture)));
  const dottedQuarter = notes[0].find(note => note.step === 28);
  assert.equal(dottedQuarter.duration, 3);
  assert.equal(notes[0].at(-1).duration, 6);
  assert.equal(notes[2][0].step, 128, 'whistle starts after sixteen silent bars');
  assert.equal(notes[1][0].duration, 4, 'piccolo half note lasts four eighth notes');
});
