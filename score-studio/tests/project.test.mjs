import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GLYPHS, TUNINGS, SECONDS_PER_CTU, STEPS_PER_BAR, MIN_TEMPO, MAX_TEMPO,
  createProject, emptyProject, validateProject, formatTime,
  bpmToTempo, tempoToBpm, stepSeconds, cyclesPerCtu, resolveTrackNotes,
} from '../dist/project.js';

const note = (step, pitch = 0, octave = 0) => ({ step, type: 'note', pitch, octave });
const stop = step => ({ step, type: 'stop' });
const closeTo = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} ≠ ${expected}`);

function legacyProject(notes = []) {
  const project = emptyProject();
  project.version = 1;
  project.tempo = 96;
  for (const track of project.tracks) {
    delete track.events;
    track.notes = [];
  }
  project.tracks[0].notes = notes;
  return project;
}

test('the chromatic logograms and both tuning references match the notation specification', () => {
  assert.deepEqual(GLYPHS, ['一', '犬', '二', '猫', '三', '混', '叮', '四', '男', '五', '米', '六']);
  assert.deepEqual(TUNINGS, {
    qing: { name: '清値声直', frequency: 300.27 },
    guqin: { name: '古琴声直', frequency: 301.89 },
  });
});

test('the ctu reference and strike tempo reproduce the historical example', () => {
  assert.equal(SECONDS_PER_CTU, 0.8093);
  assert.equal(STEPS_PER_BAR, 8);
  closeTo(bpmToTempo(185.35), 5.000125166666667);
  closeTo(tempoToBpm(5), 185.34536018781662);
  closeTo(1 / stepSeconds(5), 5 / SECONDS_PER_CTU);
  for (const bpm of [40, 96, 185.35, 220]) {
    closeTo(tempoToBpm(bpmToTempo(bpm)), bpm);
    closeTo(stepSeconds(bpmToTempo(bpm)), 30 / bpm);
  }
  closeTo(cyclesPerCtu(TUNINGS.qing.frequency), 243.008511);
  closeTo(cyclesPerCtu(TUNINGS.guqin.frequency), 244.319577);
});

test('the V2 demo round-trips through JSON and each new project is independent', () => {
  const first = createProject();
  const second = createProject();
  assert.equal(first.version, 2);
  closeTo(first.tempo, bpmToTempo(96));
  assert.deepEqual(validateProject(JSON.parse(JSON.stringify(first))), first);
  assert.equal(first.tracks.length, 2);
  assert.ok(first.tracks.every(track => !track.muted && track.events.length > 0));
  assert.ok(first.tracks.every(track => !Object.hasOwn(track, 'notes')));
  first.tracks[0].events[0].pitch = 11;
  first.tracks[1].volume = 0;
  assert.equal(second.tracks[0].events[0].pitch, 0);
  assert.equal(second.tracks[1].volume, 0.4);
  assert.deepEqual(resolveTrackNotes(second.tracks[0], 32).at(-1), { step: 27, pitch: 0, octave: 0, duration: 4 });
  assert.deepEqual(second.tracks[0].events.at(-1), stop(31));
});

test('an empty score retains playable track settings and no demo notes or stops', () => {
  const project = emptyProject();
  assert.deepEqual(project.tracks.map(track => track.events), [[], []]);
  assert.deepEqual(validateProject(project), project);
  assert.ok(createProject().tracks[0].events.length > 0);
});

test('import normalizes ordering, copies nested data, and discards unknown properties', () => {
  const source = JSON.parse(JSON.stringify(createProject()));
  source.tracks[0].events.reverse();
  source.title = '  Morning study  ';
  source.extra = { executable: 'unrecognized' };
  source.tracks[0].html = '<script>ignore</script>';
  source.tracks[0].notes = [{ unexpected: true }];
  source.tracks[0].events[0].extra = true;
  source.tracks[0].events[0].pitch = 5;
  Object.defineProperty(source, '__proto__', { value: { polluted: true }, enumerable: true });
  const imported = validateProject(source);
  assert.equal(imported.title, 'Morning study');
  assert.equal(imported.tracks[0].events[0].step, 0);
  assert.equal(source.tracks[0].events[0].step, 31);
  assert.equal(Object.hasOwn(imported, 'extra'), false);
  assert.equal(Object.hasOwn(imported, '__proto__'), false);
  assert.equal(Object.hasOwn(imported.tracks[0], 'html'), false);
  assert.equal(Object.hasOwn(imported.tracks[0], 'notes'), false);
  assert.deepEqual(imported.tracks[0].events.at(-1), stop(31));
  assert.deepEqual(validateProject(JSON.parse(JSON.stringify(imported))), imported);
  imported.tracks[0].events[0].pitch = 11;
  assert.equal(source.tracks[0].events.at(-1).pitch, 0);
});

test('malformed numeric values, field types and project bounds are rejected', () => {
  const cases = [
    ['tempo', MIN_TEMPO - 0.001], ['tempo', MAX_TEMPO + 0.001], ['tempo', NaN], ['tempo', Infinity], ['tempo', '5'],
    ['bars', 0], ['bars', 17], ['bars', 2.5],
    ['masterVolume', -0.1], ['masterVolume', 1.01], ['masterVolume', null],
    ['loop', 'true'], ['title', ''], ['title', 'x'.repeat(81)], ['title', 'title\nline'],
    ['version', 3], ['version', '2'], ['tuning', 'unknown'],
  ];
  for (const [field, value] of cases) {
    const project = createProject();
    project[field] = value;
    assert.throws(() => validateProject(project), Error, `invalid ${field}: ${String(value)}`);
  }
  for (const value of [null, [], 'score', 1, new Date()]) assert.throws(() => validateProject(value), /object/i);
});

test('invalid event types, pitches, octave shifts and steps cannot enter the score', () => {
  const cases = [
    ['pitch', -1], ['pitch', 12], ['pitch', 0.5], ['pitch', '0'], ['pitch', undefined],
    ['octave', -3], ['octave', 3], ['octave', 0.5], ['octave', null],
    ['step', -1], ['step', 32], ['step', 0.5], ['step', NaN],
    ['type', 'rest'], ['type', null],
  ];
  for (const [field, value] of cases) {
    const project = emptyProject();
    project.tracks[0].events.push({ ...note(0), [field]: value });
    assert.throws(() => validateProject(project), Error, `invalid ${field}: ${String(value)}`);
  }
  for (const value of [null, [], 'stop', new Date()]) {
    const project = emptyProject();
    project.tracks[0].events = [value];
    assert.throws(() => validateProject(project), /object/);
  }
  const project = emptyProject();
  project.tracks[0].events = [stop(32)];
  assert.throws(() => validateProject(project), /step/);
  project.tracks[0].events = Array.from({ length: 33 }, (_, index) => stop(index));
  assert.throws(() => validateProject(project), /at most 32 events/);
});

test('each step accepts one note or stop and adjacent events remain valid', () => {
  const project = emptyProject();
  project.tracks[0].events = [note(3, 4), note(0)];
  assert.deepEqual(validateProject(project).tracks[0].events.map(event => event.step), [0, 3]);
  project.tracks[0].events[0].step = 0;
  assert.throws(() => validateProject(project), /multiple events/);
  project.tracks[0].events = [note(0), stop(0)];
  assert.throws(() => validateProject(project), /multiple events/);
  project.tracks[0].events = [stop(0), stop(0)];
  assert.throws(() => validateProject(project), /multiple events/);
  project.tracks[0].events = [note(0), note(1), stop(2), stop(3)];
  assert.deepEqual(validateProject(project), project);
});

test('notes sustain across bar lines until the next note, stop, or score end', () => {
  const track = { events: [stop(0), note(3, 2, -1), note(17, 7, 1), stop(20), note(23)] };
  assert.deepEqual(resolveTrackNotes(track, 32), [
    { step: 3, pitch: 2, octave: -1, duration: 14 },
    { step: 17, pitch: 7, octave: 1, duration: 3 },
    { step: 23, pitch: 0, octave: 0, duration: 9 },
  ]);
  assert.deepEqual(resolveTrackNotes({ events: [] }, 32), []);
  assert.deepEqual(resolveTrackNotes({ events: [stop(0), stop(20)] }, 32), []);
});

test('erasing a stop extends the preceding tone, and stop insertion cuts it short', () => {
  const track = { events: [note(0), stop(4), note(12, 2), stop(16)] };
  assert.deepEqual(resolveTrackNotes(track, 24).map(note => note.duration), [4, 4]);
  track.events.splice(1, 1);
  assert.deepEqual(resolveTrackNotes(track, 24).map(note => note.duration), [12, 4]);
  track.events.push(stop(6));
  assert.deepEqual(resolveTrackNotes(track, 24).map(note => note.duration), [6, 4]);
  assert.equal(track.events.at(-1).step, 6, 'resolution must not reorder the source');
});

test('shortening the score clips resolved durations at the score end', () => {
  const track = { events: [note(0), stop(12), note(16)] };
  assert.deepEqual(resolveTrackNotes(track, 8), [{ step: 0, pitch: 0, octave: 0, duration: 8 }]);
});

test('track identities, track limits and required settings are validated', () => {
  const duplicated = createProject();
  duplicated.tracks[1].id = duplicated.tracks[0].id;
  assert.throws(() => validateProject(duplicated), /unique/);
  const cases = [
    ['id', '<bad>'], ['id', 'x'.repeat(41)], ['name', 'x'.repeat(33)],
    ['voice', 'unknown'], ['volume', -1], ['muted', 0], ['solo', 'false'], ['events', null],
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

test('the maximum score length, tempo range and boundary pitches can be imported', () => {
  const project = emptyProject();
  project.bars = 16;
  project.masterVolume = 1;
  project.tuning = 'guqin';
  project.tracks[0].events = [note(0, 0, -2), note(127, 11, 2)];
  for (const tempo of [MIN_TEMPO, MAX_TEMPO]) {
    project.tempo = tempo;
    assert.deepEqual(validateProject(project), project);
  }
});

test('V1 migration preserves onsets, gaps, durations, final silence and seconds per step', () => {
  const notes = [
    { step: 2, pitch: 0, octave: -1, duration: 2 },
    { step: 7, pitch: 5, octave: 0, duration: 3 },
    { step: 10, pitch: 7, octave: 1, duration: 8 },
    { step: 24, pitch: 11, octave: 0, duration: 1 },
  ];
  const source = legacyProject([...notes].reverse());
  source.tempo = 185.35;
  const migrated = validateProject(source);
  assert.equal(migrated.version, 2);
  closeTo(stepSeconds(migrated.tempo), 30 / source.tempo);
  assert.deepEqual(migrated.tracks[0].events, [
    note(2, 0, -1), stop(4), note(7, 5), note(10, 7, 1), stop(18), note(24, 11), stop(25),
  ]);
  assert.deepEqual(resolveTrackNotes(migrated.tracks[0], 32), notes);
  assert.deepEqual(migrated.tracks[1].events, []);
  assert.deepEqual(source.tracks[0].notes, [...notes].reverse());
  assert.deepEqual(validateProject(migrated), migrated);
  assert.equal(Object.hasOwn(migrated.tracks[0], 'notes'), false);
});

test('V1 migration does not add stops at adjacent onsets or outside the score', () => {
  const source = legacyProject([
    { step: 0, pitch: 0, octave: 0, duration: 8 },
    { step: 8, pitch: 2, octave: 0, duration: 8 },
    { step: 24, pitch: 4, octave: 0, duration: 8 },
  ]);
  assert.deepEqual(validateProject(source).tracks[0].events, [note(0), note(8, 2), stop(16), note(24, 4)]);
  assert.deepEqual(validateProject(legacyProject()).tracks.map(track => track.events), [[], []]);
});

test('V1 data is strictly validated before migration', () => {
  for (const tempo of [39, 221, NaN, '96']) {
    const source = legacyProject();
    source.tempo = tempo;
    assert.throws(() => validateProject(source), /Tempo/);
  }
  for (const duration of [0, 9, 1.5, '1']) {
    const source = legacyProject([{ step: 0, pitch: 0, octave: 0, duration }]);
    assert.throws(() => validateProject(source), /duration/);
  }
  const overflow = legacyProject([{ step: 31, pitch: 0, octave: 0, duration: 2 }]);
  assert.throws(() => validateProject(overflow), /duration.*between 1 and 1/);
  const overlap = legacyProject([
    { step: 3, pitch: 4, octave: 0, duration: 1 },
    { step: 0, pitch: 0, octave: 0, duration: 4 },
  ]);
  assert.throws(() => validateProject(overlap), /overlapping/);
  overlap.tracks[0].notes[0].step = 0;
  assert.throws(() => validateProject(overlap), /overlapping/);
  const missing = legacyProject();
  delete missing.tracks[0].notes;
  assert.throws(() => validateProject(missing), /notes must be an array/);
});

test('transport time counts decimal ctu and handles invalid positions', () => {
  assert.equal(formatTime(0), '0.00');
  assert.equal(formatTime(SECONDS_PER_CTU), '1.00');
  assert.equal(formatTime(SECONDS_PER_CTU * 2.5), '2.50');
  assert.equal(formatTime(SECONDS_PER_CTU * 123.456), '123.46');
  for (const value of [-1, NaN, Infinity, undefined, '0.8093', null]) assert.equal(formatTime(value), '0.00');
});
