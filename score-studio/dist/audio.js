/** The first logogram is the reference pitch, with no equal-temperament rounding. */
export function frequencyFor(pitch, octave = 0, tuning = 'qing') {
  return (tuning === 'guqin' ? 301.89 : 300.27) * 2 ** ((pitch + 12 * octave) / 12);
}

const STEPS_PER_BAR = 8;
const LOOKAHEAD_SECONDS = 0.14;
const TIMER_INTERVAL_MS = 25;
const RELEASE_SECONDS = { plucked: 0.48, soft: 0.38, sine: 0.14 };
const clampVolume = value => Math.min(1, Math.max(0, Number.isFinite(Number(value)) ? Number(value) : 0.7));

function prepareProject(project = {}) {
  const bars = Number(project.bars ?? 4);
  const tempo = Number(project.tempo ?? 96);
  if (!Number.isInteger(bars) || bars < 1 || bars > 1024) {
    throw new Error('A score must contain between 1 and 1,024 bars.');
  }
  if (!Number.isFinite(tempo) || tempo < 10 || tempo > 1000) {
    throw new Error('The tempo must be between 10 and 1,000 BPM.');
  }
  const totalSteps = bars * STEPS_PER_BAR;
  const tracks = (Array.isArray(project.tracks) ? project.tracks : []).map(track => {
    const notes = (Array.isArray(track.notes) ? track.notes : []).filter(note =>
      Number.isInteger(note.step) && note.step >= 0 && note.step < totalSteps &&
      Number.isInteger(note.pitch) && note.pitch >= 0 && note.pitch < 12 &&
      Number.isInteger(note.octave ?? 0)
    ).map(note => ({
      step: note.step,
      pitch: note.pitch,
      octave: note.octave ?? 0,
      duration: Math.max(1, Math.min(8, Math.round(Number(note.duration) || 1))),
    }));
    const byStep = new Map();
    for (const note of notes) {
      if (!byStep.has(note.step)) byStep.set(note.step, []);
      byStep.get(note.step).push(note);
    }
    return {
      notes,
      byStep,
      voice: Object.hasOwn(RELEASE_SECONDS, track.voice) ? track.voice : 'plucked',
      volume: clampVolume(track.volume ?? 0.7),
      muted: Boolean(track.muted),
      solo: Boolean(track.solo),
    };
  });
  const hasSolo = tracks.some(track => track.solo);
  return {
    totalSteps,
    stepSeconds: 30 / tempo,
    loop: Boolean(project.loop),
    tuning: project.tuning === 'guqin' ? 'guqin' : 'qing',
    masterVolume: clampVolume(project.masterVolume ?? 0.7),
    tracks: tracks.filter(track => !track.muted && (!hasSolo || track.solo)),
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

/** Shared synthesis keeps the downloaded audio and live playback in agreement. */
function scheduleNote(context, destination, note, when, gateSeconds, options, onFinished) {
  const frequency = frequencyFor(note.pitch, note.octave ?? 0, options.tuning);
  if (!Number.isFinite(frequency) || frequency <= 0 || frequency >= context.sampleRate / 2) return null;
  const voice = Object.hasOwn(RELEASE_SECONDS, options.voice) ? options.voice : 'plucked';
  const volume = clampVolume(options.volume);
  if (volume === 0) return null;
  const gate = Math.max(0.03, gateSeconds);
  const release = RELEASE_SECONDS[voice];
  const end = when + gate + release;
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
    envelope.gain.exponentialRampToValueAtTime(Math.max(0.00001, peak), when + 0.004);
    envelope.gain.exponentialRampToValueAtTime(Math.max(0.00001, peak * 0.42), when + Math.min(0.2, gate * 0.6));
    envelope.gain.exponentialRampToValueAtTime(Math.max(0.00001, peak * 0.16), when + gate);
    envelope.gain.exponentialRampToValueAtTime(0.00001, end);
    filter.frequency.setValueAtTime(Math.min(context.sampleRate * 0.45, frequency * 15), when);
    filter.frequency.exponentialRampToValueAtTime(Math.min(context.sampleRate * 0.4, frequency * 4), when + Math.min(gate, 0.3));
  } else {
    const attack = Math.min(voice === 'soft' ? 0.055 : 0.012, gate * 0.3);
    envelope.gain.linearRampToValueAtTime(peak, when + attack);
    envelope.gain.linearRampToValueAtTime(peak * 0.76, when + gate);
    envelope.gain.exponentialRampToValueAtTime(0.00001, end);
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
    oscillator.stop(end + 0.01);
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
    this._transport = null;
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

  async preview(note, { tuning = 'qing', voice = 'plucked', volume = 0.7 } = {}) {
    const generation = this._generation;
    await this.unlock();
    if (generation !== this._generation) return;
    this._playNote(note, this.context.currentTime + 0.005, 0.55, { tuning, voice, volume });
  }

  _playNote(note, when, gate, options) {
    const group = scheduleNote(this.context, this.master, note, when, gate, options, finished => this._voices.delete(finished));
    if (group && !group.finished) this._voices.add(group);
  }

  /** Each start captures a project snapshot. A later stop also cancels a pending unlock. */
  async start(project, { onStep, onEnd, fromStep = 0 } = {}) {
    this.stop();
    const generation = this._generation;
    const prepared = prepareProject(project);
    await this.unlock();
    if (generation !== this._generation) return;
    this.setVolume(prepared.masterVolume);
    const firstStep = Math.max(0, Math.min(prepared.totalSteps - 1, Math.floor(Number(fromStep) || 0)));
    this._transport = {
      project: prepared,
      startTime: this.context.currentTime + 0.055,
      firstStep,
      nextStep: firstStep,
      lastReportedStep: -1,
      onStep,
      onEnd,
    };
    // Resuming inside a held note restarts its remaining duration after pause silenced it.
    for (const track of prepared.tracks) {
      for (const note of track.notes) {
        if (note.step < firstStep && note.step + note.duration > firstStep) {
          this._playNote(note, this._transport.startTime, (note.step + note.duration - firstStep) * prepared.stepSeconds, {
            tuning: prepared.tuning,
            voice: track.voice,
            volume: track.volume,
          });
        }
      }
    }
    this._tick();
    this._timer = setInterval(() => this._tick(), TIMER_INTERVAL_MS);
  }

  _tick() {
    const transport = this._transport;
    if (!transport) return;
    const { project, startTime, firstStep } = transport;
    const now = this.context.currentTime;
    const elapsed = now - startTime;
    const absoluteStep = firstStep + Math.floor(Math.max(0, elapsed) / project.stepSeconds);

    if (!project.loop && elapsed >= 0 && absoluteStep >= project.totalSteps) {
      clearInterval(this._timer);
      this._timer = null;
      this._transport = null;
      // Let already playing notes finish their release envelopes naturally.
      if (transport.onEnd) transport.onEnd();
      return;
    }

    // A background tab may miss timer ticks; resume at the current position.
    if (transport.nextStep < absoluteStep && elapsed >= 0) transport.nextStep = absoluteStep;
    while (project.loop || transport.nextStep < project.totalSteps) {
      const when = startTime + (transport.nextStep - firstStep) * project.stepSeconds;
      if (when >= now + LOOKAHEAD_SECONDS) break;
      const step = transport.nextStep % project.totalSteps;
      if (when >= now - 0.03) {
        for (const track of project.tracks) {
          for (const note of track.byStep.get(step) || []) {
            this._playNote(note, Math.max(now, when), note.duration * project.stepSeconds, {
              tuning: project.tuning,
              voice: track.voice,
              volume: track.volume,
            });
          }
        }
      }
      transport.nextStep += 1;
    }
    if (elapsed >= 0) {
      const step = absoluteStep % project.totalSteps;
      if (transport.lastReportedStep !== step) {
        transport.lastReportedStep = step;
        if (transport.onStep) transport.onStep(step);
      }
    }
  }

  /** Explicit stop silences previews, releases, and future scheduled notes immediately. */
  stop() {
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

  /** Render exactly one score pass regardless of loop, including sustained notes and tails. */
  async exportWav(project) {
    const prepared = prepareProject(project);
    const OfflineContext = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
    if (!OfflineContext) throw new Error('This browser does not support WAV rendering.');
    let duration = prepared.totalSteps * prepared.stepSeconds + 0.6;
    for (const track of prepared.tracks) {
      for (const note of track.notes) {
        duration = Math.max(duration, (note.step + note.duration) * prepared.stepSeconds + RELEASE_SECONDS[track.voice] + 0.05);
      }
    }
    if (duration > 600) throw new Error('WAV export is limited to scores shorter than 10 minutes.');
    const sampleRate = 44100;
    const context = new OfflineContext(2, Math.ceil(duration * sampleRate), sampleRate);
    const { master } = createOutput(context, prepared.masterVolume);
    for (const track of prepared.tracks) {
      for (const note of track.notes) {
        scheduleNote(context, master, note, note.step * prepared.stepSeconds, note.duration * prepared.stepSeconds, {
          tuning: prepared.tuning,
          voice: track.voice,
          volume: track.volume,
        });
      }
    }
    return audioBufferToWav(await context.startRendering());
  }
}
