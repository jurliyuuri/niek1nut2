import { resolveTrackNotes, stepsPerBar, stepSeconds, totalSteps, validateProject } from './project.js';
import { copyPhrase } from './phrases.js';
import { loadSamples, sampleSpec } from './samples.js';

/** The first logogram is the reference pitch, with no equal-temperament rounding. */
export function frequencyFor(pitch, octave = 0, tuning = 'qing') {
  return (tuning === 'guqin' ? 301.89 : 300.27) * 2 ** ((pitch + 12 * octave) / 12);
}

const LOOKAHEAD_SECONDS = 0.14;
const TIMER_INTERVAL_MS = 25;
const VOICES = new Set(['plucked', 'soft', 'sine']);
const clampVolume = value => Math.min(1, Math.max(0, Number.isFinite(Number(value)) ? Number(value) : 0.7));

function barNotes(track, start, length) {
  const { events, held } = copyPhrase(track, start, start + length);
  // Carry a sustained pitch into the bar unless a note or 止 replaces it
  // immediately. Earlier drum strikes must never be replayed at the boundary.
  const resume = held && !track.percussion && events[0]?.step !== 0;
  return resolveTrackNotes({ events: resume ? [held, ...events] : events }, length);
}

function prepareProject(project = {}, loopBar) {
  const normalized = validateProject(project);
  const singleBar = loopBar !== undefined;
  if (singleBar && (!Number.isInteger(loopBar) || loopBar < 0 || loopBar >= normalized.bars)) {
    throw new RangeError('Choose a bar within the score.');
  }
  const length = singleBar ? stepsPerBar(normalized) : totalSteps(normalized);
  const tracks = normalized.tracks.map(track => {
    const notes = singleBar ? barNotes(track, loopBar * length, length) : resolveTrackNotes(track, length);
    return {
      notes,
      voice: track.voice,
      percussion: Boolean(track.percussion) || track.voice === 'conga',
      volume: clampVolume(track.volume ?? 0.7),
      muted: Boolean(track.muted),
      solo: Boolean(track.solo),
    };
  });
  const hasSolo = tracks.some(track => track.solo);
  const audibleTracks = tracks.filter(track => !track.muted && (!hasSolo || track.solo));
  return {
    totalSteps: length,
    stepSeconds: stepSeconds(normalized.tempo),
    loop: singleBar || normalized.loop,
    tuning: normalized.tuning,
    masterVolume: normalized.masterVolume,
    tracks: audibleTracks,
    // Sorting actual onsets retains triplets and other fractional positions.
    onsets: audibleTracks.flatMap(track => track.notes.map(note => ({ note, track })))
      .sort((a, b) => a.note.step - b.note.step),
  };
}

function createOutput(context, volume) {
  const master = context.createGain();
  const compressor = context.createDynamicsCompressor();
  master.gain.value = volume;
  compressor.threshold.value = -10;
  compressor.knee.value = 12;
  compressor.ratio.value = 8;
  compressor.attack.value = 0.004;
  compressor.release.value = 0.15;
  master.connect(compressor);
  compressor.connect(context.destination);
  return { master, compressor };
}

function sampleRequests(project) {
  return project.tracks.filter(track => track.volume > 0).flatMap(track => track.notes.map(note => ({
    note,
    options: { voice: track.voice, percussion: track.percussion, tuning: project.tuning },
  })));
}

/** Recorded notes share the same tuning and event boundaries as synthesized voices. */
function scheduleSample(context, destination, note, when, gateSeconds, options, spec, sample, onFinished) {
  const volume = clampVolume(options.volume);
  if (volume === 0 || !Number.isFinite(gateSeconds) || gateSeconds <= 0) return null;
  const frequency = frequencyFor(note.pitch, note.octave ?? 0, options.tuning);
  const percussion = options.percussion || options.voice === 'conga';
  if (!percussion && (!Number.isFinite(frequency) || frequency <= 0 || frequency >= context.sampleRate / 2)) return null;
  const rate = percussion ? 1 : frequency / (440 * 2 ** ((sample.midi - 69) / 12));
  const source = context.createBufferSource();
  const envelope = context.createGain();
  const end = when + gateSeconds;
  const fadeStart = end - Math.min(0.006, gateSeconds * 0.15);
  const peak = volume * sample.gain;
  source.buffer = sample.buffer;
  source.playbackRate.setValueAtTime(rate, when);
  if (spec.loop && Number.isFinite(sample.loopStart) && sample.loopEnd > sample.loopStart) {
    source.loop = true;
    source.loopStart = sample.loopStart;
    source.loopEnd = sample.loopEnd;
  }
  envelope.gain.setValueAtTime(0, when);
  envelope.gain.linearRampToValueAtTime(peak, when + Math.min(0.002, gateSeconds * 0.2));
  envelope.gain.setValueAtTime(peak, fadeStart);
  envelope.gain.linearRampToValueAtTime(0, end);
  source.connect(envelope);
  envelope.connect(destination);
  const group = { oscillators: [source], nodes: [source, envelope], finished: false };
  source.onended = () => {
    if (group.finished) return;
    group.finished = true;
    for (const node of group.nodes) node.disconnect();
    if (onFinished) onFinished(group);
  };
  source.start(when);
  source.stop(end);
  return group;
}

/** Small synthesized drum approximations; percussion numbers are never tuned as pitches. */
function scheduleDrum(context, destination, note, when, gateSeconds, options, onFinished) {
  const volume = clampVolume(options.volume);
  if (volume === 0 || !Number.isFinite(gateSeconds) || gateSeconds <= 0) return null;
  const midi = 62 + note.pitch + 12 * (note.octave ?? 0);
  const mutedConga = midi === 62;
  const lowConga = midi === 64;
  const frequency = mutedConga ? 220 : midi === 63 ? 190 : lowConga ? 145 : midi <= 36 ? 70 : 170;
  const gate = Math.min(gateSeconds, mutedConga ? 0.09 : lowConga ? 0.28 : 0.22);
  const end = when + gate;
  const envelope = context.createGain();
  const nodes = [envelope];
  const oscillators = [];
  const group = { oscillators, nodes, finished: false };
  envelope.connect(destination);
  envelope.gain.setValueAtTime(0.00001, when);
  envelope.gain.exponentialRampToValueAtTime(Math.max(0.00001, volume * 0.45), when + Math.min(0.002, gate * 0.1));
  envelope.gain.exponentialRampToValueAtTime(0.00001, end - Math.min(0.003, gate * 0.1));
  envelope.gain.linearRampToValueAtTime(0, end);
  let remaining = 2;
  for (const [ratio, level] of [[1, 1], [1.47, 0.24]]) {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(frequency * ratio * 1.3, when);
    oscillator.frequency.exponentialRampToValueAtTime(frequency * ratio, when + Math.min(0.035, gate * 0.5));
    gain.gain.value = level;
    oscillator.connect(gain);
    gain.connect(envelope);
    nodes.push(oscillator, gain);
    oscillators.push(oscillator);
    oscillator.onended = () => {
      remaining -= 1;
      if (remaining || group.finished) return;
      group.finished = true;
      for (const node of nodes) node.disconnect();
      if (onFinished) onFinished(group);
    };
    oscillator.start(when);
    oscillator.stop(end);
  }
  return group;
}

/** Shared synthesis keeps the downloaded audio and live playback in agreement. */
function scheduleNote(context, destination, note, when, gateSeconds, options, onFinished) {
  if (clampVolume(options.volume) === 0) return null;
  const spec = sampleSpec(note, options);
  if (spec) {
    const sample = options.samples?.get(spec.id);
    if (!sample) throw new Error('The selected instrument sound has not loaded.');
    return scheduleSample(context, destination, note, when, gateSeconds, options, spec, sample, onFinished);
  }
  if (options.percussion || options.voice === 'conga') return scheduleDrum(context, destination, note, when, gateSeconds, options, onFinished);
  const frequency = frequencyFor(note.pitch, note.octave ?? 0, options.tuning);
  if (!Number.isFinite(frequency) || frequency <= 0 || frequency >= context.sampleRate / 2) return null;
  const voice = VOICES.has(options.voice) ? options.voice : 'plucked';
  const volume = clampVolume(options.volume);
  if (volume === 0 || !Number.isFinite(gateSeconds) || gateSeconds <= 0) return null;
  const gate = gateSeconds;
  const end = when + gate;
  // Complete the tiny fade before the next note, 止, or score boundary.
  const fadeStart = end - Math.min(0.006, gate * 0.15);
  const envelope = context.createGain();
  const filter = context.createBiquadFilter();
  const peak = (voice === 'plucked' ? 0.28 : 0.21) * volume;
  const oscillators = [];
  const nodes = [envelope, filter];
  const group = { oscillators, nodes, finished: false };
  filter.type = 'lowpass';
  filter.Q.value = 0.4;
  filter.connect(envelope);
  envelope.connect(destination);
  envelope.gain.setValueAtTime(0.00001, when);

  if (voice === 'plucked') {
    // A fast attack, naturally fading body, and darker upper harmonics evoke a string.
    envelope.gain.exponentialRampToValueAtTime(Math.max(0.00001, peak), when + Math.min(0.004, gate * 0.2));
    envelope.gain.exponentialRampToValueAtTime(Math.max(0.00001, peak * 0.42), when + Math.min(0.2, gate * 0.6));
    envelope.gain.exponentialRampToValueAtTime(Math.max(0.00001, peak * 0.16), fadeStart);
    envelope.gain.linearRampToValueAtTime(0, end);
    filter.frequency.setValueAtTime(Math.min(context.sampleRate * 0.45, frequency * 15), when);
    filter.frequency.exponentialRampToValueAtTime(Math.min(context.sampleRate * 0.4, frequency * 4), when + Math.min(gate, 0.3));
  } else {
    const attack = Math.min(voice === 'soft' ? 0.055 : 0.012, gate * 0.3);
    envelope.gain.linearRampToValueAtTime(peak, when + attack);
    envelope.gain.linearRampToValueAtTime(peak * 0.76, when + Math.min(attack + 0.08, gate * 0.6));
    envelope.gain.setValueAtTime(peak * 0.76, fadeStart);
    envelope.gain.linearRampToValueAtTime(0, end);
    filter.frequency.value = Math.min(context.sampleRate * 0.45, frequency * (voice === 'soft' ? 5 : 12));
  }

  const harmonics = voice === 'plucked'
    ? [[1, 1], [2, 0.28], [3, 0.13], [4, 0.06], [6, 0.025]]
    : voice === 'soft' ? [[1, 1], [2, 0.09], [3, 0.035]] : [[1, 1]];
  let remaining = 0;
  const cleanUp = () => {
    if (group.finished) return;
    group.finished = true;
    for (const node of nodes) node.disconnect();
    if (onFinished) onFinished(group);
  };
  for (const [multiple, level] of harmonics) {
    if (frequency * multiple >= context.sampleRate * 0.46) continue;
    const oscillator = context.createOscillator();
    const partialGain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(frequency * multiple, when);
    partialGain.gain.setValueAtTime(level, when);
    if (voice === 'plucked' && multiple > 1) {
      partialGain.gain.exponentialRampToValueAtTime(Math.max(0.001, level * 0.15), when + gate);
    }
    oscillator.connect(partialGain);
    partialGain.connect(filter);
    nodes.push(oscillator, partialGain);
    oscillators.push(oscillator);
    remaining += 1;
    oscillator.onended = () => {
      remaining -= 1;
      if (remaining === 0) cleanUp();
    };
    oscillator.start(when);
    oscillator.stop(end);
  }
  if (remaining === 0) cleanUp();
  return group;
}

function audioBufferToWav(buffer) {
  const channels = buffer.numberOfChannels;
  const dataLength = buffer.length * channels * 2;
  const bytes = new ArrayBuffer(44 + dataLength);
  const view = new DataView(bytes);
  const writeText = (offset, text) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeText(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  writeText(36, 'data');
  view.setUint32(40, dataLength, true);
  const channelData = Array.from({ length: channels }, (_, index) => buffer.getChannelData(index));
  let offset = 44;
  for (let frame = 0; frame < buffer.length; frame += 1) {
    for (let channel = 0; channel < channels; channel += 1) {
      const sample = Math.max(-1, Math.min(1, channelData[channel][frame]));
      view.setInt16(offset, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
      offset += 2;
    }
  }
  return new Blob([bytes], { type: 'audio/wav' });
}

export class AudioEngine {
  constructor() {
    this.context = null;
    this.master = null;
    this._compressor = null;
    this._volume = 0.7;
    this._generation = 0;
    this._previewRequest = 0;
    this._transport = null;
    this._positionSeconds = 0;
    this._timer = null;
    this._voices = new Set();
  }

  /** Call from a pointer or keyboard gesture before playing on mobile browsers. */
  async unlock() {
    if (!this.context || this.context.state === 'closed') {
      const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AudioContextClass) throw new Error('This browser does not support Web Audio.');
      this.context = new AudioContextClass();
      const output = createOutput(this.context, this._volume);
      this.master = output.master;
      this._compressor = output.compressor;
    }
    if (this.context.state !== 'running') await this.context.resume();
    return this.context;
  }

  setVolume(value) {
    this._volume = clampVolume(value);
    if (this.master && this.context) {
      this.master.gain.setTargetAtTime(this._volume, this.context.currentTime, 0.015);
    }
  }

  async preview(note, { tuning = 'qing', voice = 'plucked', volume = 0.7, percussion = false } = {}) {
    const generation = this._generation;
    const request = ++this._previewRequest;
    const current = () => generation === this._generation && request === this._previewRequest;
    try { await this.unlock(); }
    catch (error) { if (!current()) return; throw error; }
    if (!current()) return;
    const options = { tuning, voice, volume, percussion };
    let samples;
    try { samples = await loadSamples(this.context, [{ note, options }]); }
    catch (error) { if (!current()) return; throw error; }
    if (!current()) return;
    this._playNote(note, this.context.currentTime + 0.005, 0.55, { ...options, samples });
  }

  _playNote(note, when, gate, options) {
    const group = scheduleNote(this.context, this.master, note, when, gate, options, finished => this._voices.delete(finished));
    if (group && !group.finished) this._voices.add(group);
  }

  /** Current score position in seconds, including the fraction between grid steps. */
  get positionSeconds() {
    const transport = this._transport;
    if (!transport) return this._positionSeconds;
    const { project, startTime, initialSeconds } = transport;
    const duration = project.totalSteps * project.stepSeconds;
    const position = initialSeconds + Math.max(0, this.context.currentTime - startTime);
    return project.loop ? position % duration : Math.min(duration, position);
  }

  /**
   * Each start captures a project snapshot. A later stop also cancels a pending unlock.
   * onTime(secondsWithinScore) reports audio-clock time every tick, including fractions.
   * fromSeconds resumes between grid positions; when omitted, fromStep selects a cell.
   * loopBar isolates one zero-based bar. All positions then refer to that bar.
   */
  async start(project, { onStep, onTime, onEnd, onLoading, fromStep = 0, fromSeconds, loopBar } = {}) {
    this.stop();
    const generation = this._generation;
    const prepared = prepareProject(project, loopBar);
    await this.unlock();
    if (generation !== this._generation) return;
    const requests = sampleRequests(prepared);
    const needsSamples = requests.some(({ note, options }) => sampleSpec(note, options));
    if (needsSamples && onLoading) onLoading(true);
    let samples;
    try { samples = await loadSamples(this.context, requests); }
    catch (error) { if (generation !== this._generation) return; throw error; }
    finally { if (generation === this._generation && needsSamples && onLoading) onLoading(false); }
    if (generation !== this._generation) return;
    this.setVolume(prepared.masterVolume);
    const firstStep = Math.max(0, Math.min(prepared.totalSteps, Number(fromStep) || 0));
    const initialSeconds = Number.isFinite(fromSeconds)
      ? Math.max(0, Math.min(prepared.totalSteps * prepared.stepSeconds, fromSeconds))
      : firstStep * prepared.stepSeconds;
    this._positionSeconds = initialSeconds;
    this._transport = {
      project: prepared,
      samples,
      startTime: this.context.currentTime + 0.055,
      initialSeconds,
      nextOnset: prepared.onsets.findIndex(({ note }) => note.step * prepared.stepSeconds >= initialSeconds - 1e-10),
      nextCycle: 0,
      lastReportedStep: -1,
      onStep,
      onTime,
      onEnd,
    };
    if (this._transport.nextOnset < 0) {
      this._transport.nextOnset = 0;
      this._transport.nextCycle = 1;
    }
    // Resuming inside a held note restarts its remaining duration after pause silenced it.
    for (const track of prepared.tracks) {
      for (const note of track.notes) {
        const onset = note.step * prepared.stepSeconds;
        const end = (note.step + note.duration) * prepared.stepSeconds;
        if (!track.percussion && onset < initialSeconds - 1e-10 && end > initialSeconds + 1e-10) {
          this._playNote(note, this._transport.startTime, end - initialSeconds, {
            tuning: prepared.tuning,
            voice: track.voice,
            volume: track.volume,
            percussion: track.percussion,
            samples,
          });
        }
      }
    }
    this._tick();
    if (this._transport) this._timer = setInterval(() => this._tick(), TIMER_INTERVAL_MS);
  }

  _tick() {
    const transport = this._transport;
    if (!transport) return;
    const { project, startTime, initialSeconds } = transport;
    const now = this.context.currentTime;
    const elapsed = now - startTime;
    const absolutePosition = (initialSeconds + Math.max(0, elapsed)) / project.stepSeconds;
    this._positionSeconds = this.positionSeconds;
    if (transport.onTime) transport.onTime(this._positionSeconds);
    if (transport !== this._transport) return;

    if (!project.loop && elapsed >= 0 && absolutePosition >= project.totalSteps - 1e-10) {
      clearInterval(this._timer);
      this._timer = null;
      this._transport = null;
      // Every voice is already scheduled to become silent at its event boundary.
      if (transport.onEnd) transport.onEnd();
      return;
    }

    // Skip whole missed loops, but allow a still-active unscheduled note to resume.
    const currentCycle = Math.floor(absolutePosition / project.totalSteps);
    if (project.loop && transport.nextCycle < currentCycle) {
      transport.nextCycle = currentCycle;
      transport.nextOnset = 0;
    }
    while (project.onsets.length && (project.loop || transport.nextCycle === 0)) {
      const { note, track } = project.onsets[transport.nextOnset];
      const onset = transport.nextCycle * project.totalSteps + note.step;
      const when = startTime + onset * project.stepSeconds - initialSeconds;
      if (when >= now + LOOKAHEAD_SECONDS) break;
      const actualStart = Math.max(now, when);
      const remaining = when + note.duration * project.stepSeconds - actualStart;
      if (remaining > 0 && (!track.percussion || when >= now - 0.03)) {
        this._playNote(note, actualStart, remaining, {
          tuning: project.tuning,
          voice: track.voice,
          volume: track.volume,
          percussion: track.percussion,
          samples: transport.samples,
        });
      }
      transport.nextOnset += 1;
      if (transport.nextOnset === project.onsets.length) {
        transport.nextOnset = 0;
        transport.nextCycle += 1;
      }
    }
    if (elapsed >= 0) {
      const step = Math.floor((absolutePosition % project.totalSteps) + 1e-10);
      if (transport.lastReportedStep !== step) {
        transport.lastReportedStep = step;
        if (transport.onStep) transport.onStep(step);
      }
    }
  }

  /** Explicit stop silences previews, releases, and future scheduled notes immediately. */
  stop() {
    this._positionSeconds = this.positionSeconds;
    this._generation += 1;
    clearInterval(this._timer);
    this._timer = null;
    this._transport = null;
    for (const group of this._voices) {
      group.finished = true;
      for (const oscillator of group.oscillators) {
        try { oscillator.stop(); } catch { /* It may already have ended. */ }
      }
      for (const node of group.nodes) node.disconnect();
    }
    this._voices.clear();
  }

  /** Render exactly one score pass regardless of loop, ending every sound at its boundary. */
  async exportWav(project) {
    const prepared = prepareProject(project);
    const OfflineContext = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
    if (!OfflineContext) throw new Error('This browser does not support WAV rendering.');
    const duration = prepared.totalSteps * prepared.stepSeconds;
    if (duration > 600) throw new Error('WAV export is limited to scores shorter than 10 minutes.');
    const sampleRate = 44100;
    const context = new OfflineContext(2, Math.ceil(duration * sampleRate), sampleRate);
    const samples = await loadSamples(context, sampleRequests(prepared));
    const { master } = createOutput(context, prepared.masterVolume);
    for (const track of prepared.tracks) {
      for (const note of track.notes) {
        scheduleNote(context, master, note, note.step * prepared.stepSeconds, note.duration * prepared.stepSeconds, {
          tuning: prepared.tuning,
          voice: track.voice,
          volume: track.volume,
          percussion: track.percussion,
          samples,
        });
      }
    }
    return audioBufferToWav(await context.startRendering());
  }
}
