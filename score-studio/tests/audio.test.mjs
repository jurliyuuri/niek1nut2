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
  const project = {
    version: 1,
    title: 'Audio test',
    bars: 1,
    tempo: 120,
    tuning: 'qing',
    loop: false,
    masterVolume: 0.7,
    tracks: [{ id: 'one', voice: 'sine', volume: 0.7, notes: [{ step: 0, pitch: 0, octave: 0, duration: 1 }] }],
    ...overrides,
  };
  project.tracks = project.tracks.map((track, index) => ({
    id: `track-${index}`,
    name: `Track ${index + 1}`,
    volume: 0.7,
    muted: false,
    solo: false,
    ...track,
    notes: track.notes.map(note => ({ octave: 0, ...note })),
  }));
  return project;
}

function ctuScore(overrides = {}) {
  const project = {
    version: 2,
    title: 'Ctu audio test',
    bars: 1,
    tempo: 5,
    tuning: 'qing',
    loop: false,
    masterVolume: 0.7,
    tracks: [{ voice: 'sine', events: [{ step: 0, type: 'note', pitch: 0, octave: 0 }] }],
    ...overrides,
  };
  project.tracks = project.tracks.map((track, index) => ({
    id: `track-${index}`, name: `Track ${index + 1}`, volume: 0.7,
    muted: false, solo: false, ...track,
  }));
  return project;
}

const envelopeOf = oscillator => oscillator.connections[0].connections[0].connections[0];

test('five strikes per ctu spaces notes by 0.16186 seconds and cuts them at note or stop events', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  const project = ctuScore({ tracks: [{ voice: 'sine', events: [
    { step: 0, type: 'note', pitch: 0, octave: 0 },
    { step: 1, type: 'note', pitch: 4, octave: 0 },
    { step: 3, type: 'stop' },
  ] }] });
  await engine.start(project);
  browser.advanceTo(0.1);
  const [first, second] = browser.contexts[0].oscillators;
  assert.equal(browser.contexts[0].oscillators.length, 2);
  closeTo(second.startedAt - first.startedAt, 0.16186, 'one strike interval');
  closeTo(first.stops[0], second.startedAt, 'first note ends at its successor');
  closeTo(second.stops[0], first.startedAt + 3 * 0.16186, 'stop event ends held second note');
  browser.advanceTo(0.6);
  assert.equal(browser.contexts[0].oscillators.length, 2, 'a stop event produces no oscillator');
  for (const oscillator of [first, second]) {
    const finalGain = envelopeOf(oscillator).gain.events.at(-1);
    assert.equal(finalGain.value, 0);
    closeTo(finalGain.time, oscillator.stops[0], 'fade reaches silence at event boundary');
  }
});

test('blank cells sustain a note across bars and soft and sine voices hold a level until their final fade', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  await engine.start(ctuScore({ bars: 3, tracks: [
    { voice: 'sine', events: [{ step: 0, type: 'note', pitch: 0, octave: 0 }, { step: 20, type: 'stop' }] },
    { voice: 'soft', events: [{ step: 0, type: 'note', pitch: 4, octave: 0 }] },
  ] }));
  const context = browser.contexts[0];
  closeTo(context.oscillators[0].stops[0] - context.oscillators[0].startedAt, 20 * 0.16186, 'sustain across two bar boundaries');
  closeTo(context.oscillators[1].stops[0] - context.oscillators[1].startedAt, 24 * 0.16186, 'open tone continues to score end');
  for (const oscillator of [context.oscillators[0], context.oscillators[1]]) {
    const events = envelopeOf(oscillator).gain.events;
    const sustain = events.at(-2);
    assert.equal(sustain.type, 'set');
    assert.ok(sustain.value > 0.1, 'the held tone remains audible');
    assert.equal(sustain.value, events.at(-3).value, 'sustain holds the level reached after attack');
    closeTo(oscillator.stops[0] - sustain.time, 0.006, 'only the last six milliseconds fade out');
  }
});

test('the fastest allowed tempo still stops every voice within its grid interval', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  await engine.start(ctuScore({ tempo: 32, tracks: ['sine', 'soft', 'plucked'].map(voice => ({ voice, events: [
    { step: 0, type: 'note', pitch: 0, octave: 0 }, { step: 1, type: 'stop' },
  ] })) }));
  for (const oscillator of browser.contexts[0].oscillators) {
    closeTo(oscillator.stops[0] - oscillator.startedAt, 0.8093 / 32, 'short gate is not lengthened');
    const events = envelopeOf(oscillator).gain.events;
    assert.equal(events.at(-1).value, 0);
    for (let index = 1; index < events.length; index += 1) {
      assert.ok(events[index].time >= events[index - 1].time, 'short-gate envelope times stay ordered');
    }
  }
});

test('ctu clock reports fractional audio time and preserves exact position when stopped', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  const times = [];
  await engine.start(ctuScore(), { onTime: seconds => times.push(seconds) });
  assert.deepEqual(times, [0]);
  browser.advanceTo(0.1);
  closeTo(times.at(-1), 0.045, 'time before the second grid position');
  browser.advanceTo(0.13);
  closeTo(times.at(-1), 0.075, 'time advances between grid positions');
  browser.contexts[0].currentTime = 0.147;
  closeTo(engine.positionSeconds, 0.092, 'getter uses current audio time between ticks');
  engine.stop();
  browser.advanceTo(0.5);
  closeTo(engine.positionSeconds, 0.092, 'stopped clock keeps its exact final position');
});

test('fractional resume preserves time and plays only the remaining held duration', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  const times = [];
  const steps = [];
  const project = ctuScore({ tracks: [{ voice: 'sine', events: [
    { step: 0, type: 'note', pitch: 0, octave: 0 }, { step: 4, type: 'stop' },
  ] }] });
  await engine.start(project, { fromSeconds: 0.25, onTime: time => times.push(time), onStep: step => steps.push(step) });
  assert.deepEqual(times, [0.25]);
  const oscillator = browser.contexts[0].oscillators[0];
  closeTo(oscillator.stops[0] - oscillator.startedAt, 4 * 0.16186 - 0.25, 'remaining duration from fractional position');
  browser.advanceTo(0.065);
  closeTo(times.at(-1), 0.26, 'resumed fractional time');
  assert.deepEqual(steps, [1], 'current grid position floors the fractional position');
});

test('resuming exactly at a stop stays silent and resuming at a note starts only that note', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  const project = ctuScore({ tracks: [{ voice: 'sine', events: [
    { step: 0, type: 'note', pitch: 0, octave: 0 },
    { step: 2, type: 'stop' },
    { step: 4, type: 'note', pitch: 4, octave: 0 },
  ] }] });
  await engine.start(project, { fromSeconds: 2 * 0.16186 });
  assert.equal(browser.contexts[0].oscillators.length, 0);
  engine.stop();
  await engine.start(project, { fromSeconds: 4 * 0.16186 });
  assert.equal(browser.contexts[0].oscillators.length, 1);
  assert.equal(browser.contexts[0].oscillators[0].frequency.value, frequencyFor(4));
});

test('ctu loop ends its held tone at the score boundary and wraps the fractional clock', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  const times = [];
  await engine.start(ctuScore({ loop: true }), { fromSeconds: 7.5 * 0.16186, onTime: time => times.push(time) });
  const context = browser.contexts[0];
  const [held, restarted] = context.oscillators;
  assert.equal(context.oscillators.length, 2, 'held note and upcoming next-loop note are scheduled');
  closeTo(held.stops[0], restarted.startedAt, 'held note ends exactly at loop restart');
  browser.advanceTo(0.16);
  closeTo(times.at(-1), 0.16 - 0.055 - 0.5 * 0.16186, 'clock wraps to the beginning');
});

test('a completed non-looping score reports its exact total time and holds the clock there', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  const times = [];
  let ended = 0;
  await engine.start(ctuScore(), { onTime: time => times.push(time), onEnd: () => ended++ });
  browser.advanceTo(2);
  closeTo(times.at(-1), 8 * 0.16186, 'completed score time');
  assert.equal(ended, 1);
  assert.equal(browser.timers.size, 0);
  browser.advanceTo(3);
  closeTo(engine.positionSeconds, 8 * 0.16186, 'completed clock remains at end');
});

test('ctu WAV export uses the same note and stop boundaries and renders exact score length', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  await engine.exportWav(ctuScore({ bars: 2, loop: true, tracks: [{ voice: 'plucked', events: [
    { step: 0, type: 'note', pitch: 0, octave: 0 },
    { step: 10, type: 'note', pitch: 4, octave: 0 },
    { step: 12, type: 'stop' },
  ] }] }));
  const context = browser.offlineContexts[0];
  const fundamentals = context.oscillators.filter(oscillator => [frequencyFor(0), frequencyFor(4)].includes(oscillator.frequency.value));
  assert.equal(fundamentals.length, 2, 'stop produces no sound in export');
  closeTo(fundamentals[0].stops[0], 10 * 0.16186, 'long pluck stops at next note');
  closeTo(fundamentals[1].startedAt, 10 * 0.16186, 'second exported note onset');
  closeTo(fundamentals[1].stops[0], 12 * 0.16186, 'plucked release cannot extend past stop');
  assert.equal(context.length, Math.ceil(16 * 0.16186 * 44100));
  for (const oscillator of context.oscillators) {
    assert.ok(oscillator.stops[0] <= 12 * 0.16186 + 1e-12);
  }
});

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
  assert.equal(context.oscillators[0].stops[0], context.oscillators[0].startedAt + 0.25,
    'legacy note duration is migrated to a stop boundary');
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
  closeTo(resumed[0].stops[0] - resumed[0].startedAt, 0.5, 'two remaining eighth notes end at the following note');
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

test('legacy WAV export renders one score pass and writes interleaved stereo PCM16', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  const blob = await engine.exportWav(score({ loop: true, tuning: 'guqin', tracks: [
    { voice: 'sine', notes: [{ step: 7, pitch: 11, octave: 1, duration: 1 }] },
    { voice: 'sine', muted: true, notes: [{ step: 0, pitch: 0, duration: 1 }] },
  ] }));
  assert.equal(blob.type, 'audio/wav');
  const context = browser.offlineContexts[0];
  assert.equal(context.oscillators.length, 1);
  assert.equal(context.oscillators[0].frequency.value, frequencyFor(11, 1, 'guqin'));
  assert.equal(context.oscillators[0].startedAt, 7 * 0.25);
  assert.equal(context.length / context.sampleRate, 2);
  assert.equal(context.oscillators[0].stops[0], 2, 'the last note ends at the score boundary');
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

test('fractional eighth positions play and export at their exact triplet and dotted boundaries', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  const project = ctuScore({ version: 3, meter: { numerator: 3, denominator: 4 }, tracks: [{ voice: 'sine', events: [
    { step: 0, type: 'note', pitch: 0, octave: 0 },
    { step: 1 / 3, type: 'note', pitch: 2, octave: 0 },
    { step: 0.5, type: 'note', pitch: 4, octave: 0 },
    { step: 1.25, type: 'stop' },
  ] }] });
  await engine.start(project);
  const live = browser.contexts[0].oscillators;
  assert.equal(live.length, 3, 'fractional onsets inside the lookahead all sound');
  for (const [index, step] of [0, 1 / 3, 0.5].entries()) {
    closeTo(live[index].startedAt, 0.055 + step * 0.16186, 'fractional live onset');
  }
  closeTo(live[0].stops[0], live[1].startedAt, 'triplet note ends at next onset');
  closeTo(live[1].stops[0], live[2].startedAt, 'next onset gates exactly');
  closeTo(live[2].stops[0], 0.055 + 1.25 * 0.16186, 'fractional stop boundary');
  await engine.exportWav(project);
  const offline = browser.offlineContexts[0];
  assert.equal(offline.length, Math.ceil(6 * 0.16186 * 44100));
  for (const [index, step] of [0, 1 / 3, 0.5].entries()) {
    closeTo(offline.oscillators[index].startedAt, step * 0.16186, 'same fractional exported onset');
  }
});

test('resuming at a fractional onset does not duplicate it and fromStep retains fractions', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  const project = ctuScore({ version: 3, meter: { numerator: 4, denominator: 4 }, tracks: [{ voice: 'sine', events: [
    { step: 0, type: 'note', pitch: 0, octave: 0 },
    { step: 1 / 3, type: 'note', pitch: 4, octave: 0 },
    { step: 2, type: 'stop' },
  ] }] });
  await engine.start(project, { fromStep: 1 / 3 });
  const context = browser.contexts[0];
  assert.equal(context.oscillators.length, 1);
  assert.equal(context.oscillators[0].frequency.value, frequencyFor(4));
  closeTo(engine.positionSeconds, 0.16186 / 3, 'fractional starting position');
  closeTo(context.oscillators[0].stops[0] - context.oscillators[0].startedAt, (2 - 1 / 3) * 0.16186, 'remaining gate');
});

test('a fractional-length bar loops and ends at its actual meter boundary', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  const project = ctuScore({ version: 3, meter: { numerator: 1, denominator: 16 }, loop: true });
  await engine.start(project);
  const [first, second] = browser.contexts[0].oscillators;
  assert.ok(second, 'a new loop can start before the next whole eighth');
  closeTo(second.startedAt - first.startedAt, 0.5 * 0.16186, 'one-sixteenth bar duration');
  closeTo(first.stops[0], second.startedAt, 'gates end at fractional bar boundary');
  browser.advanceTo(0.16);
  closeTo(engine.positionSeconds, 0.16 - 0.055 - 0.5 * 0.16186, 'loop clock wraps correctly');
  engine.stop();
  let ended = 0;
  await engine.start({ ...project, loop: false }, { onEnd: () => ended++ });
  browser.advanceTo(0.31);
  assert.equal(ended, 1);
  closeTo(engine.positionSeconds, 0.5 * 0.16186, 'non-looping end follows meter');
});

test('a delayed scheduler starts only the remaining part of a missed sustained note', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  await engine.start(ctuScore({ tracks: [{ voice: 'sine', events: [
    { step: 0, type: 'stop' },
    { step: 1, type: 'note', pitch: 4, octave: 0 },
    { step: 4, type: 'stop' },
  ] }] }));
  assert.equal(browser.contexts[0].oscillators.length, 0);
  browser.advanceTo(0.5);
  const oscillator = browser.contexts[0].oscillators[0];
  assert.equal(oscillator.startedAt, 0.5);
  closeTo(oscillator.stops[0], 0.055 + 4 * 0.16186, 'late scheduling preserves original stop');
});

test('percussion uses short untuned drum sounds in live playback, preview and WAV export', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  const project = ctuScore({ version: 3, meter: { numerator: 4, denominator: 4 }, tracks: [{ voice: 'sine', percussion: true, midiProgram: 0, events: [
    { step: 0, type: 'note', pitch: 1, octave: 0 },
    { step: 1, type: 'stop' },
    { step: 2, type: 'note', pitch: 2, octave: 0 },
  ] }] });
  await engine.start(project);
  const live = browser.contexts[0].oscillators;
  assert.equal(live.length, 2, 'drum has two decaying partials');
  assert.notEqual(live[0].frequency.value, frequencyFor(1));
  closeTo(live[0].stops[0] - live[0].startedAt, 0.16186, 'early stop truncates drum');
  await engine.exportWav(project);
  const rendered = browser.offlineContexts[0].oscillators;
  assert.equal(rendered.length, 4);
  assert.equal(rendered[0].frequency.value, live[0].frequency.value);
  closeTo(rendered[2].stops[0] - rendered[2].startedAt, 0.28, 'low conga decays without sustaining through blank cells');
  engine.stop();
  const previousCount = live.length;
  await engine.start(project, { fromStep: 3 });
  assert.equal(live.length, previousCount, 'resume does not repeat an earlier drum hit');
  await engine.preview({ pitch: 0, octave: 0 }, { percussion: true });
  assert.equal(live.length, previousCount + 2);
});

test('capo changes notation without transposing live playback or WAV scheduling', async t => {
  const browser = browserAudio(t);
  const project = ctuScore({ version: 3, meter: { numerator: 4, denominator: 4 }, tracks: [{ voice: 'sine', events: [
    { step: 0, type: 'note', pitch: 10, octave: -1 },
    { step: 1, type: 'note', pitch: 4, octave: 0 },
    { step: 2, type: 'stop' },
  ] }] });
  const signatures = [];
  for (const capo of [0, 10]) {
    const engine = browser.engine();
    await engine.start({ ...project, capo });
    const context = browser.contexts.at(-1);
    browser.advanceTo(.1);
    const live = context.oscillators.map(node => ({ frequency: node.frequency.value, start: node.startedAt, stop: [...node.stops] }));
    engine.stop();
    await engine.exportWav({ ...project, capo });
    const offline = browser.offlineContexts.at(-1);
    signatures.push({ live, wavLength: offline.length, wav: offline.oscillators.map(node => ({ frequency: node.frequency.value, start: node.startedAt, stop: [...node.stops] })) });
  }
  assert.deepEqual(signatures[1], signatures[0]);
});
