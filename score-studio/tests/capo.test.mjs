import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { toWritten, toSounding, scoreCapos, recommendCapo } from '../dist/capo.js';
import { createProject, emptyProject } from '../dist/project.js';
import { importABC } from '../dist/abc.js';

function composition(pitches, capo = 0) {
  const project = emptyProject();
  project.capo = capo;
  project.tracks = project.tracks.slice(0, 1);
  project.tracks[0].events = pitches.map((pitch, step) => ({ step, type: 'note', pitch, octave: 0 }));
  return project;
}

test('every capo maps all twelve classes with exact octave carry and reversible note fields', () => {
  for (let capo = 0; capo < 12; capo++) {
    for (let octave = -4; octave <= 4; octave++) {
      for (let pitch = 0; pitch < 12; pitch++) {
        const note = { type: 'note', step: 2 / 3, pitch, octave, duration: 1.5 };
        const before = { ...note };
        const written = toWritten(note, capo);
        assert.ok(written.pitch >= 0 && written.pitch < 12);
        assert.equal(written.pitch + written.octave * 12, pitch + octave * 12 - capo);
        assert.deepEqual(toSounding(written, capo), note);
        assert.deepEqual(toWritten(toSounding(note, capo), capo), note);
        assert.deepEqual(note, before, 'input notes are never changed');
      }
    }
  }
});

test('octave crossings preserve exact pitch and stops retain their shape', () => {
  assert.deepEqual(toWritten({ pitch: 0, octave: 0 }, 1), { pitch: 11, octave: -1 });
  assert.deepEqual(toWritten({ pitch: 11, octave: -1 }, 11), { pitch: 0, octave: -1 });
  assert.deepEqual(toSounding({ pitch: 11, octave: 4 }, 11), { pitch: 10, octave: 5 });
  const stop = { step: 5 / 3, type: 'stop' };
  assert.deepEqual(toWritten(stop, 11), stop);
  assert.deepEqual(toSounding(stop, 11), stop);
  assert.notEqual(toWritten(stop, 11), stop);
});

test('一, 二, 三, 四 and 五 earn two points and 六 earns one under each candidate capo', () => {
  const preferred = [0, 2, 4, 7, 9];
  for (let pitch = 0; pitch < 12; pitch++) {
    const scores = scoreCapos(composition([pitch]));
    assert.equal(scores.length, 12);
    for (let capo = 0; capo < 12; capo++) {
      const expected = preferred.some(value => (value + capo) % 12 === pitch) ? 1 : 0;
      const secondary = (11 + capo) % 12 === pitch ? 1 : 0;
      assert.deepEqual(scores[capo], { capo, score: expected * 2 + secondary, preferredNotes: expected, secondaryNotes: secondary, noteCount: 1 });
    }
    assert.equal(scores.reduce((sum, row) => sum + row.score, 0), 11);
  }
});

test('attacks count once regardless of duration, octave, silence, mute or solo settings', () => {
  const project = composition([0, 0, 0, 1]);
  project.tracks[0].muted = true;
  project.tracks[0].events[0].octave = -4;
  project.tracks[0].events[1].octave = 4;
  project.tracks[0].events[1].duration = 100;
  project.tracks[0].events.push({ step: 31, type: 'stop' });
  project.tracks.push({ ...project.tracks[0], id: 'second', muted: false, solo: true, events: [{ step: 0, type: 'note', pitch: 2, octave: 0 }] });
  const row = scoreCapos(project)[0];
  assert.deepEqual(row, { capo: 0, score: 8, preferredNotes: 4, secondaryNotes: 0, noteCount: 5 });
});

test('percussion never influences recommendations', () => {
  const project = composition([0, 2, 4, 7, 9]);
  const before = scoreCapos(project);
  project.tracks.push({ ...project.tracks[0], id: 'drums', percussion: true,
    events: Array.from({ length: 30 }, (_, step) => ({ step, type: 'note', pitch: 1, octave: 0 })) });
  assert.deepEqual(scoreCapos(project), before);
  assert.equal(recommendCapo(project), 0);
});

test('ties retain the current capo, otherwise choose the lowest winning candidate', () => {
  assert.equal(recommendCapo(composition([0], 5)), 5);
  assert.equal(recommendCapo(composition([0], 1)), 0);
  const chromatic = composition(Array.from({ length: 12 }, (_, pitch) => pitch), 11);
  assert.equal(recommendCapo(chromatic), 11);
  delete chromatic.capo;
  assert.equal(recommendCapo(chromatic), 0);
});

test('a 六 point can improve a tied preferred-note score and change the recommendation', () => {
  const project = composition([0, 2, 3]);
  const scores = scoreCapos(project);
  assert.equal(scores[0].preferredNotes, 2);
  assert.equal(scores[3].preferredNotes, 2);
  assert.equal(scores[0].score, 4);
  assert.equal(scores[3].score, 5);
  assert.equal(recommendCapo(project), 3);
});

test('empty or percussion-only scores retain their current capo', () => {
  const project = composition([], 7);
  assert.equal(recommendCapo(project), 7);
  project.tracks[0].percussion = true;
  project.tracks[0].events.push({ step: 0, type: 'note', pitch: 1, octave: 0 });
  assert.equal(recommendCapo(project), 7);
});

test('the demo remains readable with no capo and scoring never mutates a score', () => {
  const project = createProject();
  const original = structuredClone(project);
  assert.equal(recommendCapo(project), 0);
  assert.equal(scoreCapos(project)[0].preferredNotes, 18);
  assert.deepEqual(project, original);
});

test('jamata has all 158 pitched attacks in the preferred set under capo ten', async () => {
  const source = await readFile(new URL('../dist/examples/jamata.abc', import.meta.url), 'utf8');
  const { project } = importABC(source);
  assert.deepEqual(scoreCapos(project).map(row => row.score), [116, 211, 50, 291, 0, 214, 151, 94, 244, 0, 316, 51]);
  assert.equal(recommendCapo(project), 10);
  assert.deepEqual(scoreCapos(project)[10], { capo: 10, score: 316, preferredNotes: 158, secondaryNotes: 0, noteCount: 158 });
});

test('the MuseScore reference chooses capo eight with 434 of 438 pitched attacks preferred', async () => {
  const project = JSON.parse(await readFile(new URL('../dist/examples/pai2hia1ket0aim2mua2.json', import.meta.url), 'utf8'));
  assert.deepEqual(scoreCapos(project).map(row => row.score), [236, 754, 0, 734, 243, 386, 565, 8, 872, 71, 532, 417]);
  assert.equal(recommendCapo(project), 8);
  assert.deepEqual(scoreCapos(project)[8], { capo: 8, score: 872, preferredNotes: 434, secondaryNotes: 4, noteCount: 438 });
});
