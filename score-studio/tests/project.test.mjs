import test from 'node:test';
import assert from 'node:assert/strict';
import { GLYPHS, TUNINGS, createProject, emptyProject, validateProject, formatTime } from '../dist/project.js';

test('the chromatic logograms and both tuning references match the notation specification', () => {
  assert.deepEqual(GLYPHS, ['一', '犬', '二', '猫', '三', '混', '叮', '四', '男', '五', '米', '六']);
  assert.deepEqual(TUNINGS, {
    qing: { name: '清値声直', frequency: 300.27 },
    guqin: { name: '古琴声直', frequency: 301.89 },
  });
});

test('the demo round-trips through JSON validation and each new project is independent', () => {
  const first = createProject();
  const second = createProject();
  assert.deepEqual(validateProject(JSON.parse(JSON.stringify(first))), first);
  assert.equal(first.tracks.length, 2);
  assert.ok(first.tracks.every(track => !track.muted && track.notes.length > 0));
  first.tracks[0].notes[0].pitch = 11;
  first.tracks[1].volume = 0;
  assert.equal(second.tracks[0].notes[0].pitch, 0);
  assert.equal(second.tracks[1].volume, 0.4);
});

test('an empty score retains playable track settings and no demo notes', () => {
  const project = emptyProject();
  assert.deepEqual(project.tracks.map(track => track.notes), [[], []]);
  assert.deepEqual(validateProject(project), project);
  assert.ok(createProject().tracks[0].notes.length > 0);
});

test('import normalizes ordering, copies nested data, and discards unknown properties', () => {
  const source = JSON.parse(JSON.stringify(createProject()));
  source.tracks[0].notes.reverse();
  source.title = '  Morning study  ';
  source.extra = { executable: 'unrecognized' };
  source.tracks[0].html = '<script>ignore</script>';
  source.tracks[0].notes[0].extra = true;
  Object.defineProperty(source, '__proto__', { value: { polluted: true }, enumerable: true });
  const imported = validateProject(source);
  assert.equal(imported.title, 'Morning study');
  assert.equal(imported.tracks[0].notes[0].step, 0);
  assert.equal(source.tracks[0].notes[0].step, 27);
  assert.equal(Object.hasOwn(imported, 'extra'), false);
  assert.equal(Object.hasOwn(imported, '__proto__'), false);
  assert.equal(Object.hasOwn(imported.tracks[0], 'html'), false);
  assert.equal(Object.hasOwn(imported.tracks[0].notes.at(-1), 'extra'), false);
  assert.deepEqual(validateProject(JSON.parse(JSON.stringify(imported))), imported);
  imported.tracks[0].notes[0].pitch = 11;
  assert.equal(source.tracks[0].notes.at(-1).pitch, 0);
});

test('malformed numeric values, field types and project bounds are rejected', () => {
  const cases = [
    ['tempo', 39], ['tempo', 221], ['tempo', NaN], ['tempo', Infinity], ['tempo', '96'],
    ['bars', 0], ['bars', 17], ['bars', 2.5],
    ['masterVolume', -0.1], ['masterVolume', 1.01], ['masterVolume', null],
    ['loop', 'true'], ['title', ''], ['title', 'x'.repeat(81)], ['title', 'title\nline'],
    ['version', 2], ['tuning', 'unknown'],
  ];
  for (const [field, value] of cases) {
    const project = createProject();
    project[field] = value;
    assert.throws(() => validateProject(project), Error, `invalid ${field}: ${String(value)}`);
  }
  for (const value of [null, [], 'score', 1]) assert.throws(() => validateProject(value), /object/i);
});

test('invalid pitches, octave shifts, steps and durations cannot enter the score', () => {
  const cases = [
    ['pitch', -1], ['pitch', 12], ['pitch', 0.5], ['pitch', '0'],
    ['octave', -3], ['octave', 3], ['octave', 0.5],
    ['step', -1], ['step', 32], ['step', 0.5],
    ['duration', 0], ['duration', 9], ['duration', 1.5],
  ];
  for (const [field, value] of cases) {
    const project = emptyProject();
    project.tracks[0].notes.push({ step: 0, pitch: 0, octave: 0, duration: 1, [field]: value });
    assert.throws(() => validateProject(project), Error, `invalid ${field}: ${String(value)}`);
  }
  const project = emptyProject();
  project.tracks[0].notes = [{ step: 31, pitch: 0, octave: 0, duration: 2 }];
  assert.throws(() => validateProject(project), /duration.*between 1 and 1/);
});

test('overlapping notes are rejected after sorting while adjacent notes are accepted', () => {
  const project = emptyProject();
  project.tracks[0].notes = [
    { step: 3, pitch: 4, octave: 0, duration: 1 },
    { step: 0, pitch: 0, octave: 0, duration: 4 },
  ];
  assert.throws(() => validateProject(project), /overlapping/);
  project.tracks[0].notes[0].step = 4;
  assert.deepEqual(validateProject(project).tracks[0].notes.map(note => note.step), [0, 4]);
  project.tracks[0].notes[0].step = 0;
  assert.throws(() => validateProject(project), /overlapping/);
});

test('track identities, track limits and required settings are validated', () => {
  const duplicated = createProject();
  duplicated.tracks[1].id = duplicated.tracks[0].id;
  assert.throws(() => validateProject(duplicated), /unique/);
  const cases = [
    ['id', '<bad>'], ['id', 'x'.repeat(41)], ['name', 'x'.repeat(33)],
    ['voice', 'unknown'], ['volume', -1], ['muted', 0], ['solo', 'false'], ['notes', null],
  ];
  for (const [field, value] of cases) {
    const project = createProject();
    project.tracks[0][field] = value;
    assert.throws(() => validateProject(project), Error, `invalid track ${field}`);
  }
  const project = createProject();
  project.tracks = [];
  assert.throws(() => validateProject(project), /between 1 and 4 tracks/);
  project.tracks = Array.from({ length: 5 }, (_, index) => ({ ...createProject().tracks[0], id: `track-${index}` }));
  assert.throws(() => validateProject(project), /between 1 and 4 tracks/);
});

test('the maximum length score and boundary pitches can be imported', () => {
  const project = emptyProject();
  project.bars = 16;
  project.tempo = 220;
  project.masterVolume = 1;
  project.tuning = 'guqin';
  project.tracks[0].notes = [
    { step: 0, pitch: 0, octave: -2, duration: 8 },
    { step: 127, pitch: 11, octave: 2, duration: 1 },
  ];
  assert.deepEqual(validateProject(project), project);
});

test('transport time floors seconds, rolls over minutes, and handles invalid positions', () => {
  assert.equal(formatTime(0), '00:00');
  assert.equal(formatTime(7.9), '00:07');
  assert.equal(formatTime(84), '01:24');
  assert.equal(formatTime(6000), '100:00');
  for (const value of [-1, NaN, Infinity, undefined]) assert.equal(formatTime(value), '00:00');
});
