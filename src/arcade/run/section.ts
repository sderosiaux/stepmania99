import type { Note } from '../../types';
import type { TimingData } from '../../core/timing-data';
import { median } from '../history';

// ============================================================================
// The part of a chart a floor plays: 40 s, cut on measure boundaries, starting
// at the first measure whose note density reaches the chart's median. An intro
// or a quiet verse is skipped; the section starts where the chart is itself.
//
// Density is notes per second over each measure (4 beats), from the measure of
// the first note to the measure of the last, empty measures included: a chart
// with long breaks has a lower median, as it should. When the chart has less
// than 40 s left after that start, the start moves back a measure at a time;
// a chart shorter than 40 s is played whole.
// ============================================================================

export const SECTION_MS = 40_000;
const BEATS_PER_MEASURE = 4;

/** Song ms; notes at `from` <= time <= `to` are played (GameOptions.section) */
export interface Section {
  from: number;
  to: number;
}

export function cutSection(notes: readonly Note[], timing: Pick<TimingData, 'beatToTime'>, lengthMs = SECTION_MS): Section | null {
  const playable = notes.filter((n) => n.type !== 'mine');
  const firstNote = playable[0];
  const lastNote = playable.at(-1);
  if (!firstNote || !lastNote) return null;
  // The epsilon keeps a note written on a downbeat in its own measure despite float rounding
  const measureOf = (beat: number) => Math.floor(beat / BEATS_PER_MEASURE + 1e-6);
  const bound = (m: number) => timing.beatToTime(m * BEATS_PER_MEASURE);
  const first = measureOf(firstNote.beat);
  const last = measureOf(lastNote.beat);

  const counts = new Map<number, number>();
  for (const n of playable) counts.set(measureOf(n.beat), (counts.get(measureOf(n.beat)) ?? 0) + 1);
  const density: number[] = [];
  for (let m = first; m <= last; m++) density.push((counts.get(m) ?? 0) / Math.max(1e-3, (bound(m + 1) - bound(m)) / 1000));
  const med = median(density)!;

  /** The section's end (exclusive measure): the last boundary within `lengthMs` of the start, the chart's end at most */
  const endFrom = (start: number) => {
    let end = start + 1;
    while (end <= last && bound(end + 1) - bound(start) <= lengthMs) end++;
    return end;
  };
  let start = first + Math.max(0, density.findIndex((d) => d >= med));
  let end = endFrom(start);
  while (start > first && end > last && bound(end) - bound(start) < lengthMs) end = endFrom(--start);
  // A note on the next downbeat belongs to the next measure
  return { from: bound(start), to: bound(end) - 1 };
}
