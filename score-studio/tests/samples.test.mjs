import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { sampleSpec } from '../dist/samples.js';

let moduleId = 0;
const freshLibrary = () => import(`../dist/samples.js?test=${++moduleId}`);
const request = (voice, midi) => ({ note: { pitch: (midi - 62 + 120) % 12, octave: Math.floor((midi - 62) / 12) }, options: { voice, percussion: voice === 'conga' } });
function buffer(channels = 2, length = 96000, sampleRate = 32000) {
  const data = Array.from({ length: channels }, () => new Float32Array(length));
  return { numberOfChannels: channels, length, sampleRate, duration: length / sampleRate, getChannelData: channel => data[channel] };
}
function context() {
  return {
    decodes: 0,
    createBuffer: buffer,
    async decodeAudioData(bytes) {
      this.decodes++;
      assert.equal(bytes.byteLength, 8);
      const decoded = buffer();
      for (let channel = 0; channel < 2; channel++) {
        const data = decoded.getChannelData(channel);
        for (let i = 0; i < data.length; i++) data[i] = Math.sin(i * 2 * Math.PI * 522 / decoded.sampleRate + channel * .3) * .25;
      }
      this.original = decoded;
      return decoded;
    },
  };
}
function mockFetch(t, implementation) {
  const original = globalThis.fetch;
  globalThis.fetch = implementation;
  t.after(() => { globalThis.fetch = original; });
}
const success = () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });

test('every shipped instrument recording matches the pinned sample manifest', async () => {
  const root = new URL('../dist/assets/soundfonts/', import.meta.url);
  const manifest = JSON.parse(await readFile(new URL('manifest.json', root), 'utf8'));
  assert.equal(manifest.files.length, 267);
  const files = new Set(manifest.files.map(file => file.path));
  for (const file of manifest.files) {
    const bytes = await readFile(new URL(file.path, root));
    assert.equal(bytes.byteLength, file.bytes, file.path);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256, file.path);
  }
  for (const voice of ['cavaquinho', 'piccolo', 'tin-whistle', 'conga']) {
    for (let midi = voice === 'conga' ? 62 : 21; midi <= (voice === 'conga' ? 64 : 108); midi++) {
      const { note, options } = request(voice, midi);
      assert.ok(files.has(`${sampleSpec(note, options).id}.mp3`), `${voice} ${midi}`);
    }
  }
});

test('instrument samples use standard MIDI roots, exact conga identities, and no capo offset', () => {
  const steel = sampleSpec(request('cavaquinho', 62).note, { voice: 'cavaquinho', capo: 10 });
  assert.equal(steel.midi, 62);
  assert.match(steel.url, /acoustic_guitar_steel-mp3\/D4.mp3$/);
  for (const [midi, name] of [[62, 'D4'], [63, 'Eb4'], [64, 'E4']]) {
    const { note, options } = request('conga', midi);
    const spec = sampleSpec(note, { ...options, tuning: 'guqin', capo: 10 });
    assert.equal(spec.midi, midi);
    assert.match(spec.url, new RegExp(`percussion-mp3/${name}.mp3$`));
    assert.equal(spec.loop, false);
  }
  assert.equal(sampleSpec(request('conga', 60).note, { voice: 'conga' }), null);
  assert.equal(sampleSpec({ pitch: 0, octave: 0 }, { voice: 'soft' }), null);
  assert.equal(sampleSpec({ pitch: 0, octave: 0 }, { voice: 'piccolo', percussion: true }), null);
  assert.equal(sampleSpec(request('piccolo', 14).note, { voice: 'piccolo' }).midi, 21);
  assert.equal(sampleSpec(request('tin-whistle', 121).note, { voice: 'tin-whistle' }).midi, 108);
});

test('the supplied low floor tom uses its own recording without retuning or replacing congas', async () => {
  const { note, options } = request('conga', 41);
  const spec = sampleSpec(note, { ...options, tuning: 'guqin', capo: 11 });
  assert.equal(spec.midi, 41);
  assert.equal(spec.loop, false);
  assert.equal(spec.gain, 3);
  assert.match(spec.url, /percussion\/crown-low-floor-tom\.wav$/);
  const bytes = await readFile(new URL(spec.url));
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
  assert.equal(bytes.toString('ascii', 8, 12), 'WAVE');
  assert.equal(bytes.readUInt16LE(20), 1, 'uncompressed PCM');
  assert.equal(bytes.readUInt16LE(22), 2, 'both source channels retained');
  assert.equal(bytes.readUInt32LE(24), 44100);
  assert.equal(bytes.readUInt16LE(34), 16);
  assert.ok(bytes.length > 44 + 44100 * 4, 'the isolated hit retains over a second of decay');
  let peak = 0;
  for (let i = 44; i < bytes.length; i += 2) peak = Math.max(peak, Math.abs(bytes.readInt16LE(i)));
  assert.ok(peak > 2000 && peak < 4000, 'preserve the quiet original level for layered dynamics');
  assert.notEqual(spec.id, sampleSpec(request('conga', 62).note, options).id);
  assert.equal(sampleSpec(request('conga', 40).note, options), null);
  assert.equal(sampleSpec(request('conga', 42).note, options), null);
});

test('simultaneous playback reuses fetch and decoding, while offline contexts decode their own copy', async t => {
  const { loadSamples } = await freshLibrary();
  let fetches = 0;
  mockFetch(t, async () => { fetches++; return success(); });
  const live = context(), offline = context();
  const notes = [request('cavaquinho', 62), request('cavaquinho', 62)];
  const [first, second] = await Promise.all([loadSamples(live, notes), loadSamples(live, notes)]);
  assert.equal(fetches, 1);
  assert.equal(live.decodes, 1);
  assert.equal(first.values().next().value.buffer, second.values().next().value.buffer);
  await loadSamples(offline, notes);
  assert.equal(fetches, 1);
  assert.equal(offline.decodes, 1);
  assert.equal((await loadSamples(live, [request('sine', 62)])).size, 0);
  assert.equal(fetches, 1);
});

test('wind loops preserve the recorded attack and join both channels without a discontinuous seam', async t => {
  const { loadSamples } = await freshLibrary();
  mockFetch(t, async () => success());
  for (const voice of ['piccolo', 'tin-whistle']) {
    const ctx = context();
    const samples = await loadSamples(ctx, [request(voice, 72)]);
    const sample = samples.values().next().value;
    assert.equal(sample.loop, true);
    assert.ok(sample.loopStart > .3 && sample.loopEnd - sample.loopStart > 1);
    assert.ok(sample.loopEnd < sample.buffer.duration);
    const start = Math.round(sample.loopStart * sample.buffer.sampleRate);
    const end = Math.round(sample.loopEnd * sample.buffer.sampleRate);
    for (let channel = 0; channel < 2; channel++) {
      const source = ctx.original.getChannelData(channel);
      const result = sample.buffer.getChannelData(channel);
      assert.notEqual(result, source);
      assert.deepEqual(result.slice(0, start), source.slice(0, start));
      assert.equal(result[end - 1], source[start - 1]);
      assert.equal(result[start], source[start]);
      assert.ok(result.every(Number.isFinite));
    }
  }
});

test('HTTP and decoding failures are evicted so the next play can retry', async t => {
  const { loadSamples } = await freshLibrary();
  let fetches = 0;
  mockFetch(t, async () => { fetches++; return fetches === 1 ? { ok: false, status: 503 } : success(); });
  const ctx = context();
  const notes = [request('cavaquinho', 64)];
  await assert.rejects(loadSamples(ctx, notes), /503/);
  const decode = ctx.decodeAudioData;
  ctx.decodeAudioData = async () => { throw new Error('bad codec'); };
  await assert.rejects(loadSamples(ctx, notes), /decoded/);
  ctx.decodeAudioData = decode;
  const samples = await loadSamples(ctx, notes);
  assert.equal(samples.size, 1);
  assert.equal(fetches, 3);
  assert.equal(samples.values().next().value.buffer, ctx.original);
});
