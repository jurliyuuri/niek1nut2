import { formatCtu } from './numerals.js';

export const GLYPHS = Object.freeze([
  '一', '犬', '二', '猫', '三', '混', '叮', '四', '男', '五', '米', '六',
]);

export const TUNINGS = Object.freeze({
  qing: Object.freeze({ name: '清値声直', frequency: 300.27 }),
  guqin: Object.freeze({ name: '古琴声直', frequency: 301.89 }),
});

export const VOICE_PRESETS = Object.freeze({
  cavaquinho: Object.freeze({ name: '金糸琴', englishName: 'Cavaquinho', midiProgram: 25, sampled: true }),
  plucked: Object.freeze({ name: '機値琴', englishName: 'Plucked string', midiProgram: 25 }),
  soft: Object.freeze({ name: '軟平琴', englishName: 'Soft keys', midiProgram: 0 }),
  piccolo: Object.freeze({ name: '小横笛', englishName: 'Piccolo', midiProgram: 72, sampled: true }),
  'tin-whistle': Object.freeze({ name: '金縦笛', englishName: 'Tin whistle', midiProgram: 78, sampled: true }),
  sine: Object.freeze({ name: '正清笛', englishName: 'Pure tone', midiProgram: 80 }),
  conga: Object.freeze({ name: '高鼓', englishName: 'Conga', midiProgram: 0, sampled: true, percussion: true }),
});
const VOICES = new Set(Object.keys(VOICE_PRESETS));

// V3 stores a voice and a percussion flag separately. All non-conga drum
// tracks share one synthesizer, including older plucked/soft/sine projects.
export const INSTRUMENTS = Object.freeze({
  ...VOICE_PRESETS,
  drums: Object.freeze({ name: '機鼓', englishName: 'Synthesized drums', voice: 'soft', midiProgram: 0, percussion: true }),
});

export function instrumentForTrack(track) {
  return track.percussion && track.voice !== 'conga' ? 'drums' : track.voice;
}

export function instrumentSettings(id) {
  const { voice = id, midiProgram, percussion = false } = INSTRUMENTS[id];
  return { voice, midiProgram, percussion };
}

export const SECONDS_PER_CTU = 0.8093;
export const STEPS_PER_BAR = 8;
export const STEP_SUBDIVISIONS = 48;
export const MAX_BARS = 256;
export const MAX_TRACKS = 32;
export const MIN_OCTAVE = -4;
export const MAX_OCTAVE = 4;
export const TEMPO_OPTIONS = Object.freeze([
  2, 2.25, 2.5, 2.75, 3, 3.25, 3.5, 3.75,
  4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8,
]);
export const MIN_TEMPO = TEMPO_OPTIONS[0];
export const MAX_TEMPO = TEMPO_OPTIONS.at(-1);
export const MIDI_REFERENCE = 62; // D4 is 一 at capo zero.

export function pitchFromMidi(number) {
  const relative = number - MIDI_REFERENCE;
  const octave = Math.floor(relative / 12);
  return { pitch: relative - octave * 12, octave };
}

/** A step is always an eighth note, regardless of the score's meter. */
export function stepsPerBar(project) {
  const meter = project.meter ?? { numerator: 4, denominator: 4 };
  return meter.numerator * 8 / meter.denominator;
}

export function totalSteps(project) {
  return project.bars * stepsPerBar(project);
}

/** Tempo counts eighth-note grid positions per ctu (two per quarter note). */
export function bpmToTempo(bpm) {
  return bpm * SECONDS_PER_CTU / 30;
}

export function tempoToBpm(tempo) {
  return tempo * 30 / SECONDS_PER_CTU;
}

function scoreTempo(tempo) {
  if (!Number.isFinite(tempo) || tempo <= 0) throw new Error('Tempo must be a positive number.');
  // Fit the pulse first. Rounding beforehand can change which range it lands in.
  while (tempo < MIN_TEMPO) tempo *= 2;
  while (tempo > MAX_TEMPO) tempo /= 2;
  // Equal ratios meet at the geometric mean. An exact tie goes to the faster tempo.
  for (let i = 1; i < TEMPO_OPTIONS.length; i++) {
    const lower = TEMPO_OPTIONS[i - 1];
    if (tempo < Math.sqrt(lower * TEMPO_OPTIONS[i])) return lower;
  }
  return MAX_TEMPO;
}

export function stepSeconds(tempo) {
  return SECONDS_PER_CTU / tempo;
}

export function cyclesPerCtu(hertz) {
  return hertz * SECONDS_PER_CTU;
}

export function createProject() {
  // Migrate the original demo so its rhythm and silences remain unchanged.
  return validateProject({
    version: 1,
    title: '一位之光',
    tuning: 'qing',
    tempo: 96,
    loop: true,
    masterVolume: 0.7,
    bars: 4,
    tracks: [
      {
        id: 'melody',
        name: '軸歌',
        voice: 'plucked',
        volume: 0.7,
        muted: false,
        solo: false,
        notes: [
          { step: 0, pitch: 0, octave: 0, duration: 1 },
          { step: 2, pitch: 2, octave: 0, duration: 1 },
          { step: 4, pitch: 4, octave: 0, duration: 2 },
          { step: 6, pitch: 7, octave: 0, duration: 2 },
          { step: 8, pitch: 9, octave: 0, duration: 2 },
          { step: 10, pitch: 7, octave: 0, duration: 1 },
          { step: 12, pitch: 4, octave: 0, duration: 2 },
          { step: 14, pitch: 2, octave: 0, duration: 2 },
          { step: 16, pitch: 0, octave: 0, duration: 2 },
          { step: 18, pitch: 4, octave: 0, duration: 2 },
          { step: 20, pitch: 7, octave: 0, duration: 2 },
          { step: 22, pitch: 4, octave: 0, duration: 2 },
          { step: 24, pitch: 2, octave: 0, duration: 2 },
          { step: 27, pitch: 0, octave: 0, duration: 4 },
        ],
      },
      {
        id: 'accompaniment',
        name: '付歌',
        voice: 'soft',
        volume: 0.4,
        muted: false,
        solo: false,
        notes: [
          { step: 0, pitch: 0, octave: -1, duration: 8 },
          { step: 8, pitch: 7, octave: -1, duration: 8 },
          { step: 16, pitch: 4, octave: -1, duration: 8 },
          { step: 24, pitch: 0, octave: -1, duration: 8 },
        ],
      },
    ],
  });
}

export function emptyProject() {
  const project = createProject();
  project.title = '名無';
  project.tempo = 2.5;
  for (const track of project.tracks) track.events = [];
  return project;
}

function object(value, path) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${path} must be an object.`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new Error(`${path} must be a plain JSON object.`);
  }
}

function number(value, path, minimum, maximum, integer = false) {
  if (typeof value !== 'number' || !Number.isFinite(value) ||
      (integer && !Number.isInteger(value)) || value < minimum || value > maximum) {
    throw new Error(`${path} must be ${integer ? 'an integer' : 'a number'} between ${minimum} and ${maximum}.`);
  }
  return value;
}

function boolean(value, path) {
  if (typeof value !== 'boolean') throw new Error(`${path} must be true or false.`);
  return value;
}

function label(value, path, maximum) {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum || /[\u0000-\u001f\u007f]/u.test(value)) {
    throw new Error(`${path} must be nonempty text of at most ${maximum} characters, without control characters.`);
  }
  return value.trim();
}

function legacyNotes(source, path, totalSteps) {
  if (!Array.isArray(source.notes) || source.notes.length > totalSteps) {
    throw new Error(`${path} notes must be an array with at most ${totalSteps} notes.`);
  }
  const notes = source.notes.map((note, noteIndex) => {
    const notePath = `${path}, note ${noteIndex + 1}`;
    object(note, notePath);
    const step = number(note.step, `${notePath} step`, 0, totalSteps - 1, true);
    return {
      step,
      pitch: number(note.pitch, `${notePath} pitch`, 0, GLYPHS.length - 1, true),
      octave: number(note.octave, `${notePath} octave`, -2, 2, true),
      duration: number(note.duration, `${notePath} duration`, 1, Math.min(8, totalSteps - step), true),
    };
  }).sort((a, b) => a.step - b.step);

  for (let index = 1; index < notes.length; index += 1) {
    const previous = notes[index - 1];
    if (previous.step + previous.duration > notes[index].step) {
      throw new Error(`${path} contains overlapping notes at step ${notes[index].step + 1}. Each track plays one note at a time.`);
    }
  }

  // A following note already releases the previous tone. An explicit stop is
  // needed only where a legacy duration ends before that following note.
  return notes.flatMap((note, index) => {
    const event = { step: note.step, type: 'note', pitch: note.pitch, octave: note.octave };
    const end = note.step + note.duration;
    return end < (notes[index + 1]?.step ?? totalSteps)
      ? [event, { step: end, type: 'stop' }]
      : [event];
  });
}

function trackEvents(source, path, length, modern) {
  const subdivisions = modern ? STEP_SUBDIVISIONS : 1;
  const maximumEvents = length * subdivisions;
  if (!Array.isArray(source.events) || source.events.length > maximumEvents) {
    throw new Error(`${path} events must be an array with at most ${maximumEvents} events.`);
  }
  const events = source.events.map((event, eventIndex) => {
    const eventPath = `${path}, event ${eventIndex + 1}`;
    object(event, eventPath);
    const rawStep = number(event.step, `${eventPath} step`, 0, length - 1 / subdivisions);
    const tick = Math.round(rawStep * subdivisions);
    const step = tick / subdivisions;
    if (Math.abs(rawStep - step) > 1e-7) {
      throw new Error(`${eventPath} step must be a multiple of 1/${subdivisions} of an eighth note.`);
    }
    if (event.type === 'stop') return { step, type: 'stop' };
    if (event.type !== 'note') throw new Error(`${eventPath} type must be note or stop.`);
    return {
      step,
      type: 'note',
      pitch: number(event.pitch, `${eventPath} pitch`, 0, GLYPHS.length - 1, true),
      octave: number(event.octave, `${eventPath} octave`, modern ? MIN_OCTAVE : -2, modern ? MAX_OCTAVE : 2, true),
    };
  }).sort((a, b) => a.step - b.step);

  for (let index = 1; index < events.length; index += 1) {
    if (events[index - 1].step === events[index].step) {
      throw new Error(`${path} contains multiple events at step ${events[index].step + 1}. Each position can contain one note or stop.`);
    }
  }
  return events;
}

// A split records the midpoint of a row, even if neither half has a symbol.
// Its original divisor lets the editor distinguish a local half from a full row.
function trackSplits(splits, path, length) {
  const maxDivisor = STEP_SUBDIVISIONS / 2;
  if (!Array.isArray(splits) || splits.length > length * STEP_SUBDIVISIONS) {
    throw new Error(`${path} splits must be an array of cell midpoints within the score.`);
  }
  const seen = new Set();
  return splits.map((split, index) => {
    const label = `${path}, split ${index + 1}`;
    object(split, label);
    const divisor = number(split.divisor, `${label} divisor`, 1, maxDivisor, true);
    if (maxDivisor % divisor) throw new Error(`${label} divisor must divide ${maxDivisor}.`);
    const rawStep = number(split.step, `${label} step`, 0, length);
    const halfRow = Math.round(rawStep * divisor * 2);
    const step = halfRow / (divisor * 2);
    if (halfRow % 2 !== 1 || halfRow + 1 > length * divisor * 2 || Math.abs(rawStep - step) > 1e-7) {
      throw new Error(`${label} must be the midpoint of a complete cell.`);
    }
    if (seen.has(step)) throw new Error(`${label} repeats a split midpoint.`);
    seen.add(step);
    return { step, divisor };
  }).sort((a, b) => a.step - b.step);
}

/** Validate saved JSON, migrate legacy scores, and copy only recognized fields. */
export function validateProject(input) {
  object(input, 'Project');
  if (![1, 2, 3].includes(input.version)) {
    throw new Error('Unsupported project version. Expected version 1, 2 or 3.');
  }
  if (input.tuning !== 'qing' && input.tuning !== 'guqin') {
    throw new Error('Tuning must be qing (清値声直) or guqin (古琴声直).');
  }
  const legacy = input.version === 1;
  const modern = input.version === 3;
  let meter = { numerator: 4, denominator: 4 };
  if (modern) {
    object(input.meter, 'Meter');
    meter = { numerator: number(input.meter.numerator, 'Meter numerator', 1, 16, true), denominator: input.meter.denominator };
    if (![2, 4, 8, 16].includes(meter.denominator)) throw new Error('Meter denominator must be 2, 4, 8 or 16.');
  }
  const project = {
    version: 3,
    title: label(input.title, 'Project title', 80),
    tuning: input.tuning,
    // Capo changes the notation reference, never the stored sounding pitches.
    capo: modern && input.capo !== undefined ? number(input.capo, 'Capo', 0, 11, true) : 0,
    tempo: scoreTempo(legacy ? bpmToTempo(number(input.tempo, 'Tempo', 40, 220)) : input.tempo),
    loop: boolean(input.loop, 'Loop'),
    masterVolume: number(input.masterVolume, 'Master volume', 0, 1),
    bars: number(input.bars, 'Bars', 1, MAX_BARS, true),
    meter,
    tracks: [],
  };
  if (!Array.isArray(input.tracks) || input.tracks.length < 1 || input.tracks.length > MAX_TRACKS) {
    throw new Error(`A project must contain between 1 and ${MAX_TRACKS} tracks.`);
  }

  const length = totalSteps(project);
  const trackIds = new Set();
  project.tracks = input.tracks.map((source, trackIndex) => {
    const path = `Track ${trackIndex + 1}`;
    object(source, path);
    if (typeof source.id !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,39}$/u.test(source.id)) {
      throw new Error(`${path} ID must begin with a letter and contain at most 40 letters, digits, hyphens or underscores.`);
    }
    if (trackIds.has(source.id)) throw new Error(`Track IDs must be unique: "${source.id}" is repeated.`);
    trackIds.add(source.id);
    if (!VOICES.has(source.voice)) throw new Error(`${path} voice must be one of: ${[...VOICES].join(', ')}.`);
    const splits = modern && source.splits !== undefined ? trackSplits(source.splits, path, length) : [];
    return {
      id: source.id,
      name: label(source.name, `${path} name`, 32),
      voice: source.voice,
      volume: number(source.volume, `${path} volume`, 0, 1),
      muted: boolean(source.muted, `${path} muted`),
      solo: boolean(source.solo, `${path} solo`),
      ...(source.midiProgram === undefined ? {} : { midiProgram: number(source.midiProgram, `${path} MIDI program`, 0, 127, true) }),
      ...(source.percussion === undefined ? {} : { percussion: boolean(source.percussion, `${path} percussion`) }),
      ...(source.voice === 'conga' ? { percussion: true } : {}),
      events: legacy ? legacyNotes(source, path, length) : trackEvents(source, path, length, modern),
      ...(splits.length ? { splits } : {}),
    };
  });
  return project;
}

/** Resolve unmarked sustained tones into durations for audio and export. */
export function resolveTrackNotes(track, totalSteps) {
  const events = track.events.filter(event => event.step < totalSteps).sort((a, b) => a.step - b.step);
  return events.flatMap((event, index) => {
    if (event.type !== 'note') return [];
    const duration = (events[index + 1]?.step ?? totalSteps) - event.step;
    return duration > 0 ? [{ step: event.step, pitch: event.pitch, octave: event.octave, duration }] : [];
  });
}

export function formatTime(seconds) {
  const elapsed = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  return formatCtu(elapsed / SECONDS_PER_CTU);
}
