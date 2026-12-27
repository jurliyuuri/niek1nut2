#!/usr/bin/env python3
"""Reproduce the 冠光 preset from the user's MuseScore 4 archive.

This is deliberately a strict conversion of this particular score, not a
general-purpose MSCZ importer. It does not edit or extract the source archive.
Each pitched part becomes two monophonic lanes. Ties are joined before lane
assignment, the koto triplet remains exact, and drum r16 tremolos become actual
sixteenth-note attacks. All percussion retains its General MIDI number (41).

The current instrument palette approximates traverso with piccolo and koto
with plucked strings; original MIDI program numbers are retained for exchange.
Melodic dynamics and the one marcato marking use fixed track levels and full
written durations. The drum crescendo uses additional fixed-volume players,
not a new project model or volume automation. See DRUM_PLAYERS below.
"""

import argparse
from fractions import Fraction
import json
from pathlib import Path
import xml.etree.ElementTree as ET
import zipfile

from musescore_lanes import join_ties, make_track, read_staff, split_lanes, step_number


PROJECT_ROOT = Path(__file__).resolve().parents[1]
SOURCE = PROJECT_ROOT.parent / "冠光.mscz"
DESTINATION = PROJECT_ROOT / "dist" / "examples" / "crown-light.json"
# The source has 27 bars of 2/4. Complete the last pair with silence
# and write 14 bars of 4/4 without moving any notes or changing tempo.
SOURCE_BARS = 27
STEPS_PER_BAR = 4
PRESET_BARS = (SOURCE_BARS + 1) // 2
LENGTH = PRESET_BARS * 8
INSTRUMENTS = [("声筒", "piccolo", 73, 0.6), ("琴", "plucked", 107, 0.7)]

# Each player is an ordinary monophonic track. Ranges are eighth-note steps,
# including their start and excluding their end. The supplied recording's first
# roll is 0.492 times the opening strike's amplitude; forte is 2.441 times the
# opening. Two players start, one plays at preset bar 7, then one joins each
# half-bar through bar 9 to approximate those ratios as 0.5 and 2.5.
# Every player uses the same recording at the same gain.
DRUM_PLAYERS = [(0.24, [(0, LENGTH)]), (0.24, [(0, 48), (52, LENGTH)]),
                (0.24, [(56, LENGTH)]), (0.24, [(60, LENGTH)]),
                (0.24, [(64, LENGTH)])]


def convert():
    with zipfile.ZipFile(SOURCE) as archive:
        root = ET.fromstring(archive.read("冠光.mscx"))
    assert root.get("version") == "4.70"
    score = root.find("Score")
    assert not any(score.iter("startRepeat")) and not any(score.iter("endRepeat"))
    assert not any(score.iter("Jump")) and not any(score.iter("Marker"))
    signatures = list(score.iter("TimeSig"))
    assert len(signatures) == 3
    assert all(signature.findtext("sigN") == "2" and signature.findtext("sigD") == "4"
               for signature in signatures)
    tempos = list(score.iter("Tempo"))
    assert len(tempos) == 1 and tempos[0].findtext("tempo") == "1.25"
    parts = score.findall("Part")
    staves = score.findall("Staff")
    assert len(parts) == len(staves) == 3
    assert [part.find("Instrument").get("id") for part in parts] == ["traverso", "koto", "drumset"]
    assert [staff.get("id") for staff in staves] == ["1", "2", "3"]
    # The source is 75 BPM (2.02325 eighths per ctu). The sample uses 一ctu撃2.
    project = {"version": 3, "title": "冠光", "tuning": "qing", "capo": 0,
               "tempo": 2, "loop": False, "masterVolume": 0.7,
               "bars": PRESET_BARS, "meter": {"numerator": 4, "denominator": 4}, "tracks": []}
    audit = []
    for index, (part, staff) in enumerate(zip(parts, staves)):
        raw_notes, summary = read_staff(staff, SOURCE_BARS, STEPS_PER_BAR)
        notes = join_ties(raw_notes)
        summary["ties"] = sum(note["tie_next"] is not None for note in raw_notes)
        summary["part"] = part.find("Instrument").get("id")
        assert summary["writtenNotes"] == [38, 38, 31][index]
        assert summary["ties"] == [6, 3, 5][index]
        if index < 2:
            assert not any(note["roll"] for note in notes)
            lanes = split_lanes(notes)
            assert len(lanes) == 2
            name, voice, program, volume = INSTRUMENTS[index]
            assert int(part.find(".//Channel/program").get("value")) == program
            for lane_index, lane in enumerate(lanes, 1):
                project["tracks"].append(make_track(f"crown-{index + 1}-{lane_index}",
                    f"{name} · {lane_index}", voice, program, volume, lane, LENGTH))
        else:
            assert all(note["midi"] == 41 for note in notes)
            assert summary["dynamics"] == [[48, "p", 49], [64, "f", 96]]
            assert summary["hairpins"] == [[48, 52], [52, 56], [56, 60], [60, 64]]
            strikes = []
            for note in notes:
                if note["roll"]:
                    position = note["step"]
                    while position < note["end"]:
                        strikes.append({**note, "step": position, "end": position + Fraction(1, 2)})
                        position += Fraction(1, 2)
                    assert position == note["end"]
                else:
                    strikes.append(note)
            notes = strikes
            assert len(notes) == 80
            for player_index, (volume, ranges) in enumerate(DRUM_PLAYERS, 1):
                player = [note for note in notes
                          if any(start <= note["step"] < end for start, end in ranges)]
                project["tracks"].append(make_track(f"crown-drum-{player_index}",
                    f"鼓 · {player_index}", "conga", 0, volume, player, LENGTH, percussion=True))
        summary["notes"] = [[step_number(note["step"]), step_number(note["end"]), note["midi"]]
                            for note in notes]
        audit.append(summary)
    assert len(project["tracks"]) <= 32
    return project, audit


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Verify the committed preset without writing.")
    parser.add_argument("--audit", action="store_true", help="Print source note timings and handled markings as JSON.")
    args = parser.parse_args()
    project, audit = convert()
    serialized = json.dumps(project, ensure_ascii=False, indent=2) + "\n"
    if args.check:
        assert DESTINATION.read_text(encoding="utf-8") == serialized, "Preset differs; rerun this converter."
    elif not args.audit:
        DESTINATION.parent.mkdir(parents=True, exist_ok=True)
        DESTINATION.write_text(serialized, encoding="utf-8")
    if args.audit:
        print(json.dumps(audit, ensure_ascii=False))


if __name__ == "__main__":
    main()
