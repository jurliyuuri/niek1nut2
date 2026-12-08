import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';

// Keep this revision fixed: the reference player uses this FluidR3_GM sample bank.
const revision = 'cbd6b6f6d1af89ebfb69402860741288f08ff8b7';
const repository = 'https://github.com/paulrosen/midi-js-soundfonts';
const upstream = `https://raw.githubusercontent.com/paulrosen/midi-js-soundfonts/${revision}/`;
const directory = new URL('../dist/assets/soundfonts/', import.meta.url);
const manifestUrl = new URL('manifest.json', directory);
const names = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const pitched = ['acoustic_guitar_steel', 'piccolo', 'whistle'];
const noteName = midi => `${names[midi % 12]}${Math.floor(midi / 12) - 1}`;
const paths = pitched.flatMap(instrument => Array.from({ length: 88 }, (_, index) =>
  `${instrument}-mp3/${noteName(index + 21)}.mp3`));
// Standard General MIDI: muted high conga, open high conga, low conga.
paths.push(...[62, 63, 64].map(midi => `percussion-mp3/${noteName(midi)}.mp3`));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

// Validate actual MPEG-1 Layer III frames, rather than trusting an .mp3 extension.
function validateMp3(bytes, path) {
  let offset = 0;
  if (bytes.subarray(0, 3).toString() === 'ID3') {
    offset = 10 + ((bytes[6] & 127) << 21) + ((bytes[7] & 127) << 14)
      + ((bytes[8] & 127) << 7) + (bytes[9] & 127);
  }
  const bitRates = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
  const sampleRates = [44100, 48000, 32000];
  for (let frame = 0; frame < 3; frame++) {
    const a = bytes[offset], b = bytes[offset + 1], c = bytes[offset + 2];
    const bitRate = bitRates[c >> 4], sampleRate = sampleRates[(c >> 2) & 3];
    if (offset + 4 >= bytes.length || a !== 255 || (b & 254) !== 250 || !bitRate || !sampleRate) {
      throw new Error(`Invalid MP3 frame in ${path}.`);
    }
    offset += Math.floor(144000 * bitRate / sampleRate) + ((c >> 1) & 1);
  }
  if (offset > bytes.length) throw new Error(`Truncated MP3 in ${path}.`);
}

async function fetchBytes(url) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${url}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if (attempt === 2) throw error;
      await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)));
    }
  }
}

await mkdir(directory, { recursive: true });
let previous;
try {
  previous = JSON.parse(await readFile(manifestUrl, 'utf8'));
  if (previous.source.revision !== revision) throw new Error('The existing soundfont manifest uses a different source revision.');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
const known = new Map((previous?.files || []).map(file => [file.path, file]));
const files = new Array(paths.length);
let next = 0;
let reused = 0;
let downloaded = 0;

await Promise.all(Array.from({ length: 6 }, async () => {
  while (next < paths.length) {
    const index = next++;
    const path = paths[index];
    const url = new URL(path, directory);
    const expected = known.get(path);
    let bytes;
    if (expected) {
      try {
        const existing = await readFile(url);
        if (existing.length === expected.bytes && hash(existing) === expected.sha256) {
          validateMp3(existing, path);
          bytes = existing;
          reused++;
        }
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    if (!bytes) {
      bytes = await fetchBytes(`${upstream}FluidR3_GM/${path}`);
      validateMp3(bytes, path);
      if (expected && (bytes.length !== expected.bytes || hash(bytes) !== expected.sha256)) {
        throw new Error(`The immutable upstream sample no longer matches its recorded hash: ${path}`);
      }
      await mkdir(new URL('./', url), { recursive: true });
      const temporary = new URL(`${url.href}.tmp`);
      await writeFile(temporary, bytes);
      await rename(temporary, url);
      downloaded++;
    }
    files[index] = { path, bytes: bytes.length, sha256: hash(bytes) };
  }
}));

const manifest = {
  formatVersion: 1,
  source: { repository, revision, directory: 'FluidR3_GM' },
  license: 'CC-BY-3.0-US',
  files,
};
await writeFile(manifestUrl, `${JSON.stringify(manifest, null, 2)}\n`);
await writeFile(new URL('README.md', directory), `# FluidR3_GM instrument samples

These unmodified MP3 recordings come from [paulrosen/midi-js-soundfonts](${repository}), revision \`${revision}\`, directory \`FluidR3_GM\`. This is the sample bank used by ABCJS 6.2.0, including the player at https://abc.rectanglered.com/ when inspected on 2026-12-08.

FluidR3 SoundFont: **Frank Wen and contributors**. Pre-rendered MIDI.js soundfont conversion: **Benjamin Gleitzman**. ABCJS-compatible distribution and percussion: **Paul Rosen**.

The [upstream README](${repository}/blob/${revision}/README.md) licenses the FluidR3_GM recordings under [Creative Commons Attribution 3.0 United States](https://creativecommons.org/licenses/by/3.0/us/) ([legal code](https://creativecommons.org/licenses/by/3.0/us/legalcode)). You may share and adapt them, including commercially, subject to that license's attribution and other terms. The repository's separate MIT software notice is retained in [LICENSE-MIT.txt](LICENSE-MIT.txt). It does not replace the recordings' stated Creative Commons license.

## Included instruments

| Studio name | General MIDI source | Samples |
| --- | --- | --- |
| 金糸琴 — cavaquinho | Acoustic steel guitar, program 25 (zero based) | MIDI 21–108, A0–C8 |
| 小横笛 — piccolo | Piccolo, program 72 | MIDI 21–108, A0–C8 |
| 金縦笛 — tin whistle | Whistle, program 78 | MIDI 21–108, A0–C8 |
| 高鼓 — conga | Percussion | 62/D4: muted high; 63/Eb4: open high; 64/E4: low |

The cavaquinho and tin whistle sounds are General MIDI approximations. The bundled MP3 bytes are unchanged. The studio retunes playback for its notation and master tuning and may loop sustained woodwind audio at runtime; those treatments do not alter these source files.

## Reproduction

Run \`node scripts/vendor-soundfonts.mjs\` from \`score-studio\` (Node 22 or newer). The script uses six concurrent downloads from the immutable revision, checks MP3 frame headers, and records SHA-256 digests and byte sizes in [manifest.json](manifest.json). Files matching the manifest are reused; downloaded replacements must match their recorded hashes. The entire bank is ${files.reduce((sum, file) => sum + file.bytes, 0).toLocaleString('en-US')} bytes across ${files.length} samples. Browser playback loads only the samples it needs from this local directory.

[Readable sound credits](credits.html)
`);
await writeFile(new URL('LICENSE-MIT.txt', directory), `Copyright (C) 2012 Benjamin Gleitzman (gleitz@mit.edu)

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
`);
await writeFile(new URL('credits.html', directory), `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Sound credits — Score Studio</title>
  <style>
    @font-face { font-family: Linzklar; src: url('../linzklar_rounded.woff') format('woff'); font-display: swap; }
    * { box-sizing: border-box; }
    body { margin: 0 auto; max-width: 46rem; padding: 2rem 1.25rem 4rem; color: #25382e; background: #f7f7f0; font: 1rem/1.65 system-ui, sans-serif; }
    h1 { line-height: 1.2; } h2 { margin-top: 2rem; font-size: 1.2rem; }
    a { color: #2e653e; text-underline-offset: .15em; }
    ul { padding-left: 1.4rem; } li { margin: .5rem 0; }
    .glyph { font-family: Linzklar, sans-serif; font-size: 1.15em; }
  </style>
</head>
<body>
  <a href="../../">← Back to the studio</a>
  <h1>Sound credits</h1>
  <p>The studio's sampled instruments use the <strong>FluidR3_GM</strong> sound bank, created by <strong>Frank Wen and contributors</strong>, converted for MIDI.js by <strong>Benjamin Gleitzman</strong>, and distributed for ABCJS by <strong>Paul Rosen</strong>.</p>
  <ul>
    <li><span class="glyph">金糸琴</span> — Cavaquinho, using acoustic steel guitar samples.</li>
    <li><span class="glyph">小横笛</span> — Piccolo.</li>
    <li><span class="glyph">金縦笛</span> — Tin whistle, using General MIDI whistle samples.</li>
    <li><span class="glyph">高鼓</span> — Conga, with muted high, open high, and low drum samples.</li>
  </ul>
  <p>Cavaquinho and tin whistle use General MIDI approximations. The original sample files are unchanged. The studio retunes their playback for its master tuning and notation, and extends sustained woodwind tones by looping the recorded sound.</p>
  <h2>License and source</h2>
  <p>The recordings are distributed under <a href="https://creativecommons.org/licenses/by/3.0/us/">Creative Commons Attribution 3.0 United States</a>. See the <a href="https://creativecommons.org/licenses/by/3.0/us/legalcode">full license</a> and the <a href="${repository}/blob/${revision}/README.md">upstream attribution and license information</a>.</p>
  <p>The repository's separate <a href="LICENSE-MIT.txt">MIT software notice</a> is also included. See the <a href="README.md">sample inventory and reproduction notes</a> for further details.</p>
</body>
</html>
`);
console.log(`Verified ${files.length} MP3 samples: ${downloaded} downloaded, ${reused} reused (${files.reduce((sum, file) => sum + file.bytes, 0)} bytes).`);
