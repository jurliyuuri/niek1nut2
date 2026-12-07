import test from 'node:test';
import assert from 'node:assert/strict';
import { AudioEngine, frequencyFor } from '../dist/audio.js';

const closeTo = (actual, expected, label) => {
  assert.ok(Math.abs(actual - expected) <= Math.max(1, Math.abs(expected)) * 1e-12,
    `${label}: expected ${expected}, received ${actual}`);
};

test('both tuning references retain their exact specified frequencies', () => {
  assert.equal(frequencyFor(0), 300.27);
  assert.equal(frequencyFor(0, 0, 'qing'), 300.27);
  assert.equal(frequencyFor(0, 0, 'guqin'), 301.89);
});

test('all twelve chromatic pitches have equal semitone ratios in both tunings', () => {
  for (const tuning of ['qing', 'guqin']) {
    for (let pitch = 0; pitch < 12; pitch += 1) {
      closeTo(frequencyFor(pitch, 0, tuning) / frequencyFor(0, 0, tuning),
        2 ** (pitch / 12), `${tuning} pitch ${pitch}`);
      closeTo(frequencyFor(pitch + 1, 0, tuning) / frequencyFor(pitch, 0, tuning),
        2 ** (1 / 12), `${tuning} semitone after pitch ${pitch}`);
    }
  }
});

test('octave shifts double or halve every pitch without changing chromatic intervals', () => {
  for (const tuning of ['qing', 'guqin']) {
    for (let pitch = 0; pitch < 12; pitch += 1) {
      for (let octave = -2; octave <= 2; octave += 1) {
        closeTo(frequencyFor(pitch, octave, tuning) / frequencyFor(pitch, 0, tuning),
          2 ** octave, `${tuning} pitch ${pitch}, octave ${octave}`);
      }
    }
  }
});

test('switching tuning multiplies every pitch and register by the same reference ratio', () => {
  for (let pitch = 0; pitch < 12; pitch += 1) {
    for (let octave = -2; octave <= 2; octave += 1) {
      closeTo(frequencyFor(pitch, octave, 'guqin') / frequencyFor(pitch, octave, 'qing'),
        301.89 / 300.27, `pitch ${pitch}, octave ${octave}`);
    }
  }
});

// Browser substitutes expose scheduled sound and timers without depending on wall-clock
// delays or audio hardware. Tests drive AudioEngine's public methods, not its internals.
function browserAudio(t, { suspended = false } = {}) {
  const contexts = [];
  const offlineContexts = [];
  const pendingResumes = [];
  const timers = new Map();
  const engines = [];
  let nextTimer = 0;

  class AudioParam {
    constructor() { this.value = 0; this.events = []; }
    setValueAtTime(value, time) { this.value = value; this.events.push({ type: 'set', value, time }); }
    exponentialRampToValueAtTime(value, time) { assert.ok(value > 0); this.events.push({ type: 'exponential', value, time }); }
    linearRampToValueAtTime(value, time) { this.events.push({ type: 'linear', value, time }); }
    setTargetAtTime(value, time, constant) { this.value = value; this.events.push({ type: 'target', value, time, constant }); }
  }
  class AudioNode {
    constructor() {
      for (const key of ['gain', 'frequency', 'Q', 'threshold', 'knee', 'ratio', 'attack', 'release']) {
        this[key] = new AudioParam();
      }
      this.connections = [];
      this.disconnected = false;
    }
    connect(destination) { this.connections.push(destination); }
    disconnect() { this.disconnected = true; }
  }
  class AudioContext {
    constructor() {
      this.currentTime = 0;
      this.state = suspended ? 'suspended' : 'running';
      this.sampleRate = 44100;
      this.destination = new AudioNode();
      this.oscillators = [];
      contexts.push(this);
    }
    createGain() { return new AudioNode(); }
    createDynamicsCompressor() { return new AudioNode(); }
    createBiquadFilter() { return new AudioNode(); }
    createOscillator() {
      const oscillator = new AudioNode();
      oscillator.stops = [];
      oscillator.start = time => { oscillator.startedAt = time; };
      oscillator.stop = time => oscillator.stops.push(time);
      this.oscillators.push(oscillator);
      return oscillator;
    }
    resume() {
      return new Promise(resolve => pendingResumes.push(() => {
        this.state = 'running';
        resolve();
      }));
    }
  }
  class OfflineAudioContext extends AudioContext {
    constructor(channels, length, sampleRate) {
      super();
      this.channels = channels;
      this.length = length;
      this.sampleRate = sampleRate;
      offlineContexts.push(this);
    }
    async startRendering() {
      return {
        length: this.length,
        sampleRate: this.sampleRate,
        numberOfChannels: this.channels,
        getChannelData: channel => {
          const samples = new Float32Array(this.length);
          const sign = channel === 0 ? 1 : -1;
          samples.set([0.5 * sign, -0.5 * sign, 1.5 * sign, -1.5 * sign]);
          return samples;
        },
      };
    }
  }
  const originals = new Map();
  for (const [key, value] of Object.entries({ AudioContext, OfflineAudioContext })) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  t.mock.method(globalThis, 'setInterval', callback => {
    const id = ++nextTimer;
    timers.set(id, callback);
    return id;
  });
  t.mock.method(globalThis, 'clearInterval', id => timers.delete(id));
  t.after(() => {
    for (const engine of engines) engine.stop();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return {
    contexts,
    offlineContexts,
    timers,
    engine() { const engine = new AudioEngine(); engines.push(engine); return engine; },
    resume() { for (const resolve of pendingResumes.splice(0)) resolve(); },
    advanceTo(seconds) {
      for (const context of contexts) context.currentTime = seconds;
      for (const callback of [...timers.values()]) callback();
    },
  };
}

function score(overrides = {}) {
  return {
    bars: 1,
    tempo: 120,
    tuning: 'qing',
    loop: false,
    masterVolume: 0.7,
    tracks: [{ id: 'one', voice: 'sine', volume: 0.7, notes: [{ step: 0, pitch: 0, octave: 0, duration: 1 }] }],
    ...overrides,
  };
}

test('playback schedules the selected tuning and reports steps when audio time reaches them', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  const steps = [];
  let ended = 0;
  await engine.start(score({ tuning: 'guqin' }), { onStep: step => steps.push(step), onEnd: () => ended++ });
  const context = browser.contexts[0];
  assert.equal(context.oscillators.length, 1);
  assert.equal(context.oscillators[0].frequency.value, 301.89);
  assert.ok(context.oscillators[0].startedAt > context.currentTime);
  browser.advanceTo(0.04);
  assert.deepEqual(steps, []);
  browser.advanceTo(0.06);
  browser.advanceTo(0.31);
  assert.deepEqual(steps, [0, 1]);
  browser.advanceTo(2.06);
  assert.equal(ended, 1);
  assert.equal(browser.timers.size, 0);
  assert.equal(context.oscillators[0].disconnected, false, 'natural completion leaves the scheduled release intact');
});

test('resume retriggers a held note for only its remaining duration', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  const project = score({ tracks: [{ voice: 'sine', notes: [
    { step: 0, pitch: 0, octave: 0, duration: 4 },
    { step: 4, pitch: 7, octave: 0, duration: 1 },
  ] }] });
  await engine.start(project);
  browser.advanceTo(0.56);
  engine.stop();
  const context = browser.contexts[0];
  const previousCount = context.oscillators.length;
  await engine.start(project, { fromStep: 2 });
  const resumed = context.oscillators.slice(previousCount);
  assert.equal(resumed.length, 1);
  assert.equal(resumed[0].frequency.value, 300.27);
  closeTo(resumed[0].stops[0] - resumed[0].startedAt, 0.5 + 0.14 + 0.01, 'two remaining eighth notes plus sine release');
});

test('resume does not replay expired notes or duplicate a note that starts at the resume step', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  await engine.start(score({ tracks: [{ voice: 'sine', notes: [
    { step: 0, pitch: 0, octave: 0, duration: 2 },
    { step: 2, pitch: 4, octave: 0, duration: 2 },
  ] }] }), { fromStep: 2 });
  assert.equal(browser.contexts[0].oscillators.length, 1);
  assert.equal(browser.contexts[0].oscillators[0].frequency.value, frequencyFor(4));
});

test('looping wraps the current position and explicit stop silences scheduled voices without onEnd', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  const steps = [];
  let ended = 0;
  await engine.start(score({ loop: true }), { fromStep: 7, onStep: step => steps.push(step), onEnd: () => ended++ });
  browser.advanceTo(0.06);
  browser.advanceTo(0.31);
  assert.deepEqual(steps, [7, 0]);
  assert.equal(browser.contexts[0].oscillators.length, 1);
  engine.stop();
  assert.equal(ended, 0);
  assert.equal(browser.timers.size, 0);
  assert.ok(browser.contexts[0].oscillators.every(oscillator => oscillator.disconnected));
});

test('rapid stop and restart while unlocking plays only the latest requested score', async t => {
  const browser = browserAudio(t, { suspended: true });
  const engine = browser.engine();
  const first = engine.start(score());
  engine.stop();
  const second = engine.start(score({ tuning: 'guqin' }));
  browser.resume();
  await Promise.all([first, second]);
  assert.equal(browser.contexts.length, 1, 'reuse one browser audio context');
  assert.equal(browser.contexts[0].oscillators.length, 1, 'cancel the stale start before scheduling');
  assert.equal(browser.contexts[0].oscillators[0].frequency.value, 301.89);
  assert.equal(browser.timers.size, 1);
  engine.stop();
  assert.equal(browser.timers.size, 0);
});

test('stop cancels a pending unlock even when no later playback request exists', async t => {
  const browser = browserAudio(t, { suspended: true });
  const engine = browser.engine();
  const pending = engine.start(score());
  engine.stop();
  browser.resume();
  await pending;
  assert.equal(browser.contexts[0].oscillators.length, 0);
  assert.equal(browser.timers.size, 0);
});

test('solo and mute selection apply to both normal notes and held notes on resume', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  await engine.start(score({ tracks: [
    { voice: 'sine', solo: true, notes: [{ step: 0, pitch: 4, duration: 4 }] },
    { voice: 'sine', solo: true, muted: true, notes: [{ step: 2, pitch: 7, duration: 1 }] },
    { voice: 'sine', notes: [{ step: 0, pitch: 11, duration: 4 }] },
  ] }), { fromStep: 2 });
  assert.equal(browser.contexts[0].oscillators.length, 1);
  assert.equal(browser.contexts[0].oscillators[0].frequency.value, frequencyFor(4));
});

test('WAV export renders one pass with release tails and writes interleaved stereo PCM16', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  const blob = await engine.exportWav(score({ loop: true, tuning: 'guqin', tracks: [
    { voice: 'sine', notes: [{ step: 7, pitch: 11, octave: 1, duration: 4 }] },
    { voice: 'sine', muted: true, notes: [{ step: 0, pitch: 0, duration: 1 }] },
  ] }));
  assert.equal(blob.type, 'audio/wav');
  const context = browser.offlineContexts[0];
  assert.equal(context.oscillators.length, 1);
  assert.equal(context.oscillators[0].frequency.value, frequencyFor(11, 1, 'guqin'));
  assert.equal(context.oscillators[0].startedAt, 7 * 0.25);
  assert.ok(context.length / context.sampleRate >= 11 * 0.25 + 0.14);
  assert.equal(browser.timers.size, 0, 'offline export does not start live transport');
  const bytes = await blob.arrayBuffer();
  const view = new DataView(bytes);
  const textAt = (offset, size) => new TextDecoder().decode(new Uint8Array(bytes, offset, size));
  assert.equal(textAt(0, 4), 'RIFF');
  assert.equal(textAt(8, 4), 'WAVE');
  assert.equal(textAt(12, 4), 'fmt ');
  assert.equal(textAt(36, 4), 'data');
  assert.equal(view.getUint32(4, true), bytes.byteLength - 8);
  assert.equal(view.getUint16(20, true), 1);
  assert.equal(view.getUint16(22, true), 2);
  assert.equal(view.getUint32(24, true), 44100);
  assert.equal(view.getUint32(28, true), 44100 * 4);
  assert.equal(view.getUint16(32, true), 4);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(view.getUint32(40, true), bytes.byteLength - 44);
  assert.deepEqual(Array.from({ length: 8 }, (_, index) => view.getInt16(44 + index * 2, true)),
    [16384, -16384, -16384, 16384, 32767, -32768, -32768, 32767]);
});
