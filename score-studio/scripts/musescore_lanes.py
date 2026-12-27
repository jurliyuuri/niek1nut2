"""Strict MuseScore 3/4 staff reader for the bundled 机戦之歌 and 冠光 presets.

Keep exact eighth-note positions through tie resolution and polyphony splitting.
The caller checks score-level details such as tempo, repeats and instruments.
"""

from fractions import Fraction


DURATIONS = {"whole": Fraction(1), "half": Fraction(1, 2), "quarter": Fraction(1, 4),
             "eighth": Fraction(1, 8), "16th": Fraction(1, 16)}


def step_number(value):
    """The bundled scores use up to sixteenth notes and eighth-note triplets."""
    assert (value * 6).denominator == 1, f"Unsupported rhythmic position: {value}"
    return int(value) if value.denominator == 1 else float(value)


def tie_location(spanner, direction, step, steps_per_bar):
    location = spanner.find(f"{direction}/location")
    if location is None:
        return None
    assert all(child.tag in ("measures", "fractions") for child in location), \
        "Cross-voice/staff ties need explicit conversion."
    return (step + int(location.findtext("measures") or "0") * steps_per_bar
            + Fraction(location.findtext("fractions") or "0") * 8)


def read_staff(staff, bars, steps_per_bar):
    """Read exact written positions, including both ends of each tie."""
    raw_notes = []
    dynamics = []
    hairpins = []
    articulations = []
    rests = []
    tuplets = 0
    measures = staff.findall("Measure")
    assert len(measures) == bars
    for bar, measure in enumerate(measures):
        assert not measure.attrib, "Irregular bars or repeats require explicit handling."
        assert all(child.tag in ("eid", "voice", "LayoutBreak") for child in measure)
        voices = measure.findall("voice")
        assert len(voices) == 1
        offset = Fraction(0)
        tuplet_ratio = Fraction(1)
        for element in voices[0]:
            step = bar * steps_per_bar + offset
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
                    hairpins.append([int(step), int(tie_location(element, "next", step, steps_per_bar))])
                continue
            if element.tag in ("TimeSig", "Tempo", "KeySig", "Clef", "Segment"):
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
                assert all(child.tag in ("eid", "durationType", "dots", "Lyrics", "StemDirection",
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
                assert 1 <= len(notes) <= 3
                for note in notes:
                    assert all(child.tag in ("eid", "pitch", "tpc", "tpc2", "Spanner", "z")
                               for child in note), "Unhandled note property."
                    ties = note.findall("Spanner")
                    assert all(tie.get("type") == "Tie" for tie in ties)
                    starts = [tie_location(tie, "next", step, steps_per_bar) for tie in ties
                              if tie.find("next") is not None]
                    ends = [tie_location(tie, "prev", step, steps_per_bar) for tie in ties
                            if tie.find("prev") is not None]
                    assert len(starts) <= 1 and len(ends) <= 1
                    raw_notes.append({"step": step, "end": end,
                                      "midi": int(note.findtext("pitch")), "roll": roll,
                                      "tie_next": starts[0] if starts else None,
                                      "tie_prev": ends[0] if ends else None})
            offset += duration
        assert offset == steps_per_bar, f"Staff {staff.get('id')}, bar {bar + 1} has {offset} steps."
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


def make_track(identifier, name, voice, program, volume, notes, length, percussion=False):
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
        following = notes[index + 1]["step"] if index + 1 < len(notes) else length
        assert note["end"] <= following
        if note["end"] < following:
            append(note["end"], "stop")
    track = {"id": identifier, "name": name, "voice": voice, "volume": volume,
             "muted": False, "solo": False, "midiProgram": program,
             "percussion": percussion, "events": events}
    if splits:
        track["splits"] = splits
    return track
