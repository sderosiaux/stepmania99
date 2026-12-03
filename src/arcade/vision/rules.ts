import { median } from '../history';

// ============================================================================
// Vision: read a tiny arrow at the center and catch a star at the edge, both
// shown for a few frames and then covered by a mask (spec B2).
//
// The number is a display-time threshold, so everything here is counted in
// frames of the player's display and checked against the frames that really
// came. Pure rules, driven by explicit rAF and event timestamps:
//
// - RefreshMeter: before the first trial, the median of 60 frame intervals.
//   Under 50 Hz the attempt is refused: a frame would be too coarse a unit.
// - Staircase: D starts at 16 frames at 60 Hz (the same 267 ms at any rate),
//   two successes in a row lower it, one failure raises it, 3 frames a step
//   until the second reversal and 1 after, never under 1 frame. It ends after
//   8 reversals or 60 trials; the threshold is the mean display time over the
//   last 6 reversals.
// - checkFrames: a trial counts only if the frames came when they should. From
//   JS the only clock of the screen is the rAF timeline, so three things are
//   checked: the mask frame came D frames after the stimulus frame (within
//   half a frame), and neither the stimulus frame nor the mask frame was
//   followed by a gap (a gap after a frame means that frame was late to the
//   screen: the stimulus was then shown shorter, or longer, than its count).
//   A frame skipped in the middle changes nothing on screen (the stimulus
//   stays up) and is not a reason to throw a trial away: the mask is timed on
//   the frame clock, not by counting callbacks.
// - VisionAttempt: the trial loop. fixation (500-1000 ms) → stimulus (D
//   frames) → mask (200 ms) → answers (untimed; presses stamped before the
//   question frame are ignored) → feedback → next. A trial whose frames fail
//   the check is thrown away and replayed silently with a new draw at the same
//   D; the count of those is kept with the attempt.
//
// The protocol (these numbers) is fixed: attempts are kept to compare days and
// times of day. Changing it means a new storage key (records.ts).
// ============================================================================

export const LANES = 4;

/** 16 frames at 60 Hz: the first display time, in ms, whatever the refresh rate */
export const START_MS = (16 * 1000) / 60;
export const COARSE_STEP = 3;
export const FINE_STEP = 1;
/** The coarse step holds until this many reversals, the fine one after */
export const COARSE_UNTIL_REVERSALS = 2;
export const MIN_FRAMES = 1;
export const END_REVERSALS = 8;
export const MAX_TRIALS = 60;
export const THRESHOLD_REVERSALS = 6;

export const FIXATION_MIN_MS = 500;
export const FIXATION_MAX_MS = 1000;
export const MASK_MS = 200;
/** How long the right / wrong colors stay up after the answers */
export const FEEDBACK_MS = 700;

/** Frame intervals measured before the first trial */
export const MEASURE_INTERVALS = 60;
export const MIN_HZ = 50;
/**
 * Not in the spec, which only says a failed trial is replayed: a display that keeps dropping
 * frames would replay forever. At this many replays the attempt stops, unsaved, and says why
 */
export const MAX_DISCARDED = 30;

/** A threshold at or under this on a level unlocks the next one */
export const UNLOCK_MS = 120;

export type VisionLevelId = 1 | 2 | 3 | 4;

export interface VisionLevel {
  id: VisionLevelId;
  name: string;
  /** Distance of the ring from the center, as a share of the screen height; null: no ring */
  ring: number | null;
  /** Dim distractor shapes around the ring */
  clutter: boolean;
  /** What changes, for the card */
  line: string;
}

export const LEVELS: readonly VisionLevel[] = [
  { id: 1, name: 'Focus', ring: null, clutter: false, line: 'The center arrow only.' },
  { id: 2, name: 'Split', ring: 0.3, clutter: false, line: 'Plus a star on a ring, 30 % of the screen height from the center.' },
  { id: 3, name: 'Clutter', ring: 0.3, clutter: true, line: '16 dim shapes around the ring: the star is the only star.' },
  { id: 4, name: 'Wide', ring: 0.45, clutter: true, line: 'The ring at 45 % of the screen height, clutter on.' },
];

export const levelOf = (id: VisionLevelId): VisionLevel => LEVELS[id - 1]!;

// ----------------------------------------------------------------------------
// The ring: 20 slots, 18° apart, counterclockwise from the right. The four
// sides are slots 0, 5, 10, 15. A side is named by the lane of its key, so the
// key always points at it: ← left, ↓ bottom, ↑ top, → right.
// ----------------------------------------------------------------------------

export const RING_SLOTS = 20;
/** Lane → ring slot: ← left (10), ↓ bottom (15), ↑ top (5), → right (0) */
export const SIDE_SLOT: readonly number[] = [10, 15, 5, 0];
export const DISTRACTORS = 16;
/** Distractor shapes (the scene draws them): none of them is a star */
export const DISTRACTOR_KINDS = ['diamond', 'cross', 'ring', 'triangle'] as const;

const snap = (v: number): number => (Math.abs(v) < 1e-9 ? 0 : v);

/** A slot's place on a ring of `radius`, centered on 0 */
export function slotPoint(slot: number, radius: number): { x: number; y: number } {
  const a = (slot / RING_SLOTS) * Math.PI * 2;
  return { x: snap(radius * Math.cos(a)), y: snap(radius * Math.sin(a)) };
}

/** Where the star stands for a side (a lane) */
export const sidePoint = (side: number, radius: number): { x: number; y: number } => slotPoint(SIDE_SLOT[side]!, radius);

// ----------------------------------------------------------------------------
// Refresh rate
// ----------------------------------------------------------------------------

/** Collects frame times until it has MEASURE_INTERVALS intervals; the refresh interval is their median */
export class RefreshMeter {
  private readonly times: number[] = [];

  add(t: number): void {
    if (!this.done) this.times.push(t);
  }

  get done(): boolean {
    return this.times.length > MEASURE_INTERVALS;
  }

  /** Median frame interval in ms, null until done */
  get intervalMs(): number | null {
    if (!this.done) return null;
    return median(this.times.slice(1).map((t, i) => t - this.times[i]!));
  }
}

export const hzOf = (frameMs: number): number => 1000 / frameMs;

/** The first display time, in frames of this display: 16 at 60 Hz, 32 at 120, 38 at 144 */
export const startFrames = (frameMs: number): number => Math.max(MIN_FRAMES, Math.round(START_MS / frameMs));

// ----------------------------------------------------------------------------
// Staircase
// ----------------------------------------------------------------------------

export interface StairStep {
  /** Display time of the trial, in frames */
  frames: number;
  success: boolean;
  /** This trial turned the staircase around: its `frames` is a reversal */
  reversal: boolean;
}

/**
 * 2-down / 1-up on D, in frames: converges on the display time read right about 71 % of the
 * time. A reversal is the D of the trial that turned the staircase around; the first move sets
 * a direction without being one. At the floor, two more successes keep D at 1 frame.
 */
export class Staircase {
  /** D for the next trial */
  frames: number;
  readonly steps: StairStep[] = [];
  readonly reversals: number[] = [];
  private streak = 0;
  private direction: -1 | 0 | 1 = 0;

  constructor(start: number) {
    this.frames = Math.max(MIN_FRAMES, Math.round(start));
  }

  get trials(): number {
    return this.steps.length;
  }

  get done(): boolean {
    return this.reversals.length >= END_REVERSALS || this.steps.length >= MAX_TRIALS;
  }

  record(success: boolean): void {
    if (this.done) return;
    const at = this.frames;
    let move: -1 | 0 | 1 = 0;
    if (!success) {
      this.streak = 0;
      move = 1;
    } else if (++this.streak === 2) {
      this.streak = 0;
      move = -1;
    }
    const reversal = move !== 0 && this.direction !== 0 && move !== this.direction;
    if (reversal) this.reversals.push(at);
    if (move !== 0) {
      this.direction = move;
      const step = this.reversals.length < COARSE_UNTIL_REVERSALS ? COARSE_STEP : FINE_STEP;
      this.frames = Math.max(MIN_FRAMES, at + move * step);
    }
    this.steps.push({ frames: at, success, reversal });
  }

  /** D of the last trial played (the start before any) */
  get endFrames(): number {
    return this.steps.at(-1)?.frames ?? this.frames;
  }
}

/**
 * Mean display time over the last 6 reversals, in ms. An attempt that reached 60 trials with
 * fewer reversals averages the ones it has; with none at all, the last display time tried
 * stands (the spec promises a threshold for every attempt)
 */
export function thresholdMs(reversals: readonly number[], endFrames: number, frameMs: number): number {
  const last = reversals.slice(-THRESHOLD_REVERSALS);
  const frames = last.length ? last.reduce((a, b) => a + b, 0) / last.length : endFrames;
  return frames * frameMs;
}

// ----------------------------------------------------------------------------
// Trials
// ----------------------------------------------------------------------------

export interface Distractor {
  slot: number;
  /** Index in DISTRACTOR_KINDS */
  kind: number;
}

export interface TrialPlan {
  fixationMs: number;
  /** The center arrow's direction, as a lane */
  direction: number;
  /** The star's side, as the lane of its key; null without a ring */
  side: number | null;
  distractors: Distractor[];
  /** Seeds the mask's scramble: a new pattern every trial, so it can't be learned */
  maskSeed: number;
}

/** 0..n-1 from a draw in [0, 1) */
const pick = (n: number, random: () => number): number => Math.min(n - 1, Math.floor(random() * n));

/**
 * One trial's draws. Clutter fills the three other sides first, so a shape at a side never
 * gives the star away, then 13 of the 16 slots between: the star is told apart by its shape only
 */
export function planTrial(level: VisionLevel, random: () => number): TrialPlan {
  const fixationMs = FIXATION_MIN_MS + random() * (FIXATION_MAX_MS - FIXATION_MIN_MS);
  const direction = pick(LANES, random);
  const side = level.ring === null ? null : pick(LANES, random);
  const distractors: Distractor[] = [];
  if (level.clutter && side !== null) {
    const sides = SIDE_SLOT.filter((s) => s !== SIDE_SLOT[side]);
    const between = Array.from({ length: RING_SLOTS }, (_, i) => i).filter((s) => !SIDE_SLOT.includes(s));
    for (let i = between.length - 1; i > 0; i--) {
      const j = pick(i + 1, random);
      [between[i], between[j]] = [between[j]!, between[i]!];
    }
    const slots = [...sides, ...between.slice(0, DISTRACTORS - sides.length)].sort((a, b) => a - b);
    for (const slot of slots) distractors.push({ slot, kind: pick(DISTRACTOR_KINDS.length, random) });
  }
  return { fixationMs, direction, side, distractors, maskSeed: pick(2 ** 32, random) };
}

/** The mask frame is the first one at or after this time: D frames after the stimulus frame, give or take half a frame of jitter */
export const maskDueAt = (stimAt: number, frames: number, frameMs: number): number => stimAt + (frames - 0.5) * frameMs;

export interface FrameTimes {
  /** rAF time of the frame that drew the stimulus */
  stimAt: number;
  /** The frame after it */
  afterStim: number;
  /** The frame that drew the mask */
  maskAt: number;
  /** The frame after it */
  afterMask: number;
}

export type FrameCheck = { ok: true; shownMs: number } | { ok: false; shownMs: number; reason: 'duration' | 'stimulus-late' | 'mask-late' };

/** Did the stimulus stay up for `frames` frames? Off by more than half a frame anywhere: no */
export function checkFrames(f: FrameTimes, frames: number, frameMs: number): FrameCheck {
  const shownMs = f.maskAt - f.stimAt;
  const half = frameMs / 2;
  if (Math.abs(shownMs - frames * frameMs) > half) return { ok: false, shownMs, reason: 'duration' };
  if (f.afterStim - f.stimAt > frameMs + half) return { ok: false, shownMs, reason: 'stimulus-late' };
  if (f.afterMask - f.maskAt > frameMs + half) return { ok: false, shownMs, reason: 'mask-late' };
  return { ok: true, shownMs };
}

// ----------------------------------------------------------------------------
// One attempt
// ----------------------------------------------------------------------------

/** What a frame draws */
export type VisionView =
  | { kind: 'measure' }
  | { kind: 'fixation'; plan: TrialPlan }
  | { kind: 'stimulus'; plan: TrialPlan }
  /** `since`: the mask frame's time, for the burst */
  | { kind: 'mask'; plan: TrialPlan; since: number }
  | { kind: 'answer'; plan: TrialPlan; ask: 'center' | 'edge' }
  | { kind: 'feedback'; plan: TrialPlan; center: boolean; edge: boolean | null; since: number }
  | { kind: 'end' };

export type VisionEnd = 'done' | 'refused' | 'dropped';

/** What a press did */
export type VisionAnswer =
  | { type: 'center'; lane: number }
  | { type: 'answered'; center: boolean; edge: boolean | null; success: boolean; frames: number; shownMs: number };

type Phase =
  | { kind: 'measure' }
  | { kind: 'fixation'; plan: TrialPlan; from: number }
  | { kind: 'stimulus'; plan: TrialPlan; at: number; after: number | null }
  | { kind: 'mask'; plan: TrialPlan; at: number; stimAt: number; afterStim: number; check: FrameCheck | null }
  | { kind: 'answer'; plan: TrialPlan; openAt: number; shownMs: number; center: number | null }
  | { kind: 'feedback'; plan: TrialPlan; since: number; center: boolean; edge: boolean | null }
  | { kind: 'end'; why: VisionEnd };

/**
 * Driven by timestamps on the performance.now() timeline: each frame, `press` for every key
 * press with its own event time, then `frame` with the frame's rAF time; the frame then draws
 * what `frame` returned. The stimulus counts as shown from the frame that draws it.
 */
export class VisionAttempt {
  readonly meter = new RefreshMeter();
  /** Measured refresh interval, once the meter is done */
  frameMs: number | null = null;
  stair: Staircase | null = null;
  /** Trials replayed because their frames failed the check */
  discarded = 0;
  private phase: Phase = { kind: 'measure' };

  constructor(
    readonly level: VisionLevel,
    private readonly random: () => number = Math.random
  ) {}

  get end(): VisionEnd | null {
    return this.phase.kind === 'end' ? this.phase.why : null;
  }

  /** Measured refresh rate, Hz */
  get hz(): number | null {
    return this.frameMs === null ? null : hzOf(this.frameMs);
  }

  /** D of the trial on screen (or next), in frames */
  get frames(): number | null {
    return this.stair?.frames ?? null;
  }

  frame(t: number): VisionView {
    const p = this.phase;
    switch (p.kind) {
      case 'measure': {
        this.meter.add(t);
        const frameMs = this.meter.intervalMs;
        if (frameMs === null) return { kind: 'measure' };
        this.frameMs = frameMs;
        if (hzOf(frameMs) < MIN_HZ) return this.stop('refused');
        this.stair = new Staircase(startFrames(frameMs));
        return this.nextTrial(t);
      }
      case 'fixation':
        if (t < p.from + p.plan.fixationMs) return { kind: 'fixation', plan: p.plan };
        this.phase = { kind: 'stimulus', plan: p.plan, at: t, after: null };
        return { kind: 'stimulus', plan: p.plan };
      case 'stimulus': {
        if (p.after === null) p.after = t;
        if (t < maskDueAt(p.at, this.stair!.frames, this.frameMs!)) return { kind: 'stimulus', plan: p.plan };
        this.phase = { kind: 'mask', plan: p.plan, at: t, stimAt: p.at, afterStim: p.after, check: null };
        return { kind: 'mask', plan: p.plan, since: t };
      }
      case 'mask': {
        const frameMs = this.frameMs!;
        if (p.check === null) p.check = checkFrames({ stimAt: p.stimAt, afterStim: p.afterStim, maskAt: p.at, afterMask: t }, this.stair!.frames, frameMs);
        if (t < p.at + MASK_MS - frameMs / 2) return { kind: 'mask', plan: p.plan, since: p.at };
        if (!p.check.ok) {
          // Silently: no question, no feedback, the staircase doesn't move; a new draw at the same D
          if (++this.discarded >= MAX_DISCARDED) return this.stop('dropped');
          return this.nextTrial(t);
        }
        this.phase = { kind: 'answer', plan: p.plan, openAt: t, shownMs: p.check.shownMs, center: null };
        return { kind: 'answer', plan: p.plan, ask: 'center' };
      }
      case 'answer':
        return { kind: 'answer', plan: p.plan, ask: p.center === null ? 'center' : 'edge' };
      case 'feedback':
        if (t < p.since + FEEDBACK_MS) return { kind: 'feedback', plan: p.plan, center: p.center, edge: p.edge, since: p.since };
        if (this.stair!.done) return this.stop('done');
        return this.nextTrial(t);
      case 'end':
        return { kind: 'end' };
    }
  }

  /** A key press at its event time: the center's direction first, then the star's side. Anything stamped before the question is ignored */
  press(lane: number, t: number): VisionAnswer | null {
    const p = this.phase;
    if (p.kind !== 'answer' || t < p.openAt) return null;
    if (p.center === null && p.plan.side !== null) {
      p.center = lane;
      return { type: 'center', lane };
    }
    const centerLane = p.center ?? lane;
    const center = centerLane === p.plan.direction;
    const edge = p.plan.side === null ? null : lane === p.plan.side;
    const success = center && edge !== false;
    const frames = this.stair!.frames;
    this.stair!.record(success);
    this.phase = { kind: 'feedback', plan: p.plan, since: t, center, edge };
    return { type: 'answered', center, edge, success, frames, shownMs: p.shownMs };
  }

  /** Threshold so far (or final), ms */
  get threshold(): number | null {
    const s = this.stair;
    return s && this.frameMs !== null ? thresholdMs(s.reversals, s.endFrames, this.frameMs) : null;
  }

  private nextTrial(t: number): VisionView {
    const plan = planTrial(this.level, this.random);
    this.phase = { kind: 'fixation', plan, from: t };
    return { kind: 'fixation', plan };
  }

  private stop(why: VisionEnd): VisionView {
    this.phase = { kind: 'end', why };
    return { kind: 'end' };
  }
}
