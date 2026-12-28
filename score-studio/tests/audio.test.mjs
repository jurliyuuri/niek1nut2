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
function browserAudio(t, { suspended = false, deferSamples = false, deferFetch = false } = {}) {
  const contexts = [];
  const offlineContexts = [];
  const pendingResumes = [];
  const pendingSamples = [];
  const pendingFetches = [];
  const fetchWaiters = [];
  const fetches = [];
  let reportSampleRequest;
  const sampleRequested = new Promise(resolve => { reportSampleRequest = resolve; });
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
      for (const key of ['gain', 'frequency', 'playbackRate', 'Q', 'threshold', 'knee', 'ratio', 'attack', 'release']) {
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
      this.sources = [];
      this.decoded = [];
      contexts.push(this);
    }
    createGain() { return new AudioNode(); }
    createDynamicsCompressor() { return new AudioNode(); }
    createBiquadFilter() { return new AudioNode(); }
    createBuffer(channels, length, sampleRate) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { length, sampleRate, duration: length / sampleRate, numberOfChannels: channels, getChannelData: channel => data[channel] };
    }
    decodeAudioData() {
      const buffer = this.createBuffer(1, this.sampleRate * 3, this.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.sin(i * Math.PI * 2 * 440 / buffer.sampleRate) * 0.4;
      this.decoded.push(buffer);
      reportSampleRequest();
      return deferSamples ? new Promise((resolve, reject) => pendingSamples.push({ resolve: () => resolve(buffer), reject })) : Promise.resolve(buffer);
    }
    createBufferSource() {
      const source = new AudioNode();
      source.loop = false;
      source.stops = [];
      source.start = time => { source.startedAt = time; };
      source.stop = time => source.stops.push(time);
      this.sources.push(source);
      return source;
    }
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
  t.mock.method(globalThis, 'fetch', async url => {
    fetches.push(String(url));
    for (const waiter of fetchWaiters) if (fetches.length >= waiter.count) waiter.resolve();
    const response = { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
    return deferFetch ? new Promise(resolve => pendingFetches.push(() => resolve(response))) : response;
  });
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
    fetches,
    sampleRequested,
    waitForFetches(count) {
      return fetches.length >= count ? Promise.resolve() : new Promise(resolve => fetchWaiters.push({ count, resolve }));
    },
    completeFetch(index) { pendingFetches.splice(index, 1)[0](); },
    engine() { const engine = new AudioEngine(); engines.push(engine); return engine; },
    resume() { for (const resolve of pendingResumes.splice(0)) resolve(); },
    loadSamples() { for (const pending of pendingSamples.splice(0)) pending.resolve(); },
    rejectSamples(error) { for (const pending of pendingSamples.splice(0)) pending.reject(error); },
    advanceTo(seconds) {
      for (const context of contexts) context.currentTime = seconds;
      for (const callback of [...timers.values()]) callback();
    },
  };
}

// Legacy 120 BPM converts to 3.2372 steps per ctu, which snaps to 3.25.
const legacyStepSeconds = 0.8093 / 3.25;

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
    meter: { numerator: 4, denominator: 4 },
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

test('the old tempo limit folds to the fastest allowed tempo and stops every voice within its grid interval', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  await engine.start(ctuScore({ tempo: 32, tracks: ['sine', 'soft', 'plucked'].map(voice => ({ voice, events: [
    { step: 0, type: 'note', pitch: 0, octave: 0 }, { step: 1, type: 'stop' },
  ] })) }));
  for (const oscillator of browser.contexts[0].oscillators) {
    closeTo(oscillator.stops[0] - oscillator.startedAt, 0.8093 / 8, 'short gate is not lengthened');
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

test('a single bar loops with local fractional timing, carried notes and exact gates', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  const note = (step, pitch) => ({ type: 'note', step, pitch, octave: 0 });
  const project = ctuScore({ version: 3, bars: 3, meter: { numerator: 3, denominator: 16 }, tracks: [
    { voice: 'sine', events: [note(1, 2), { type: 'stop', step: 1.5 + 1 / 3 }, note(2, 4), note(3, 7)] },
    { voice: 'sine', events: [note(0, 5), note(1.5, 6)] },
    { voice: 'sine', events: [note(0, 9), { type: 'stop', step: 1.5 }] },
    { voice: 'conga', events: [note(1, 0), note(3, 1)] },
  ] });
  const before = structuredClone(project);
  const times = [];
  await engine.start(project, { loopBar: 1, onTime: seconds => times.push(seconds) });
  const context = browser.contexts[0];
  assert.equal(context.decoded.length, 0, 'drum strikes outside the bar are not loaded or replayed');
  const [carried, replaced, fresh] = context.oscillators;
  assert.deepEqual(context.oscillators.map(o => o.frequency.value), [2, 6, 4].map(pitch => frequencyFor(pitch)));
  const start = carried.startedAt;
  const end = start + 1.5 * 0.16186;
  closeTo(carried.stops[0], start + 0.16186 / 3, 'triplet stop ends the carry-in');
  closeTo(replaced.startedAt, start, 'the onset at the bar line replaces the previous note');
  closeTo(fresh.startedAt, start + 0.5 * 0.16186, 'half-step attack');
  closeTo(replaced.stops[0], end, 'a long pitch stops at the bar line');
  closeTo(fresh.stops[0], end, 'the last note ends before the next bar');
  browser.advanceTo(end - 0.05);
  closeTo(context.oscillators[3].startedAt, end, 'the next cycle starts at the exact boundary');
  assert.equal(context.oscillators[3].frequency.value, carried.frequency.value);
  browser.advanceTo(end + 0.025);
  closeTo(times.at(-1), 0.025, 'the playhead wraps inside the viewed bar');
  assert.deepEqual(project, before, 'the score and whole-song loop setting stay intact');
});

test('bar zero respects mute and solo, and a silent bar keeps looping on the audio clock', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  const events = [{ type: 'note', step: 0, pitch: 0, octave: 0 }, { type: 'stop', step: 1 }];
  const project = ctuScore({ version: 3, bars: 2, tracks: [
    { voice: 'sine', events, solo: true },
    { voice: 'sine', events, solo: true, muted: true },
    { voice: 'sine', events },
  ] });
  await engine.start(project, { loopBar: 0 });
  const context = browser.contexts[0];
  assert.equal(context.oscillators.length, 1);
  const [first] = context.oscillators;
  browser.advanceTo(first.startedAt + 8 * 0.16186 - 0.08);
  assert.equal(context.oscillators.length, 2, 'the first bar already scheduled its next cycle');
  const times = [];
  const start = context.currentTime + 0.055;
  await engine.start(project, { loopBar: 1, onTime: value => times.push(value) });
  assert.ok(context.oscillators.every(oscillator => oscillator.disconnected), 'switching silences queued cycles');
  assert.equal(browser.timers.size, 1);
  browser.advanceTo(start + 8 * 0.16186 + 0.125);
  closeTo(times.at(-1), 0.125, 'a silent bar still drives the playhead');
  assert.equal(context.oscillators.length, 2);
  engine.stop();
  assert.equal(browser.timers.size, 0);
});

test('changing bars while samples load prevents stale playback and old clock callbacks', async t => {
  const browser = browserAudio(t, { deferSamples: true });
  const engine = browser.engine();
  const project = ctuScore({ version: 3, bars: 2, tracks: [
    { voice: 'piccolo', events: [{ type: 'note', step: 0, pitch: 0, octave: 0 }, { type: 'stop', step: 8 }] },
    { voice: 'sine', events: [{ type: 'note', step: 8, pitch: 2, octave: 0 }] },
  ] });
  const first = engine.start(project, { loopBar: 0, onTime: () => assert.fail('stale callback') });
  await browser.sampleRequested;
  await engine.start(project, { loopBar: 1 });
  browser.loadSamples();
  await first;
  assert.equal(browser.contexts[0].sources.length, 0);
  assert.equal(browser.contexts[0].oscillators.length, 1);
  assert.equal(browser.timers.size, 1);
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
  closeTo(context.oscillators[0].stops[0], context.oscillators[0].startedAt + legacyStepSeconds,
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
  closeTo(resumed[0].stops[0] - resumed[0].startedAt, 2 * legacyStepSeconds, 'two remaining eighth notes end at the following note');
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
  assert.equal(context.oscillators[0].startedAt, 7 * legacyStepSeconds);
  assert.equal(context.length, Math.ceil(8 * legacyStepSeconds * context.sampleRate));
  closeTo(context.oscillators[0].stops[0], 8 * legacyStepSeconds, 'the last note ends at the score boundary');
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

test('sampled strings and winds retain exact tuning, boundaries and sound choices in playback and WAV', async t => {
  const browser = browserAudio(t);
  for (const tuning of ['qing', 'guqin']) {
    const engine = browser.engine();
    const loading = [];
    const project = ctuScore({ version: 3, capo: 10, tuning, tracks: ['cavaquinho', 'piccolo', 'tin-whistle'].map(voice => ({
      voice, volume: 0.3, events: [
        { step: 0, type: 'note', pitch: 0, octave: 0 },
        { step: 2, type: 'stop' },
      ],
    })) });
    await engine.start(project, { onLoading: value => loading.push(value) });
    assert.deepEqual(loading, [true, false]);
    const live = browser.contexts.at(-1);
    assert.equal(live.oscillators.length, 0, 'sampled instruments do not use synthetic substitutes');
    assert.equal(live.sources.length, 3);
    for (const [index, source] of live.sources.entries()) {
      closeTo(source.playbackRate.value, frequencyFor(0, 0, tuning) / (440 * 2 ** (-7 / 12)), 'D4 sample is retuned to the exact reference');
      closeTo(source.stops[0] - source.startedAt, 2 * 0.16186, 'sample stops at the written stop');
      assert.equal(source.loop, index !== 0, 'only winds sustain by looping');
      if (source.loop) assert.ok(source.loopStart >= 0 && source.loopEnd > source.loopStart && source.loopEnd <= source.buffer.duration);
      const envelope = source.connections[0].gain.events;
      assert.equal(envelope.at(-1).value, 0);
      closeTo(envelope.at(-1).time, source.stops[0], 'sample envelope is silent at its event boundary');
    }
    await engine.exportWav(project);
    const offline = browser.offlineContexts.at(-1);
    assert.equal(offline.sources.length, 3);
    assert.equal(offline.oscillators.length, 0);
    for (const [index, source] of offline.sources.entries()) {
      assert.equal(source.playbackRate.value, live.sources[index].playbackRate.value);
      assert.equal(source.loop, live.sources[index].loop);
      assert.equal(source.startedAt, 0);
      closeTo(source.stops[0], 2 * 0.16186, 'export honors the same stop boundary');
    }
    engine.stop();
    assert.ok(live.sources.every(source => source.disconnected && source.stops.at(-1) === undefined), 'Stop immediately silences all sampled voices');
  }
});

test('wind samples sustain long notes and resume only their remaining duration', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  const project = ctuScore({ version: 3, bars: 8, tracks: [{ voice: 'tin-whistle', events: [
    { step: 0, type: 'note', pitch: 0, octave: 0 }, { step: 60, type: 'stop' },
  ] }] });
  await engine.start(project, { fromSeconds: 4 });
  const source = browser.contexts[0].sources[0];
  assert.equal(source.loop, true);
  closeTo(source.stops[0] - source.startedAt, 60 * 0.16186 - 4, 'held sample is gated for its remaining duration');
  assert.ok(source.stops[0] - source.startedAt > source.buffer.duration, 'loop sustains beyond the recorded sample length');
  engine.stop();
  await engine.start(project, { fromSeconds: 60 * 0.16186 });
  assert.equal(browser.contexts[0].sources.length, 1, 'resuming at the stop does not restart the sample');
});

test('sample previews use the selected voice and tuning and clean up when their source ends', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  await engine.preview({ pitch: 0, octave: 0 }, { voice: 'piccolo', tuning: 'guqin', volume: 0.5 });
  const source = browser.contexts[0].sources[0];
  assert.ok(source);
  closeTo(source.playbackRate.value, 301.89 / (440 * 2 ** (-7 / 12)), 'preview uses the selected tuning');
  closeTo(source.stops[0] - source.startedAt, 0.55, 'preview duration');
  const envelope = source.connections[0];
  source.onended();
  assert.equal(source.disconnected, true);
  assert.equal(envelope.disconnected, true);
  engine.stop();
  assert.equal(source.stops.length, 1, 'finished samples have left the active voice list');
});

test('short sampled notes keep their attack and fade inside the written gate', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  await engine.start(ctuScore({ version: 3, tempo: 8, tracks: [{ voice: 'piccolo', events: [
    { step: 0, type: 'note', pitch: 0, octave: 0 }, { step: 1 / 24, type: 'stop' },
  ] }] }));
  const source = browser.contexts[0].sources[0];
  closeTo(source.stops[0] - source.startedAt, 0.8093 / 8 / 24, 'shortest grid gate');
  const events = source.connections[0].gain.events;
  for (let i = 1; i < events.length; i++) assert.ok(events[i].time >= events[i - 1].time);
  assert.equal(events.at(-1).value, 0);
});

test('Stop cancels playback while samples are loading', async t => {
  const browser = browserAudio(t, { deferSamples: true });
  const engine = browser.engine();
  const loading = [];
  const pending = engine.start(ctuScore({ version: 3, tracks: [{ voice: 'cavaquinho', events: [
    { step: 0, type: 'note', pitch: 0, octave: 0 },
  ] }] }), { onLoading: value => loading.push(value) });
  await browser.sampleRequested;
  assert.deepEqual(loading, [true]);
  assert.equal(browser.contexts[0].sources.length, 0, 'no sound starts before loading finishes');
  engine.stop();
  browser.loadSamples();
  await pending;
  assert.equal(browser.contexts[0].sources.length, 0);
  assert.equal(browser.timers.size, 0);
  assert.deepEqual(loading, [true], 'an obsolete request does not change the current loading state');
});

test('Stop cancels a preview while its sample is loading', async t => {
  const browser = browserAudio(t, { deferSamples: true });
  const engine = browser.engine();
  const pending = engine.preview({ pitch: 2, octave: 0 }, { voice: 'cavaquinho' });
  await browser.sampleRequested;
  engine.stop();
  browser.loadSamples();
  await pending;
  assert.equal(browser.contexts[0].sources.length, 0);
});

test('a later Play request wins while an earlier sample load is pending', async t => {
  const browser = browserAudio(t, { deferSamples: true });
  const engine = browser.engine();
  const project = ctuScore({ version: 3, tracks: [{ voice: 'piccolo', events: [
    { step: 0, type: 'note', pitch: 0, octave: 0 },
  ] }] });
  const first = engine.start(project);
  await browser.sampleRequested;
  const second = engine.start({ ...project, tuning: 'guqin' });
  browser.loadSamples();
  await Promise.all([first, second]);
  const context = browser.contexts[0];
  assert.equal(context.sources.length, 1);
  closeTo(context.sources[0].playbackRate.value, 301.89 / (440 * 2 ** (-7 / 12)), 'only the newer tuning plays');
  assert.equal(browser.timers.size, 1);
});

test('a later preview wins when its sample finishes loading before an earlier selection', async t => {
  const browser = browserAudio(t, { deferFetch: true });
  const engine = browser.engine();
  const earlier = engine.preview({ pitch: 11, octave: 2 }, { voice: 'cavaquinho' });
  await browser.waitForFetches(1);
  const later = engine.preview({ pitch: 10, octave: 2 }, { voice: 'cavaquinho' });
  await browser.waitForFetches(2);
  browser.completeFetch(1);
  await later;
  const context = browser.contexts[0];
  assert.equal(context.sources.length, 1);
  closeTo(context.sources[0].playbackRate.value, frequencyFor(10, 2) / (440 * 2 ** ((96 - 69) / 12)), 'the latest selected note sounds as soon as it is ready');
  browser.completeFetch(0);
  await earlier;
  assert.equal(context.sources.length, 1, 'the earlier note is discarded when its slower load finishes');
});

test('sample loading failures clear the playback loading state and never start transport', async t => {
  const browser = browserAudio(t, { deferSamples: true });
  const engine = browser.engine();
  const loading = [];
  const pending = engine.start(ctuScore({ version: 3, tracks: [{ voice: 'tin-whistle', events: [
    { step: 0, type: 'note', pitch: 0, octave: 0 },
  ] }] }), { onLoading: value => loading.push(value) });
  await browser.sampleRequested;
  browser.rejectSamples(new Error('Test decoding failed'));
  await assert.rejects(pending, /decoded/i);
  assert.deepEqual(loading, [true, false]);
  assert.equal(browser.contexts[0].sources.length, 0);
  assert.equal(browser.timers.size, 0);
});

test('sampled conga keeps its three drum identities, ignores tuning and never repeats an earlier hit on resume', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  const project = ctuScore({ version: 3, tuning: 'guqin', tracks: [{ voice: 'conga', percussion: true, events: [
    { step: 0, type: 'note', pitch: 0, octave: 0 },
    { step: 1, type: 'note', pitch: 1, octave: 0 },
    { step: 2, type: 'note', pitch: 2, octave: 0 },
    { step: 4, type: 'stop' },
  ] }] });
  await engine.exportWav(project);
  const offline = browser.offlineContexts[0];
  assert.equal(offline.oscillators.length, 0);
  assert.equal(offline.sources.length, 3);
  assert.equal(new Set(offline.sources.map(source => source.buffer)).size, 3, 'each conga hit uses its own recording');
  for (const source of offline.sources) {
    assert.equal(source.playbackRate.value, 1, 'master tuning never shifts the percussion samples');
    assert.equal(source.loop, false);
  }
  closeTo(offline.sources[0].stops[0], 0.16186, 'the next hit gates its predecessor');
  closeTo(offline.sources[2].stops[0], 4 * 0.16186, 'the stop symbol gates the final hit');
  await engine.start(project, { fromStep: 3 });
  const live = browser.contexts.at(-1);
  assert.equal(live.sources.length, 0, 'resuming inside an old drum hit stays silent');
  await engine.preview({ pitch: 1, octave: 0 }, { voice: 'conga', tuning: 'qing', percussion: true });
  assert.equal(live.sources.length, 1);
  assert.equal(live.sources[0].playbackRate.value, 1);
  await engine.preview({ pitch: 3, octave: 0 }, { voice: 'conga', percussion: true });
  assert.equal(live.sources.length, 1, 'unmapped drums do not borrow a different conga sample');
  assert.equal(live.oscillators.length, 2, 'unmapped drums retain the existing percussion fallback');
});

test('layered low floor tom players share the recording and keep their levels in live playback and WAV', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  const drum = step => ({ step, type: 'note', pitch: 3, octave: -2 }); // MIDI 41
  const project = ctuScore({ version: 3, tuning: 'guqin', capo: 11, tracks: [
    { voice: 'conga', percussion: true, volume: .24, events: [drum(0), drum(2), { step: 4, type: 'stop' }] },
    { voice: 'conga', percussion: true, volume: .24, events: [drum(2), { step: 4, type: 'stop' }] },
  ] });
  await engine.exportWav(project);
  const offline = browser.offlineContexts[0];
  assert.equal(offline.oscillators.length, 0, 'tom hits use the supplied recording');
  assert.equal(offline.sources.length, 3);
  assert.equal(new Set(offline.sources.map(source => source.buffer)).size, 1, 'players share one decoded sample');
  assert.equal(offline.sources.filter(source => source.startedAt === 2 * .16186).length, 2, 'the additional player enters with the later hit');
  for (const source of offline.sources) {
    assert.equal(source.playbackRate.value, 1, 'neither tuning nor capo retunes the drum');
    assert.equal(source.loop, false);
    assert.ok(source.connections[0].gain.events.some(event => event.value === .24 * 3));
  }
  await engine.start(project, { fromStep: 2 });
  const live = browser.contexts.at(-1);
  assert.equal(live.sources.length, 2, 'both players enter together when resuming at a strike');
  assert.equal(live.oscillators.length, 0);
  closeTo(live.sources[0].startedAt, live.sources[1].startedAt, 'players stay synchronized');
});

test('sample loading and playback both exclude muted, non-solo and zero-volume tracks', async t => {
  const browser = browserAudio(t);
  const engine = browser.engine();
  const note = { step: 0, type: 'note', pitch: 0, octave: 0 };
  const loading = [];
  await engine.start(ctuScore({ version: 3, tracks: [
    { voice: 'cavaquinho', muted: true, events: [note] },
    { voice: 'piccolo', events: [note] },
    { voice: 'tin-whistle', solo: true, volume: 0, events: [note] },
    { voice: 'sine', solo: true, events: [note] },
  ] }), { onLoading: value => loading.push(value) });
  const context = browser.contexts[0];
  assert.equal(context.sources.length, 0);
  assert.equal(context.decoded.length, 0);
  assert.equal(context.oscillators.length, 1);
  assert.deepEqual(loading, [], 'inaudible samples do not show a loading state');
});
