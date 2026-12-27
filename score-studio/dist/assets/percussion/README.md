# 冠光 drum recording

`crown-low-floor-tom.wav` is an isolated strike from the user-supplied `冠光-drum.wav`, supplied for incorporation into this project. The associated `冠光.mscz` uses MIDI percussion note **41 (low floor tom)**. Its saved audio settings identify the **MS Basic** soundfont and Muse Reverb. This asset retains the source recording's room tail; it is not a newly synthesized conga or a replacement for the FluidR3 conga recordings.

The existing 高鼓 voice uses this recording for MIDI 41 and keeps the original muted high, open high, and low conga recordings for MIDI 62–64. 我心常在汝 therefore keeps its existing conga sounds.

## Extraction

Run `node scripts/extract-crown-drum.mjs` from `score-studio` with the supplied `冠光-drum.wav` in the repository root. An alternative source path may be passed as the first argument. The script checks the source hash before writing the asset and needs no external packages.

- Source: stereo, 44,100 Hz, float32 WAV, 46.2 seconds.
- Extracted interval: 0.0–1.6 seconds, containing only the first strike; the next strike is at 3.2 seconds.
- Output: stereo, 44,100 Hz, 16-bit PCM WAV, 282,284 bytes.
- Changes: a 0.5 ms fade at the beginning, a 20 ms fade at the end, and PCM quantization. No normalization, resampling, denoising, or added reverb.
- Peak before quantization: 0.08538801968097687; playback uses the same gain of 3 as the bundled conga recordings.
- Source SHA-256: `a39dfce893effc63eb8e02b4f31c8ab328d94ddd1b0a4b1de45f702734e4c6e2`.
- Asset SHA-256: `b0b4352295c4c65f119e651f3a07116b201cdf2802668c4de7f4e0e1e87e4b17`.

## Arrangement approximation

The recording's first quiet roll strike, at 19.2 seconds (source bar 13, preset bar 7), has approximately 0.49 times the opening strike's amplitude. Isolated forte strikes at 28.8 and 30.4 seconds have approximately 2.44 times its amplitude. Their first 30 ms correlate with the opening strike at 0.998 after correcting the source player's sub-2 ms onset offsets.

The preset starts with two drum players. One plays at the start of bar 7, then another joins every half-bar until all five play at bar 9. Each player has volume 0.24. With sample gain 3 and master volume 0.7, two players produce approximately the original opening amplitude, and five produce 2.5 times that amplitude. This represents the crescendo using ordinary score parts without adding per-note dynamics to the editor.

The sixteenth-note tremolos are individual strikes every 0.2 seconds. The editor's existing note boundaries cut off each strike at the next one: the first 0.2 seconds retain 80.6% of the isolated strike's energy, so rolls sound somewhat drier than the reference recording's overlapping room tails. Quarter-note gates of 0.8 seconds retain 99.6%. This is an approximation of the supplied performance, rather than its full audio track playing behind the score.
