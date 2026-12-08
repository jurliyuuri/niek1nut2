// Reproduce the small drum recording from the user-provided MuseScore render.
// No resampling, normalization, denoising, or new reverb is applied.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const studio = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = resolve(process.argv[2] ?? resolve(studio, '..', '冠光-drum.wav'));
const destination = resolve(studio, 'dist/assets/percussion/crown-low-floor-tom.wav');
const sourceSha256 = 'a39dfce893effc63eb8e02b4f31c8ab328d94ddd1b0a4b1de45f702734e4c6e2';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const original = await readFile(source);
if (sha256(original) !== sourceSha256) throw new Error('The source recording does not match 冠光-drum.wav.');
if (original.toString('ascii', 0, 4) !== 'RIFF' || original.toString('ascii', 8, 12) !== 'WAVE') {
  throw new Error('Expected a RIFF WAVE recording.');
}

let format;
let audio;
for (let offset = 12; offset + 8 <= original.length;) {
  const name = original.toString('ascii', offset, offset + 4);
  const size = original.readUInt32LE(offset + 4);
  const start = offset + 8;
  if (start + size > original.length) throw new Error('The source recording is truncated.');
  if (name === 'fmt ') format = original.subarray(start, start + size);
  if (name === 'data') audio = original.subarray(start, start + size);
  offset = start + size + (size % 2);
}
if (!format || format.length < 16 || !audio
  || format.readUInt16LE(0) !== 3 || format.readUInt16LE(2) !== 2
  || format.readUInt32LE(4) !== 44100 || format.readUInt16LE(14) !== 32) {
  throw new Error('Expected stereo 44.1 kHz float32 WAV audio.');
}

const rate = 44100;
const channels = 2;
const frames = Math.round(1.6 * rate);
const attackFade = Math.round(0.0005 * rate);
const releaseFade = Math.round(0.02 * rate);
if (audio.length < frames * channels * 4) throw new Error('The isolated hit is missing.');
const result = Buffer.alloc(44 + frames * channels * 2);
result.write('RIFF', 0);
result.writeUInt32LE(result.length - 8, 4);
result.write('WAVEfmt ', 8);
result.writeUInt32LE(16, 16);
result.writeUInt16LE(1, 20);
result.writeUInt16LE(channels, 22);
result.writeUInt32LE(rate, 24);
result.writeUInt32LE(rate * channels * 2, 28);
result.writeUInt16LE(channels * 2, 32);
result.writeUInt16LE(16, 34);
result.write('data', 36);
result.writeUInt32LE(result.length - 44, 40);
let peak = 0;
for (let frame = 0; frame < frames; frame++) {
  const fade = Math.min(1, frame / (attackFade - 1), (frames - frame - 1) / (releaseFade - 1));
  for (let channel = 0; channel < channels; channel++) {
    const sample = audio.readFloatLE((frame * channels + channel) * 4) * fade;
    if (!Number.isFinite(sample) || Math.abs(sample) >= 1) throw new Error('Unexpected source audio level.');
    peak = Math.max(peak, Math.abs(sample));
    result.writeInt16LE(Math.round(sample * (sample < 0 ? 32768 : 32767)), 44 + (frame * channels + channel) * 2);
  }
}
await mkdir(dirname(destination), { recursive: true });
await writeFile(destination, result);
console.log(JSON.stringify({ destination, bytes: result.length, duration: frames / rate,
  sampleRate: rate, channels, peak, sha256: sha256(result) }, null, 2));
