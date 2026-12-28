# 連川 — 生行琴笛

A browser music studio for a fictional vertical notation. Compose with logograms, import or export ABC scores, identify a sung or played note with the microphone tuner, and render a WAV using either exact tuning.

**[Open the studio on GitHub Pages](https://jurliyuuri.com/niek1nut2/)**

## Run locally

```sh
cd score-studio
npm run dev
```

Open `http://127.0.0.1:4173`. Node.js 20 or later is sufficient to serve the committed static application in `dist/`. Its font and abcjs library are bundled locally; normal use needs no third-party asset requests or build step.

For dependency maintenance, run `npm ci`, then `npm run vendor` to reproduce the pinned abcjs browser module. The library's license is included under `dist/vendor/`.

## GitHub Pages

The [publishing workflow](../.github/workflows/pages.yml) checks JavaScript syntax and runs the test suite before deploying the contents of `score-studio/dist/`. Changes under `score-studio/` or to the workflow on `main` publish automatically. To publish again without a new commit, open **Actions → Publish score studio → Run workflow** on GitHub.

The repository's **Settings → Pages → Source** must be **GitHub Actions**. The site inherits the account's `jurliyuuri.com` domain and enforces HTTPS. All app assets and example paths are relative, so the studio works at the repository URL without a build or renamed folders. The HTTPS site supports the microphone tuner; visitors grant microphone access only when they start listening.

Browser autosaves belong to the website where they were created. To move a score from the earlier hosted site or localhost, download its JSON backup there, then use **Load data → Project JSON** on GitHub Pages. The older interface calls these actions **Save project** and **Open**.

## Finding your files and samples

- **Load preset samples** opens `jamata`, `我心常在汝`, `冠光`, `机戦之歌` or `机戦之歌加冠光`.
- **Load data:** choose a saved project JSON, or switch to ABC notation to paste a score or choose an ABC file.
- **Export:** download ABC notation, WAV audio, or a complete editable JSON backup.

The tuner and Quick guide remain separate. The guide starts with the essentials; longer explanations expand by topic. Loading a score asks before replacing the current session and can be undone.

## Notation and time

Choose the master tuning with **声直** in the header. It applies to every instrument and is saved with the project.

The twelve ascending chromatic pitch classes are:

`一 犬 二 猫 三 混 叮 四 男 五 米 六`

- 清値声直: 一 = **300.27 Hz**.
- 古琴声直: 一 = **301.89 Hz**.
- Twelve-tone equal temperament: `frequency = reference × 2^((pitchIndex + 12 × octaveOffset) / 12)`.
- 下 lowers a tone one octave; 上 raises it. Repeated prefixes support offsets from −4 to +4 octaves.
- Read each column from top to bottom, then continue to the left. A shared bar number groups columns belonging to the same bar.
- A tone continues through unmarked cells until the next note or **止** on that track. Repeating a pitch attacks it again. Score and loop boundaries also end the tone.
- Erasing a note or 止 removes that event and can extend the preceding tone. Initial blank cells are silent. Sustains have no duration lines.

Displayed integers follow the [Linzklar grammar](https://github.com/sozysozbot/linzklar_and_pmcp_paper_dictionary/blob/master/vivliostyle/6_03_grammar_linzklar.html#L1167-L1195) and the [Cerke number formatter](https://github.com/jurliyuuri/cerke_online_alpha/blob/4028221235e532dbbe59812a2439237acdfdc087/src/to_digits.ts#L12). Zero is 無 and negatives start with 下. The studio writes 125 as 百二十五, 243 as 二百四三, 1,000 as 十百 and 10,000 as 万. The labels use Unicode logograms in Linzklar Rounded. Numeric control values, keyboard shortcuts and saved scores keep their original forms.

**1 ctu = exactly 0.8093 seconds.** The clock rounds to hundredths and uses the short form before 片. For example, 12.57 displays as 十二 ctu 五七片, 12.05 as 十二 ctu 五片 and 12.00 as 十二 ctu.

The tempo, written 一ctu撃…, always counts eighth-note units per ctu, independently of the displayed grid resolution or meter:

`tempo = quarterNoteBPM × 0.8093 / 30`

A tempo of 5 gives an eighth note `0.16186 seconds` and corresponds to `185.345360…` quarter notes per minute. Finer grid cells divide this unit; they do not change the tempo's meaning.

Click **一ctu撃** to choose one of 17 tempos. The first page runs from 2 to 4 in quarter steps. Each whole unit below 4 is a filled circle, with a partial circle for the remaining fraction. New scores start at 2.5 (two circles and a semicircle). The second page runs from 四 to 八 in half steps, written 四, 四加半, 五 and so on. 四 appears on both pages. Hover over a tempo for its BPM.

When opening a saved score, preset or ABC file, the studio first doubles tempos below 2 or halves tempos above 8 until they are in range. It then chooses the closest tempo by ratio. The boundary between consecutive choices is their geometric mean `√(a × b)`, with exact ties going to the faster choice. This changes playback speed and exported tempo while keeping note positions and lengths in the score.

The tuning descriptions use rounded cycles per ctu. Exact values are `243.008511` for 清値声直 and `244.319577` for 古琴声直. They do not replace the supplied Hz references.

## Scores and editing

- Up to **256 bars and 32 monophonic tracks**, playing together.
- The playback controls omit the time signature. JSON projects retain their meter, with numerator 1–16 and denominator 2, 4, 8, or 16. ABC import pairs bars of 2/4 as described below.
- Onsets at multiples of 1/48 of an eighth note (1/384 of a whole note), including the midpoint of the finest grid row.
- **Automatic** chooses the number of rows per bar separately for each 連川, using that part's notes, stops and dividers. All parts share the meter and playback clock. Sixteenth, triplet, and thirty-second grid choices add editing positions without hiding existing events.
- The paper adjusts row height to the screen. If a bar would make the symbols too small, it continues in adjacent columns under the same heading. Playback scrolls horizontally only. Resizing preserves note timing and keeps both halves of a split cell together.
- Long scores show up to sixteen bars per page, fewer for dense subdivisions. Earlier/Later controls navigate pages; playback follows the score.
- Plucked, soft-key, pure-tone, and basic percussion synthesis. Percussion is an approximation, not a General MIDI sound library.
- Tempo, loop, pause/resume, track/master volume, mute, solo, and undo/redo.
- Browser-local autosave and validated JSON project import/export. Version 1 and 2 projects migrate to version 3 without changing their notes, rests, or timing. Older browser save keys remain available.
- WAV export: one exact score pass, 44.1 kHz stereo PCM16, with the selected tuning and track settings. Rendering is limited to ten minutes.

Hover over a cell to preview an edit in amber. **筆** shows the selected pitch or 止, even when you change pitches or octaves with the keyboard. **Erase** shows the cell or half that will become blank. **Split** shows the new divider or the single cell that will remain after joining. Moving away leaves the score unchanged.

Choose **Split**, then click one cell in the active part. The divider slopes down to the right at 70°. The right half plays first and keeps the original symbol. The left half starts halfway through the cell. Leave it blank to sustain the sound, or enter a note or 止. Splitting returns to Write. Up and Down follow both halves in playback order.

Choose **Split** again and click either half to join them. If the left half contains a symbol, the preview stays visible while you confirm or cancel. Undo restores both halves. A finer grid can show the midpoint as an ordinary row boundary. Autosave, JSON and unchanged studio ABC exports remember the divider even when both halves are blank.

Editing notes pauses playback. Splitting an empty or occupied cell and switching the viewed track keep playback running. Hiding the page pauses playback and stops microphone access. Browser saves are local to the browser and origin. Download JSON for a complete editable backup.

### Comparing parts

Select one bar heading, such as **三位隊**, and choose **目全声連** beside **Copy**. Each column shows one part, starting on the right in sidebar order. The dark header marks the active part. Each row represents the same instant across all parts. Split halves appear on successive rows, with extra rows only where needed. The numbers at the right mark the beats.

Hover over a row to see held pitches in lighter ink, including notes carried over from the previous bar. Use the left arrow for the next bar and the right arrow for the previous one. Close with **×** or **Esc** to return to your original selection. This view is read-only.

Press **Space** or the play button in **目全声連** to loop the displayed bar. The highlighted row follows the sound across all parts. Space pauses and resumes the bar. Changing bars while playing starts the newly displayed bar from its beginning. Mute and solo still apply. Opening this view pauses the full score, preserving its position and loop setting. Closing the view stops the bar loop.

### Repeating music

- Click a bar heading such as **四位隊** to select the entire bar. Drag across headings to select several bars.
- Choose **Select** to drag across cells, even across a bar line. Either half of a split cell can be an endpoint. **Shift-click** extends from the original selection, including after navigating to another page.
- Click **Copy** or press **⌘/Ctrl+C**. Hover to preview and click each destination heading or starting cell to paste. You can switch parts between placements. Extra bars are added as needed, up to the score limit.
- You can also use the arrow keys to preview a destination and **⌘/Ctrl+V** to paste at the cursor. Click **Done** to finish pasting. **Esc** cancels pasting and clears the selection. If **Select** (手) is active, it stays active so you can select another phrase.

Hover over a destination to preview the paste in amber. The preview includes blank cells, splits, and any note or 止 needed to preserve the following music. Finer rhythms fit into the existing rows from right to left so the pointer stays on the same cell. Moving away clears the preview. When replacing music, the preview stays visible until you choose **Replace** or **Cancel**.

The clipboard stays in the editor. Copying keeps the sounding pitches, stops, rests and musical timing across different grids. A held tone at either end can require a note or 止 at the boundary. The editor asks before replacing existing symbols inside a passage. Each placement and any bars it adds can be undone together with **⌘/Ctrl+Z**.

### Keyboard and tone palette

Open the keyboard icon beneath the palette to see the editing shortcuts and the pitches assigned to the physical keys at the current octave. The map stays available when **Show key labels** is off. Press **Esc** to close the dialog.

With **筆** active, the mini palette beside it offers all twelve pitches from 一 through 六 and a separate 止. Choose a pitch to hear it in the pen's current octave, then click a score cell to write it. **上** and **下** shift the pen, full palette and keyboard together, just like **1** and **5**. You can shift octaves while 止 is selected and the next pitch will use the new octave.

Keyboard: the nine QWERTY columns from **Q–A–Z** through **O–L–.** select/audition the corresponding 左豊右貧 tones, including their written octaves. Press **1** or click **Raise octave** to shift the whole palette and its keyboard bindings up one octave; **5** or **Lower octave** shifts them down. For example, F plays 二 at Octave 0, 上二 at Octave +1, and 下二 at Octave −1. The shift carries across all palette views; choosing a note does not change it. Arrows navigate cells, Enter writes, Delete/Backspace erases, Space plays/pauses, and Ctrl/⌘ Z undoes (Shift redoes).

The default bindings at Octave 0 are:

| Keys, top to bottom | Tones, top to bottom |
| --- | --- |
| Q A Z | 上四 上五 上六 |
| W S X | 上一 上二 上三 |
| E D C | 四 五 六 |
| R F V | 一 二 三 |
| T G B | 下四 下五 下六 |
| Y H N | 上犬 上猫 上混 |
| U J M | 叮 男 米 |
| I K , | 犬 猫 混 |
| O L . | 下叮 下男 下米 |

Bindings follow physical QWERTY key positions. The Shift modifier keeps the same note; text fields, open dialogs, IME composition, and Ctrl/⌘/Alt combinations do not trigger tone or octave shortcuts. Holding an octave key does not repeatedly shift. Key hints follow the shifted pitches and octaves in all three views. Uncheck **Show key labels** below the palette to hide them while keeping the keyboard bindings active. This display preference is remembered in the browser and applies to every palette view.

The tone palette offers three views: **傾道**, a horizontally scrollable chromatic row spanning five consecutive octaves (下下一 through 上上六 at Octave 0); **左豊右貧**, five three-note columns on the left and four on the right; and **声網**, an 8×8 square grid. In 声網, moving down raises the pitch by a whole tone and moving left raises it by a perfect fourth, from 下下混 at the upper right to 上上叮 at the lower left at Octave 0. The octave buttons shift all three views and the selected note together, up to four octaves in either direction. This changes palette input only, leaving the score and capo untouched. Notes outside the supported sounding range are disabled. The octave shift starts at zero when the page opens; layout choice is remembered in this browser separately from the score.

Browsers supporting [customizable selects](https://developer.mozilla.org/en-US/docs/Learn_web_development/Extensions/Forms/Customizable_select) use the field's font in the open menu, including Linzklar for 軟平琴 and 正清笛. Closing the palette, grid or instrument menu returns keyboard control to the score. Other browsers retain the system picker, which may use the system font.

### MIDI keyboard

Choose **MIDI** below the palette and allow MIDI access when prompted. Use a browser with [Web MIDI](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/requestMIDIAccess) over HTTPS or localhost. The button turns green when connected. Choose **MIDI** again to disconnect or cancel a pending request. Connecting a keyboard after enabling MIDI also works.

A press previews the pitch and switches to **筆**. The last pressed note stays selected after release. Click a cell to write it. The studio accepts notes on all channels and ignores controllers, releases, hidden tabs and open dialogs. It listens locally without sending messages to the device or requesting SysEx. For paired DAW and MIDI ports such as the Launchpad Mini MK3, it uses the MIDI port to avoid duplicate presses.

MIDI follows the ABC pitch reference. At capo 無, D4 (62) selects 一, C4 (60) selects 下米, E4 (64) selects 二 and G4 (67) selects 混. A capo changes the written pitch on melodic parts while preserving the sounding key. The keyboard uses its own octave independently of the QWERTY octave buttons.

## Global capo

Click **capo 無** (or the current number) beside the score title to open a compact balloon. Choose 0–11 semitones manually or use **Find best**. Escape, moving focus away, or clicking outside dismisses it. The control rewrites pitched notation relative to the raised reference and preserves every existing sounding pitch, rhythm, and percussion event. Written semitones equal stored sounding semitones minus the capo, including octave carry. Palette input and the tuner use the same relative notation. Entering a note adds the capo back before storing or auditioning it. Notes outside the supported sounding range are disabled in the palette.

**Find best** scores all twelve settings across every pitched track. Each note attack earns **+2** if written as 一, 二, 三, 四 or 五; **+1** if written as 六; otherwise **0**. Note duration, rests, mute and solo do not change the result, and percussion is excluded. Ties retain the current capo when possible; otherwise the lowest setting wins. Empty scores retain their capo.

New ABC imports automatically select the highest-scoring capo. Saved JSON and unchanged app-exported ABC retain their chosen setting, including 0. Older saved projects default to capo 0. Playback, WAV and the standard ABC note body keep the original sounding pitches; the ABC metadata comment retains the capo for reimport. Manual changes and Find best are undoable.

## Instrument sounds

Choose an instrument under **声質**. **高鼓** plays the sampled conga and low floor tom. **機鼓** plays synthesized drums. Both use MIDI channel 10 in ABC and ignore the capo. The other six instruments play pitched notes. Older projects that used the Percussion checkbox with 機値琴, 軟平琴 or 正清笛 now show 機鼓 and keep their original sound and saved MIDI settings.

The `我心常在汝` preset uses all four sampled instruments. New ABC imports recognize MIDI programs 25, 72 and 78 as **金糸琴** (cavaquinho), **小横笛** (piccolo) and **金縦笛** (tin whistle). Drum parts using only the low floor tom and conga hits (MIDI 41, 62–64) use 高鼓. Other drum parts use 機鼓.

The reference player at [abc.rectanglered.com](https://abc.rectanglered.com/) uses ABCJS 6.2.0's default FluidR3_GM soundfont: individual MP3 recordings decoded into PCM buffers by Web Audio. This studio bundles the same sample bank for these instruments and fetches only the notes used by the score. The 267 recordings total about 5.49 MB, require no external sound server, and have [source, license, checksums and reproduction instructions](dist/assets/soundfonts/README.md). `npm run vendor:sounds` verifies or restores the pinned recordings. **Sound credits** in the sidebar opens the attribution page.

金糸琴 uses the General MIDI steel-string guitar approximation; 金縦笛 uses its whistle sound. These are not dedicated cavaquinho or tin-whistle recordings. Pitched samples cover A0–C8, with playback-rate transposition at the outer limits. Playback and WAV use the same recordings with the exact reference-frequency ratio, retaining their recorded vibrato and natural pitch variation. Capo only affects notation. 小横笛 and 金縦笛 use phase-matched, crossfaded sustain loops so a tone continues until the next note, 止 or score boundary; plucked strings and drums decay naturally. 高鼓 retains distinct MIDI 62/63/64 muted-high/open-high/low hits without tuning, with the existing synthesized fallback for other percussion numbers.

Sample downloads and decoding are cached. Stop cancels a pending playback request; failed loads report an error and can be retried. WAV export waits for the same sounds before rendering its captured score.

For 冠光, the same 高鼓 voice also plays MIDI 41 (low floor tom) using a 1.6-second strike isolated from the supplied `冠光-drum.wav`. This 282 KB recording retains the original stereo sound and room tail. MIDI 62–64 still use their existing conga samples, so 我心常在汝 sounds as before. See the [recording provenance, measurements and extraction instructions](dist/assets/percussion/README.md). The full source recording is not downloaded by the website.

## ABC exchange

Unnamed ABC voices and parts added with **＋** beside **声連** take their names from their position in the score, starting with 軸歌, 付歌, 三位歌 and 四位歌. Explicit voice names are preserved. When a chord splits into several parts, they share the voice name and receive separate suffixes, such as 軸歌 · 一 and 軸歌 · 二.

Use **Load data → ABC notation** to choose a `.abc` file or paste notation. **Export → Export ABC** downloads the current score. Import is undoable and reports conversion limitations before replacement. Parsing and conversion run locally using pinned [abcjs 6.7.3](https://github.com/paulrosen/abcjs); [its sequencing API](https://docs.abcjs.net/visual/render-abc-result#setupaudio) supplies performed notes.

For **2/4** ABC files, the editor pairs consecutive bars into **4/4** after resolving repeats, ties and accidentals. Pairing preserves the rhythm and uses the same tempo conversion as other imports. If the last bar has no partner, the editor adds 止 where needed and fills the remaining half with silence. This also applies to 2/4 ABC files exported by the studio. Other meters keep their original bar lengths.

Plain ABC imports choose the fewest rows per bar for each part that place every note and 止 on a row boundary or midpoint. In 4/4 a part with a single sixteenth note can keep eight rows and use one split cell, even when another part contains triplets. Scores with splits open in **Automatic** view. You can still choose a finer grid. An unchanged studio export restores saved dividers, including empty ones.

**ABC D4 (MIDI 62) maps to 一**, following the explicit “D = 300.27 Hz” marking in the supplied MuseScore file. Other pitches retain their semitone offsets. Playback uses the selected app tuning, not A440.

Supported conversion includes multiple voices, key signatures and accidentals, octave registers, rests, dotted lengths, ties, repeats, and grid-representable tuplets. Repeats unfold into the performed score. Chord tones and overlaps become separate monophonic tracks. MIDI program numbers survive export; recognized instruments use the sampled voices above and other programs use the generic app voices.

Export writes ordinary ABC with explicit pitches, lengths, rests and bar-crossing ties. A comment retains exact ctu tempo, tuning and app settings for unchanged-file reimport. Other ABC players ignore this comment, use their own standard tuning, and receive an integer quarter-note tempo. Editing the ABC invalidates that saved-settings comment so it cannot silently override the edited notation. Use JSON for lossless editing history of symbols/settings; ABC preserves the musical notes and silences, but can omit redundant 止 symbols.

Limitations are reported rather than silently quantized: multiple tunes per file, changing meter/tempo, microtonal pitches, or notes/rhythms outside the editor's bounds are rejected. Lyrics, ornaments, accents, MIDI controllers and printed layout are not preserved as score markings. Pickups are placed at the beginning of the continuous grid and incomplete final bars are padded with silence. Export flattens repeats and does not reconstruct the original ABC spelling/layout.

## Supplied reference arrangements

- **jamata:** available in Load preset samples. Sixteen 4/4 bars, three parts, 158 notes, 一ctu撃六加半.
- **我心常在汝:** available in Load preset samples. Fifty-four 4/4 bars, four parts, 542 notes and 136 rest/stop events, 一ctu撃四. Uses the four sampled instruments. Its notes, rests and rhythms are preserved, including dotted durations and the later whistle entrance.
- The **冠光** preset groups the original 27 bars of 2/4 and one silent bar into 14 bars of 4/4. At **一ctu撃2**, the extra silence adds 2 ctu for a total of 56 ctu (45.3208 seconds). All notes and stops keep their original positions. Only 琴 · 一 uses 24 rows per bar for its triplet, typically arranged in two columns of 12. The other eight parts use eight rows per bar, with split cells for the sixteenth-note drum rolls. The flute and koto each use two monophonic tracks, preserving 67 melodic attacks, tied chords and rests. The drums have 80 distinct strikes. Two players start the piece, one plays at bar 7, and one more joins each half-bar through bar 9. Each has volume 0.24. All nine tracks are editable, with automatic capo selection on loading.

冠光 uses the existing piccolo sound for traverso/flute and synthesized plucked strings for koto. Their melodic dynamics and one marcato marking are approximated by fixed levels and full written note lengths. The drum buildup is stepped rather than continuous, and repeated hits cut off the room tail at the next strike, making the rolls somewhat drier than the supplied WAV. The preset's import confirmation explains the main sound approximations; the editor's monophonic model is unchanged.

**机戦之歌** uses 金糸琴 for 琴 and 機値琴 for 衣糸之琴. Its 16 musical bars contain 93 attacks. The preset omits 16 empty trailing bars and keeps the final written rests.

**机戦之歌加冠光** has 16 bars and 86 attacks. 金糸琴 plays the melody. Three 琴 parts use 機値琴 to preserve the staggered final chord, and six ties continue without a new attack. Both studio arrangements use 一ctu撃3.25 and open at capo 一 with the current recommendation rules.

The original root-level `.abc` and `.mscz` files remain untouched. The conversion scripts handle these specific MuseScore references. Run `python3 scripts/convert-cerke-scores.py --check --audit` to check both 机戦之歌 arrangements, or `python3 scripts/convert-crown-score.py --check --audit` for 冠光. The script `node scripts/extract-crown-drum.mjs` reproduces the drum hit from the supplied WAV. General MSCZ import is unavailable.

## Microphone tuner

Use **Tuner → Start listening**, then allow microphone access. It shows the nearest logogram with 上/下 prefixes, cents above/below that tone, and measured cycles per ctu/Hz under the selected tuning. Sing or play one steady note at a time. The detector covers approximately 55–2000 Hz and rejects silence or unreliable input; it is not a polyphonic transcription tool.

Microphone audio is analyzed locally, never recorded, uploaded, or sent to the speakers. Stop listening, closing the dialog, starting playback, hiding the page, or leaving it releases the microphone. Cancelled permission requests also release any stream that arrives later. Permission/device failures are explained in the dialog. HTTPS or localhost is required for microphone access.

## Verification

```sh
npm run check
npm test
```

Tests cover both tunings, ctu conversion, legacy migration, model bounds, fractional audio scheduling/resume/looping, WAV structure, percussion, reference-score counts, ABC conversion and musical round trips, synthetic tuner signals, silence/noise rejection, permission races and microphone cleanup. Browser checks cover example imports, warnings, playback, editing, paging, tuner UI, exports and responsive layout. Physical microphone accuracy still needs a test with the user's microphone and instrument.

## Font credit

Linzklar Rounded (骨軸倉字), from [linmarn_font_project / yasusho](https://github.com/yasusho/linmarn_font_project), is bundled locally. The user supplied [this font file](https://yasusho.github.io/linmarn_font_project/fonts/rounded/linzklar_rounded.woff). No font license is asserted or added; see `dist/assets/FONT-SOURCE.txt`.
