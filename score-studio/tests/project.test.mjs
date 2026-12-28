import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GLYPHS, TUNINGS, SECONDS_PER_CTU, STEPS_PER_BAR, STEP_SUBDIVISIONS, MIN_TEMPO, MAX_TEMPO, TEMPO_OPTIONS,
  createProject, emptyProject, validateProject, formatTime,
  INSTRUMENTS, instrumentForTrack, instrumentSettings,
  bpmToTempo, tempoToBpm, stepSeconds, cyclesPerCtu, resolveTrackNotes, stepsPerBar, totalSteps,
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

test('saved scores retain all 17 tempos and round up at each geometric mean', () => {
  assert.deepEqual(TEMPO_OPTIONS, [
    2, 2.25, 2.5, 2.75, 3, 3.25, 3.5, 3.75, 4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8,
  ]);
  const source = emptyProject();
  const savedTempo = tempo => validateProject({ ...source, tempo }).tempo;
  for (const tempo of TEMPO_OPTIONS) assert.equal(savedTempo(tempo), tempo);
  assert.equal(savedTempo(2.124), 2.25, 'between the geometric and arithmetic means');
  for (const [i, lower] of TEMPO_OPTIONS.slice(0, -1).entries()) {
    const higher = TEMPO_OPTIONS[i + 1];
    const threshold = Math.sqrt(lower * higher);
    assert.equal(savedTempo(threshold - 1e-8), lower);
    assert.equal(savedTempo(threshold), higher);
    assert.equal(savedTempo(threshold + 1e-8), higher);
  }
});

test('saved scores double or halve out-of-range tempos until in range before snapping', () => {
  const source = emptyProject();
  for (const [tempo, expected] of [
    [0.1, 3.25], [0.25, 2], [1.6, 3.25], [1.99, 4], [8.01, 4], [9, 4.5], [26, 6.5], [32, 8], [76, 5],
  ]) {
    assert.equal(validateProject({ ...source, tempo }).tempo, expected);
  }
});

test('the V3 demo round-trips through JSON and each new project is independent', () => {
  const first = createProject();
  const second = createProject();
  assert.equal(first.version, 3);
  assert.equal(first.tempo, 2.5);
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

test('an empty score starts at 2.5 steps per ctu with no demo notes or stops', () => {
  const project = emptyProject();
  assert.equal(project.tempo, 2.5);
  assert.deepEqual(project.tracks.map(track => track.events), [[], []]);
  assert.deepEqual(validateProject(project), project);
  assert.ok(createProject().tracks[0].events.length > 0);
});

test('capo is saved without changing any sounding note events', () => {
  const source = createProject();
  const soundingTracks = structuredClone(source.tracks);
  assert.equal(source.capo, 0);
  for (let capo = 0; capo < 12; capo++) {
    source.capo = capo;
    const result = validateProject(JSON.parse(JSON.stringify(source)));
    assert.equal(result.capo, capo);
    assert.deepEqual(result.tracks, soundingTracks);
    assert.deepEqual(source.tracks, soundingTracks);
  }
});

test('older saved scores retain capo zero and malformed capo values are rejected', () => {
  const source = createProject();
  delete source.capo;
  assert.equal(validateProject(source).capo, 0);
  assert.equal(Object.hasOwn(source, 'capo'), false);
  source.version = 2;
  source.capo = 7;
  assert.equal(validateProject(source).capo, 0);
  const legacy = legacyProject();
  legacy.capo = 7;
  assert.equal(validateProject(legacy).capo, 0);
  source.version = 3;
  for (const capo of [-1, 12, 1.5, '2', null, NaN, Infinity]) {
    source.capo = capo;
    assert.throws(() => validateProject(source), /Capo/, `invalid capo: ${String(capo)}`);
  }
});

test('V2 migration retains every event, snaps the tempo and supplies the original meter', () => {
  const source = emptyProject();
  source.version = 2;
  source.tempo = 4.3;
  delete source.meter;
  source.tracks[0].events = [note(0), note(11, 7, 2), stop(31)];
  const migrated = validateProject(source);
  assert.equal(migrated.version, 3);
  assert.deepEqual(migrated.meter, { numerator: 4, denominator: 4 });
  assert.equal(migrated.tempo, 4.5);
  assert.deepEqual(migrated.tracks, source.tracks);
  assert.equal(Object.hasOwn(source, 'meter'), false);
});

test('a 54-bar arrangement and independent parts retain their end boundaries', () => {
  const source = emptyProject();
  source.bars = 54;
  source.tracks = Array.from({ length: 4 }, (_, index) => ({
    ...source.tracks[0], id: `part-${index}`, events: [note(index), note(424, index, index % 3 - 1)],
  }));
  const project = validateProject(source);
  assert.equal(totalSteps(project), 432);
  for (const track of project.tracks) assert.equal(resolveTrackNotes(track, totalSteps(project)).at(-1).duration, 8);
});

test('meter and fractional onsets preserve dotted rhythms, triplets and tick precision', () => {
  const source = emptyProject();
  source.bars = 2;
  source.meter = { numerator: 7, denominator: 8 };
  source.tracks[0].events = [note(0), note(1 / 3 + 1e-9), note(0.5), stop(13 + 23 / 24)];
  const project = validateProject(source);
  assert.equal(stepsPerBar(project), 7);
  assert.equal(totalSteps(project), 14);
  assert.equal(project.tracks[0].events[1].step, 1 / 3);
  assert.equal(resolveTrackNotes(project.tracks[0], 14)[0].duration, 1 / 3);
  assert.deepEqual(validateProject(JSON.parse(JSON.stringify(project))), project);
  source.tracks[0].events = [note(0.5), stop(0.5 + 1e-9)];
  assert.throws(() => validateProject(source), /multiple events/);
  for (const meter of [null, { numerator: 0, denominator: 4 }, { numerator: 17, denominator: 4 },
    { numerator: 3.5, denominator: 4 }, { numerator: 3, denominator: 3 }, { numerator: 3, denominator: '4' }]) {
    source.meter = meter;
    assert.throws(() => validateProject(source), /Meter/);
  }
});

test('JSON preserves local splits independently of notes, stops and empty cells', () => {
  const project = emptyProject();
  project.tracks[0].splits = [
    { step: 32 - 1 / 48, divisor: 24 },
    { step: 2.5, divisor: 1 },
    { step: 1 / 6 + 1e-9, divisor: 3, extra: 'ignored' },
    { step: 1.5, divisor: 1 },
  ];
  project.tracks[0].events = [note(0), note(1 / 6, 3), stop(1.5), note(32 - 1 / 48)];
  project.tracks[1].splits = [];
  const result = validateProject(JSON.parse(JSON.stringify(project)));
  assert.deepEqual(result.tracks[0].splits, [
    { step: 1 / 6, divisor: 3 }, { step: 1.5, divisor: 1 },
    { step: 2.5, divisor: 1 }, { step: 32 - 1 / 48, divisor: 24 },
  ]);
  assert.equal(Object.hasOwn(result.tracks[1], 'splits'), false);
  assert.deepEqual(result.tracks[0].events, project.tracks[0].events);
  const notes = resolveTrackNotes(result.tracks[0], 32);
  closeTo(notes[0].duration, 1 / 6);
  closeTo(notes[1].duration, 1.5 - 1 / 6);
  closeTo(notes[2].duration, 1 / 48);
  assert.deepEqual(validateProject(JSON.parse(JSON.stringify(result))), result);
});

test('split midpoints must be unique, aligned to their own cells and inside the score', () => {
  const project = emptyProject();
  for (const splits of [
    null, {}, [null], [{}], [{ step: 0.5, divisor: '1' }], [{ step: 0.5, divisor: 0 }],
    [{ step: 0.5, divisor: 1.5 }], [{ step: 0.1, divisor: 5 }], [{ step: 1 / 96, divisor: 48 }],
    [{ step: -0.5, divisor: 1 }], [{ step: 32.5, divisor: 1 }], [{ step: 32, divisor: 1 }],
    [{ step: 0.5, divisor: 2 }], [{ step: 0.51, divisor: 1 }], [{ step: '0.5', divisor: 1 }],
    [{ step: 0.5, divisor: 1 }, { step: 0.5 + 1e-9, divisor: 3 }],
  ]) {
    project.tracks[0].splits = splits;
    assert.throws(() => validateProject(project), /split/, JSON.stringify(splits));
  }
  project.version = 2;
  assert.equal(Object.hasOwn(validateProject(project).tracks[0], 'splits'), false);
});

test('MIDI instrument and percussion settings survive import and reject malformed values', () => {
  const source = emptyProject();
  Object.assign(source.tracks[0], { midiProgram: 127, percussion: true });
  assert.deepEqual(validateProject(source).tracks[0], source.tracks[0]);
  for (const midiProgram of [-1, 128, 1.5, '25', null]) {
    source.tracks[0].midiProgram = midiProgram;
    assert.throws(() => validateProject(source), /MIDI program/);
  }
  source.tracks[0].midiProgram = 25;
  source.tracks[0].percussion = 'true';
  assert.throws(() => validateProject(source), /percussion/);
});

test('sampled voices round trip without upgrading an existing generic voice override', () => {
  const source = emptyProject();
  source.tracks = ['cavaquinho', 'piccolo', 'tin-whistle', 'conga', 'soft', 'plucked', 'sine'].map((voice, index) => ({
    ...source.tracks[0], id: `voice-${index}`, voice, midiProgram: 25, percussion: voice === 'conga',
  }));
  const serialized = JSON.stringify(source);
  assert.deepEqual(validateProject(JSON.parse(serialized)), source);
  assert.equal(JSON.stringify(source), serialized);
});

test('each menu choice fully determines the sound, MIDI program and percussion mode', () => {
  const project = emptyProject();
  const track = project.tracks[0];
  const choices = [
    ['conga', '高鼓', 0, true], ['plucked', '機値琴', 25, false],
    ['drums', '機鼓', 0, true], ['soft', '軟平琴', 0, false],
    ['sine', '正清笛', 80, false], ['cavaquinho', '金糸琴', 25, false],
    ['piccolo', '小横笛', 72, false], ['tin-whistle', '金縦笛', 78, false],
  ];
  for (const [id, name, midiProgram, percussion] of choices) {
    Object.assign(track, instrumentSettings(id));
    const saved = validateProject(project).tracks[0];
    assert.equal(instrumentForTrack(saved), id);
    assert.equal(INSTRUMENTS[id].name, name);
    assert.equal(saved.voice, id === 'drums' ? 'soft' : id);
    assert.equal(saved.percussion, percussion);
    assert.equal(saved.midiProgram, midiProgram);
  }
});

test('existing synthesized drum parts share one menu entry without changing saved overrides', () => {
  for (const voice of ['plucked', 'soft', 'sine']) {
    const project = createProject();
    Object.assign(project.tracks[0], { voice, percussion: true, midiProgram: 74 });
    const saved = validateProject(project);
    assert.equal(instrumentForTrack(saved.tracks[0]), 'drums');
    assert.deepEqual(saved, project);
  }
});

test('an imported conga voice remains percussion for notation, playback and ABC export', () => {
  const source = emptyProject();
  source.tracks[0].voice = 'conga';
  assert.equal(validateProject(source).tracks[0].percussion, true);
  source.tracks[0].percussion = false;
  assert.equal(validateProject(source).tracks[0].percussion, true);
  source.tracks[0].percussion = 'false';
  assert.throws(() => validateProject(source), /percussion/);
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
    ['tempo', 0], ['tempo', -1], ['tempo', NaN], ['tempo', Infinity], ['tempo', '5'],
    ['bars', 0], ['bars', 257], ['bars', 2.5],
    ['masterVolume', -0.1], ['masterVolume', 1.01], ['masterVolume', null],
    ['loop', 'true'], ['title', ''], ['title', 'x'.repeat(81)], ['title', 'title\nline'],
    ['version', 4], ['version', '2'], ['tuning', 'unknown'],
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
    ['octave', -5], ['octave', 5], ['octave', 0.5], ['octave', null],
    ['step', -1], ['step', 32], ['step', 0.1], ['step', NaN],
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
  const limit = totalSteps(project) * STEP_SUBDIVISIONS;
  project.tracks[0].events = Array.from({ length: limit + 1 }, (_, index) => stop(index / STEP_SUBDIVISIONS));
  assert.throws(() => validateProject(project), new RegExp(`at most ${limit} events`));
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
  assert.throws(() => validateProject(project), /between 1 and 32 tracks/);
  project.tracks = Array.from({ length: 33 }, (_, index) => ({ ...createProject().tracks[0], id: `track-${index}` }));
  assert.throws(() => validateProject(project), /between 1 and 32 tracks/);
});

test('the maximum score length, tempo range and boundary pitches can be imported', () => {
  const project = emptyProject();
  project.bars = 256;
  project.masterVolume = 1;
  project.tuning = 'guqin';
  project.tracks[0].events = [note(0, 0, -4), note(2048 - 1 / 24, 11, 4)];
  for (const tempo of [MIN_TEMPO, MAX_TEMPO]) {
    project.tempo = tempo;
    assert.deepEqual(validateProject(project), project);
  }
});

test('V1 migration snaps the converted BPM while preserving onsets, gaps, durations and final silence', () => {
  const notes = [
    { step: 2, pitch: 0, octave: -1, duration: 2 },
    { step: 7, pitch: 5, octave: 0, duration: 3 },
    { step: 10, pitch: 7, octave: 1, duration: 8 },
    { step: 24, pitch: 11, octave: 0, duration: 1 },
  ];
  const source = legacyProject([...notes].reverse());
  source.tempo = 185.35;
  const migrated = validateProject(source);
  assert.equal(migrated.version, 3);
  assert.equal(migrated.tempo, 5);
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

test('the clock shows whole ctu and short hundredths only when present', () => {
  for (const [ctu, expected] of [
    [0, '無 ctu'], [1, '一 ctu'], [0.01, '無 ctu 一片'],
    [12, '十二 ctu'], [12.05, '十二 ctu 五片'], [12.12, '十二 ctu 十二片'],
    [12.50, '十二 ctu 五十片'], [12.57, '十二 ctu 五七片'],
    [123.456, '百二十三 ctu 四六片'], [65_536, '六万五五百三六 ctu'],
  ]) assert.equal(formatTime(SECONDS_PER_CTU * ctu), expected);
  for (const value of [-1, NaN, Infinity, undefined, '0.8093', null]) assert.equal(formatTime(value), '無 ctu');
});

test('clock rounding handles half a hundredth and carries through a whole ctu', () => {
  assert.equal(formatTime(0.005 * SECONDS_PER_CTU), '無 ctu 一片');
  assert.equal(formatTime(1.005 * SECONDS_PER_CTU), '一 ctu 一片');
  assert.equal(formatTime(99.9949 * SECONDS_PER_CTU), '九十九 ctu 九九片');
  assert.equal(formatTime(99.995 * SECONDS_PER_CTU), '百 ctu');
});
