# 連川 — 生行琴笛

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
- A note continues through blank cells until the next note or a **止** event on its instrument track. A new note replaces the sounding note, including when its pitch is unchanged. The end of the score or a loop boundary also ends the note.
- Sustains have no extra notation: there are no duration lines or fixed note-length controls. Erasing a note or **止** removes that event, so the preceding note may continue farther. Blank cells before the first note are silent.

The unit of time is **1 ctu = 0.8093 seconds**. The transport clock displays elapsed ctu using Arabic numerals. The tempo is the number of grid cells per ctu, written as **一ctu撃…**: a tempo of 5 gives each cell a duration of `1 / 5 ctu`, or `0.16186 seconds`.

The editor retains its 4/4 grouping of eight eighth-note cells per column. The supplied 2/4 song example establishes the tempo conversion; it does not change the editor's meter. With two grid cells per quarter note, `cellsPerCtu = quarterNoteBPM × 0.8093 / 30`. Thus **一ctu撃五** corresponds to approximately **185.35 quarter notes per minute** (`185.345360…` exactly for a rate of 5). These columns and subdivisions remain editor conventions.

Tuning remains anchored to the supplied frequencies in Hz. In ctu units, 清値声直 has `300.27 × 0.8093 = 243.008511` cycles per ctu, and 古琴声直 has `301.89 × 0.8093 = 244.319577` cycles per ctu. The localized description **{一}此撃2Ⅽ43於一ctu** uses the rounded value 243; it does not retune the reference pitch to exactly 243 cycles per ctu.

The supplied Linzklar Rounded font is bundled locally so the app does not rely on a third-party font request. Underlying note identity remains Unicode. The optional Unicode labels help compare the logograms with their conventional Chinese-character mappings.

## Features

- Plucked-string, soft-key, and sine voices synthesized with Web Audio.
- Precise frequency scheduling, looping, pause/resume, tempo, master/track volume, mute, and solo.
- Up to 16 bars and four monophonic instrument tracks.
- Click to write a note or **止**, or erase the event in a cell. Each track has at most one event per cell.
- Undo/redo for score and project changes.
- Local browser autosave; version 2 JSON project export and validated import. Version 2 saves note and **止** events rather than fixed note durations, and stores tempo as grid cells per ctu.
- WAV export at 44.1 kHz, stereo PCM16, using the same synthesizer and exact tuning as live playback. Export renders one exact score pass regardless of the loop setting.
- Keyboard: R I F K V , U E J D M C audition/select the twelve tones in chromatic order; arrows navigate cells; Enter writes; Delete/Backspace erases; Space plays/pauses; Ctrl/⌘ Z undoes; Shift Ctrl/⌘ Z redoes.

Editing pauses playback. Switching the viewed instrument does not pause it. Master volume can change live. A hidden browser tab pauses transport to avoid unreliable background scheduling. Audio starts only after a user gesture.

Autosave is per browser and origin, not cloud synchronization. Download a JSON project to move a score between the local app and hosted app. The first session contains a demo called “First light.” This version does not include recording, MIDI, sample instruments, arbitrary subdivisions, or canonical rhythm symbols.

Existing version 1 projects and browser saves remain readable. Their BPM is converted to cells per ctu, and their fixed note endings become **止** events wherever a following note does not already end the tone. This preserves the original notes, rests, and timing. The bundled demo is migrated the same way. A note ending at the score boundary needs no additional **止** cell. Saving an imported project produces version 2 JSON.

## Verification

```sh
npm run check
npm test
```

The automated checks cover pitch mapping and both tunings, octave relationships, project validation and migration, event boundaries, ctu conversion, transport timing and cancellation, sustained-note resume, solo/mute, and WAV format. For browser verification, check custom-font rendering, note and **止** editing, continuation through blank cells and column boundaries, octave prefixes, tuning selection, undo/redo, autosave reload, ctu clock and tempo, playback controls, WAV export, and responsive layout.

## Font credit

Linzklar Rounded (骨軸倉字), from [linmarn_font_project / yasusho](https://github.com/yasusho/linmarn_font_project).

Source supplied by the project owner: https://yasusho.github.io/linmarn_font_project/fonts/rounded/linzklar_rounded.woff

No font license is asserted or added by this project; the file is used as supplied for this application. See `dist/assets/FONT-SOURCE.txt` for its source and attribution.
