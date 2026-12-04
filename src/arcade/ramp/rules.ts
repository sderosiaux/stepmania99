import type { Chart, JudgmentGrade, Note, ResultsData, Song } from '../../types';
import { DIRECTIONS, JUDGMENT_SCORES } from '../../types';
import { buildTimingData, quantizeBeat } from '../../core/timing-data';
import { bestOf } from '../history';
import { arcadeKey, isCount, isFiniteNumber, isObject, runStore } from '../storage';

// ============================================================================
// Ramp rules (docs/arcade/GAME_SPEC.md, B5): an endless sixteenth-note stream
// that speeds up 5 % every 8 bars until the life bar runs out.
//
// The stream is a real chart, generated without a song and played in the
// game's own playfield: one BPM change per stage, notes on a sixteenth grid
// timed through the same TimingData as a parsed simfile. Pattern kinds come
// in by stage (jumps at 5, jacks at 10, hands at 15) and never ask for one
// lane faster than a sixteenth at the current tempo. The generator is seeded,
// so a stream can be rebuilt and tested.
//
// Also here: the click track (a beat on every beat, an accent on each stage
// change) and its lookahead scheduler, the stage timeline, and the attempts
// kept in storage with what the cards show from them.
// ============================================================================

export const BASE_BPM = 100;
export const BPM_GROWTH = 1.05;
/** A stage is 8 bars */
export const STAGE_BEATS = 32;
/** Sixteenth notes */
export const ROWS_PER_BEAT = 4;
const BEATS_PER_BAR = 4;
const BAR_ROWS = BEATS_PER_BAR * ROWS_PER_BEAT;
export const CHECKPOINT_EVERY = 5;
/**
 * Stages generated from the start: the last one runs at 100 × 1.05^(start + 39) BPM, 670 BPM and 44 notes/s
 * from stage 0. Nobody reaches the end; a longer chart would only cost judging and drawing time.
 */
export const STAGES_GENERATED = 40;
/** One bar of clicks before the first note, to catch the tempo */
export const COUNT_IN_BEATS = 4;
/** Stages 10+: one two-note jack per bar */
export const JACKS_PER_BAR = 1;
/** Stages 15+: "occasional" hands, one every this many bars (4 per stage), on a beat in place of its jump */
export const BARS_PER_HAND = 2;
/** Background energy reaches its top at this stage */
const ENERGY_FULL_STAGE = 20;

export const stageBpm = (stage: number): number => BASE_BPM * BPM_GROWTH ** stage;
/** Notes per second of the stream at a stage, as the spec counts them: one per sixteenth, a jump or a hand once */
export const notesPerSecond = (stage: number): number => (stageBpm(stage) * ROWS_PER_BEAT) / 60;
/** The banner shown when a stage begins: two lines, it stands beside the lanes, never over them */
export const stageBanner = (stage: number): string => `STAGE ${stage}\n${Math.round(stageBpm(stage))} BPM`;
/** Background energy at a stage: rises with it, full at stage 20 */
export const stageEnergy = (stage: number): number => Math.min(1, 0.2 + (0.8 * stage) / ENERGY_FULL_STAGE);

/** Pattern kinds a stage adds to the single-note stream, cumulative */
export function stageRules(stage: number): { jumps: boolean; jacks: boolean; hands: boolean } {
  return { jumps: stage >= 5, jacks: stage >= 10, hands: stage >= 15 };
}

// ----------------------------------------------------------------------------
// Seeded random
// ----------------------------------------------------------------------------

/** mulberry32: a small, fast PRNG; the same seed gives the same stream */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pickIndex = (n: number, random: () => number): number => Math.min(n - 1, Math.floor(random() * n));

function shuffled<T>(xs: readonly T[], random: () => number): T[] {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = pickIndex(i + 1, random);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

// ----------------------------------------------------------------------------
// Stream generator
// ----------------------------------------------------------------------------

/** single: one arrow. jump: two. hand: three. jack: the previous row's single arrow again */
export type RowKind = 'single' | 'jump' | 'hand' | 'jack';

export interface Row {
  /** Chart beat (0 = first note of the starting stage) */
  beat: number;
  stage: number;
  kind: RowKind;
  /** Sorted */
  lanes: number[];
}

/**
 * The kinds of the 16 rows of a stage's bar `bar` (0-7). Jumps sit on every beat; a hand takes one
 * beat's place. A jack repeats the row before it, on a beat's third or fourth sixteenth: that row is
 * always a single, and with one jack per beat at most, no lane ever comes three times in a row.
 */
export function barKinds(stage: number, bar: number, random: () => number): RowKind[] {
  const { jumps, jacks, hands } = stageRules(stage);
  const kinds: RowKind[] = Array.from({ length: BAR_ROWS }, (_, i) => (jumps && i % ROWS_PER_BEAT === 0 ? 'jump' : 'single'));
  if (hands && bar % BARS_PER_HAND === BARS_PER_HAND - 1) kinds[pickIndex(BEATS_PER_BAR, random) * ROWS_PER_BEAT] = 'hand';
  if (jacks) for (const b of shuffled([0, 1, 2, 3], random).slice(0, JACKS_PER_BAR)) kinds[b * ROWS_PER_BEAT + 2 + pickIndex(2, random)] = 'jack';
  return kinds;
}

const LANES = [0, 1, 2, 3] as const;

/**
 * Lanes for a row. Outside a jack no lane repeats the row before (the spec's "no lane twice in a row"),
 * so a lane never comes back faster than every other sixteenth. A single also never completes a
 * four-note trill (A B A then B): a long two-lane trill on one hand reads as a trick, not as speed.
 */
export function pickLanes(kind: RowKind, prev: readonly number[], recent: readonly (readonly number[])[], random: () => number): number[] {
  if (kind === 'jack') {
    if (prev.length !== 1) throw new Error('A jack follows a single');
    return [...prev];
  }
  let free = LANES.filter((l) => !prev.includes(l));
  if (kind === 'single') {
    const [a, b, c] = recent.slice(-3);
    if (a?.length === 1 && b?.length === 1 && c?.length === 1 && a[0] === c[0] && a[0] !== b[0]) free = free.filter((l) => l !== b[0]);
    return [free[pickIndex(free.length, random)]!];
  }
  const count = kind === 'jump' ? 2 : 3;
  if (free.length < count) throw new Error(`No room for a ${kind} after ${prev.join(',')}`);
  return shuffled(free, random)
    .slice(0, count)
    .sort((x, y) => x - y);
}

/** Every row of the stream: `stages` stages from `start`, 8 bars each */
export function generateRows(start: number, stages: number, random: () => number): Row[] {
  const rows: Row[] = [];
  const barsPerStage = STAGE_BEATS / BEATS_PER_BAR;
  for (let s = 0; s < stages; s++) {
    const stage = start + s;
    for (let bar = 0; bar < barsPerStage; bar++) {
      const kinds = barKinds(stage, bar, random);
      kinds.forEach((kind, i) => {
        const prev = rows.at(-1)?.lanes ?? [];
        const lanes = pickLanes(kind, prev, rows.slice(-3).map((r) => r.lanes), random);
        const index = (s * barsPerStage + bar) * BAR_ROWS + i;
        rows.push({ beat: index / ROWS_PER_BEAT, stage, kind, lanes });
      });
    }
  }
  return rows;
}

// ----------------------------------------------------------------------------
// The attempt's chart, song and timeline
// ----------------------------------------------------------------------------

export interface Click {
  /** Song ms */
  at: number;
  /** First beat of a new stage */
  accent: boolean;
}

export interface RampPlan {
  start: number;
  seed: number;
  song: Song;
  chart: Chart;
  /** Song ms where each generated stage begins: `stageStarts[i]` is stage `start + i` */
  stageStarts: number[];
  /** Every beat from the count-in to the last row, oldest first */
  clicks: Click[];
}

/** The generated chart from checkpoint `start`: one BPM per stage, beat 0 = its first note at song time 0 */
export function rampPlan(start: number, seed: number, stages = STAGES_GENERATED): RampPlan {
  const timing = {
    beat0Ms: 0,
    bpms: Array.from({ length: stages }, (_, i) => ({ beat: i * STAGE_BEATS, bpm: stageBpm(start + i) })),
    stops: [],
    delays: [],
  };
  const td = buildTimingData(timing);
  const notes: Note[] = [];
  for (const row of generateRows(start, stages, seededRandom(seed))) {
    const time = td.beatToTime(row.beat);
    const quant = quantizeBeat(row.beat);
    for (const lane of row.lanes) notes.push({ id: notes.length, time, beat: row.beat, direction: DIRECTIONS[lane]!, lane, type: 'tap', quant });
  }
  const chart: Chart = { difficulty: 'Challenge', level: start, notes, timing };
  const song: Song = {
    id: 'arcade-ramp',
    title: 'Ramp',
    artist: start === 0 ? 'From the start' : `From stage ${start}`,
    bpm: stageBpm(start),
    musicFile: '',
    previewStart: 0,
    previewLength: 0,
    charts: [chart],
    timing,
    silent: true,
  };
  const totalBeats = stages * STAGE_BEATS;
  const clicks: Click[] = [];
  for (let b = -COUNT_IN_BEATS; b < totalBeats; b++) clicks.push({ at: td.beatToTime(b), accent: b > 0 && b % STAGE_BEATS === 0 });
  return { start, seed, song, chart, stageStarts: Array.from({ length: stages }, (_, i) => td.beatToTime(i * STAGE_BEATS)), clicks };
}

/** The stage being played at song time `ms` (the starting one before the first note) */
export function stageAt(plan: Pick<RampPlan, 'start' | 'stageStarts'>, ms: number): number {
  let i = 0;
  while (i + 1 < plan.stageStarts.length && plan.stageStarts[i + 1]! <= ms) i++;
  return plan.start + i;
}

/**
 * Feeds the click track to the audio clock a little ahead of time, from a frame loop.
 *
 * `t` is song time at the audio context's scheduling clock (audio.scheduledSongTimeMs()). Sounds
 * scheduled on the song timeline die when it pauses or restarts, so after a pause, or whenever `t`
 * goes back (the timeline was started again), the next click is found again from `t`. Before the
 * attempt's timeline has started, `t` still runs on the previous one: nothing is due until `t` has
 * been seen in the lead-in (below 0).
 */
export class ClickScheduler {
  private next = 0;
  private armed = false;
  private resync = true;
  private lastT = -Infinity;

  constructor(
    private readonly clicks: readonly Click[],
    private readonly lookaheadMs: number
  ) {}

  due(t: number, paused: boolean): Click[] {
    if (paused) {
      this.resync = true;
      return [];
    }
    if (!this.armed) {
      if (!(t < 0)) return [];
      this.armed = true;
    }
    if (this.resync || t < this.lastT) {
      this.next = this.clicks.findIndex((c) => c.at >= t);
      if (this.next < 0) this.next = this.clicks.length;
      this.resync = false;
    }
    this.lastT = t;
    const out: Click[] = [];
    while (this.next < this.clicks.length && this.clicks[this.next]!.at <= t + this.lookaheadMs) out.push(this.clicks[this.next++]!);
    return out;
  }
}

// ----------------------------------------------------------------------------
// Attempts
// ----------------------------------------------------------------------------

export interface RampRun {
  date: number;
  /** The checkpoint it started from */
  start: number;
  /** Stage reached: the one the life bar emptied in */
  stage: number;
  /** The game's percentage over the notes judged, 0..100 */
  accuracy: number;
}

/** The game's percentage (marvelous 100 … boo and miss 0) over the notes judged, not the whole chart */
export function accuracyOf(counts: Readonly<Record<JudgmentGrade, number>>): number {
  const grades = Object.keys(JUDGMENT_SCORES) as JudgmentGrade[];
  const judged = grades.reduce((n, g) => n + (counts[g] ?? 0), 0);
  if (judged === 0) return 0;
  return grades.reduce((sum, g) => sum + (counts[g] ?? 0) * JUDGMENT_SCORES[g], 0) / judged;
}

/**
 * The attempt as kept. The break is the note whose judgment emptied the life bar: the last error,
 * since nothing is judged after a fail. A stream played to its end (never seen) reached its last stage.
 */
export function runFrom(plan: Pick<RampPlan, 'start' | 'stageStarts'>, results: Pick<ResultsData, 'failed' | 'errors' | 'lifeHistory' | 'judgmentCounts'>, date: number): RampRun {
  const breakAt = results.errors.at(-1)?.time ?? results.lifeHistory.at(-1)?.time ?? 0;
  const stage = results.failed ? stageAt(plan, breakAt) : plan.start + plan.stageStarts.length - 1;
  return { date, start: plan.start, stage, accuracy: Math.round(accuracyOf(results.judgmentCounts) * 100) / 100 };
}

export const RAMP_KEY = arcadeKey('ramp');

export function parseRampRun(raw: unknown): RampRun | null {
  if (!isObject(raw)) return null;
  const { date, start, stage, accuracy } = raw;
  if (!isFiniteNumber(date) || date <= 0) return null;
  if (!isCount(start) || start % CHECKPOINT_EVERY !== 0) return null;
  // A stage past the generated stream can't be reached: a stored one would only open absurd checkpoints
  if (!isCount(stage) || stage < start || stage > start + STAGES_GENERATED - 1) return null;
  if (!isFiniteNumber(accuracy) || accuracy < 0 || accuracy > 100) return null;
  return { date, start, stage, accuracy };
}

export const rampRuns = runStore<RampRun>(RAMP_KEY, parseRampRun);

/** Checkpoints open to start from: 0, then every 5 stages reached */
export function openCheckpoints(runs: readonly RampRun[]): number[] {
  const reached = runs.reduce((m, r) => Math.max(m, r.stage), 0);
  return Array.from({ length: Math.floor(reached / CHECKPOINT_EVERY) + 1 }, (_, i) => i * CHECKPOINT_EVERY);
}

/** The best attempt from a checkpoint (the first to reach that stage on a tie), or over all of them */
export function bestRun(runs: readonly RampRun[], start?: number): RampRun | null {
  return bestOf(
    start === undefined ? runs : runs.filter((r) => r.start === start),
    (r) => r.stage,
    false
  );
}

/** How an attempt compares with the ones before it, from the same checkpoint */
export function compareRun(run: RampRun, before: readonly RampRun[]): { first: boolean; previousBest: number | null; unlocked: number | null } {
  const previousBest = bestRun(before, run.start)?.stage ?? null;
  const was = openCheckpoints(before).at(-1)!;
  const now = openCheckpoints([...before, run]).at(-1)!;
  return { first: previousBest === null, previousBest, unlocked: now > was ? now : null };
}

const dayFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });

/** "3 Dec" */
export const shortDate = (date: number): string => dayFormat.format(date);

/** The tile's line: the best stage reached, where it started from, and when */
export function rampStatus(runs: readonly RampRun[]): string | null {
  const best = bestRun(runs);
  if (!best) return null;
  return `Best stage ${best.stage}${best.start ? ` from ${best.start}` : ''} · ${shortDate(best.date)}`;
}
