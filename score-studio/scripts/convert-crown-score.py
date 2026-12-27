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


PROJECT_ROOT = Path(__file__).resolve().parents[1]
SOURCE = PROJECT_ROOT.parent / "冠光.mscz"
DESTINATION = PROJECT_ROOT / "dist" / "examples" / "crown-light.json"
# The source has 27 bars of 2/4. Complete the last pair with silence
# and write 14 bars of 4/4 without moving any notes or changing tempo.
SOURCE_BARS = 27
STEPS_PER_BAR = 4
PRESET_BARS = (SOURCE_BARS + 1) // 2
LENGTH = PRESET_BARS * 8
DURATIONS = {"half": Fraction(1, 2), "quarter": Fraction(1, 4),
             "eighth": Fraction(1, 8), "16th": Fraction(1, 16)}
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


def step_number(value):
    """This score combines sixteenth notes and eighth-note triplets."""
    assert (value * 6).denominator == 1, f"Unsupported rhythmic position: {value}"
    return int(value) if value.denominator == 1 else float(value)


def tie_location(spanner, direction, bar, offset):
    location = spanner.find(f"{direction}/location")
    if location is None:
        return None
    assert all(child.tag in ("measures", "fractions") for child in location), \
        "Cross-voice/staff ties need explicit conversion."
    return ((bar + int(location.findtext("measures") or "0")) * STEPS_PER_BAR
            + offset + Fraction(location.findtext("fractions") or "0") * 8)


def read_staff(staff):
    """Read exact written positions, including both ends of each tie."""
    raw_notes = []
    dynamics = []
    hairpins = []
    articulations = []
    rests = []
    tuplets = 0
    measures = staff.findall("Measure")
    assert len(measures) == SOURCE_BARS
    for bar, measure in enumerate(measures):
        assert not measure.attrib, "Irregular bars or repeats require explicit handling."
        assert all(child.tag in ("eid", "voice") for child in measure)
        voices = measure.findall("voice")
        assert len(voices) == 1
        offset = Fraction(0)
        tuplet_ratio = Fraction(1)
        for element in voices[0]:
            step = bar * STEPS_PER_BAR + offset
            if element.tag == "Tuplet":
                assert tuplet_ratio == 1
                assert element.findtext("normalNotes") == "2"
                assert element.findtext("actualNotes") == "3"
                assert element.findtext("baseNote") == "eighth"
                tuplet_ratio = Fraction(2, 3)
                tuplets += 1
                continue
            if element.tag == "endTuplet":
                assert tuplet_ratio != 1
                tuplet_ratio = Fraction(1)
                continue
            if element.tag == "Dynamic":
                dynamics.append([int(step), element.findtext("subtype"),
                                 int(element.findtext("velocity"))])
                continue
            if element.tag == "Spanner":
                assert element.get("type") == "HairPin"
                if element.find("next") is not None:
                    assert element.findtext("HairPin/subtype") == "0"
                    hairpins.append([int(step), int(tie_location(element, "next", bar, offset))])
                continue
            if element.tag in ("TimeSig", "Tempo"):
                continue
            assert element.tag in ("Chord", "Rest"), f"Unhandled music: {element.tag}"
            kind = element.findtext("durationType")
            duration = (Fraction(element.findtext("duration")) if kind == "measure"
                        else DURATIONS[kind])
            dots = int(element.findtext("dots") or "0")
            duration *= (2 - Fraction(1, 2 ** dots)) * 8 * tuplet_ratio
            end = step + duration
            if element.tag == "Rest":
                rests.append([step_number(step), step_number(end)])
            else:
                assert all(child.tag in ("eid", "durationType", "dots", "StemDirection",
                                         "Note", "Articulation", "TremoloSingleChord")
                           for child in element), "Unhandled chord property."
                roll = element.find("TremoloSingleChord") is not None
                if roll:
                    assert element.findtext("TremoloSingleChord/subtype") == "r16"
                for articulation in element.findall("Articulation"):
                    subtype = articulation.findtext("subtype")
                    assert subtype == "articMarcatoAbove"
                    articulations.append([int(step), subtype])
                notes = element.findall("Note")
                assert 1 <= len(notes) <= 2
                for note in notes:
                    assert all(child.tag in ("eid", "pitch", "tpc", "tpc2", "Spanner")
                               for child in note), "Unhandled note property."
                    ties = note.findall("Spanner")
                    assert all(tie.get("type") == "Tie" for tie in ties)
                    starts = [tie_location(tie, "next", bar, offset) for tie in ties
                              if tie.find("next") is not None]
                    ends = [tie_location(tie, "prev", bar, offset) for tie in ties
                            if tie.find("prev") is not None]
                    assert len(starts) <= 1 and len(ends) <= 1
                    raw_notes.append({"step": step, "end": end,
                                      "midi": int(note.findtext("pitch")), "roll": roll,
                                      "tie_next": starts[0] if starts else None,
                                      "tie_prev": ends[0] if ends else None})
            offset += duration
        assert offset == STEPS_PER_BAR, f"Staff {staff.get('id')}, bar {bar + 1} has {offset} steps."
        assert tuplet_ratio == 1
    return raw_notes, {"writtenNotes": len(raw_notes), "writtenRests": rests,
                       "dynamics": dynamics, "hairpins": hairpins,
                       "articulations": articulations, "tuplets": tuplets}


def join_ties(raw_notes):
    notes = []
    pending = {}
    for source in sorted(raw_notes, key=lambda note: (note["step"], note["midi"])):
        key = (source["step"], source["midi"])
        if source["tie_prev"] is None:
            assert key not in pending, "A tie ends at a note without its matching continuation."
            note = {key: source[key] for key in ("step", "end", "midi", "roll")}
            notes.append(note)
        else:
            assert key in pending, "A tie continuation has no starting note."
            note, previous_step = pending.pop(key)
            assert previous_step == source["tie_prev"]
            assert note["end"] == source["step"]
            assert note["roll"] == source["roll"]
            note["end"] = source["end"]
        if source["tie_next"] is not None:
            assert source["tie_next"] == source["end"]
            target = (source["tie_next"], source["midi"])
            assert target not in pending
            pending[target] = (note, source["step"])
    assert not pending, "Unfinished tie at end of score."
    return notes


def split_lanes(notes):
    lanes = []
    for note in sorted(notes, key=lambda note: (note["step"], note["midi"])):
        lane = next((lane for lane in lanes if lane[-1]["end"] <= note["step"]), None)
        if lane is None:
            lane = []
            lanes.append(lane)
        lane.append(note)
    return lanes


def make_track(identifier, name, voice, program, volume, notes, percussion=False):
    events = []
    splits = []
    # Work in exact fractions after separating the lanes. Only the lane
    # containing the triplet needs thirds of an eighth, even within the koto.
    needs_triplets = any((note[edge] * 2).denominator != 1
                         for note in notes for edge in ("step", "end"))
    rows_per_step = 3 if needs_triplets else 1

    def append(step, kind, **fields):
        position = step_number(step)
        events.append({"step": position, "type": kind, **fields})
        if (step * rows_per_step).denominator == 2:
            splits.append({"step": position, "divisor": rows_per_step})

    notes = sorted(notes, key=lambda note: note["step"])
    for index, note in enumerate(notes):
        octave, pitch = divmod(note["midi"] - 62, 12)
        append(note["step"], "note", pitch=pitch, octave=octave)
        following = notes[index + 1]["step"] if index + 1 < len(notes) else LENGTH
        assert note["end"] <= following
        if note["end"] < following:
            append(note["end"], "stop")
    track = {"id": identifier, "name": name, "voice": voice, "volume": volume,
             "muted": False, "solo": False, "midiProgram": program,
             "percussion": percussion, "events": events}
    if splits:
        track["splits"] = splits
    return track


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
        raw_notes, summary = read_staff(staff)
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
                    f"{name} · {lane_index}", voice, program, volume, lane))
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
                    f"鼓 · {player_index}", "conga", 0, volume, player, percussion=True))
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
