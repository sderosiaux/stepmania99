import type { Note } from '../types';
import type { JudgeEvent } from './judge';
import type { TimingData } from './timing-data';

// ============================================================================
// Hold drill: keep a grade for as long as possible, and take it again from the
// last checkpoint each time it is lost.
//
// A slip is an arrow that costs the grade: under a Perfect for AAA, under a
// Marvelous for AAAA, and for both a dropped freeze or a mine. The run stops on
// it, says by how much it was off, goes back to the checkpoint and starts
// again, as many times as it takes (GameController plays that part). Going back
// gives back what the run had there, combo and judgments: what adds up is one
// clean take of the song, and a slip costs no more than its passage.
//
// The distance between checkpoints follows the player, so that holding to the
// next one stays worth trying at any level: a passage held at the first try
// makes the next one twice as long, and three slips in the same one halve it.
// ============================================================================

const DRILL_GRADES = ['AAA', 'AAAA'] as const;
export type DrillGrade = (typeof DRILL_GRADES)[number];
/** The least an arrow can be for the grade to hold, and the first judgment that loses it */
export const DRILL_JUDGMENT = {
  AAA: { keeps: 'perfect', loses: 'great' },
  AAAA: { keeps: 'marvelous', loses: 'perfect' },
} as const;

/** Did this judgment leave the grade standing? */
export const keeps = (grade: DrillGrade, e: JudgeEvent): boolean =>
  e.kind === 'hold' ? e.grade === 'ok' : e.kind === 'tap' && (e.grade === 'marvelous' || e.grade === DRILL_JUDGMENT[grade].keeps);

/** Practice: a loop with no stop, the same with arrows that vanish (core/blind.ts), or a grade to hold */
export const PRACTICE_MODES = ['loop', 'hidden', ...DRILL_GRADES] as const;
export type PracticeMode = (typeof PRACTICE_MODES)[number];

const BAR_BEATS = 4;
/** Checkpoints stand on half bars */
const UNIT_BEATS = BAR_BEATS / 2;
/** From one checkpoint to the next, in units: 2 bars at the start, 8 at most */
const FIRST_SPAN = 4;
const MAX_SPAN = 16;
/** Slips in one passage before it is halved */
const STUCK = 3;
/** The music comes back this long before the first arrow, real ms */
const LEAD_MS = 1250;
/** Arrows and lines come from the same beats, through floats */
const EPSILON_MS = 1;

export interface Slip {
  /** Song ms of the arrow */
  time: number;
  lane: number;
  kind: 'late' | 'early' | 'missed' | 'freeze' | 'mine';
  /** How late or early, real ms. 0 when it is not a matter of timing */
  ms: number;
}

/** Arrows in a row, and how long that was, real ms */
export interface Streak {
  arrows: number;
  ms: number;
}

const NONE: Streak = { arrows: 0, ms: 0 };
const longer = (a: Streak, b: Streak): Streak => (b.ms > a.ms ? b : a);

export class Drill {
  /** Held right now, and the longest before it: in this drill, and ever */
  streak = NONE;
  longest = NONE;
  best: Streak;
  /** What there was to beat */
  readonly before: Streak;
  /** The clean take so far: every judgment from the top, without the tries that failed */
  take: JudgeEvent[] = [];
  readonly slips: Slip[] = [];
  /** Arrows played in all: with the slips, how often one gets away */
  arrows = 0;

  /** Song ms of every half bar, from the bar line before the first arrow to one after the last */
  private readonly lines: number[] = [];
  /** The last checkpoint, and how far the next one is */
  private from = 0;
  private span = FIRST_SPAN;
  /** Since that checkpoint: slips, and arrows held */
  private tries = 0;
  private held = 0;
  /** Song ms of the streak's first arrow */
  private since: number | null = null;
  private slipped = false;
  private readonly total: number;

  constructor(
    private readonly notes: readonly Note[],
    readonly grade: DrillGrade,
    timing: Pick<TimingData, 'beatToTime' | 'timeToBeat'>,
    private readonly rate = 1,
    best: Streak | null = null
  ) {
    this.best = this.before = best ?? NONE;
    this.total = notes.filter((n) => n.type !== 'mine').length;
    const bar = Math.floor(timing.timeToBeat(notes[0]?.time ?? 0) / BAR_BEATS + 1e-6) * BAR_BEATS;
    const last = notes.at(-1)?.time ?? 0;
    for (let beat = bar; (this.lines.at(-1) ?? -Infinity) <= last; beat += UNIT_BEATS) this.lines.push(timing.beatToTime(beat));
  }

  /** Song ms of the last checkpoint: a slip costs nothing before it */
  get passed(): number {
    return this.lines[this.from]!;
  }

  /** Song ms of the next checkpoint. The last one is the end */
  get checkpoint(): number {
    return this.lines[Math.min(this.from + this.span, this.lines.length - 1)]!;
  }

  /** The arrows of the next try: those from the last checkpoint on */
  get ahead(): Note[] {
    return this.notes.filter((n) => n.time >= this.passed - EPSILON_MS);
  }

  /** Song ms where its music starts */
  get start(): number {
    return (this.ahead[0]?.time ?? 0) - LEAD_MS * this.rate;
  }

  /** The take has every arrow of the song, in however many tries */
  get complete(): boolean {
    return this.take.filter((e) => e.kind === 'tap').length >= this.total;
  }

  /** Every arrow is in the streak: the grade, from end to end */
  get whole(): boolean {
    return this.streak.arrows >= this.total;
  }

  /** The 8 bars where the most arrows got away: what to drill next. Null when none stand out */
  get worst(): { from: number; to: number; slips: number } | null {
    const { lines } = this;
    // A drill as short as that is one already
    if (lines.length <= 2 * MAX_SPAN) return null;
    let worst: { from: number; to: number; slips: number } | null = null;
    for (const s of this.slips) {
      // From the bar before it: room to get into it
      const bar = Math.floor((lines.findIndex((t) => t > s.time) - 1) / 2) * 2;
      const i = Math.max(0, Math.min(bar - 2, lines.length - 1 - MAX_SPAN));
      const [from, to] = [lines[i]! - EPSILON_MS, lines[i + MAX_SPAN]! - 2 * EPSILON_MS];
      const slips = this.slips.filter((x) => x.time >= from && x.time <= to).length;
      if (slips >= STUCK && slips > (worst?.slips ?? 0)) worst = { from, to, slips };
    }
    return worst;
  }

  /** An arrow was judged. True when it cost the grade */
  judge(e: JudgeEvent): boolean {
    if (e.kind === 'tap') this.arrows++;
    if (!keeps(this.grade, e)) {
      const { time, lane } = e.note;
      if (e.kind === 'tap' && e.grade !== 'miss') this.slips.push({ time, lane, kind: e.offset < 0 ? 'early' : 'late', ms: Math.abs(e.offset) });
      else this.slips.push({ time, lane, kind: e.kind === 'tap' ? 'missed' : e.kind === 'hold' ? 'freeze' : 'mine', ms: 0 });
      this.cutStreak(e.kind === 'tap' ? time : e.time);
      // On the first arrows of a passage, the one before is held already, though not long enough ago to have been taken
      if (e.kind === 'tap' && this.heldUpTo(time)) this.reach(time + EPSILON_MS);
      this.slipped = true;
      return true;
    }
    this.take.push(e);
    if (e.kind === 'tap') {
      this.held++;
      this.since ??= e.note.time;
      this.streak = { arrows: this.streak.arrows + 1, ms: Math.max(this.streak.ms, (e.note.time - this.since) / this.rate) };
    }
    return false;
  }

  /** Song ms. A miss is known late, when arrows after it may have been hit: they are not in the streak it ends */
  private cutStreak(at: number): void {
    const since = this.since ?? Infinity;
    const times = this.take.filter((e) => e.kind === 'tap' && e.note.time >= since && e.note.time < at).map((e) => e.note.time);
    this.streak = times.length ? { arrows: times.length, ms: (Math.max(...times) - since) / this.rate } : NONE;
  }

  /** Every arrow since the checkpoint and before `time` is in the take: none of them is still waiting to be a miss */
  private heldUpTo(time: number): boolean {
    const due = this.ahead.filter((n) => n.type !== 'mine' && n.time < time - EPSILON_MS);
    return due.every((n) => this.take.some((e) => e.note.id === n.id));
  }

  /** The streak is over, whatever ended it: a slip, the last arrow, the way out */
  end(): void {
    this.longest = longer(this.longest, this.streak);
    this.best = longer(this.best, this.streak);
  }

  /** Nothing slipped up to `song`: the checkpoints on the way are taken. True when there was one */
  reach(song: number): boolean {
    const before = this.from;
    // The last line is past the last arrow: nothing starts from there
    while (this.from + this.span < this.lines.length - 1 && this.checkpoint <= song && !this.straddled(song)) {
      this.from += this.span;
      // Through a break there is nothing to hold
      if (this.tries === 0 && this.held > 0) this.span = Math.min(MAX_SPAN, this.span * 2);
      this.tries = this.held = 0;
    }
    return this.from > before;
  }

  /** A freeze from before the next checkpoint is still down at `song`: dropped after it, it would be missing from the next try */
  private straddled(song: number): boolean {
    return this.notes.some((n) => n.time < this.checkpoint - EPSILON_MS && n.endTime !== undefined && n.endTime > song);
  }

  /** The next try: from the last checkpoint after a slip, from the top once the end was reached */
  retry(): void {
    if (!this.slipped) this.from = this.tries = 0;
    else if (++this.tries === STUCK && this.span > 1) {
      this.span /= 2;
      this.tries = 0;
    }
    this.take = this.take.filter((e) => e.note.time < this.passed - EPSILON_MS);
    this.slipped = false;
    this.streak = NONE;
    this.since = null;
    this.held = 0;
  }
}
