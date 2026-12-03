import type { InputSource } from '../types';
import { INPUT_SOURCES } from '../types';

// ============================================================================
// Reflex drill: an arrow lights up after a random wait, hit it.
//
// A choice reaction time test (4 arrows), not a rhythm test. A song lets every
// note be anticipated; here the wait follows an exponential law, so having
// waited a while makes the arrow no more likely to come now: there is no
// moment worth guessing. What is left is how fast you see and answer.
//
// The box arrows show in (fixed shape, as large as the screen allows) is cut in
// four columns, in the playfield's lane order: ← ↓ ↑ →. An arrow shows anywhere
// in its own column. The eye still has to find it, but its place never
// contradicts its direction: anywhere on screen, ↑ low and ↓ high got mixed up.
// A fixed shape keeps the eye travel the same in a wide or a narrow window.
//
// The protocol never changes (4 warm-up arrows, then 24 counted, 6 per lane,
// the same wait law, the same box): runs stay comparable from one day to the
// next, which is why they are kept. Changing it means a new storage key, not a
// mix of two tests in one history.
// ============================================================================

export const REFLEX_TRIALS = 24;
export const REFLEX_LANES = 4;
/**
 * Arrows before the counted ones, one per direction: same rules, nothing kept. The first
 * two runs ever played were each ~45 ms slower over their first half than their second
 */
export const WARMUP_TRIALS = 4;
/** Wait before an arrow: MIN + exponential(MEAN), capped at MAX. About 1.5 s on average */
export const WAIT_MIN_MS = 600;
export const WAIT_MEAN_MS = 900;
export const WAIT_MAX_MS = 3500;
/** Faster than this after the arrow shows is a guess, not a reaction: a false start */
export const MIN_REACTION_MS = 100;
/** No answer by then: too slow, on to the next arrow */
export const TIMEOUT_MS = 1500;

/** Width / height of the box arrows show in: four columns side by side */
export const TARGET_ASPECT = 2;

export interface Box {
  cx: number;
  cy: number;
  width: number;
  height: number;
}

/** The largest TARGET_ASPECT box inside `width` × `height`, centered on (cx, cy) */
export function targetBox(cx: number, cy: number, width: number, height: number): Box {
  const h = Math.max(0, Math.min(height, width / TARGET_ASPECT));
  return { cx, cy, width: h * TARGET_ASPECT, height: h };
}

/** Uniform over the lane's column of the box, `arrowWidth` kept inside it */
export function targetIn(box: Box, lane: number, arrowWidth: number, random: () => number): { x: number; y: number } {
  const column = box.width / REFLEX_LANES;
  const center = box.cx - box.width / 2 + column * (lane + 0.5);
  return { x: center + (random() - 0.5) * Math.max(0, column - arrowWidth), y: box.cy + (random() - 0.5) * box.height };
}

/** Reaction in ms, or why there is none */
export type ReflexOutcome = number | 'wrong' | 'late';
export type ReflexTrial = [lane: number, outcome: ReflexOutcome];

export interface ReflexRun {
  /** Date.now() when the run ended */
  date: number;
  /** The input most answers came from: keyboard and pad times are not compared */
  source: InputSource;
  /** One per arrow, in the order shown */
  trials: ReflexTrial[];
  /** Presses before an arrow, or under MIN_REACTION_MS after it; the arrow is shown again later */
  falseStarts: number;
}

export function waitMs(random: () => number): number {
  return Math.min(WAIT_MAX_MS, WAIT_MIN_MS - Math.log(1 - random()) * WAIT_MEAN_MS);
}

/** Every lane the same number of times, shuffled (Fisher-Yates) */
export function shuffledDeck(random: () => number, size = REFLEX_TRIALS): number[] {
  const deck = Array.from({ length: size }, (_, i) => i % REFLEX_LANES);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [deck[i], deck[j]] = [deck[j]!, deck[i]!];
  }
  return deck;
}

/** `warmup`: it happened during the warm-up arrows, and counts for nothing */
export type ReflexEvent = (
  | { type: 'onset'; lane: number }
  | { type: 'hit'; lane: number; ms: number }
  | { type: 'wrong'; lane: number; pressed: number }
  | { type: 'late'; lane: number }
  | { type: 'false-start'; pressed: number }
) & { warmup: boolean };

/**
 * One run, driven by timestamps on the performance.now() timeline: `press` with each
 * press's own event time, oldest first, then `tick` with the frame's time. The arrow
 * counts as shown from the frame that draws it. The warm-up arrows come first.
 */
export class ReflexSession {
  readonly trials: ReflexTrial[] = [];
  /** Warm-up answers: shown, never saved */
  readonly warmup: ReflexTrial[] = [];
  /** Counted ones only */
  falseStarts = 0;
  private readonly deck: number[];
  private readonly warmupDeck: number[];
  private showing: { lane: number; at: number; warmup: boolean } | null = null;
  private dueAt: number;
  /** Answers per input, for the run's source */
  private readonly answers: Record<InputSource, number> = { keyboard: 0, gamepad: 0 };
  private lastSource: InputSource = 'keyboard';

  constructor(
    start: number,
    private readonly random: () => number = Math.random,
    private readonly warmupTrials = WARMUP_TRIALS
  ) {
    this.deck = shuffledDeck(random);
    this.warmupDeck = shuffledDeck(random, warmupTrials);
    this.dueAt = start + waitMs(random);
  }

  get warmingUp(): boolean {
    return this.warmup.length < this.warmupTrials;
  }

  get done(): boolean {
    return this.trials.length >= REFLEX_TRIALS;
  }

  /** The lane lit up, if any */
  get lit(): number | null {
    return this.showing?.lane ?? null;
  }

  get source(): InputSource {
    const { keyboard, gamepad } = this.answers;
    return keyboard === gamepad ? this.lastSource : keyboard > gamepad ? 'keyboard' : 'gamepad';
  }

  /** A press: `late` first if the arrow had timed out by `t`, then what the press did */
  press(lane: number, t: number, source: InputSource = 'keyboard'): ReflexEvent[] {
    const out: ReflexEvent[] = [];
    const late = this.expire(t);
    if (late) out.push(late);
    const e = this.answer(lane, t, source);
    if (e) out.push(e);
    return out;
  }

  private answer(lane: number, t: number, source: InputSource): ReflexEvent | null {
    if (this.done) return null;
    const s = this.showing;
    const warmup = this.warmingUp;
    if (!s || t - s.at < MIN_REACTION_MS) {
      // The arrow goes back in its deck: it was barely seen, it is shown again later
      if (s) {
        const deck = s.warmup ? this.warmupDeck : this.deck;
        deck.splice(Math.floor(this.random() * (deck.length + 1)), 0, s.lane);
      }
      this.showing = null;
      if (!warmup) this.falseStarts++;
      this.dueAt = t + waitMs(this.random);
      return { type: 'false-start', pressed: lane, warmup };
    }
    if (!warmup) {
      this.answers[source]++;
      this.lastSource = source;
    }
    if (lane === s.lane) {
      const ms = Math.round(t - s.at);
      this.end([s.lane, ms], t);
      return { type: 'hit', lane, ms, warmup };
    }
    this.end([s.lane, 'wrong'], t);
    return { type: 'wrong', lane: s.lane, pressed: lane, warmup };
  }

  /** A frame drawn at `now`: the arrow times out, or the next one lights up */
  tick(now: number): ReflexEvent | null {
    if (this.done) return null;
    const late = this.expire(now);
    if (late) return late;
    if (this.showing || now < this.dueAt) return null;
    const warmup = this.warmingUp;
    const lane = (warmup ? this.warmupDeck : this.deck).pop()!;
    this.showing = { lane, at: now, warmup };
    return { type: 'onset', lane, warmup };
  }

  private expire(now: number): ReflexEvent | null {
    const s = this.showing;
    if (!s || now - s.at < TIMEOUT_MS) return null;
    this.end([s.lane, 'late'], s.at + TIMEOUT_MS);
    return { type: 'late', lane: s.lane, warmup: s.warmup };
  }

  run(date: number): ReflexRun {
    return { date, source: this.source, trials: this.trials.map((t) => [...t]), falseStarts: this.falseStarts };
  }

  private end(trial: ReflexTrial, t: number): void {
    (this.warmingUp ? this.warmup : this.trials).push(trial);
    this.showing = null;
    this.dueAt = t + waitMs(this.random);
  }
}

// ----------------------------------------------------------------------------
// Stats
// ----------------------------------------------------------------------------

/** Median; null for no values. Infinity is a value: it sorts last */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/**
 * A wrong arrow or no answer counts as infinitely slow. The median of right answers alone
 * would reward guessing fast; a mean would let one daydream outweigh twenty good reactions.
 * More than half the arrows missed and the median is Infinity: no time for that run.
 */
const reaction = (o: ReflexOutcome): number => (typeof o === 'number' ? o : Infinity);

export interface ReflexSummary {
  median: number;
  /** Fastest right answer */
  fastest: number | null;
  right: number;
  wrong: number;
  late: number;
  falseStarts: number;
  /** Median per lane, same rule; null for a lane never shown */
  perLane: (number | null)[];
}

export function summarize(run: Pick<ReflexRun, 'trials' | 'falseStarts'>): ReflexSummary {
  const hits = run.trials.map(([, o]) => o).filter((o): o is number => typeof o === 'number');
  return {
    median: median(run.trials.map(([, o]) => reaction(o))) ?? Infinity,
    fastest: hits.length ? Math.min(...hits) : null,
    right: hits.length,
    wrong: run.trials.filter(([, o]) => o === 'wrong').length,
    late: run.trials.filter(([, o]) => o === 'late').length,
    falseStarts: run.falseStarts,
    perLane: Array.from({ length: REFLEX_LANES }, (_, lane) => median(run.trials.filter(([l]) => l === lane).map(([, o]) => reaction(o)))),
  };
}

const runMedian = (r: ReflexRun): number => summarize(r).median;

/** The run with the lowest median on this input, if one has a time */
export function bestRun(runs: readonly ReflexRun[], source: InputSource): ReflexRun | null {
  let best: ReflexRun | null = null;
  let bestMs = Infinity;
  for (const r of runs) {
    if (r.source !== source) continue;
    const m = runMedian(r);
    if (m < bestMs) [best, bestMs] = [r, m];
  }
  return best;
}

/** Usual level: the median of the last `n` runs' medians on this input (runs oldest first) */
export function usual(runs: readonly ReflexRun[], source: InputSource, n = 10): number | null {
  const last = runs.filter((r) => r.source === source).slice(-n);
  const m = median(last.map(runMedian));
  return m === null || !Number.isFinite(m) ? null : m;
}

export const DAY_PARTS = [
  { id: 'night', label: 'Night', from: 0, to: 6 },
  { id: 'morning', label: 'Morning', from: 6, to: 12 },
  { id: 'afternoon', label: 'Afternoon', from: 12, to: 18 },
  { id: 'evening', label: 'Evening', from: 18, to: 24 },
] as const;
export type DayPart = (typeof DAY_PARTS)[number]['id'];

/** Local time of day */
export function dayPart(date: number): DayPart {
  const h = new Date(date).getHours();
  return DAY_PARTS.find((p) => h >= p.from && h < p.to)!.id;
}

/** Per time of day, on this input: how many runs, and the median of their medians */
export function byDayPart(runs: readonly ReflexRun[], source: InputSource): Record<DayPart, { runs: number; median: number | null }> {
  const out = {} as Record<DayPart, { runs: number; median: number | null }>;
  for (const p of DAY_PARTS) {
    const here = runs.filter((r) => r.source === source && dayPart(r.date) === p.id);
    const m = median(here.map(runMedian));
    out[p.id] = { runs: here.length, median: m === null || !Number.isFinite(m) ? null : m };
  }
  return out;
}

// ----------------------------------------------------------------------------
// Saved runs: checked on load, anything malformed is dropped
// ----------------------------------------------------------------------------

const isOutcome = (o: unknown): o is ReflexOutcome => o === 'wrong' || o === 'late' || (typeof o === 'number' && Number.isFinite(o) && o >= 0);

const isTrial = (t: unknown): t is ReflexTrial =>
  Array.isArray(t) && t.length === 2 && Number.isInteger(t[0]) && (t[0] as number) >= 0 && (t[0] as number) < REFLEX_LANES && isOutcome(t[1]);

export function parseReflexRun(raw: unknown): ReflexRun | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.date !== 'number' || !Number.isFinite(r.date)) return null;
  if (!INPUT_SOURCES.includes(r.source as InputSource)) return null;
  if (!Number.isInteger(r.falseStarts) || (r.falseStarts as number) < 0) return null;
  // Another length is another protocol: not comparable
  if (!Array.isArray(r.trials) || r.trials.length !== REFLEX_TRIALS || !r.trials.every(isTrial)) return null;
  return { date: r.date, source: r.source as InputSource, trials: r.trials.map(([l, o]: ReflexTrial) => [l, o]), falseStarts: r.falseStarts as number };
}
