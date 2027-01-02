import { keeps } from './drill';
import type { JudgeEvent } from './judge';

// ============================================================================
// Hidden practice: arrows vanish before they arrive, and the player brings them
// in on the beat.
//
// Help that is always there is leaned on, so this one goes away in steps.
// Sixteen arrows in a row at Perfect or better, and the next ones vanish 50 ms
// sooner. Three slips within sixteen, and they come back by as much: the thread
// was lost. Anything in between changes nothing.
//
// The numbers come from replaying the rule on 2430 arrows really played this
// way. It settles where one arrow in ten gets away, and moves every 4 s or so.
// ============================================================================

const COUNT = 16;
const LOST = 3;
const START_MS = 100;
const LEAST_MS = 50;
const STEP_MS = 50;
/** An arrow is in sight at least this long: enough to read it */
const SEEN_MS = 150;

export class Blind {
  /** How long before its time an arrow vanishes, real ms */
  ms: number;
  private readonly most: number;
  /** Since the last change: arrows judged, those in a row without a slip, and which ones slipped lately */
  private arrows = 0;
  private clean = 0;
  private slips: number[] = [];
  /** Song ms of the arrow that filled the count */
  private full: number | null = null;
  /** Song ms of the last row that slipped */
  private slipped = NaN;
  /** Song ms. Arrows due before it were on their way at the last change, and say nothing of it */
  private from = -Infinity;
  private readonly all: number[] = [];

  /** `inSightMs`: how long an arrow is on the screen. `best`: the longest it went without them for a whole count, 0 when never */
  constructor(
    inSightMs: number,
    public best = 0,
    private readonly rate = 1
  ) {
    this.most = Math.max(0, Math.floor((inSightMs - SEEN_MS) / STEP_MS) * STEP_MS);
    this.ms = Math.min(START_MS, this.most);
  }

  judge(e: JudgeEvent): void {
    // A freeze is let go long after its arrow
    const at = e.kind === 'tap' ? e.note.time : e.time;
    if (e.kind === 'tap') this.all.push(this.ms);
    if (at < this.from) return;
    if (e.kind === 'tap') this.arrows++;
    if (!keeps('AAA', e)) {
      // One row, one slip: a jump has two arrows, and a freeze nobody caught is missed, then dropped
      if (e.note.time === this.slipped || (this.full !== null && at > this.full)) return;
      this.slipped = e.note.time;
      this.clean = 0;
      this.full = null;
      this.slips = [...this.slips.filter((n) => this.arrows - n < COUNT), this.arrows];
      if (this.slips.length >= LOST) this.move(-STEP_MS, e.time);
    } else if (e.kind === 'tap' && ++this.clean === COUNT) this.full = at;
  }

  /** It is `now`, and every arrow up to `known` has been judged, the missed ones too: a count that was full then is */
  reach(known: number, now: number): void {
    if (this.full === null || known < this.full) return;
    this.best = Math.max(this.best, this.ms);
    this.move(STEP_MS, now);
  }

  private move(by: number, now: number): void {
    this.from = now + this.ms * this.rate;
    this.ms = Math.min(this.most, Math.max(LEAST_MS, this.ms + by));
    this.arrows = this.clean = 0;
    this.slips = [];
    this.full = null;
  }

  /** The passage starts over, and its song times with it */
  lap(): void {
    this.from = -Infinity;
    this.slipped = NaN;
    if (this.full !== null) this.full = -Infinity;
  }

  /** Where it settled: the middle of the second half, past the climb */
  get usual(): number {
    const late = this.all.slice(this.all.length >> 1).sort((a, b) => a - b);
    return late[late.length >> 1] ?? this.ms;
  }
}
