import type { Held, HeldGrade, LetterGrade } from '../types';

// ============================================================================
// Held: how far into a song each grade stayed possible.
//
// The grades are levels of precision. AAAA goes with the first arrow that is not
// a Marvelous, AAA with the first Great, AA and A when too many points are gone.
// So "AAAA until 0:24" is how long a player kept to nothing but Marvelous, and
// the place to reach on the next run.
//
// Times are those of the arrows, in song ms: the one that cost the grade, or the
// last one judged when the run stopped with the grade still possible. Infinity
// is a grade held to the last arrow.
// ============================================================================

export const HELD_GRADES: readonly HeldGrade[] = ['AAAA', 'AAA', 'AA', 'A'];
const ORDER: readonly LetterGrade[] = ['AAAA', 'AAA', 'AA', 'A', 'B', 'C', 'D', 'E'];

/** At `at` the best grade left is `left`: the better ones are lost there, if they were not already. The same object when nothing changed */
export function loseGrades(held: Held, left: LetterGrade, at: number): Held {
  const gone = HELD_GRADES.filter((g) => held[g] === undefined && ORDER.indexOf(g) < ORDER.indexOf(left));
  return gone.length ? { ...held, ...Object.fromEntries(gone.map((g) => [g, at])) } : held;
}

/** The run is over: what was still possible was held up to `at` */
export const endHeld = (held: Held, at: number): Held => loseGrades(held, 'E', at);

/**
 * Held farther than the best? Said a quarter of a second past it: a miss is known only once its window has closed,
 * and by then the arrows after it may have been hit
 */
export const outlasts = (at: number, best = Infinity): boolean => at > best + 250;

/** The farthest of the two, grade by grade. `a` itself when `b` brings nothing */
export function bestHeld(a: Held, b: Held): Held {
  const better = HELD_GRADES.filter((g) => b[g] !== undefined && !(a[g]! >= b[g]!));
  return better.length ? { ...a, ...Object.fromEntries(better.map((g) => [g, b[g]])) } : a;
}

/** "0:41" */
export function heldClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** For holds that are often a few seconds: "5.1 s", then "1:12" */
export const shortClock = (ms: number): string => (ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : heldClock(ms));

/** "until 0:41", or "to the end" for a grade that was never lost */
export const heldUntil = (ms: number): string => (ms === Infinity ? 'to the end' : `until ${heldClock(ms)}`);

/** The grades with something to say: each one until the first held as far as the run went, since those under it were too */
export function heldStory(held: Held): { grade: HeldGrade; until: number }[] {
  const story = HELD_GRADES.flatMap((grade) => (held[grade] === undefined ? [] : [{ grade, until: held[grade] }]));
  const far = Math.max(...story.map((h) => h.until));
  return story.slice(0, story.findIndex((h) => h.until === far) + 1);
}
