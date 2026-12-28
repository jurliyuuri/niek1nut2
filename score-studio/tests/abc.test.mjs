import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { importABC, exportABC } from '../dist/abc.js';
import { createProject, validateProject, resolveTrackNotes, totalSteps, instrumentForTrack, instrumentSettings } from '../dist/project.js';
import { scoreGrid } from '../dist/score-grid.js';

function abc(body, fields = '') {
  return `X:1\nT:Test song\nM:4/4\nL:1/8\nQ:1/4=120\n${fields}K:C\n${body}\n`;
}
function notes(project) {
  return project.tracks.map(track => resolveTrackNotes(track, totalSteps(project)));
}
function midiNotes(project) {
  return notes(project).flatMap((track, voice) => track.map(note => ({ voice, step: note.step, duration: note.duration, midi: 62 + note.pitch + note.octave * 12 })));
}
function updateMetadata(text, change) {
  const [line, ...body] = text.split('\n');
  const metadata = JSON.parse(line.slice('% niek1nut2: '.length));
  change(metadata);
  return '% niek1nut2: ' + JSON.stringify(metadata) + '\n' + body.join('\n');
}

test('jamata imports three named voices, 158 notes, sixteen bars and the nearest tempo', async () => {
  const text = await readFile(new URL('../dist/examples/jamata.abc', import.meta.url), 'utf8');
  const { project, warnings } = importABC(text);
  assert.equal(project.title, 'jamata');
  assert.equal(project.tracks.length, 3);
  assert.equal(project.bars, 16);
  assert.equal(project.capo, 10);
  assert.equal(project.tempo, 6.5);
  assert.deepEqual(project.tracks.map(track => track.name), ['軸歌', '付歌', '三位歌']);
  assert.deepEqual(notes(project).map(track => track.length), [45, 96, 17]);
  assert.deepEqual(project.tracks.map(track => track.midiProgram), [25, 12, 74]);
  assert.deepEqual(project.tracks.map(track => track.voice), ['cavaquinho', 'soft', 'soft']);
  assert.deepEqual(midiNotes(project)[0], { voice: 0, step: 2, duration: 4, midi: 60 });
  assert.ok(warnings.some(warning => warning.includes('Accents')));
  assert.deepEqual(midiNotes(importABC(exportABC(project)).project), midiNotes(project));
});

test('unnamed voices follow source order and use Linzklar numerals, including after named parts', () => {
  const body = Array.from({ length: 11 }, (_, i) =>
    `V:${i + 1}${i === 1 ? ' name="琴"' : ''}\nz8 |`).join('\n');
  const { project } = importABC(abc(body));
  const names = ['軸歌', '琴', '三位歌', '四位歌', '五位歌', '六位歌', '七位歌', '八位歌', '九位歌', '十位歌', '十一位歌'];
  assert.deepEqual(project.tracks.map(track => track.name), names);
  const plain = exportABC(project).split('\n').slice(1).join('\n');
  assert.deepEqual(importABC(plain).project.tracks.map(track => track.name), names);
});

test('chord parts share the ABC voice name without changing the next voice number', () => {
  const { project } = importABC(abc('V:1\n[DE]8 |\nV:2\nz8 |'));
  assert.deepEqual(project.tracks.map(track => track.name), ['軸歌 · 1', '軸歌 · 2', '付歌']);
});

test('D4 maps to 一, with chromatic accidentals, octaves, key signatures and rests', () => {
  const source = abc('D ^D E =F F, d z2 |').replace('K:C', 'K:G');
  const { project } = importABC(source, { tuning: 'guqin' });
  assert.equal(project.tuning, 'guqin');
  assert.deepEqual(midiNotes(project).map(note => note.midi), [62, 63, 64, 65, 54, 74]);
  assert.deepEqual(project.tracks[0].events.at(-1), { step: 6, type: 'stop' });
});

test('ties make one long tone and repeated sections and alternate endings unfold', () => {
  const { project } = importABC(abc('|: D2-D2 |1 E4 :|2 F4 |'));
  assert.deepEqual(midiNotes(project).map(({ step, duration, midi }) => [step, duration, midi]), [[0, 4, 62], [4, 4, 64], [8, 4, 62], [12, 4, 65]]);
});

test('overlapping chord tones become parallel tracks without losing onset or length', () => {
  const { project } = importABC(abc('[CEG]4 D2 z2 |'));
  assert.equal(project.tracks.length, 3);
  assert.deepEqual(midiNotes(project), [
    { voice: 0, step: 0, duration: 4, midi: 60 },
    { voice: 0, step: 4, duration: 2, midi: 62 },
    { voice: 1, step: 0, duration: 4, midi: 64 },
    { voice: 2, step: 0, duration: 4, midi: 67 },
  ]);
});

test('a lone sixteenth splits just its own cell and keeps the other part on eighths', () => {
  const { project } = importABC(abc('V:1\nz/2 D/2 z7 |\nV:2\nD8 |'));
  const [melody, held] = project.tracks;
  assert.deepEqual(melody.splits, [{ step: 0.5, divisor: 1 }]);
  assert.equal(held.splits, undefined);
  for (const part of project.tracks) assert.equal(scoreGrid(project, part).rowsPerBar, 8);
  assert.equal(scoreGrid(project, melody).cellAt(0.5), 0.5);
  assert.equal(scoreGrid(project, held).cellAt(0.5), 0);
  assert.equal(scoreGrid(project, melody, 2).rowsPerBar, 16);
  assert.deepEqual(notes(project)[0].map(n => [n.step, n.duration]), [[0.5, 0.5]]);
  assert.deepEqual(importABC(exportABC(project)).project, project);
});

test('triplets in one voice leave another voice free to split eighths and a third voice silent', () => {
  const { project } = importABC(abc('V:1\n(3DDD z6 |\nV:2\nD/2 z/2 D7 |\nV:3\nz8 |'));
  assert.deepEqual(project.tracks.map(part => scoreGrid(project, part).rowsPerBar), [24, 8, 8]);
  assert.deepEqual(project.tracks.map(part => part.splits), [undefined, [{ step: 0.5, divisor: 1 }], undefined]);
  const [triplets, straight] = project.tracks;
  assert.equal(scoreGrid(project, triplets).cellAt(2 / 3), 2 / 3);
  assert.equal(scoreGrid(project, straight).cellAt(2 / 3), 0.5);
  assert.deepEqual(importABC(exportABC(project)).project, project);
});

test('a sixteenth ending in silence gets a local stop, including after an ABC edit', () => {
  const { project } = importABC(abc('D/2 z/2 D7 |'));
  const [part] = project.tracks;
  assert.deepEqual(part.events[1], { type: 'stop', step: 0.5 });
  assert.deepEqual(part.splits, [{ step: 0.5, divisor: 1 }]);
  // An intentional full-row layout survives an untouched studio export.
  delete part.splits;
  const exported = exportABC(project);
  assert.deepEqual(importABC(exported).project, project);
  const edited = importABC(exported.replace('T:Test song', 'T:Changed title')).project;
  assert.deepEqual(edited.tracks[0].splits, [{ step: 0.5, divisor: 1 }]);
  assert.deepEqual(midiNotes(edited), midiNotes(project));
});

test('bar lines remain whole rows when a 3/16 bar contains a thirty-second', () => {
  const { project } = importABC(abc('D/2 D/4 z/4 D/2 | D/2 D/2 D/2 |').replace('M:4/4', 'M:3/16'));
  const [part] = project.tracks;
  const grid = scoreGrid(project, part);
  assert.equal(grid.rowsPerBar, 3);
  assert.deepEqual(part.splits, [{ step: 0.75, divisor: 2 }]);
  assert.equal(grid.move(1, 'ArrowDown'), 1.5);
  assert.deepEqual(validateProject(project), project);
});

test('triplets and dotted or broken rhythms keep precise timing through ABC round trips', () => {
  const { project } = importABC(abc('(3DEF G>A B/2c/2 d2 |'));
  assert.equal(scoreGrid(project, project.tracks[0]).rowsPerBar, 24);
  assert.deepEqual(project.tracks[0].splits, [{ step: 3.5, divisor: 3 }, { step: 4.5, divisor: 3 }]);
  assert.deepEqual(midiNotes(project).slice(0, 5).map(({ step, duration }) => [Math.round(step * 24), Math.round(duration * 24)]), [[0, 16], [16, 16], [32, 16], [48, 36], [84, 12]]);
  assert.deepEqual(midiNotes(importABC(exportABC(project)).project), midiNotes(project));
});

test('2/4 bars pair after ABC ties, repeats and accidental resets are resolved', () => {
  const source = abc('|: ^F2 D2- | D2 F2 :|').replace('M:4/4', 'M:2/4');
  const { project, warnings } = importABC(source);
  assert.deepEqual(project.meter, { numerator: 4, denominator: 4 });
  assert.equal(project.bars, 2);
  assert.equal(project.tempo, 3.25);
  assert.deepEqual(midiNotes(project).map(({ step, duration, midi }) => [step, duration, midi]),
    [[0, 2, 66], [2, 4, 62], [6, 2, 65], [8, 2, 66], [10, 4, 62], [14, 2, 65]]);
  assert.ok(!warnings.some(warning => warning.includes('padded')));
});

test('padding an unpaired 2/4 bar stops sounding parts and preserves earlier stops and splits', () => {
  const source = abc('V:1\nD4- | D4 | [DF]4 |\nV:2\nz4 | G/2 z/2 G3 | z4 |').replace('M:4/4', 'M:2/4');
  const { project, warnings } = importABC(source);
  assert.equal(project.bars, 2);
  assert.equal(totalSteps(project), 16);
  assert.deepEqual(project.tracks.map(track => track.events.at(-1)),
    [12, 12, 8].map(step => ({ step, type: 'stop' })));
  assert.deepEqual(project.tracks[2].splits, [{ step: 4.5, divisor: 1 }]);
  assert.ok(warnings.some(warning => warning.includes('padded with silence')));
  const exported = exportABC(project);
  assert.match(exported, /^M:4\/4$/m);
  assert.deepEqual(importABC(exported).project, project);
});

test('a saved 2/4 ABC keeps the exact tempo, manual capo and empty splits when paired', () => {
  const original = createProject();
  original.meter = { numerator: 2, denominator: 4 };
  original.bars = 3;
  original.tempo = 2;
  original.capo = 7;
  original.tracks = [{
    ...original.tracks[0],
    events: [{ step: 1, type: 'note', pitch: 2, octave: 0 }],
    splits: [{ step: 9.5, divisor: 1 }],
  }];
  const { project } = importABC(exportABC(original));
  assert.deepEqual(project, {
    ...original, meter: { numerator: 4, denominator: 4 }, bars: 2,
    tracks: [{ ...original.tracks[0], events: [...original.tracks[0].events, { step: 12, type: 'stop' }] }],
  });
  assert.deepEqual(midiNotes(project), midiNotes(original));
});

test('only 2/4 is paired and the bar limit applies to the resulting grid', () => {
  const other = importABC(abc('D4 | E4 |').replace('M:4/4', 'M:4/8')).project;
  assert.deepEqual(other.meter, { numerator: 4, denominator: 8 });
  assert.equal(other.bars, 2);
  const source = abc('Z512 |').replace('M:4/4', 'M:2/4');
  assert.equal(importABC(source).project.bars, 256);
  assert.throws(() => importABC(source.replace('Z512', 'Z513')), /exceeds 256 bars/);
});

test('compound meter and decimal tempo are converted to quarter-note BPM before snapping', () => {
  const source = abc('D6 |').replace('M:4/4', 'M:6/8').replace('Q:1/4=120', 'Q:3/8=83.35');
  const { project } = importABC(source);
  assert.deepEqual(project.meter, { numerator: 6, denominator: 8 });
  assert.equal(project.bars, 1);
  // The geometric mean of 3.25 and 3.5 is about 83.348 dotted quarters per minute.
  assert.equal(project.tempo, 3.5);
  assert.equal(importABC(source.replace('83.35', '83.34')).project.tempo, 3.25);
  assert.equal(notes(project)[0][0].duration, 6);
});

test('ABC imports normalize both marked BPM and older saved tempos before export', () => {
  // After doubling, 39.36 BPM falls between the geometric and arithmetic cutoffs.
  assert.equal(importABC(abc('z8 |').replace('=120', '=39.36')).project.tempo, 2.25);
  const slow = importABC(abc('z8 |').replace('=120', '=60')).project;
  assert.equal(slow.tempo, 3.25);
  const saved = updateMetadata(exportABC(slow), metadata => { metadata.settings.tempo = 9.4; });
  const restored = importABC(saved).project;
  assert.equal(restored.tempo, 4.5);
  const exported = exportABC(restored);
  assert.match(exported, /^Q:1\/4=167$/m);
  assert.equal(importABC(exported).project.tempo, 4.5);
});

test('triplets followed by broken rhythm preserve the following ordinary notes and stop', () => {
  const original = importABC('X:1\nM:4/4\nL:1/8\nK:C\n(3DEF G>A z4|').project;
  assert.deepEqual(original.tracks[0].events.map(event => event.step), [0, 2 / 3, 4 / 3, 2, 3.5, 4]);
  assert.deepEqual(importABC(exportABC(original)).project.tracks[0].events, original.tracks[0].events);
});

test('long fractional passages do not accumulate abcjs rounding drift', () => {
  const project = createProject();
  project.bars = 128;
  project.tracks = project.tracks.slice(0, 1);
  project.tracks[0].events = Array.from({ length: 2400 }, (_, i) => ({ step: i / 24, type: 'note', pitch: i % 12, octave: 0 }));
  const imported = importABC(exportABC(project)).project;
  assert.deepEqual(imported.tracks[0].events, project.tracks[0].events);
});

test('authored stops and long notes round trip alongside exact tuning, tempo and voice settings', () => {
  const project = createProject();
  project.tuning = 'guqin';
  project.tempo = 5;
  project.tracks[0].events = [{ step: 0, type: 'note', pitch: 1, octave: -3 }, { step: 1 / 3, type: 'stop' }, { step: 1, type: 'note', pitch: 11, octave: 4 }, { step: 21, type: 'stop' }];
  project.tracks[1].events = [];
  project.tracks[0].muted = true;
  project.tracks[1].solo = true;
  const result = importABC(exportABC(project));
  assert.deepEqual(result.project, validateProject(project));
  assert.deepEqual(result.warnings, []);
});

test('ABC encodes split timing in the music and preserves empty dividers in app metadata', () => {
  const project = createProject();
  project.tracks[0].splits = [
    { step: 0.5, divisor: 1 }, { step: 1.5, divisor: 1 }, { step: 2.5, divisor: 1 },
  ];
  project.tracks[0].events = [
    { step: 0, type: 'note', pitch: 0, octave: 0 },
    { step: 0.5, type: 'note', pitch: 2, octave: 0 },
    { step: 1.5, type: 'stop' },
  ];
  project.tracks[1].splits = [{ step: 1 / 48, divisor: 24 }];
  project.tracks[1].events = [
    { step: 1 / 48, type: 'note', pitch: 4, octave: 0 },
    { step: 1 / 24, type: 'stop' },
  ];
  const exported = exportABC(project);
  assert.deepEqual(importABC(exported).project, project);
  const plain = importABC(exported.split('\n').slice(1).join('\n')).project;
  assert.deepEqual(midiNotes(plain), midiNotes(project));
  // Only the empty divider at 2.5 needs metadata. The second part's much
  // finer grid has no effect on the first part's sixteenth notes.
  assert.deepEqual(plain.tracks[0].splits, project.tracks[0].splits.slice(0, 2));
  assert.deepEqual(plain.tracks[1].splits, [{ step: 1 / 48, divisor: 24 }]);
  const invalid = updateMetadata(exported, metadata => { metadata.tracks[0].splits[0].step = 0; });
  const recovered = importABC(invalid);
  assert.deepEqual(recovered.project, plain);
  assert.ok(recovered.warnings.some(warning => warning.includes('invalid')));
});

test('manual capo choices round trip without changing the sounding ABC notes', async () => {
  const source = await readFile(new URL('../dist/examples/jamata.abc', import.meta.url), 'utf8');
  const project = importABC(source).project;
  const soundingTracks = structuredClone(project.tracks);
  const body = exportABC(project).split('\n').slice(1).join('\n');
  for (const capo of [0, 3, 10, 11]) {
    project.capo = capo;
    const exported = exportABC(project);
    assert.equal(exported.split('\n').slice(1).join('\n'), body);
    const restored = importABC(exported);
    assert.equal(restored.project.capo, capo);
    assert.deepEqual(restored.project.tracks, soundingTracks);
    assert.deepEqual(restored.warnings, []);
  }
  assert.deepEqual(project.tracks, soundingTracks);
});

test('old ABC app metadata retains zero capo while invalid settings are redetected', async () => {
  const source = await readFile(new URL('../dist/examples/jamata.abc', import.meta.url), 'utf8');
  const project = importABC(source).project;
  project.capo = 4;
  const exported = exportABC(project);
  const legacy = updateMetadata(exported, metadata => { delete metadata.settings.capo; });
  assert.equal(importABC(legacy).project.capo, 0);
  const invalid = updateMetadata(exported, metadata => { metadata.settings.capo = 12; });
  const result = importABC(invalid);
  assert.equal(result.project.capo, 10);
  assert.deepEqual(midiNotes(result.project), midiNotes(project));
  assert.ok(result.warnings.some(warning => warning.includes('invalid')));
});

test('stale ABC metadata does not override the detected capo or sounding notes', async () => {
  const source = await readFile(new URL('../dist/examples/jamata.abc', import.meta.url), 'utf8');
  const project = importABC(source).project;
  project.capo = 4;
  const changed = exportABC(project).replace('T:jamata', 'T:Changed title');
  const result = importABC(changed);
  assert.equal(result.project.capo, 10);
  assert.equal(result.project.title, 'Changed title');
  assert.deepEqual(midiNotes(result.project), midiNotes(project));
  assert.ok(result.warnings.some(warning => warning.includes('changed')));
});

test('a changed ABC body cannot be overridden by stale app metadata', () => {
  const original = importABC(abc('D8 |')).project;
  original.tempo = 5;
  original.tuning = 'guqin';
  const edited = exportABC(original).replace('=D8', '=E8').replace('Q:1/4=185', 'Q:1/4=100');
  const result = importABC(edited);
  assert.equal(result.project.tempo, 2.75);
  assert.equal(result.project.tuning, 'qing');
  assert.equal(notes(result.project)[0][0].pitch, 2);
  assert.ok(result.warnings.some(warning => warning.includes('changed')));
});

test('silence-only tracks and ending rests keep their durations', () => {
  const result = importABC(abc('V:1\nz8 |\nV:2\nD2 z6 |'));
  assert.equal(result.project.tracks.length, 2);
  assert.equal(notes(result.project)[0].length, 0);
  assert.equal(notes(result.project)[1][0].duration, 2);
  assert.deepEqual(midiNotes(importABC(exportABC(result.project)).project), midiNotes(result.project));
});

test('percussion and pitched voices retain separate MIDI semantics on export', () => {
  const project = createProject();
  project.tracks[0].percussion = true;
  project.tracks[0].midiProgram = 0;
  project.tracks[1].midiProgram = 74;
  const plain = exportABC(project).split('\n').filter(line => !line.startsWith('% niek1nut2: ')).join('\n');
  const result = importABC(plain).project;
  assert.equal(result.tracks[0].percussion, true);
  assert.equal(result.tracks[1].percussion, false);
  assert.equal(result.tracks[1].midiProgram, 74);
  assert.deepEqual(midiNotes(result), midiNotes(project));
});

test('plain ABC selects the three sampled melodic instruments and the conga kit', () => {
  const { project } = importABC(abc('V:1\n%%MIDI program 25\nD8 |\nV:2\n%%MIDI program 72\nd8 |\nV:3\n%%MIDI program 78\nd8 |\nV:4\n%%MIDI channel 10\nD2 ^D2 E4 |'));
  assert.deepEqual(project.tracks.map(track => track.voice), ['cavaquinho', 'piccolo', 'tin-whistle', 'conga']);
  assert.deepEqual(project.tracks.map(track => track.percussion), [false, false, false, true]);
  assert.deepEqual(midiNotes(project).filter(note => note.voice === 3).map(note => note.midi), [62, 63, 64]);
  assert.deepEqual(importABC(exportABC(project)).project, project);
});

test('plain ABC recognizes the recorded low floor tom alongside the conga kit', () => {
  for (const body of ['F,,8 |', 'F,,2 D2 ^D2 E2 |']) {
    const { project } = importABC(abc(`%%MIDI channel 10\n${body}`));
    assert.equal(project.tracks[0].voice, 'conga');
    assert.equal(project.tracks[0].percussion, true);
    assert.deepEqual(midiNotes(project).map(note => note.midi), body.startsWith('F,,8') ? [41] : [41, 62, 63, 64]);
    assert.deepEqual(importABC(exportABC(project)).project, project);
  }
});

test('other and mixed drum kits keep their percussion identity and all notes', () => {
  for (const body of ['C,,8 |', 'D2 E2 C,,4 |']) {
    const { project } = importABC(abc(`%%MIDI channel 10\n${body}`));
    assert.equal(project.tracks[0].voice, 'soft');
    assert.equal(instrumentForTrack(project.tracks[0]), 'drums');
    assert.equal(project.tracks[0].percussion, true);
    assert.deepEqual(importABC(exportABC(project)).project, project);
  }
});

test('switching from a drum instrument to a melodic one clears ABC channel 10', () => {
  const project = createProject();
  project.tracks.length = 1;
  for (const id of ['drums', 'conga', 'sine']) {
    Object.assign(project.tracks[0], instrumentSettings(id));
    const text = exportABC(project);
    assert.equal(text.includes('%%MIDI channel 10'), id !== 'sine');
    assert.equal(instrumentForTrack(importABC(text).project.tracks[0]), id);
  }
});

test('selected sampled voices determine exported MIDI programs while metadata retains generic overrides', () => {
  const project = createProject();
  const base = project.tracks[0];
  project.tracks = ['cavaquinho', 'piccolo', 'tin-whistle', 'conga', 'soft'].map((voice, index) => ({
    ...structuredClone(base), id: `part-${index}`, voice, midiProgram: 74, percussion: voice === 'conga',
  }));
  const text = exportABC(project);
  assert.deepEqual([...text.matchAll(/^%%MIDI program (\d+)$/gm)].map(match => Number(match[1])), [25, 72, 78, 0, 74]);
  assert.deepEqual(importABC(text).project, validateProject(project));
  const plain = text.split('\n').filter(line => !line.startsWith('% niek1nut2: ')).join('\n');
  const imported = importABC(plain).project;
  assert.equal(imported.tracks[4].midiProgram, 74);
  assert.equal(imported.tracks[4].voice, 'soft');
  // Older projects may deliberately use generic soft keys with an instrument program.
  project.tracks[4].midiProgram = 25;
  assert.equal(importABC(exportABC(project)).project.tracks[4].voice, 'soft');
});

test('unsupported changes, microtones, unsupported tuplets and malformed files fail clearly', () => {
  for (const source of ['', 'not music', abc('D4 [Q:1/4=180] E4 |'), abc('D4 [M:3/4] E4 |'), abc('^/D8 |'), abc('(5ABCDE F3 |'), abc('D8 |') + '\nX:2\nK:C\nE8 |', abc('D8 @ |')])
    assert.throws(() => importABC(source), /ABC:/);
});
