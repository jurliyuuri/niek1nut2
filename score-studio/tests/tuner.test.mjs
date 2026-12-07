import test from 'node:test';
import assert from 'node:assert/strict';
import { detectPitch, MicrophoneTuner, pitchForFrequency } from '../dist/tuner.js';

function tone(frequency, { sampleRate = 48000, amplitude = 0.3, harmonics = [1], offset = 0, length = 4096 } = {}) {
  return Float32Array.from({ length }, (_, i) => offset + amplitude * harmonics.reduce((sum, weight, harmonic) =>
    sum + weight * Math.sin(2 * Math.PI * frequency * (harmonic + 1) * i / sampleRate), 0));
}

test('detects pure tones across the supported range at common microphone sample rates', () => {
  for (const sampleRate of [44100, 48000, 96000]) {
    for (const frequency of [55, 75.0675, 150.135, 300.27, 301.89, 440, 600.54, 1201.08, 1995, 2000]) {
      const result = detectPitch(tone(frequency, { sampleRate, length: sampleRate > 48000 ? 8192 : 4096 }), sampleRate);
      assert.ok(result, `${frequency} Hz at ${sampleRate} Hz was detected`);
      assert.ok(Math.abs(1200 * Math.log2(result.frequency / frequency)) < 2,
        `${frequency} Hz at ${sampleRate} Hz: ${result.frequency} Hz`);
      assert.ok(result.confidence > 0.95);
    }
  }
});

test('follows the fundamental with strong harmonics and a DC offset', () => {
  for (const frequency of [110, 300.27, 600.54]) {
    const result = detectPitch(tone(frequency, { harmonics: [0.45, 1, 0.6, 0.2], offset: 0.2 }), 48000);
    assert.ok(result);
    assert.ok(Math.abs(1200 * Math.log2(result.frequency / frequency)) < 5);
  }
});

test('rejects silence, weak signals, noise, invalid samples, and out-of-range tones', () => {
  let seed = 419;
  const noise = Float32Array.from({ length: 4096 }, () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return (seed / 2 ** 32 - 0.5) * 0.5;
  });
  for (const input of [new Float32Array(4096), new Float32Array(4096).fill(0.3),
    tone(300.27, { amplitude: 0.001 }), noise, tone(30), tone(4000), new Float32Array(4096).fill(NaN)]) {
    assert.equal(detectPitch(input, 48000), null);
  }
  assert.equal(detectPitch([], 48000), null);
  assert.equal(detectPitch(tone(300.27), 0), null);
});

test('maps every chromatic pitch and negative octave using both exact tuning references', () => {
  for (const [tuning, reference] of [['qing', 300.27], ['guqin', 301.89]]) {
    for (let octave = -3; octave <= 3; octave += 1) {
      for (let pitch = 0; pitch < 12; pitch += 1) {
        const frequency = reference * 2 ** ((pitch + octave * 12) / 12);
        const result = pitchForFrequency(frequency, tuning);
        assert.equal(result.pitch, pitch);
        assert.equal(result.octave, octave);
        assert.equal(result.targetFrequency, frequency);
        assert.ok(Math.abs(result.cents) < 1e-10);
      }
    }
  }
});

test('cents distinguish sharp and flat input and wrap the octave correctly', () => {
  assert.ok(Math.abs(pitchForFrequency(300.27 * 2 ** (23 / 1200)).cents - 23) < 1e-10);
  assert.ok(Math.abs(pitchForFrequency(300.27 * 2 ** (-31 / 1200)).cents + 31) < 1e-10);
  const below = pitchForFrequency(300.27 * 2 ** (-75 / 1200));
  assert.equal(below.pitch, 11);
  assert.equal(below.octave, -1);
  assert.ok(Math.abs(below.cents - 25) < 1e-10);
  for (const invalid of [0, -1, NaN, Infinity, '300.27']) assert.equal(pitchForFrequency(invalid), null);
  assert.equal(pitchForFrequency(300.27, 'unknown'), null);
});

function browserMicrophone(t, { pendingResume = false } = {}) {
  const requests = [];
  const contexts = [];
  const timers = new Map();
  let timerId = 0;
  class AudioNode {
    connections = [];
    disconnected = false;
    connect(node) { this.connections.push(node); }
    disconnect() { this.disconnected = true; }
    getFloatTimeDomainData(samples) { samples.set(tone(300.27, { length: samples.length })); }
  }
  class AudioContext {
    sampleRate = 48000;
    closed = false;
    nodes = [];
    constructor() { contexts.push(this); }
    resume() { return pendingResume ? new Promise(resolve => { this.finishResume = resolve; }) : Promise.resolve(); }
    close() { this.closed = true; return Promise.resolve(); }
    createAnalyser() { const node = new AudioNode(); this.nodes.push(node); return node; }
    createMediaStreamSource() { const node = new AudioNode(); this.nodes.push(node); return node; }
  }
  const navigator = { mediaDevices: { getUserMedia(constraints) {
    return new Promise((resolve, reject) => requests.push({ constraints, resolve, reject }));
  } } };
  const originals = new Map();
  for (const [key, value] of Object.entries({ navigator, AudioContext })) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  t.mock.method(globalThis, 'setTimeout', callback => { timers.set(++timerId, callback); return timerId; });
  t.mock.method(globalThis, 'clearTimeout', id => timers.delete(id));
  t.after(() => {
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  function stream() {
    const listeners = new Map();
    const track = { stopped: false, stop() { this.stopped = true; },
      addEventListener(type, listener) { listeners.set(type, listener); },
      removeEventListener(type) { listeners.delete(type); } };
    return { track, listeners, getTracks: () => [track] };
  }
  return { requests, contexts, timers, stream };
}

test('listens locally on request and releases every resource when stopped', async t => {
  const browser = browserMicrophone(t);
  const tuner = new MicrophoneTuner();
  const statuses = [];
  const pitches = [];
  const started = tuner.start({ onStatus: status => statuses.push(status), onPitch: pitch => pitches.push(pitch) });
  assert.deepEqual(statuses, ['requesting']);
  assert.equal(browser.requests.length, 1);
  assert.equal(browser.requests[0].constraints.video, false);
  const stream = browser.stream();
  browser.requests[0].resolve(stream);
  assert.equal(await started, true);
  assert.deepEqual(statuses, ['requesting', 'listening']);
  assert.equal(pitchForFrequency(pitches[0].frequency).pitch, 0);
  assert.equal(browser.timers.size, 1);
  assert.equal(browser.contexts[0].nodes[0].connections.length, 0, 'microphone is not connected to speakers');
  tuner.stop();
  assert.equal(stream.track.stopped, true);
  assert.equal(browser.contexts[0].closed, true);
  assert.equal(browser.timers.size, 0);
  assert.ok(browser.contexts[0].nodes.every(node => node.disconnected));
  assert.deepEqual(statuses, ['requesting', 'listening', 'stopped']);
  tuner.stop();
  assert.equal(statuses.length, 3, 'repeated stop is harmless');
});

test('a stopped permission request never starts listening and stops its late stream', async t => {
  const browser = browserMicrophone(t);
  const tuner = new MicrophoneTuner();
  const statuses = [];
  const started = tuner.start({ onStatus: status => statuses.push(status) });
  tuner.stop();
  const stream = browser.stream();
  browser.requests[0].resolve(stream);
  assert.equal(await started, false);
  assert.equal(stream.track.stopped, true);
  assert.equal(browser.contexts[0].closed, true);
  assert.equal(browser.timers.size, 0);
  assert.deepEqual(statuses, ['requesting', 'stopped']);
});

test('a new request supersedes an older permission request without stopping its own stream', async t => {
  const browser = browserMicrophone(t);
  const tuner = new MicrophoneTuner();
  const first = tuner.start();
  const second = tuner.start();
  const oldStream = browser.stream();
  const newStream = browser.stream();
  browser.requests[1].resolve(newStream);
  assert.equal(await second, true);
  browser.requests[0].resolve(oldStream);
  assert.equal(await first, false);
  assert.equal(oldStream.track.stopped, true);
  assert.equal(newStream.track.stopped, false);
  tuner.stop();
  assert.equal(newStream.track.stopped, true);
});

test('stopping while audio resumes releases the microphone and suppresses late callbacks', async t => {
  const browser = browserMicrophone(t, { pendingResume: true });
  const tuner = new MicrophoneTuner();
  const started = tuner.start({ onPitch: () => assert.fail('must not analyse after stop') });
  const stream = browser.stream();
  browser.requests[0].resolve(stream);
  await Promise.resolve();
  tuner.stop();
  browser.contexts[0].finishResume();
  assert.equal(await started, false);
  assert.equal(stream.track.stopped, true);
  assert.equal(browser.contexts[0].closed, true);
});

test('permission denial gives a useful error and closes the audio context', async t => {
  const browser = browserMicrophone(t);
  const tuner = new MicrophoneTuner();
  const errors = [];
  const started = tuner.start({ onError: error => errors.push(error) });
  browser.requests[0].reject(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
  assert.equal(await started, false);
  assert.match(errors[0].message, /site settings/);
  assert.equal(browser.contexts[0].closed, true);
  assert.equal(browser.timers.size, 0);
});

test('a disconnected microphone stops analysis and releases its audio context', async t => {
  const browser = browserMicrophone(t);
  const tuner = new MicrophoneTuner();
  const statuses = [];
  const started = tuner.start({ onStatus: status => statuses.push(status) });
  const stream = browser.stream();
  browser.requests[0].resolve(stream);
  await started;
  stream.listeners.get('ended')();
  assert.equal(browser.contexts[0].closed, true);
  assert.equal(browser.timers.size, 0);
  assert.equal(stream.listeners.size, 0);
  assert.equal(statuses.at(-1), 'stopped');
});

test('a later analysis failure stops the microphone instead of leaving it open', async t => {
  const browser = browserMicrophone(t);
  const tuner = new MicrophoneTuner();
  const errors = [];
  const started = tuner.start({ onError: error => errors.push(error) });
  const stream = browser.stream();
  browser.requests[0].resolve(stream);
  await started;
  browser.contexts[0].nodes[0].getFloatTimeDomainData = () => { throw new Error('Device failed'); };
  [...browser.timers.values()][0]();
  assert.equal(stream.track.stopped, true);
  assert.equal(browser.contexts[0].closed, true);
  assert.equal(browser.timers.size, 0);
  assert.equal(errors[0].message, 'Device failed');
});
