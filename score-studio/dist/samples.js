// FluidR3 recordings are bundled with the page; see assets/soundfonts/credits.html.
const BANKS = {
  // ABCJS uses a 3× multiplier for the quiet FluidR3 recordings as well.
  cavaquinho: { folder: 'acoustic_guitar_steel', gain: 3, loop: false },
  piccolo: { folder: 'piccolo', gain: 3, loop: true },
  'tin-whistle': { folder: 'whistle', gain: 3, loop: true },
  conga: { folder: 'percussion', gain: 3, loop: false },
};
const NOTE_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const encodedSamples = new Map();
const contextSamples = new WeakMap();

/** General MIDI identifies the recording; the audio engine supplies the exact tuning. */
export function sampleSpec(note, { voice, percussion = false } = {}) {
  const bank = BANKS[voice];
  if (!bank || (percussion && voice !== 'conga')) return null;
  let midi = 62 + note.pitch + 12 * (note.octave ?? 0);
  if (!Number.isInteger(midi)) return null;
  if (voice === 'conga') {
    // 冠光 uses a low floor tom, isolated from the supplied drum recording.
    // Extend the existing percussion bank without changing its three conga hits.
    if (midi === 41) return {
      id: 'crown-low-floor-tom', midi, gain: 3, loop: false,
      url: new URL('./assets/percussion/crown-low-floor-tom.wav', import.meta.url).href,
    };
    // Preserve the drum map: muted high, open high, and low conga. Other hits
    // continue through the generic percussion renderer rather than changing drums.
    if (![62, 63, 64].includes(midi)) return null;
  } else {
    midi = Math.max(21, Math.min(108, midi));
  }
  const name = NOTE_NAMES[midi % 12] + (Math.floor(midi / 12) - 1);
  const id = `${bank.folder}-mp3/${name}`;
  return { id, midi, gain: bank.gain, loop: bank.loop,
    url: new URL(`./assets/soundfonts/${id}.mp3`, import.meta.url).href };
}

async function readSample(spec) {
  if (!encodedSamples.has(spec.id)) {
    const pending = (async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 20000);
      try {
        const response = await fetch(spec.url, { signal: controller.signal });
        if (!response.ok) throw new Error(`Instrument sample could not load (${response.status}). Try again.`);
        return await response.arrayBuffer();
      } catch (error) {
        if (controller.signal.aborted) throw new Error('Instrument loading timed out. Try again.');
        throw error;
      } finally { clearTimeout(timeout); }
    })();
    encodedSamples.set(spec.id, pending);
    pending.catch(() => { if (encodedSamples.get(spec.id) === pending) encodedSamples.delete(spec.id); });
  }
  return encodedSamples.get(spec.id);
}

/** Match the steady waveform before crossfading the loop seam in both channels. */
function sustainLoop(context, original, midi) {
  const rate = original.sampleRate;
  const start = Math.floor(Math.min(0.5, original.duration * 0.25) * rate);
  const targetEnd = Math.floor(Math.min(1.8, original.duration * 0.75) * rate);
  const period = rate / (440 * 2 ** ((midi - 69) / 12));
  const search = Math.max(1, Math.ceil(period));
  const window = Math.min(256, start, Math.max(32, Math.ceil(period)));
  const channels = Array.from({ length: original.numberOfChannels }, (_, i) => original.getChannelData(i));
  let end = targetEnd;
  let smallestDifference = Infinity;
  for (let candidate = Math.max(start + window, targetEnd - search);
    candidate <= Math.min(original.length - 1, targetEnd + search); candidate++) {
    let difference = 0;
    // A bounded set of points keeps loop preparation cheap even for low notes.
    for (let offset = 0; offset < window; offset += Math.max(1, Math.floor(window / 64))) {
      for (const data of channels) {
        const delta = data[candidate - window + offset] - data[start - window + offset];
        difference += delta * delta;
      }
    }
    if (difference < smallestDifference) { smallestDifference = difference; end = candidate; }
  }
  const crossfade = Math.max(2, Math.floor(Math.min(0.06 * rate, start / 2, (end - start) / 4)));
  const buffer = context.createBuffer(original.numberOfChannels, original.length, rate);
  for (let channel = 0; channel < channels.length; channel++) {
    const source = channels[channel];
    const data = buffer.getChannelData(channel);
    data.set(source);
    for (let frame = 0; frame < crossfade; frame++) {
      const mix = frame / (crossfade - 1);
      data[end - crossfade + frame] = source[end - crossfade + frame] * (1 - mix)
        + source[start - crossfade + frame] * mix;
    }
  }
  return { buffer, loopStart: start / rate, loopEnd: end / rate };
}

/** Fetch only notes used by this playback; cache decoding separately per audio context. */
export async function loadSamples(context, requests) {
  const specs = new Map();
  for (const { note, options } of requests) {
    const spec = sampleSpec(note, options);
    if (spec) specs.set(spec.id, spec);
  }
  if (!specs.size) return new Map();
  let cache = contextSamples.get(context);
  if (!cache) { cache = new Map(); contextSamples.set(context, cache); }
  const entries = await Promise.all([...specs.values()].map(async spec => {
    if (!cache.has(spec.id)) {
      const pending = (async () => {
        const bytes = await readSample(spec);
        let buffer;
        try { buffer = await context.decodeAudioData(bytes.slice(0)); }
        catch {
          encodedSamples.delete(spec.id);
          throw new Error('Instrument audio could not be decoded. Try again.');
        }
        if (!(buffer.duration > 0.05) || !buffer.numberOfChannels) {
          encodedSamples.delete(spec.id);
          throw new Error('The instrument recording is empty.');
        }
        return { ...spec, ...(spec.loop ? sustainLoop(context, buffer, spec.midi) : { buffer }) };
      })();
      cache.set(spec.id, pending);
      pending.catch(() => { if (cache.get(spec.id) === pending) cache.delete(spec.id); });
    }
    return [spec.id, await cache.get(spec.id)];
  }));
  return new Map(entries);
}
