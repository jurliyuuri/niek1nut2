export const GLYPHS = Object.freeze([
  '一', '犬', '二', '猫', '三', '混', '叮', '四', '男', '五', '米', '六',
]);

export const TUNINGS = Object.freeze({
  qing: Object.freeze({ name: '清値声直', frequency: 300.27 }),
  guqin: Object.freeze({ name: '古琴声直', frequency: 301.89 }),
});

const VOICES = new Set(['plucked', 'soft', 'sine']);
const STEPS_PER_BAR = 8;

export function createProject() {
  return {
    version: 1,
    title: 'First light',
    tuning: 'qing',
    tempo: 96,
    loop: true,
    masterVolume: 0.7,
    bars: 4,
    tracks: [
      {
        id: 'melody',
        name: 'Melody',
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
        name: 'Accompaniment',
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
  };
}

export function emptyProject() {
  const project = createProject();
  project.title = 'Untitled score';
  for (const track of project.tracks) track.notes = [];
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

/** Validate saved JSON and copy only the fields the application understands. */
export function validateProject(input) {
  object(input, 'Project');
  if (input.version !== 1) throw new Error('Unsupported project version. Expected version 1.');
  if (input.tuning !== 'qing' && input.tuning !== 'guqin') {
    throw new Error('Tuning must be qing (清値声直) or guqin (古琴声直).');
  }

  const project = {
    version: 1,
    title: label(input.title, 'Project title', 80),
    tuning: input.tuning,
    tempo: number(input.tempo, 'Tempo', 40, 220),
    loop: boolean(input.loop, 'Loop'),
    masterVolume: number(input.masterVolume, 'Master volume', 0, 1),
    bars: number(input.bars, 'Bars', 1, 16, true),
    tracks: [],
  };
  if (!Array.isArray(input.tracks) || input.tracks.length < 1 || input.tracks.length > 4) {
    throw new Error('A project must contain between 1 and 4 tracks.');
  }

  const totalSteps = project.bars * STEPS_PER_BAR;
  const trackIds = new Set();
  project.tracks = input.tracks.map((source, trackIndex) => {
    const path = `Track ${trackIndex + 1}`;
    object(source, path);
    if (typeof source.id !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,39}$/u.test(source.id)) {
      throw new Error(`${path} ID must begin with a letter and contain at most 40 letters, digits, hyphens or underscores.`);
    }
    if (trackIds.has(source.id)) throw new Error(`Track IDs must be unique: "${source.id}" is repeated.`);
    trackIds.add(source.id);
    if (!VOICES.has(source.voice)) throw new Error(`${path} voice must be plucked, soft or sine.`);
    if (!Array.isArray(source.notes) || source.notes.length > totalSteps) {
      throw new Error(`${path} notes must be an array with at most ${totalSteps} notes.`);
    }

    const track = {
      id: source.id,
      name: label(source.name, `${path} name`, 32),
      voice: source.voice,
      volume: number(source.volume, `${path} volume`, 0, 1),
      muted: boolean(source.muted, `${path} muted`),
      solo: boolean(source.solo, `${path} solo`),
      notes: source.notes.map((note, noteIndex) => {
        const notePath = `${path}, note ${noteIndex + 1}`;
        object(note, notePath);
        const step = number(note.step, `${notePath} step`, 0, totalSteps - 1, true);
        return {
          step,
          pitch: number(note.pitch, `${notePath} pitch`, 0, GLYPHS.length - 1, true),
          octave: number(note.octave, `${notePath} octave`, -2, 2, true),
          duration: number(note.duration, `${notePath} duration`, 1, Math.min(8, totalSteps - step), true),
        };
      }).sort((a, b) => a.step - b.step),
    };

    for (let index = 1; index < track.notes.length; index += 1) {
      const previous = track.notes[index - 1];
      if (previous.step + previous.duration > track.notes[index].step) {
        throw new Error(`${path} contains overlapping notes at step ${track.notes[index].step + 1}. Each track plays one note at a time.`);
      }
    }
    return track;
  });
  return project;
}

export function formatTime(seconds) {
  const wholeSeconds = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  return `${String(Math.floor(wholeSeconds / 60)).padStart(2, '0')}:${String(wholeSeconds % 60).padStart(2, '0')}`;
}
