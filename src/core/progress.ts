import type { Chart, ErrorMark, JudgmentGrade } from '../types';
import { median } from '../arcade/history';
import { chartTotals } from './score';

// ============================================================================
// Progress: precise on easy songs first, then on harder ones.
//
// One number is followed, how far from the arrow the hits land, and one group
// of levels at a time. Why this number, these levels and three days in a row:
// docs/decisions.md.
// ============================================================================

/** Charts of about the same difficulty. The last one has no end, and no step */
export const BANDS = [
  { from: 1, to: 5 },
  { from: 6, to: 7 },
  { from: 8, to: 9 },
  { from: 10, to: 11 },
  { from: 12, to: Infinity },
] as const;
export const bandOf = (level: number): number => BANDS.findIndex((b) => level >= b.from && level <= b.to);
export const bandName = (band: number): string => (BANDS[band]!.to === Infinity ? `${BANDS[band]!.from}+` : `${BANDS[band]!.from}–${BANDS[band]!.to}`);

export interface Step {
  band: number;
  /** How far from the arrow hits may land */
  ms: number;
  /** Arrows in the song to learn, the one to AAAA */
  arrows: number;
  /** The first step also asks for a beat that holds by itself: Tempo's Slow, as many beats as open the next tier */
  slowBeats?: number;
}
export const STEPS: readonly Step[] = [
  { band: 0, ms: 12, arrows: 130, slowBeats: 64 },
  { band: 0, ms: 9, arrows: 130 },
  { band: 1, ms: 8, arrows: 260 },
  { band: 2, ms: 7, arrows: 400 },
  { band: 3, ms: 6.5, arrows: 1000 },
];
/** Days in a row */
export const DAYS = 3;

/** Under this many hits, how far they land is mostly luck */
export const MIN_HITS = 60;
/** Someone who misses one arrow in five is reading, not timing: the others say little */
export const enough = (hits: number, arrows: number): boolean => hits >= Math.max(MIN_HITS, 0.8 * arrows);

/**
 * A song played to its end, at its own speed. Version 1.5.0 did not keep how many arrows there were to play:
 * most of the chart will do then, as No hands takes some out
 */
export const counts = (run: { mode: string; rate: number; arrows: number; hits: number; steps: number | undefined }, chartSteps: number): boolean =>
  run.mode === 'song' && run.rate === 1 && run.arrows >= (run.steps ?? 0.8 * chartSteps) && enough(run.hits, run.arrows);

/** A song that counts */
export interface PlayedSong {
  date: number;
  level: number;
  /** How far from the arrow its hits landed, ms */
  distance: number;
}

export interface Day {
  /** Local midnight */
  day: number;
  /** Median of the songs of that day, to a tenth of a millisecond: it is judged as it is shown */
  distance: number;
}

/** A session that runs past midnight is one day */
const DAY_STARTS_MS = 5 * 3_600_000;
export const dayOf = (date: number): number => new Date(date - DAY_STARTS_MS).setHours(0, 0, 0, 0);

/** Each day a song was played in the band. Songs and days both go from the oldest on */
export function daysIn(band: number, songs: readonly PlayedSong[]): Day[] {
  const days = new Map<number, number[]>();
  for (const s of songs) if (bandOf(s.level) === band) days.set(dayOf(s.date), [...(days.get(dayOf(s.date)) ?? []), s.distance]);
  return [...days].map(([day, distances]) => ({ day, distance: Math.round(median(distances)! * 10) / 10 }));
}

/** Days in a row it has been held, up to the last one played. Once it was for as many as it takes, it stays so */
export function heldDays(ms: number, days: readonly Day[]): number {
  let run = 0;
  for (const d of days) if ((run = d.distance <= ms ? run + 1 : 0) === DAYS) break;
  return run;
}

/** How many steps are behind: one that is passed proves those before it. `slowBeats`: the most ever held on Tempo's Slow */
export const stepsPassed = (songs: readonly PlayedSong[], slowBeats: number): number =>
  STEPS.reduce((passed, s, i) => (slowBeats >= (s.slowBeats ?? 0) && heldDays(s.ms, daysIn(s.band, songs)) === DAYS ? i + 1 : passed), 0);

/** What makes a chart a good one to learn by heart: the right length, and nothing in the way of the beat. Lower is better */
export function learnable(arrows: number, chart: Pick<Chart, 'notes'>): number {
  const { steps, freezes } = chartTotals(chart);
  const rows = new Set<number>();
  let [jumps, mines] = [0, 0];
  for (const n of chart.notes) {
    if (n.type === 'mine') mines++;
    else if (rows.has(n.time)) jumps++;
    else rows.add(n.time);
  }
  return Math.abs(steps - arrows) / arrows + (jumps + freezes + mines) / Math.max(1, steps);
}

/**
 * How many of each judgment a record was made of. Before the hit log only its two scores were kept, and the marks of
 * what went wrong: one set of whole numbers adds up to all three. Null when none does, the chart is not the one played
 */
export function judgmentsIn(record: { percentage: number; exScore: number }, marks: readonly Pick<ErrorMark, 'kind'>[], { steps, freezes }: { steps: number; freezes: number }): Record<JudgmentGrade, number> | null {
  const marked = (kind: ErrorMark['kind']) => marks.filter((m) => m.kind === kind).length;
  const [good, boo, miss, ok] = [marked('good'), marked('boo'), marked('miss'), freezes - marked('ng')];
  // The others are Marvelous, Perfect and Great: 3, 2 and 1 in one score, 100, 98 and 65 in the other
  const others = steps - good - boo - miss;
  const ex = record.exScore - 3 * ok;
  const points = record.percentage * (steps + freezes) - 100 * ok - 25 * good;
  const marvelous = (33 * (ex - others) + 65 * others - points) / 31;
  const perfect = ex - others - 2 * marvelous;
  const found = [marvelous, perfect, others - marvelous - perfect];
  if (!found.every((n) => n > -0.01 && Math.abs(n - Math.round(n)) < 0.01)) return null;
  return { marvelous: Math.round(found[0]!), perfect: Math.round(found[1]!), great: Math.round(found[2]!), good, boo, miss };
}
