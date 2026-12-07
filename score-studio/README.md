# 生行琴笛 — Vertical score studio

A dependency-free Web DAW for a fictional vertical notation. Open the app, choose a tone, and click a score cell. Each instrument has its own monophonic score; up to four instruments play together.

## Run locally

```sh
cd score-studio
npm run dev
```

Open `http://127.0.0.1:4173`. Node.js 20 or later is sufficient. No dependency installation or build step is needed. The complete static app is in `dist/` and can also be served by any static web server.

## Notation and tuning

The ascending chromatic pitch classes are:

`一 犬 二 猫 三 混 叮 四 男 五 米 六`

- **清値声直:** 一 = 300.27 Hz.
- **古琴声直:** 一 = 301.89 Hz.
- Twelve-tone equal temperament: `frequency = reference × 2^((pitchIndex + 12 × octaveOffset) / 12)`.
- **下** before a tone lowers it by one octave; **上** raises it by one octave. Prefixes appear above the tone in vertical reading order. This editor repeats them for its optional two-octave offsets.
- Notes run top to bottom; successive columns run right to left.

Rhythm has not yet been specified for the fictional notation. The first version uses a provisional 4/4 editor grid: eight eighth-note cells per column, selectable lengths of half, one, two, or four beats, blank cells for silence, and a fine line for sustained cells. These lines and beat labels are editor aids, not claims about the notation's canonical rhythm symbols.

The supplied Linzklar Rounded font is bundled locally so the app does not rely on a third-party font request. Underlying note identity remains Unicode. The optional Unicode labels help compare the logograms with their conventional Chinese-character mappings.

## Features

- Plucked-string, soft-key, and sine voices synthesized with Web Audio.
- Precise frequency scheduling, looping, pause/resume, tempo, master/track volume, mute, and solo.
- Up to 16 bars and four monophonic instrument tracks.
- Click to write or erase; a new note replaces overlapping notes on that track.
- Undo/redo for score and project changes.
- Local browser autosave; JSON project export and validated import.
- WAV export at 44.1 kHz, stereo PCM16, using the same synthesizer and exact tuning as live playback. Export renders one pass plus the release tail regardless of the loop setting.
- Keyboard: A W S E D F T G Y H U J audition/select tones; arrows navigate cells; Enter writes; Delete/Backspace erases; Space plays/pauses; Ctrl/⌘ Z undoes; Shift Ctrl/⌘ Z redoes.

Editing pauses playback. Switching the viewed instrument does not pause it. Master volume can change live. A hidden browser tab pauses transport to avoid unreliable background scheduling. Audio starts only after a user gesture.

Autosave is per browser and origin, not cloud synchronization. Download a JSON project to move a score between the local app and hosted app. The first session contains a demo called “First light.” This version does not include recording, MIDI, sample instruments, arbitrary subdivisions, or canonical rhythm symbols.

## Verification

```sh
npm run check
npm test
```

The tests verify pitch mapping and both tunings, octave relationships, safe project import, overlap/bounds handling, transport timing and cancellation, sustained-note resume, solo/mute, and WAV format. Browser checks cover custom-font rendering, editing, octave prefixes, tuning selection, undo/redo, autosave reload, playback controls, export rendering, and responsive layout.

## Font credit

Linzklar Rounded (骨軸倉字), from [linmarn_font_project / yasusho](https://github.com/yasusho/linmarn_font_project).

Source supplied by the project owner: https://yasusho.github.io/linmarn_font_project/fonts/rounded/linzklar_rounded.woff

No font license is asserted or added by this project; the file is used as supplied for this application. See `dist/assets/FONT-SOURCE.txt` for its source and attribution.
