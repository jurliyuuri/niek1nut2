# FluidR3_GM instrument samples

These unmodified MP3 recordings come from [paulrosen/midi-js-soundfonts](https://github.com/paulrosen/midi-js-soundfonts), revision `cbd6b6f6d1af89ebfb69402860741288f08ff8b7`, directory `FluidR3_GM`. This is the sample bank used by ABCJS 6.2.0, including the player at https://abc.rectanglered.com/ when inspected on 2026-12-08.

FluidR3 SoundFont: **Frank Wen and contributors**. Pre-rendered MIDI.js soundfont conversion: **Benjamin Gleitzman**. ABCJS-compatible distribution and percussion: **Paul Rosen**.

The [upstream README](https://github.com/paulrosen/midi-js-soundfonts/blob/cbd6b6f6d1af89ebfb69402860741288f08ff8b7/README.md) licenses the FluidR3_GM recordings under [Creative Commons Attribution 3.0 United States](https://creativecommons.org/licenses/by/3.0/us/) ([legal code](https://creativecommons.org/licenses/by/3.0/us/legalcode)). You may share and adapt them, including commercially, subject to that license's attribution and other terms. The repository's separate MIT software notice is retained in [LICENSE-MIT.txt](LICENSE-MIT.txt). It does not replace the recordings' stated Creative Commons license.

## Included instruments

| Studio name | General MIDI source | Samples |
| --- | --- | --- |
| 金糸琴 — cavaquinho | Acoustic steel guitar, program 25 (zero based) | MIDI 21–108, A0–C8 |
| 小横笛 — piccolo | Piccolo, program 72 | MIDI 21–108, A0–C8 |
| 金縦笛 — tin whistle | Whistle, program 78 | MIDI 21–108, A0–C8 |
| 高鼓 — conga | Percussion | 62/D4: muted high; 63/Eb4: open high; 64/E4: low |

The cavaquinho and tin whistle sounds are General MIDI approximations. The bundled MP3 bytes are unchanged. The studio retunes playback for its notation and master tuning and may loop sustained woodwind audio at runtime; those treatments do not alter these source files.

## Reproduction

Run `node scripts/vendor-soundfonts.mjs` from `score-studio` (Node 22 or newer). The script uses six concurrent downloads from the immutable revision, checks MP3 frame headers, and records SHA-256 digests and byte sizes in [manifest.json](manifest.json). Files matching the manifest are reused; downloaded replacements must match their recorded hashes. The entire bank is 5,486,579 bytes across 267 samples. Browser playback loads only the samples it needs from this local directory.

[Readable sound credits](credits.html)
