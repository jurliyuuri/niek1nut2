#!/usr/bin/env python3
"""Convert the bundled 我心常在汝 reference into a Score Studio example.

This is a fixture conversion for this particular four-part, 4/4 MuseScore 3
score, not a general MSCZ importer. The source archive is only read, never
extracted or changed. MuseScore's stored sounding MIDI pitches map D4 (62)
to 一, matching the score's explicit "D = 300.27 Hz" annotation.

All 542 note attacks and 136 rests become note/止 events. Program numbers are
retained, and each part selects its corresponding sampled instrument.
The pp marking (MIDI velocity 33) is approximated by a fixed 33/127 track
volume for piccolo and whistle; detailed dynamics are not a project feature.
"""

import json
from fractions import Fraction
from pathlib import Path
import xml.etree.ElementTree as ET
import zipfile


PROJECT_ROOT = Path(__file__).resolve().parents[1]
SOURCE = PROJECT_ROOT.parent / "我心常在汝.mscz"
DESTINATION = PROJECT_ROOT / "dist" / "examples" / "pai2hia1ket0aim2mua2.json"
INSTRUMENTS = [("金糸琴", "cavaquinho"), ("小横笛", "piccolo"),
               ("金縦笛", "tin-whistle"), ("高鼓", "conga")]
DURATIONS = {"whole": Fraction(1), "half": Fraction(1, 2),
             "quarter": Fraction(1, 4), "eighth": Fraction(1, 8)}


def convert():
    with zipfile.ZipFile(SOURCE) as archive:
        root = ET.fromstring(archive.read("cetkaik_ad.mscx"))
    score = root.find("Score")
    parts = score.findall("Part")
    staves = score.findall("Staff")
    assert len(parts) == len(staves) == 4, "Expected the four reference parts."
    assert all(len(staff.findall("Measure")) == 54 for staff in staves)
    assert all(signature.findtext("sigN") == "4" and signature.findtext("sigD") == "4"
               for signature in score.iter("TimeSig"))
    assert "D = 300.27 Hz" in "".join(score.find(".//Tempo/text").itertext())
    assert not any(root.iter("Tuplet")), "Tuplets require a different converter."
    tempo_bpm = float(score.findtext(".//Tempo/tempo")) * 60
    project = {
        "version": 3,
        "title": "我心常在汝",
        "tuning": "qing",
        "tempo": tempo_bpm * 0.8093 / 30,
        "loop": False,
        "masterVolume": 0.7,
        "bars": 54,
        "meter": {"numerator": 4, "denominator": 4},
        "tracks": [],
    }
    for index, (part, staff) in enumerate(zip(parts, staves)):
        assert part.find("Staff").get("id") == staff.get("id")
        percussion = part.findtext(".//useDrumset") == "1"
        dynamics = list(staff.iter("Dynamic"))
        assert all(dynamic.findtext("subtype") == "pp" for dynamic in dynamics)
        track = {
            "id": f"reference-{index + 1}",
            "name": INSTRUMENTS[index][0],
            "voice": INSTRUMENTS[index][1],
            "volume": 33 / 127 if dynamics else (0.5 if percussion else 0.7),
            "muted": False,
            "solo": False,
            "midiProgram": int(part.find(".//Channel/program").get("value")),
            "percussion": percussion,
            "events": [],
        }
        for bar, measure in enumerate(staff.findall("Measure")):
            voices = measure.findall("voice")
            assert len(voices) == 1, "The reference has one voice per staff."
            offset = Fraction(0)
            for element in voices[0]:
                if element.tag not in ("Chord", "Rest"):
                    continue
                kind = element.findtext("durationType")
                duration = Fraction(element.findtext("duration")) if kind == "measure" else DURATIONS[kind]
                dots = int(element.findtext("dots") or "0")
                duration *= 2 - Fraction(1, 2 ** dots)
                step = bar * 8 + offset * 8
                assert step.denominator == 1, "This reference fits an eighth-note grid."
                if element.tag == "Rest":
                    event = {"step": int(step), "type": "stop"}
                else:
                    notes = element.findall("Note")
                    assert len(notes) == 1, "The reference has no simultaneous chords."
                    pitch = int(notes[0].findtext("pitch")) - 62
                    octave, pitch_class = divmod(pitch, 12)
                    event = {"step": int(step), "type": "note", "pitch": pitch_class, "octave": octave}
                track["events"].append(event)
                offset += duration
            assert offset == 1, "Every reference bar is exactly 4/4."
        project["tracks"].append(track)
    events = [event for track in project["tracks"] for event in track["events"]]
    assert sum(event["type"] == "note" for event in events) == 542
    assert sum(event["type"] == "stop" for event in events) == 136
    DESTINATION.parent.mkdir(parents=True, exist_ok=True)
    DESTINATION.write_text(json.dumps(project, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    convert()
