import type { InputSource, JudgmentGrade } from '../../types';
import { INPUT_SOURCES, TIMING_WINDOWS } from '../../types';
import { gradeForOffset } from '../../core/judge';
import { bestOf, byDayPart, usualOf, type DayPart } from '../history';
import { arcadeKey, isCount, isFiniteNumber, isObject, runStore, stateStore } from '../storage';

// ============================================================================
// Tempo: eight clicks give the tempo, then silence; keep tapping on the beat
// that no longer plays (docs/arcade/GAME_SPEC.md, B3).
//
// Everything here is pure and driven by explicit song times (ms, the first
// click at 0, the player's offset already taken off): the grid of each tier,
// the intro's sounds, tap matching, the three ways an attempt breaks, the
// stats and the saved data. The screen feeds it times read on the audio clock.
//
// Each tier changes what "the beat" is, never only the speed: a tier is a
// cycle of grid points in beats, laid over the click pulse. The silent count
// is the number of silent grid points tapped within Great, so on Eighths a
// "beat" is an eighth note and on Three over two it is a tap of either hand.
//
// The protocol (tiers, 8 clicks, 90 ms, 128 to clear) is fixed: changing it
// means a new storage key, never two tests mixed in one history.
// ============================================================================

export const INTRO_BEATS = 8;
/** Beats 1 and 5 of the intro click louder */
export const ACCENT_BEATS: readonly number[] = [0, 4];
/** Silent beats held that clear a tier and end the attempt */
export const CLEAR_BEATS = 128;
/** Silent beats held on a tier that unlock the next one */
export const UNLOCK_BEATS = 64;
/** Outside Great is a break */
export const BREAK_MS = TIMING_WINDOWS.great;
/**
 * A tap later than this on a beat nobody tapped is no tap for it (outside Boo, as the judge
 * would say): the beat is reported missed. Up to it, the break says how late the tap was
 */
export const LATE_LIMIT_MS = TIMING_WINDOWS.boo;
/** Tempo drift is read over this many taps */
export const DRIFT_TAPS = 8;
const DRIFT_MIN_TAPS = 4;
/** Grid cycles generated past the clear, so a tap near the last silent beat still finds its nearest one */
const GUARD_CYCLES = 2;

/** 0: the only stream, or the left hand (← ↓) on Three over two; 1: the right hand (↑ →) */
export type Stream = 0 | 1;

export const TIER_IDS = [1, 2, 3, 4, 5, 6, 7, 8] as const;
export type TierId = (typeof TIER_IDS)[number];

export interface TempoTier {
  id: TierId;
  name: string;
  /** What is heard and what is tapped, one line on the card */
  pattern: string;
  /** Why it is a tier of its own */
  why: string;
  /** Tempo of each of the 7 intervals between the 8 intro clicks */
  introBpm: readonly number[];
  /** Tempo from beat 9 on */
  bpm: number;
  /** Length of the pattern's cycle, in beats */
  cycle: number;
  /** Grid points of one cycle, in beats from its start */
  points: readonly { at: number; stream: Stream }[];
  /** Soft clicks on the intro's points between beats: an uneven grid has to be heard before it is held */
  ghosts: boolean;
  /** Lane tone of each stream in the intro (two hands, two clocks) */
  tones: readonly [number, number] | null;
}

const steady = (bpm: number): number[] => Array.from({ length: INTRO_BEATS - 1 }, () => bpm);
const EVERY_BEAT = [{ at: 0, stream: 0 }] as const;

export const TEMPO_TIERS: readonly TempoTier[] = [
  { id: 1, name: 'Pulse', pattern: '100 BPM, every beat', why: 'Learn the game', introBpm: steady(100), bpm: 100, cycle: 1, points: EVERY_BEAT, ghosts: false, tones: null },
  { id: 2, name: 'Fast', pattern: '150 BPM, every beat', why: 'Shorter intervals, less time to correct', introBpm: steady(150), bpm: 150, cycle: 1, points: EVERY_BEAT, ghosts: false, tones: null },
  { id: 3, name: 'Slow', pattern: '60 BPM, every beat', why: 'Slow is harder: long intervals drift more', introBpm: steady(60), bpm: 60, cycle: 1, points: EVERY_BEAT, ghosts: false, tones: null },
  {
    id: 4,
    name: 'Eighths',
    pattern: '100 BPM clicks, tap eighth notes',
    why: 'Subdivide in your head',
    introBpm: steady(100),
    bpm: 100,
    cycle: 1,
    points: [
      { at: 0, stream: 0 },
      { at: 0.5, stream: 0 },
    ],
    ghosts: false,
    tones: null,
  },
  { id: 5, name: 'Offbeat', pattern: '100 BPM clicks, tap between them', why: 'Hold a beat against the one you heard', introBpm: steady(100), bpm: 100, cycle: 1, points: [{ at: 0.5, stream: 0 }], ghosts: false, tones: null },
  {
    id: 6,
    name: 'Accelerando',
    pattern: 'Clicks speed up from 100 to 120 BPM, keep 120',
    why: 'Land on a tempo you only heard twice',
    // The last two intervals are the 120 to keep: "heard twice"
    introBpm: [100, 104, 108, 112, 116, 120, 120],
    bpm: 120,
    cycle: 1,
    points: EVERY_BEAT,
    ghosts: false,
    tones: null,
  },
  {
    id: 7,
    name: 'Swing',
    pattern: '100 BPM, swung eighths (2:1)',
    why: 'An uneven grid',
    introBpm: steady(100),
    bpm: 100,
    cycle: 1,
    points: [
      { at: 0, stream: 0 },
      { at: 2 / 3, stream: 0 },
    ],
    ghosts: true,
    tones: null,
  },
  {
    id: 8,
    name: 'Three over two',
    pattern: '100 BPM, bars of two beats: ← ↓ three per bar, ↑ → two',
    why: 'Two clocks at once',
    introBpm: steady(100),
    bpm: 100,
    cycle: 2,
    points: [
      { at: 0, stream: 0 },
      { at: 0, stream: 1 },
      { at: 2 / 3, stream: 0 },
      { at: 1, stream: 1 },
      { at: 4 / 3, stream: 0 },
    ],
    ghosts: false,
    // ← and →: the outer key of each hand, and the two notes furthest apart (C4, B4)
    tones: [0, 3],
  },
];

export const tierOf = (id: TierId): TempoTier => TEMPO_TIERS[id - 1]!;
export const isTierId = (v: unknown): v is TierId => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= TEMPO_TIERS.length;
/** Three over two: ← ↓ are one stream, ↑ → the other */
export const twoHands = (tier: TempoTier): boolean => tier.points.some((p) => p.stream === 1);

// ----------------------------------------------------------------------------
// The grid
// ----------------------------------------------------------------------------

export interface GridBeat {
  /** Song ms, the first click at 0 */
  time: number;
  stream: Stream;
  /** Position in beats, 1-based: 41, 12.5 */
  pos: number;
  /** Index among the silent beats (0 = the first after the intro); -1 in the intro */
  silent: number;
}

/** Times of the first `count` beats of the click pulse (beat 1 at 0) */
export function beatTimes(tier: TempoTier, count: number): number[] {
  const out = [0];
  for (let n = 1; n < count; n++) out.push(out[n - 1]! + 60000 / (tier.introBpm[n - 1] ?? tier.bpm));
  return out;
}

/** When the silence starts: beat 9 */
export const silenceAt = (tier: TempoTier): number => beatTimes(tier, INTRO_BEATS + 1)[INTRO_BEATS]!;

/** Thirds of a beat are not exact in binary: keep times on a micro-ms grid so 2/3 of 600 ms is 400 */
const tidy = (ms: number): number => Math.round(ms * 1e6) / 1e6;

const grids = new Map<TierId, readonly GridBeat[]>();

/** Every grid point of a tier, intro then silence, by time (left hand first when both fall together) */
export function tierGrid(tier: TempoTier): readonly GridBeat[] {
  const cached = grids.get(tier.id);
  if (cached) return cached;
  const introCycles = Math.ceil(INTRO_BEATS / tier.cycle);
  const cycles = introCycles + Math.ceil(CLEAR_BEATS / tier.points.length) + GUARD_CYCLES;
  const beats = beatTimes(tier, cycles * tier.cycle + 1);
  const out: GridBeat[] = [];
  for (let c = 0; c < cycles; c++) {
    for (const p of tier.points) {
      const whole = Math.floor(p.at);
      const n = c * tier.cycle + whole;
      const frac = p.at - whole;
      const time = tidy(beats[n]! + frac * (beats[n + 1]! - beats[n]!));
      out.push({ time, stream: p.stream, pos: n + 1 + frac, silent: n >= INTRO_BEATS ? 0 : -1 });
    }
  }
  out.sort((a, b) => a.time - b.time || a.stream - b.stream);
  let k = 0;
  for (const b of out) if (b.silent >= 0) b.silent = k++;
  grids.set(tier.id, out);
  return out;
}

/** The silent beat with this index */
export function silentBeat(tier: TempoTier, index: number): GridBeat | null {
  return tierGrid(tier).find((b) => b.silent === index) ?? null;
}

export type IntroSound =
  /** A click of the pulse: beat 0..7 */
  | { kind: 'click'; time: number; beat: number; accent: boolean }
  /** A softer click on a grid point between beats (Swing) */
  | { kind: 'ghost'; time: number }
  /** A lane tone on one stream's grid point (Three over two) */
  | { kind: 'tone'; time: number; lane: number; stream: Stream };

/** What plays before the silence, by time. Nothing plays from beat 9 on */
export function introSounds(tier: TempoTier): IntroSound[] {
  const out: IntroSound[] = beatTimes(tier, INTRO_BEATS).map((time, beat) => ({ kind: 'click', time, beat, accent: ACCENT_BEATS.includes(beat) }));
  const intro = tierGrid(tier).filter((b) => b.silent < 0);
  if (tier.ghosts) for (const b of intro) if (!Number.isInteger(b.pos)) out.push({ kind: 'ghost', time: b.time });
  const tones = tier.tones;
  if (tones) for (const b of intro) out.push({ kind: 'tone', time: b.time, lane: tones[b.stream], stream: b.stream });
  // Stable: at one time, the click comes before the tones
  return out.sort((a, b) => a.time - b.time);
}

// ----------------------------------------------------------------------------
// An attempt
// ----------------------------------------------------------------------------

export type TempoEnd =
  | { kind: 'clear' }
  /** A tap more than 90 ms off its beat */
  | { kind: 'early' | 'late'; beat: number; offset: number }
  /** A second tap on a beat already tapped, or a beat that went 90 ms without one */
  | { kind: 'double' | 'missed'; beat: number };

export type TempoBreak = Exclude<TempoEnd, { kind: 'clear' }>;

export type TempoEvent =
  /** `counted`: a silent beat held. Intro taps are judged and shown, never counted */
  | { type: 'tap'; beat: GridBeat; offset: number; grade: JudgmentGrade; counted: boolean }
  /** `offset`: from the beat, for a tap that broke it; null for a missed beat */
  | { type: 'break'; end: TempoBreak; beat: GridBeat; offset: number | null }
  | { type: 'clear' };

export interface TempoRun {
  /** Date.now() when the attempt ended */
  date: number;
  tier: TierId;
  /** The input most taps came from: keyboard and pad attempts are not compared */
  source: InputSource;
  /** Silent beats held */
  held: number;
  /** Each held silent beat and its tap's offset (ms, + late), by beat */
  taps: [beat: number, offset: number][];
  end: TempoEnd;
}

const round1 = (ms: number): number => Math.round(ms * 10) / 10;

/**
 * One attempt on one tier. Feed it, oldest first, `tap` with each tap's song time (offset
 * taken off) and `advance` with the time up to which beats may be declared missed.
 */
export class TempoSession {
  readonly grid: readonly GridBeat[];
  private readonly streams: [number[], number[]] = [[], []];
  /** Grid indexes of the silent beats, by time */
  private readonly silentOrder: number[] = [];
  private readonly tapped = new Set<number>();
  private readonly held: { beat: GridBeat; offset: number }[] = [];
  /** First entry of silentOrder not known to be tapped */
  private due = 0;
  private ended: TempoEnd | null = null;
  private readonly sources: Record<InputSource, number> = { keyboard: 0, gamepad: 0 };
  private lastSource: InputSource;
  private readonly hands: boolean;

  constructor(
    readonly tier: TempoTier,
    /** The input that started the attempt: the source when no tap tells otherwise */
    source: InputSource = 'keyboard'
  ) {
    this.grid = tierGrid(tier);
    this.hands = twoHands(tier);
    this.lastSource = source;
    this.grid.forEach((b, i) => {
      this.streams[b.stream].push(i);
      if (b.silent >= 0) this.silentOrder.push(i);
    });
  }

  get over(): boolean {
    return this.ended !== null;
  }

  get end(): TempoEnd | null {
    return this.ended;
  }

  /** Silent beats held so far */
  get count(): number {
    return this.held.length;
  }

  get source(): InputSource {
    const { keyboard, gamepad } = this.sources;
    return keyboard === gamepad ? this.lastSource : keyboard > gamepad ? 'keyboard' : 'gamepad';
  }

  /** The stream a lane taps: on Three over two ← ↓ are the left hand, ↑ → the right */
  streamOf(lane: number): Stream {
    return this.hands && lane >= 2 ? 1 : 0;
  }

  /** A tap at song time `t`: missed beats before it break first, then the tap is judged on its nearest beat */
  tap(t: number, lane: number, source: InputSource = 'keyboard'): TempoEvent[] {
    if (this.ended) return [];
    this.sources[source]++;
    this.lastSource = source;
    const i = this.nearest(this.streamOf(lane), t);
    const beat = this.grid[i]!;
    const missed = this.expire(t, i);
    if (missed) return [missed];
    const offset = t - beat.time;
    if (beat.silent < 0) return [{ type: 'tap', beat, offset, grade: gradeForOffset(offset), counted: false }];
    if (this.tapped.has(i)) return [this.break({ kind: 'double', beat: beat.silent }, beat, offset)];
    if (offset > LATE_LIMIT_MS) return [this.break({ kind: 'missed', beat: beat.silent }, beat, null)];
    // Rounded away from zero: a break at 90.04 ms must stay over 90 once stored, or loading drops the attempt
    if (Math.abs(offset) > BREAK_MS) return [this.break({ kind: offset < 0 ? 'early' : 'late', beat: beat.silent, offset: Math.sign(offset) * (Math.ceil(Math.abs(offset) * 10) / 10) }, beat, offset)];
    this.tapped.add(i);
    this.held.push({ beat, offset });
    const out: TempoEvent[] = [{ type: 'tap', beat, offset, grade: gradeForOffset(offset), counted: true }];
    if (this.held.length >= CLEAR_BEATS) {
      this.ended = { kind: 'clear' };
      out.push({ type: 'clear' });
    }
    return out;
  }

  /** Time has reached `t`: a silent beat more than 90 ms behind with no tap breaks the attempt */
  advance(t: number): TempoEvent[] {
    if (this.ended) return [];
    const missed = this.expire(t, -1);
    return missed ? [missed] : [];
  }

  private expire(t: number, except: number): TempoEvent | null {
    while (this.due < this.silentOrder.length && this.tapped.has(this.silentOrder[this.due]!)) this.due++;
    for (let k = this.due; k < this.silentOrder.length; k++) {
      const i = this.silentOrder[k]!;
      const b = this.grid[i]!;
      if (t <= b.time + BREAK_MS) return null;
      if (i !== except && !this.tapped.has(i)) return this.break({ kind: 'missed', beat: b.silent }, b, null);
    }
    return null;
  }

  private break(end: TempoBreak, beat: GridBeat, offset: number | null): TempoEvent {
    this.ended = end;
    return { type: 'break', end, beat, offset };
  }

  /** The stream's grid point nearest to `t`; the earlier one on a tie */
  private nearest(stream: Stream, t: number): number {
    const idx = this.streams[stream];
    let lo = 0;
    let hi = idx.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.grid[idx[mid]!]!.time < t) lo = mid + 1;
      else hi = mid;
    }
    const after = idx[lo]!;
    const before = idx[lo - 1];
    if (before === undefined || this.grid[after]!.time < t) return after;
    return t - this.grid[before]!.time <= this.grid[after]!.time - t ? before : after;
  }

  /** The attempt as saved, once it is over (an attempt stopped before its end is never saved) */
  run(date: number): TempoRun {
    if (!this.ended) throw new Error('Tempo: an attempt is saved only once it is over');
    return {
      date,
      tier: this.tier.id,
      source: this.source,
      held: this.held.length,
      // Both hands tap the downbeat: by beat, whichever came first
      taps: this.held.map((h): [number, number] => [h.beat.silent, round1(h.offset)]).sort((a, b) => a[0] - b[0]),
      end: this.ended,
    };
  }
}

// ----------------------------------------------------------------------------
// Stats
// ----------------------------------------------------------------------------

/** Mean offset of the held taps (ms, + late): the early or late tendency */
export function meanOffset(offsets: readonly number[]): number | null {
  return offsets.length ? offsets.reduce((a, b) => a + b, 0) / offsets.length : null;
}

/**
 * Tempo drift in %, + speeding up, − slowing down: a line fitted through tap times against
 * grid times. A slope of 1.021 means each interval tapped is 2.1 % longer than the grid's, a
 * tempo of 1 / 1.021. Null under 4 taps, where one tap would make the trend.
 */
export function tempoDrift(samples: readonly { time: number; offset: number }[]): number | null {
  if (samples.length < DRIFT_MIN_TAPS) return null;
  const n = samples.length;
  const mx = samples.reduce((a, s) => a + s.time, 0) / n;
  const my = samples.reduce((a, s) => a + s.time + s.offset, 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (const s of samples) {
    const dx = s.time - mx;
    sxy += dx * (s.time + s.offset - my);
    sxx += dx * dx;
  }
  if (sxx === 0) return null;
  const slope = sxy / sxx;
  return slope > 0 ? (1 / slope - 1) * 100 : null;
}

export interface TempoSummary {
  held: number;
  mean: number | null;
  /** Over the last DRIFT_TAPS held taps */
  drift: number | null;
  driftTaps: number;
}

export function summarize(run: Pick<TempoRun, 'tier' | 'taps'>): TempoSummary {
  const tier = tierOf(run.tier);
  const last = run.taps.slice(-DRIFT_TAPS).flatMap(([beat, offset]) => {
    const b = silentBeat(tier, beat);
    return b ? [{ time: b.time, offset }] : [];
  });
  return { held: run.taps.length, mean: meanOffset(run.taps.map(([, o]) => o)), drift: tempoDrift(last), driftTaps: last.length };
}

const FRACTIONS: readonly [number, string][] = [
  [1 / 2, '½'],
  [1 / 3, '⅓'],
  [2 / 3, '⅔'],
];

/** "41", "12½", "9⅔" */
export function beatLabel(pos: number): string {
  const whole = Math.floor(pos + 1e-9);
  const frac = pos - whole;
  if (frac < 1e-6) return `${whole}`;
  const f = FRACTIONS.find(([v]) => Math.abs(v - frac) < 1e-6);
  return f ? `${whole}${f[1]}` : pos.toFixed(2);
}

/** Where and why an attempt ended: "Beat 41, 96 ms late" */
export function endText(tierId: TierId, end: TempoEnd): string {
  if (end.kind === 'clear') return `Cleared: ${CLEAR_BEATS} silent beats`;
  const tier = tierOf(tierId);
  const b = silentBeat(tier, end.beat);
  const hand = b && twoHands(tier) ? ` (${b.stream === 0 ? 'left' : 'right'} hand)` : '';
  const where = `Beat ${b ? beatLabel(b.pos) : '?'}${hand}`;
  switch (end.kind) {
    case 'early':
    case 'late':
      return `${where}, ${Math.round(Math.abs(end.offset))} ms ${end.kind}`;
    case 'double':
      return `${where}, tapped twice`;
    case 'missed':
      return `${where}, no tap`;
  }
}

/** "+14 ms late", "−6 ms early", "on the beat" */
export function tendencyText(mean: number | null): string {
  if (mean === null) return '—';
  const ms = Math.round(mean);
  if (ms === 0) return 'on the beat';
  return `${ms > 0 ? '+' : '−'}${Math.abs(ms)} ms ${ms > 0 ? 'late' : 'early'}`;
}

/** "slowing down 2.1 %", "speeding up 0.8 %", "steady" */
export function driftText(drift: number | null): string {
  if (drift === null) return '—';
  const pct = Math.abs(drift).toFixed(1);
  if (pct === '0.0') return 'steady';
  return `${drift < 0 ? 'slowing down' : 'speeding up'} ${pct} %`;
}

// ----------------------------------------------------------------------------
// History: per tier and per input
// ----------------------------------------------------------------------------

export const runsOn = (runs: readonly TempoRun[], tier: TierId, source: InputSource): TempoRun[] => runs.filter((r) => r.tier === tier && r.source === source);

export const bestHeld = (runs: readonly TempoRun[]): TempoRun | null => bestOf(runs, (r) => r.held, false);

/** Median of the last `n` attempts' silent beats (runs oldest first) */
export const usualHeld = (runs: readonly TempoRun[], n = 10): number | null => usualOf(runs, (r) => r.held, n);

export const heldByDayPart = (runs: readonly TempoRun[]): Record<DayPart, { runs: number; median: number | null }> => byDayPart(runs, (r) => r.held);

export interface TempoState {
  /** The tier chosen last */
  tier: TierId;
  /** The highest tier open */
  unlocked: TierId;
}

export const initialTempoState = (): TempoState => ({ tier: 1, unlocked: 1 });

/** The highest tier open: what the state says, or what the runs prove (64 held opens the next) */
export function unlockedTier(runs: readonly TempoRun[], state: TempoState): TierId {
  let top: number = state.unlocked;
  for (const r of runs) if (r.held >= UNLOCK_BEATS) top = Math.max(top, r.tier + 1);
  return Math.min(top, TEMPO_TIERS.length) as TierId;
}

/** Tiers held to the end at least once */
export const clearedTiers = (runs: readonly TempoRun[]): Set<TierId> => new Set(runs.filter((r) => r.end.kind === 'clear').map((r) => r.tier));

// ----------------------------------------------------------------------------
// Saved data: checked on load, anything malformed is dropped
// ----------------------------------------------------------------------------

const END_KINDS = ['clear', 'early', 'late', 'double', 'missed'] as const;

function parseEnd(raw: unknown, held: number): TempoEnd | null {
  if (!isObject(raw) || !END_KINDS.includes(raw.kind as TempoEnd['kind'])) return null;
  const kind = raw.kind as TempoEnd['kind'];
  if (kind === 'clear') return held === CLEAR_BEATS ? { kind } : null;
  if (held >= CLEAR_BEATS || !isCount(raw.beat)) return null;
  if (kind === 'double' || kind === 'missed') return { kind, beat: raw.beat };
  const offset = raw.offset;
  if (!isFiniteNumber(offset) || Math.abs(offset) <= BREAK_MS || offset > LATE_LIMIT_MS || offset < 0 !== (kind === 'early')) return null;
  return { kind, beat: raw.beat, offset };
}

export function parseTempoRun(raw: unknown): TempoRun | null {
  if (!isObject(raw)) return null;
  if (!isFiniteNumber(raw.date) || !isTierId(raw.tier) || !INPUT_SOURCES.includes(raw.source as InputSource)) return null;
  if (!isCount(raw.held) || raw.held > CLEAR_BEATS || !Array.isArray(raw.taps) || raw.taps.length !== raw.held) return null;
  const taps: [number, number][] = [];
  for (const t of raw.taps as unknown[]) {
    if (!Array.isArray(t) || t.length !== 2 || !isCount(t[0]) || !isFiniteNumber(t[1]) || Math.abs(t[1]) > BREAK_MS) return null;
    // Each silent beat is held once, in order
    if (taps.length && t[0] <= taps.at(-1)![0]) return null;
    taps.push([t[0], t[1]]);
  }
  const end = parseEnd(raw.end, raw.held);
  if (!end) return null;
  return { date: raw.date, tier: raw.tier, source: raw.source as InputSource, held: raw.held, taps, end };
}

export function parseTempoState(raw: unknown): TempoState | null {
  if (!isObject(raw) || !isTierId(raw.tier) || !isTierId(raw.unlocked) || raw.tier > raw.unlocked) return null;
  return { tier: raw.tier, unlocked: raw.unlocked };
}

export const tempoRuns = runStore(arcadeKey('tempo'), parseTempoRun);
export const tempoState = stateStore(arcadeKey('tempo.state'), parseTempoState, initialTempoState);
