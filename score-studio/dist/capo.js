/** The five easiest note glyphs, in their chromatic pitch-class order. */
export const PREFERRED_PITCHES = Object.freeze([0, 2, 4, 7, 9]);
const preferredPitches = new Set(PREFERRED_PITCHES);

function transpose(note, semitones) {
  if (note.type === 'stop') return { ...note };
  const absolute = note.pitch + note.octave * 12 + semitones;
  const octave = Math.floor(absolute / 12);
  return { ...note, pitch: absolute - octave * 12, octave };
}

/** A capo changes the written reference while the stored sounding pitch stays fixed. */
export function toWritten(note, capo = 0) {
  return transpose(note, -capo);
}

/** Turn a note entered in the capo-relative notation into its stored sounding pitch. */
export function toSounding(note, capo = 0) {
  return transpose(note, capo);
}

/**
 * Score all twelve capo pitch classes. Each pitched note attack is worth two
 * points when written as 一, 二, 三, 四 or 五, and one point as 六.
 * Silence and duration add nothing.
 * Muted and soloed tracks remain part of the composition, but percussion does not.
 */
export function scoreCapos(project) {
  const counts = Array(12).fill(0);
  for (const track of project.tracks) {
    if (track.percussion) continue;
    for (const event of track.events) {
      if (event.type === 'note') counts[event.pitch] += 1;
    }
  }
  const noteCount = counts.reduce((sum, count) => sum + count, 0);
  return counts.map((_, capo) => {
    const preferredNotes = counts.reduce((sum, count, pitch) =>
      sum + (preferredPitches.has((pitch - capo + 12) % 12) ? count : 0), 0);
    const secondaryNotes = counts[(11 + capo) % 12];
    return { capo, score: preferredNotes * 2 + secondaryNotes, preferredNotes, secondaryNotes, noteCount };
  });
}

/** Keep an equally good existing capo; otherwise choose the lowest best capo. */
export function recommendCapo(project) {
  const scores = scoreCapos(project);
  const best = Math.max(...scores.map(candidate => candidate.score));
  const current = project.capo ?? 0;
  if (scores[current].score === best) return current;
  return scores.find(candidate => candidate.score === best).capo;
}
