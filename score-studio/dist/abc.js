import ABCJS from './vendor/abcjs-6.7.3.js';
import { bpmToTempo, tempoToBpm, validateProject, resolveTrackNotes, stepsPerBar, totalSteps, VOICE_PRESETS, MIDI_REFERENCE, pitchFromMidi, STEP_SUBDIVISIONS as TICKS_PER_STEP } from './project.js';
import { recommendCapo } from './capo.js';
import { formatInteger } from './numerals.js';
import { addImportSplits } from './score-grid.js';

const METADATA_PREFIX = '% niek1nut2: ';
const MAX_TEXT_LENGTH = 1_000_000;

export function defaultVoiceName(position) {
  if (position === 1) return '軸歌';
  if (position === 2) return '付歌';
  return `${formatInteger(position)}位歌`;
}

function fail(message) { throw new Error(`ABC: ${message}`); }
function cleanText(value, length = 80) {
  return String(value || '').replace(/[\r\n\u0000-\u001f]/g, ' ').trim().slice(0, length);
}
function checksum(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16);
}
function gridTime(value) {
  const result = Math.round(value * TICKS_PER_STEP) / TICKS_PER_STEP;
  // abcjs rounds individual tuplets to six decimal places in whole-note units.
  if (!Number.isFinite(value) || Math.abs(result - value) > 0.0001)
    fail(`This rhythm needs a finer division than 1/${TICKS_PER_STEP} of an eighth note. No notes were imported.`);
  return result;
}
function voiceTimeMaps(tune) {
  return ABCJS.synth.sequence(tune, { chordsOff: true }).map(voice => {
    let raw = 0, ticks = 0;
    const points = [{ raw, ticks }];
    for (const event of voice) if (event.el_type === 'note' && event.duration) {
      // Snap each written length before accumulating it. abcjs's six-decimal
      // duration rounding otherwise drifts noticeably over long tuplet passages.
      ticks += Math.round(gridTime(event.duration * 8) * TICKS_PER_STEP);
      raw += Math.round(event.duration * 1_000_000) * 8 / 1_000_000;
      points.push({ raw, ticks });
    }
    return points;
  });
}
function mappedTime(raw, points) {
  if (!points?.length) return gridTime(raw);
  let low = 0, high = points.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (points[middle].raw <= raw + 0.00001) low = middle;
    else high = middle - 1;
  }
  const point = points[low];
  return (point.ticks + Math.round(gridTime(raw - point.raw) * TICKS_PER_STEP)) / TICKS_PER_STEP;
}
function quarterBpm(tune, source) {
  const header = source.split(/\nK:/i)[0];
  const q = [...header.matchAll(/^Q:\s*(.*?)\s*$/gm)].at(-1)?.[1];
  const rawBpm = q?.match(/(?:=|^|\s)(\d+(?:\.\d+)?)\s*(?:"[^"]*")?\s*$/)?.[1];
  const tempo = tune.metaText.tempo;
  const bpm = rawBpm ? Number(rawBpm) : tempo?.bpm;
  const duration = tempo?.duration?.reduce((sum, value) => sum + value, 0) || 1 / 4;
  return bpm ? bpm * duration * 4 : 120;
}
function readMeter(tune) {
  const fraction = tune.getMeterFraction();
  const meter = { numerator: Number(fraction.num), denominator: Number(fraction.den) };
  if (!Number.isInteger(meter.numerator) || !Number.isInteger(meter.denominator))
    fail('Use one fixed numeric time signature in the ABC file.');
  return meter;
}
function inspectFeatures(tune, warnings) {
  const meters = new Set();
  let decoration = false, lyrics = false, annotations = false, grace = false;
  for (const line of tune.lines) for (const staff of line.staff || []) {
    if (staff.meter) meters.add(JSON.stringify(staff.meter));
    for (const voice of staff.voices || []) for (const event of voice) {
      if (event.el_type === 'tempo') fail('Tempo changes within a song are not supported yet.');
      if (event.el_type === 'meter') meters.add(JSON.stringify(Object.fromEntries(Object.entries(event).filter(([key]) => !['el_type', 'startChar', 'endChar'].includes(key)))));
      decoration ||= Boolean(event.decoration?.length || event.startSlur || event.endSlur);
      lyrics ||= Boolean(event.lyric?.length);
      annotations ||= Boolean(event.chord?.length);
      grace ||= Boolean(event.gracenotes?.length);
      if (event.pitches?.some(pitch => /quarter|micro/i.test(pitch.accidental || '')))
        fail('Microtonal accidentals cannot be represented in this 12-TET score.');
    }
  }
  if (meters.size > 1) fail('Time-signature changes within a song are not supported yet.');
  if (decoration) warnings.push('Accents, dynamics and articulations use the selected app sound and are not retained as written markings.');
  if (lyrics) warnings.push('Lyrics are not retained.');
  if (annotations) warnings.push('Chord names and text annotations are not retained; written chord notes are imported.');
  if (grace) warnings.push('Grace notes are imported as timed notes when they fit the available rhythm grid.');
}

/** Import the performed notes of one ABC tune. Repeats unfold and chord tones become parallel tracks. */
export function importABC(text, { tuning = 'qing' } = {}) {
  if (typeof text !== 'string' || !text.trim()) fail('Choose a nonempty ABC file.');
  if (text.length > MAX_TEXT_LENGTH) fail('The ABC file is too large (maximum 1 MB).');
  text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if ((text.match(/^\s*X:/gm) || []).length > 1) fail('This file contains more than one tune. Import one tune at a time.');
  if (!/^\s*K:/m.test(text)) fail('The tune needs a K: key field.');
  const warnings = [];
  const metadataLine = text.split('\n').find(line => line.startsWith(METADATA_PREFIX));
  const body = text.split('\n').filter(line => !line.startsWith(METADATA_PREFIX)).join('\n');
  let metadata;
  if (metadataLine) {
    try {
      const candidate = JSON.parse(metadataLine.slice(METADATA_PREFIX.length));
      if (candidate.version === 1 && candidate.checksum === checksum(body)) metadata = candidate;
      else warnings.push('The ABC text has changed; its saved app settings were not applied.');
    } catch { warnings.push('Saved app settings could not be read; the ABC notes were used.'); }
  }
  // A blank line normally ends an ABC tune. Accept the supplied score's separated voice blocks.
  const source = body.split('\n').map(line => {
    if (!line.trim()) return '%';
    if (/^\s*%%MIDI\s+control\b/i.test(line)) {
      warnings.push('MIDI controller messages are not retained.');
      return '%';
    }
    return line;
  }).join('\n');
  let tune;
  try { tune = ABCJS.parseOnly(source)[0]; }
  catch { fail('The file could not be parsed. Check the ABC notation and try again.'); }
  if (!tune || !tune.lines.some(line => line.staff?.length)) fail('The file contains no musical voices.');
  const parseWarnings = tune.warnings || [];
  // ABC permits fractional note lengths. abcjs parses their exact duration but
  // warns when it cannot engrave a conventional notehead for that fraction.
  const syntaxWarnings = parseWarnings.filter(warning => !warning.includes('Duration not representable:'));
  if (syntaxWarnings.length) {
    // Reject recovery parsing: a typo must not silently disappear from the song.
    const first = cleanText(syntaxWarnings[0].replace(/<[^>]*>/g, ''), 220);
    fail(`Please correct the notation before importing. ${first}`);
  }
  if (parseWarnings.length > syntaxWarnings.length && !metadata) warnings.push('Fractional note lengths were retained exactly; some ABC score renderers may not draw them.');
  inspectFeatures(tune, warnings);
  const meter = readMeter(tune);
  const bpm = quarterBpm(tune, source);
  const timeMaps = voiceTimeMaps(tune);
  let audio;
  try { audio = tune.setUpAudio({ chordsOff: true }); }
  catch { fail('The musical events could not be resolved. Check ties and repeats.'); }
  const rawEnd = audio.totalDuration * 8;
  const endingMap = timeMaps.find(points => Math.abs(points.at(-1).raw - rawEnd) < .0001);
  const length = mappedTime(rawEnd, endingMap);
  if (!(length > 0)) fail('The tune has no timed notes or rests.');
  // Keep the original bar lines for ABC repeats, accidentals and ties. Pair
  // 2/4 bars only on the editor grid, so a final unpaired bar gets the usual
  // silence padding and any sounding parts stop at their original ends.
  const pairBars = meter.numerator === 2 && meter.denominator === 4;
  if (pairBars) meter.numerator = 4;
  const barLength = stepsPerBar({ meter });
  const bars = Math.ceil((length - 0.000001) / barLength);
  const end = bars * barLength;
  if (bars > 256) fail('The expanded song exceeds 256 bars.');
  if (Math.abs(length - end) > 0.00001) warnings.push('The final incomplete bar is padded with silence.');
  if (tune.getPickupLength() > 0) warnings.push('Pickup notes are placed at the beginning of the continuous score grid.');
  const tracks = [];
  for (let voiceIndex = 0; voiceIndex < audio.tracks.length; voiceIndex++) {
    const sourceTrack = audio.tracks[voiceIndex];
    const name = cleanText(sourceTrack.find(event => event.cmd === 'text' && event.type === 'name')?.text, 32)
      || defaultVoiceName(voiceIndex + 1);
    const notes = sourceTrack.filter(event => event.cmd === 'note').map(event => {
      if (!Number.isInteger(event.pitch) || event.cents) fail('Microtonal pitches cannot be represented in this 12-TET score.');
      const { pitch, octave } = pitchFromMidi(event.pitch);
      if (octave < -4 || octave > 4) fail('A note is outside the supported four-octave prefixes.');
      const start = mappedTime(event.start * 8, timeMaps[voiceIndex]);
      const finish = mappedTime((event.start + event.duration) * 8, timeMaps[voiceIndex]);
      if (finish <= start) fail('A note is shorter than the available rhythm grid.');
      return { step: start, end: finish, pitch, octave, program: event.instrument ?? 0 };
    }).sort((a, b) => a.step - b.step || a.octave - b.octave || a.pitch - b.pitch);
    const lanes = [];
    for (const note of notes) {
      let lane = lanes.find(candidate => candidate.end <= note.step && candidate.program === note.program);
      if (!lane) { lane = { notes: [], end: 0, program: note.program }; lanes.push(lane); }
      lane.notes.push(note);
      lane.end = note.end;
    }
    if (!lanes.length) lanes.push({ notes: [], program: sourceTrack.find(event => event.cmd === 'program')?.instrument ?? 0 });
    for (let laneIndex = 0; laneIndex < lanes.length; laneIndex++) {
      const lane = lanes[laneIndex];
      const events = [];
      for (let index = 0; index < lane.notes.length; index++) {
        const note = lane.notes[index];
        events.push({ type: 'note', step: note.step, pitch: note.pitch, octave: note.octave });
        const next = lane.notes[index + 1];
        if (note.end < end && (!next || note.end < next.step)) events.push({ type: 'stop', step: note.end });
      }
      const percussion = lane.program === 128;
      const conga = percussion && lane.notes.length > 0 && lane.notes.every(note => [41, 62, 63, 64].includes(MIDI_REFERENCE + note.pitch + note.octave * 12));
      const voice = conga ? 'conga' : ({ 25: 'cavaquinho', 72: 'piccolo', 78: 'tin-whistle' }[lane.program] ?? 'soft');
      tracks.push({ id: `abc-${voiceIndex + 1}-${laneIndex + 1}`, name: cleanText(lanes.length > 1 ? `${name.slice(0, 26)} · ${laneIndex + 1}` : name, 32), voice, volume: .7, muted: false, solo: false, midiProgram: percussion ? 0 : lane.program, percussion, events });
    }
  }
  if (tracks.length > 32) fail('The voices and chord tones require more than 32 tracks.');
  if (!tracks.length) fail('The tune has no musical voices.');
  let project = { version: 3, title: cleanText(tune.metaText.title || 'Imported ABC'), tuning, tempo: bpmToTempo(bpm), meter, bars, loop: false, masterVolume: .7, tracks };
  let restoredSettings = false;
  if (metadata) {
    try {
      if (metadata.tracks?.length !== tracks.length) throw new Error('Track count differs');
      // Keep the paired grid when restoring a studio export in 2/4.
      const settings = pairBars ? { ...metadata.settings, meter, bars } : metadata.settings;
      project = validateProject({ ...project, ...settings, tracks: tracks.map((track, i) => ({ ...metadata.tracks[i], events: track.events })) });
      restoredSettings = true;
    } catch {
      warnings.push('Saved app settings were invalid; the ABC notes and current tuning were used.');
      project = { version: 3, title: cleanText(tune.metaText.title || 'Imported ABC'), tuning, tempo: bpmToTempo(bpm), meter, bars, loop: false, masterVolume: .7, tracks };
    }
  }
  project = validateProject(project);
  // An unchanged studio export retains the author's dividers and capo,
  // including deliberately empty halves and an explicit zero capo.
  if (!restoredSettings) {
    addImportSplits(project);
    project.capo = recommendCapo(project);
    warnings.push('At capo 無, ABC D4 maps to 一. Playback uses the selected tuning and app voices. MIDI programs are retained for export.');
  }
  return { project, warnings: [...new Set(warnings)] };
}

function fraction(ticks, base = TICKS_PER_STEP) {
  function gcd(a, b) { return b ? gcd(b, a % b) : a; }
  const divisor = gcd(ticks, base);
  const numerator = ticks / divisor, denominator = base / divisor;
  if (denominator === 1) return numerator === 1 ? '' : String(numerator);
  return `${numerator}/${denominator}`;
}
function abcPitch(note) {
  const midi = MIDI_REFERENCE + note.pitch + note.octave * 12;
  const chromatic = ['=C', '^C', '=D', '^D', '=E', '=F', '^F', '=G', '^G', '=A', '^A', '=B'];
  const octave = Math.floor(midi / 12) - 1;
  let pitch = chromatic[(midi % 12 + 12) % 12];
  if (octave >= 5) pitch = pitch.toLowerCase() + "'".repeat(octave - 5);
  else pitch += ','.repeat(4 - octave);
  return pitch;
}
function exportTrack(track, project) {
  const notes = resolveTrackNotes(track, totalSteps(project));
  const barTicks = Math.round(stepsPerBar(project) * TICKS_PER_STEP);
  const endTicks = Math.round(totalSteps(project) * TICKS_PER_STEP);
  const spans = [];
  let cursor = 0;
  for (const note of notes) {
    const start = Math.round(note.step * TICKS_PER_STEP);
    const end = Math.round((note.step + note.duration) * TICKS_PER_STEP);
    if (start > cursor) spans.push({ start: cursor, end: start, pitch: 'z' });
    spans.push({ start, end, pitch: abcPitch(note) });
    cursor = end;
  }
  if (cursor < endTicks) spans.push({ start: cursor, end: endTicks, pitch: 'z' });
  const tokens = [];
  for (const span of spans) {
    let start = span.start;
    while (start < span.end) {
      const boundary = (Math.floor(start / barTicks) + 1) * barTicks;
      const end = Math.min(span.end, boundary);
      tokens.push(span.pitch + fraction(end - start) + (end < span.end && span.pitch !== 'z' ? '-' : ''));
      if (end % barTicks === 0) tokens.push(end === endTicks ? '|]' : '|');
      start = end;
    }
  }
  return tokens.join(' ');
}

/** Standard ABC notation, with ignored comments preserving exact app tuning and tempo. */
export function exportABC(input) {
  const project = validateProject(input);
  const lines = ['X:1', `T:${cleanText(project.title)}`, `M:${project.meter.numerator}/${project.meter.denominator}`, 'L:1/8', `Q:1/4=${Math.round(tempoToBpm(project.tempo))}`, 'K:C', '% At capo 0, D4 maps to 一; exact tuning, ctu tempo and capo are stored in the app metadata comment.'];
  for (let i = 0; i < project.tracks.length; i++) {
    const track = project.tracks[i];
    lines.push(`V:${i + 1} name="${cleanText(track.name, 32).replace(/["\\]/g, '')}"`);
    const preset = VOICE_PRESETS[track.voice];
    lines.push(`%%MIDI program ${preset.sampled ? preset.midiProgram : (track.midiProgram ?? preset.midiProgram)}`);
    if (track.percussion) lines.push('%%MIDI channel 10');
    lines.push(exportTrack(track, project));
  }
  const body = lines.join('\n') + '\n';
  const { tracks, ...settings } = project;
  const metadata = { version: 1, checksum: checksum(body), settings, tracks: tracks.map(({ events, ...track }) => track) };
  return METADATA_PREFIX + JSON.stringify(metadata) + '\n' + body;
}
