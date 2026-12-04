import { bestOf } from '../history';
import { arcadeKey, isCount, isFiniteNumber, runStore } from '../storage';

// ============================================================================
// Memory: the board plays a sequence of arrows with their tones, the player
// plays it back. Each round adds one arrow; the number is the longest sequence
// repeated. Spec: docs/arcade/GAME_SPEC.md, B4.
//
// Everything here is pure and driven by explicit times on one timeline (song
// ms of the silent clock the screen runs) and an injected random, so a seeded
// test can replay any attempt.
//
// Sequences are not uniform noise. One addition in five completes a short
// idiom when the tail allows one (a staircase, a trill, a reversal): real
// melodies have chunks, and chunking is what a memory span is made of. Before
// round 8 no lane comes three times in a row, which reads as a stutter rather
// than a pattern. The rules widen at fixed lengths, so a player meets each
// change once: a faster call from 8, reverse rounds from 10, jumps from 14.
//
// Answers are judged on order only. The only times that matter are the 3 s a
// player may think between two presses and the 80 ms that make two presses one
// jump (or, on a single arrow, one press too many).
// ============================================================================

export const LANES = 4;
export const START_LENGTH = 3;
export const LIVES = 3;
/** No press for this long during the answer costs a life */
export const ANSWER_TIMEOUT_MS = 3000;
/** Share of additions that complete an idiom, when the tail allows one */
export const IDIOM_CHANCE = 1 / 5;
/** Round n plays n + 2 arrows; a lane may come three times in a row from round 8 (length 10) */
export const TRIPLES_FROM_ROUND = 8;
/** The call speeds up by FASTER_STEP at this length, and again every FASTER_EVERY lengths */
export const FASTER_FROM = 8;
export const FASTER_EVERY = 4;
export const FASTER_STEP = 1.1;
/** Reverse rounds: this length, then every REVERSE_EVERY lengths */
export const REVERSE_FROM = 10;
export const REVERSE_EVERY = 3;
/** Jumps: the arrow that makes this length is always one (the player meets it there), later ones at JUMP_CHANCE */
export const JUMPS_FROM = 14;
export const JUMP_CHANCE = 1 / 4;
/** Both keys of a jump within this; on a single arrow, a second key within this is one key too many */
export const JUMP_WINDOW_MS = 80;
/** Reaching length L lets a later attempt start at L − UNLOCK_BACK */
export const UNLOCK_BACK = 4;

// The call. Onset to onset at the base speed, a longer gap after every GROUP arrows so a long
// sequence reads as groups, the light on for a share of the step so a repeated lane blinks twice.
export const STEP_MS = 600;
export const GROUP = 4;
export const GROUP_GAP_MS = 320;
export const LIT_SHARE = 0.6;
/** Reverse round: white board and falling tone this long before the call */
export const ANNOUNCE_MS = 1300;

// Pauses between rounds, on the same clock
export const FIRST_ROUND_MS = 900;
export const CLEAR_PAUSE_MS = 900;
/** Long enough to see the due arrow flash, and breathe, before the replay */
export const MISTAKE_PAUSE_MS = 1700;
export const END_PAUSE_MS = 1400;
/** A frame declares a timeout or a broken jump this late: a key event dispatched just after it still counts */
export const EXPIRY_GRACE_MS = 25;

/** A step: one lane, or two at once (a jump), sorted */
export type Step = readonly number[];
export type Idiom = 'staircase' | 'trill' | 'reversal';
export type MistakeKind = 'wrong' | 'late' | 'jump' | 'double';
export const MISTAKE_KINDS: readonly MistakeKind[] = ['wrong', 'late', 'jump', 'double'];

/** Round n plays n + 2 arrows */
export const roundOf = (length: number): number => length - START_LENGTH + 1;

// ----------------------------------------------------------------------------
// Sequence growth
// ----------------------------------------------------------------------------

const single = (s: Step | undefined): number | null => (s && s.length === 1 ? s[0]! : null);

/** The last `n` steps as single lanes, or null when one of them is a jump (idioms are single-lane figures) */
function tailOf(seq: readonly Step[], n: number): number[] | null {
  if (seq.length < n) return null;
  const out: number[] = [];
  for (const s of seq.slice(-n)) {
    const l = single(s);
    if (l === null) return null;
    out.push(l);
  }
  return out;
}

/**
 * Lanes that complete an idiom the tail has started:
 * - staircase: two adjacent lanes one way go on (← ↓ → ↑, ↓ ↑ → →);
 * - trill: a b a → b (← → ← →);
 * - reversal: the figure comes back the way it went, a b b → a (← → → ←) or a b c b → a (← ↓ ↑ ↓ ←).
 */
export function idiomCompletions(seq: readonly Step[]): { idiom: Idiom; lane: number }[] {
  const out: { idiom: Idiom; lane: number }[] = [];
  const t2 = tailOf(seq, 2);
  if (t2) {
    const [a, b] = t2 as [number, number];
    const next = 2 * b - a;
    if (Math.abs(b - a) === 1 && next >= 0 && next < LANES) out.push({ idiom: 'staircase', lane: next });
  }
  const t3 = tailOf(seq, 3);
  if (t3) {
    const [a, b, c] = t3 as [number, number, number];
    if (a === c && a !== b) out.push({ idiom: 'trill', lane: b });
    if (b === c && a !== b) out.push({ idiom: 'reversal', lane: a });
  }
  const t4 = tailOf(seq, 4);
  if (t4) {
    const [a, b, c, d] = t4 as [number, number, number, number];
    if (b === d && a !== b && b !== c && a !== c) out.push({ idiom: 'reversal', lane: a });
  }
  return out;
}

/** Before round 8, a lane the last two steps already played (as single arrows) may not come a third time */
export function allowedLanes(seq: readonly Step[]): number[] {
  const all = Array.from({ length: LANES }, (_, i) => i);
  if (roundOf(seq.length + 1) >= TRIPLES_FROM_ROUND) return all;
  const t = tailOf(seq, 2);
  return t && t[0] === t[1] ? all.filter((l) => l !== t[0]) : all;
}

const pick = <T>(items: readonly T[], random: () => number): T => items[Math.min(items.length - 1, Math.floor(random() * items.length))]!;

/** Two different lanes, sorted */
function randomJump(random: () => number): Step {
  const a = pick([0, 1, 2, 3], random);
  const b = pick([0, 1, 2, 3].filter((l) => l !== a), random);
  return a < b ? [a, b] : [b, a];
}

export type Addition = { step: Step; kind: 'jump' | 'random' } | { step: Step; kind: 'idiom'; idiom: Idiom };

/** The arrow added at the end of `seq` */
export function nextStep(seq: readonly Step[], random: () => number): Addition {
  const length = seq.length + 1;
  if (length >= JUMPS_FROM && (length === JUMPS_FROM || random() < JUMP_CHANCE)) return { step: randomJump(random), kind: 'jump' };
  const allowed = allowedLanes(seq);
  if (random() < IDIOM_CHANCE) {
    const options = idiomCompletions(seq).filter((o) => allowed.includes(o.lane));
    if (options.length) {
      const o = pick(options, random);
      return { step: [o.lane], kind: 'idiom', idiom: o.idiom };
    }
  }
  return { step: [pick(allowed, random)], kind: 'random' };
}

/** A fresh sequence of `length` steps, grown one addition at a time from nothing (a later start has the same shape) */
export function newSequence(length: number, random: () => number): Step[] {
  const seq: Step[] = [];
  while (seq.length < length) seq.push(nextStep(seq, random).step);
  return seq;
}

// ----------------------------------------------------------------------------
// Round types and the call
// ----------------------------------------------------------------------------

export const isReverse = (length: number): boolean => length >= REVERSE_FROM && (length - REVERSE_FROM) % REVERSE_EVERY === 0;

/** Call speed: 1, then ×1.1 from length 8 and again every 4 lengths */
export const callRate = (length: number): number => (length < FASTER_FROM ? 1 : FASTER_STEP ** (1 + Math.floor((length - FASTER_FROM) / FASTER_EVERY)));

/** The steps in the order the player answers them */
export const answerOrder = (seq: readonly Step[], reverse: boolean): Step[] => (reverse ? [...seq].reverse() : [...seq]);

export interface CallStep {
  /** When it lights up (and its tone starts) */
  at: number;
  lanes: Step;
}

export interface Call {
  steps: CallStep[];
  /** How long each step stays lit */
  litMs: number;
  /** The last light goes out: the answer starts */
  end: number;
}

/** When each step of the call lights up, from `at`: a longer gap after every group of 4 */
export function callSchedule(seq: readonly Step[], at: number): Call {
  const rate = callRate(seq.length);
  const step = STEP_MS / rate;
  const gap = GROUP_GAP_MS / rate;
  const litMs = step * LIT_SHARE;
  let t = at;
  const steps = seq.map((lanes, i) => {
    const s = { at: t, lanes };
    t += step + ((i + 1) % GROUP === 0 ? gap : 0);
    return s;
  });
  return { steps, litMs, end: (steps.at(-1)?.at ?? at) + litMs };
}

/** The lanes lit by the call at `t` */
export function litLanes(call: Call, t: number): number[] {
  const out: number[] = [];
  for (const s of call.steps) if (t >= s.at && t < s.at + call.litMs) out.push(...s.lanes);
  return out;
}

export interface Round {
  length: number;
  reverse: boolean;
  /** The round begins: a reverse round's white board and falling tone; the call itself otherwise */
  at: number;
  call: Call;
  /** What the player must press, in order */
  expected: Step[];
}

// ----------------------------------------------------------------------------
// An attempt
// ----------------------------------------------------------------------------

export interface Mistake {
  /** The round's length */
  length: number;
  kind: MistakeKind;
}

export type MemoryEvent =
  /** The call is over: presses count from `at` */
  | { type: 'answer'; at: number }
  /** A right key: `done` once its step is complete (both keys of a jump) */
  | { type: 'press'; lane: number; done: boolean; index: number; at: number }
  /** `due`: the step that was expected; `pressed`: the wrong key, if a key was the mistake */
  | { type: 'mistake'; kind: MistakeKind; due: Step; pressed: number | null; lives: number; at: number }
  | { type: 'clear'; length: number; reverse: boolean; at: number }
  /** The next round is planned (`round.at` is later): a replay after a mistake, or one arrow more */
  | { type: 'round'; round: Round }
  /** No lives left, and the last mistake has been shown */
  | { type: 'end'; at: number };

interface Answer {
  /** Steps done */
  pos: number;
  /** Last accepted key (or the answer's start): the 3 s count from here */
  lastAt: number;
  /** The first key of a jump, waiting for the second */
  pending: { lane: number; at: number } | null;
  /** The key that completed the last step: another key within JUMP_WINDOW_MS is one too many */
  doneAt: number | null;
}

/**
 * One attempt, on one timeline: `press` with each key's own time, oldest first, then `tick`
 * with the frame's time. Keys before the answer starts (during the call, between rounds) are ignored.
 * A key decides at its own time; a frame decides a timeout only EXPIRY_GRACE_MS after the fact.
 */
export class MemoryAttempt {
  sequence: Step[];
  round: Round;
  lives = LIVES;
  /** Longest sequence repeated; 0 until a round is cleared */
  best = 0;
  readonly mistakes: Mistake[] = [];
  private answer: Answer | null = null;
  private endAt: number | null = null;
  private ended = false;

  constructor(
    readonly start: number,
    at: number,
    private readonly random: () => number = Math.random
  ) {
    this.sequence = newSequence(start, random);
    this.round = this.plan(at + FIRST_ROUND_MS);
  }

  get done(): boolean {
    return this.ended;
  }

  get over(): boolean {
    return this.endAt !== null;
  }

  /** The answer is open (the call is over, no mistake yet) */
  get answering(): boolean {
    return this.answer !== null;
  }

  /** Steps answered so far in this round */
  get progress(): number {
    return this.answer?.pos ?? 0;
  }

  /** Reverse rounds passed: every one between the start and the best was cleared to get there */
  get reverses(): number {
    return reversesPassed(this.start, this.best);
  }

  tick(t: number): MemoryEvent[] {
    if (this.ended) return [];
    if (this.endAt !== null) {
      if (t < this.endAt) return [];
      this.ended = true;
      return [{ type: 'end', at: this.endAt }];
    }
    const out = this.open(t);
    if (this.answer) out.push(...this.expire(t - EXPIRY_GRACE_MS));
    return out;
  }

  press(lane: number, t: number): MemoryEvent[] {
    if (this.endAt !== null) return [];
    const out = this.open(t);
    const a = this.answer;
    if (!a || t < this.round.call.end) return out;
    const late = this.expire(t);
    if (late.length) return [...out, ...late];
    return [...out, ...this.judge(a, lane, t)];
  }

  private open(t: number): MemoryEvent[] {
    if (this.answer || t < this.round.call.end) return [];
    const at = this.round.call.end;
    this.answer = { pos: 0, lastAt: at, pending: null, doneAt: null };
    return [{ type: 'answer', at }];
  }

  private judge(a: Answer, lane: number, t: number): MemoryEvent[] {
    const due = this.round.expected[a.pos]!;
    if (a.pending) {
      if (lane === a.pending.lane || !due.includes(lane)) return this.mistake('wrong', due, lane, t);
      a.pending = null;
      return this.advance(a, lane, t);
    }
    // Answers are judged on order, never on timing: a key right after the last step is only a "double" (a stray second
    // finger) when it isn't the step now due; a fast player who strings two right steps 60 ms apart is right twice
    if (!due.includes(lane)) return this.mistake(a.doneAt !== null && t - a.doneAt <= JUMP_WINDOW_MS ? 'double' : 'wrong', due, lane, t);
    if (due.length > 1) {
      a.pending = { lane, at: t };
      a.lastAt = t;
      return [{ type: 'press', lane, done: false, index: a.pos, at: t }];
    }
    return this.advance(a, lane, t);
  }

  private advance(a: Answer, lane: number, t: number): MemoryEvent[] {
    const out: MemoryEvent[] = [{ type: 'press', lane, done: true, index: a.pos, at: t }];
    a.pos++;
    a.lastAt = t;
    a.doneAt = t;
    if (a.pos < this.round.expected.length) return out;
    const r = this.round;
    this.best = Math.max(this.best, r.length);
    this.sequence = [...this.sequence, nextStep(this.sequence, this.random).step];
    this.answer = null;
    this.round = this.plan(t + CLEAR_PAUSE_MS);
    return [...out, { type: 'clear', length: r.length, reverse: r.reverse, at: t }, { type: 'round', round: this.round }];
  }

  /** A jump left half-pressed, or 3 s without a key, by `t` */
  private expire(t: number): MemoryEvent[] {
    const a = this.answer!;
    const due = this.round.expected[a.pos]!;
    if (a.pending && t > a.pending.at + JUMP_WINDOW_MS) return this.mistake('jump', due, null, a.pending.at + JUMP_WINDOW_MS);
    if (t > a.lastAt + ANSWER_TIMEOUT_MS) return this.mistake('late', due, null, a.lastAt + ANSWER_TIMEOUT_MS);
    return [];
  }

  private mistake(kind: MistakeKind, due: Step, pressed: number | null, t: number): MemoryEvent[] {
    this.lives--;
    this.mistakes.push({ length: this.round.length, kind });
    this.answer = null;
    const e: MemoryEvent = { type: 'mistake', kind, due, pressed, lives: this.lives, at: t };
    if (this.lives <= 0) {
      this.endAt = t + END_PAUSE_MS;
      return [e];
    }
    // The same round again: same arrows, same direction
    this.round = this.plan(t + MISTAKE_PAUSE_MS);
    return [e, { type: 'round', round: this.round }];
  }

  private plan(at: number): Round {
    const length = this.sequence.length;
    const reverse = isReverse(length);
    return { length, reverse, at, call: callSchedule(this.sequence, at + (reverse ? ANNOUNCE_MS : 0)), expected: answerOrder(this.sequence, reverse) };
  }

  run(date: number): MemoryRun {
    return { date, start: this.start, best: this.best, mistakes: this.mistakes.map((m) => [m.length, m.kind]) };
  }
}

export const reversesPassed = (start: number, best: number): number => {
  let n = 0;
  for (let l = start; l <= best; l++) if (isReverse(l)) n++;
  return n;
};

// ----------------------------------------------------------------------------
// Saved attempts and what they unlock
// ----------------------------------------------------------------------------

export interface MemoryRun {
  /** Date.now() when the attempt ended */
  date: number;
  /** Length of the first round */
  start: number;
  /** Longest sequence repeated, 0 for none */
  best: number;
  /** Each life lost: the round's length and why, in order (a finished attempt has lost all three) */
  mistakes: [length: number, kind: MistakeKind][];
}

/** Highest start a new attempt may choose: the best length ever reached, minus 4 */
export function maxStart(runs: readonly MemoryRun[]): number {
  const best = runs.reduce((m, r) => Math.max(m, r.best), 0);
  return Math.max(START_LENGTH, best - UNLOCK_BACK);
}

/** The attempt with the longest sequence (the first to reach it) */
export const bestRun = (runs: readonly MemoryRun[]): MemoryRun | null => bestOf(runs, (r) => r.best, false);

/** A wrong arrow, a timeout, a broken jump, a key too many: how a life was lost */
export const MISTAKE_LABEL: Record<MistakeKind, string> = { wrong: 'wrong arrow', late: 'too slow', jump: 'jump not together', double: 'two keys at once' };

const isMistake = (m: unknown): m is [number, MistakeKind] =>
  Array.isArray(m) && m.length === 2 && isCount(m[0]) && MISTAKE_KINDS.includes(m[1] as MistakeKind);

/** Longest sequence a saved attempt may claim */
export const MAX_SAVED_LENGTH = 999;

/**
 * A saved attempt, or null. Beyond the types, it has to be one this protocol can produce: three
 * lives lost, at round lengths that never go down, from the start up to the round after the best.
 */
export function parseMemoryRun(raw: unknown): MemoryRun | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isFiniteNumber(r.date) || !isCount(r.start) || !isCount(r.best)) return null;
  const start = r.start as number;
  const best = r.best as number;
  // MAX_SAVED_LENGTH: far past any human span; anything longer is damage, and would make the next start build a huge sequence
  if (start < START_LENGTH || best > MAX_SAVED_LENGTH || (best !== 0 && best < start)) return null;
  if (!Array.isArray(r.mistakes) || r.mistakes.length !== LIVES || !r.mistakes.every(isMistake)) return null;
  const mistakes = (r.mistakes as [number, MistakeKind][]).map(([l, k]): [number, MistakeKind] => [l, k]);
  const last = best === 0 ? start : best + 1;
  if (mistakes.some(([l], i) => l < start || l > last || (i > 0 && l < mistakes[i - 1]![0]))) return null;
  if (mistakes.at(-1)![0] !== last) return null;
  return { date: r.date as number, start, best, mistakes };
}

export const memoryRuns = runStore(arcadeKey('memory'), parseMemoryRun);
