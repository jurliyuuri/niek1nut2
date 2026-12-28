#!/usr/bin/env python3
"""Rebuild the two 机戦之歌 presets from the supplied MuseScore archives.

Both arrangements have 16 bars of music in 4/4. The older file continues
with 16 empty measures on both staves. Preserve the rest at the end of bar
16 but omit that unused tail. The studio plays these scores instrumentally.
"""

import argparse
import json
from pathlib import Path
import xml.etree.ElementTree as ET
import zipfile

from musescore_lanes import join_ties, make_track, read_staff, split_lanes, step_number


ROOT = Path(__file__).resolve().parents[1]
BARS = 16
LENGTH = BARS * 8
SCORES = {
    "机戦之歌": ("cerke-song", 32, ["pluck.koto", "pluck.shamisen"]),
    "机戦之歌加冠光": ("cerke-song-crown", 16, ["keyboard.piano", "pluck.koto"]),
}
INSTRUMENTS = {
    "pluck.koto": ("琴", "cavaquinho", 107),
    "pluck.shamisen": ("衣糸之琴", "plucked", 106),
    "keyboard.piano": ("軟平琴", "soft", 0),
}


def convert(title):
    slug, source_bars, instruments = SCORES[title]
    with zipfile.ZipFile(ROOT.parent / f"{title}.mscz") as archive:
        name, = [n for n in archive.namelist() if "/" not in n and n.endswith(".mscx")]
        score = ET.fromstring(archive.read(name)).find("Score")
    assert all(score.find(f".//{tag}") is None for tag in ("startRepeat", "endRepeat", "Jump", "Marker"))
    parts = score.findall("Part")
    staves = score.findall("Staff")
    assert len(parts) == len(staves) == 2
    assert [part.findtext("Instrument/instrumentId") for part in parts] == instruments
    assert [staff.get("id") for staff in staves] == ["1", "2"]
    # No tempo marking in the older score. Follow the ABC importer's 120 BPM
    # fallback there. MuseScore writes quarter notes per second in <tempo>.
    tempos = [tempo.text for tempo in score.iter("tempo")]
    assert tempos == ([] if title == "机戦之歌" else ["2.0595"])
    quarters_per_second = float(tempos[0]) if tempos else 2
    project = {
        "version": 3, "title": title, "tuning": "qing", "capo": 0,
        "tempo": quarters_per_second * 2 * 0.8093, "loop": False,
        "masterVolume": 0.7, "bars": BARS, "meter": {"numerator": 4, "denominator": 4},
        "tracks": [],
    }
    audit = []
    for index, (part, staff) in enumerate(zip(parts, staves), 1):
        signature, = staff.iter("TimeSig")
        assert signature.findtext("sigN") == signature.findtext("sigD") == "4"
        name, voice, program = INSTRUMENTS[part.findtext("Instrument/instrumentId")]
        channel = part.find("Instrument/Channel")
        assert int(channel.find("program").get("value")) == program
        # Preserve the piano/koto balance specified by channel volume (CC7).
        level = channel.find("controller[@ctrl='7']")
        volume = 0.7 * (int(level.get("value")) / 127 if level is not None else 1)
        raw, summary = read_staff(staff, source_bars, 8)
        assert not any(summary[key] for key in ("dynamics", "hairpins", "articulations", "tuplets"))
        assert not any(note["roll"] for note in raw)
        assert all(note["end"] <= LENGTH for note in raw), "Trailing measures contain music."
        notes = join_ties(raw)
        lanes = split_lanes(notes)
        for lane_index, lane in enumerate(lanes, 1):
            label = f"{name} · {lane_index}" if len(lanes) > 1 else name
            project["tracks"].append(make_track(f"{slug}-{index}-{lane_index}", label,
                                                voice, program, volume, lane, LENGTH))
        audit.append({
            "writtenNotes": len(raw),
            "ties": len(raw) - len(notes),
            "notes": [[step_number(n["step"]), step_number(n["end"]), n["midi"]] for n in notes],
        })
    return project, audit


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Verify both committed presets.")
    parser.add_argument("--audit", action="store_true", help="Print source note timings as JSON.")
    args = parser.parse_args()
    source = {}
    for title, (slug, _, _) in SCORES.items():
        project, source[title] = convert(title)
        destination = ROOT / "dist" / "examples" / f"{slug}.json"
        serialized = json.dumps(project, ensure_ascii=False, indent=2) + "\n"
        if args.check:
            assert destination.read_text(encoding="utf-8") == serialized, f"{title} preset differs."
        elif not args.audit:
            destination.write_text(serialized, encoding="utf-8")
    if args.audit:
        print(json.dumps(source, ensure_ascii=False))


if __name__ == "__main__":
    main()
