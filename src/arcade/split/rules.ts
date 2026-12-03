import type { Chart, Note } from '../../types';
import type { TimingData } from '../../core/timing-data';

// ============================================================================
// Split: one orb per hand at the bottom of four columns. ← ↓ put the left orb in
// column 1 or 2, ↑ → the right orb in column 3 or 4, and an orb stays where it
// was put. Gems and walls fall in time with the music: be under every gem when
// it reaches the orbs' line, never under a wall. Spec: docs/arcade/GAME_SPEC.md B8.
//
// Everything here is pure and driven by song times (ms on the audio-file
// timeline, the player's offset already applied by the caller):
//   - generateTrack: a chart becomes gems and walls, with the track's rules;
//   - violations: the solvability rules, checked on any generated track;
//   - swaps: Swap windows (track 10+) and the key → column mapping;
//   - SplitRun: positions at each press, objects resolved at their arrival.
//
// A track is generated from a seeded random, so every attempt at a track meets
// the same rows: a track is something to learn, not a lottery.
// ============================================================================

export const LIVES = 3;
/** A move into a gem's column this close before it lands is a sharp catch */
export const SHARP_MS = 50;
/** A wall never arrives less than an eighth note after the previous object of its half */
export const MIN_WALL_GAP_BEATS = 0.5;
export const BEATS_PER_BAR = 4;
/** A Swap lasts this many bars; the track plays as many bars unswapped before the first and between two */
export const SWAP_BARS = 8;
/** Where the orbs start: the outer columns */
export const START_COLUMNS: readonly [number, number] = [0, 3];
/** A half holding less than this share of a chart's notes is its empty half */
export const EMPTY_HALF_SHARE = 0.2;
/** ...and a row's wall goes there this much more often than to the other half, so both hands work */
export const EMPTY_HALF_BOOST = 2;

export type Stage = 1 | 2 | 3 | 4;

export interface StageRules {
  /** Chance that a row gets a wall (beside a gem of the same half, or mirroring one of the other half) */
  walls: number;
  /** Holds become long walls */
  longWalls: boolean;
  swap: boolean;
}

/** New rules arrive with the track number (A3.6: speed alone is never a stage) */
export const STAGE_RULES: Record<Stage, StageRules> = {
  1: { walls: 0, longWalls: false, swap: false },
  2: { walls: 0.3, longWalls: false, swap: false },
  3: { walls: 0.35, longWalls: true, swap: false },
  4: { walls: 0.4, longWalls: true, swap: true },
};

/** Tracks 1-3 gems only, 4-6 walls, 7-9 long walls, 10+ Swap */
export function stageOf(track: number): Stage {
  return track >= 10 ? 4 : track >= 7 ? 3 : track >= 4 ? 2 : 1;
}

/** 0: the left half (columns 1-2, ← ↓), 1: the right half (columns 3-4, ↑ →). Also the orb */
export const halfOf = (column: number): number => column >> 1;

export interface SplitObject {
  id: number;
  kind: 'gem' | 'wall';
  column: number;
  /** When it reaches the orbs' line, song ms */
  time: number;
  beat: number;
  /** Long walls (from holds): the end of the wall */
  endTime?: number;
  endBeat?: number;
}

/** Keys swapped from `from` (included) to `to` (excluded), song ms */
export interface SwapWindow {
  fromBeat: number;
  toBeat: number;
  from: number;
  to: number;
}

export interface SplitTrack {
  number: number;
  /** By time, then column */
  objects: SplitObject[];
  swaps: SwapWindow[];
}

const endBeatOf = (o: SplitObject): number => o.endBeat ?? o.beat;
export const endTimeOf = (o: SplitObject): number => o.endTime ?? o.time;
const isHold = (n: Note): boolean => (n.type === 'hold' || n.type === 'roll') && n.endTime !== undefined && n.endBeat !== undefined;

// ----------------------------------------------------------------------------
// Generation
// ----------------------------------------------------------------------------

/** Notes of one row (same beat), mines left out */
function rows(notes: readonly Note[]): Note[][] {
  const out: Note[][] = [];
  for (const n of notes) {
    if (n.type === 'mine') continue;
    const last = out[out.length - 1];
    if (last && Math.abs(last[0]!.beat - n.beat) < 1e-6) last.push(n);
    else out.push([n]);
  }
  return out;
}

const pickOne = <T>(items: readonly T[], random: () => number): T => items[Math.min(items.length - 1, Math.floor(random() * items.length))]!;

/**
 * A chart becomes a track. A note in lane c is a gem in column c (one per half and row: an orb
 * is in one column at a time). From track 4, a row gets a wall with the stage's chance: in the
 * other column of a gem's half, or, in a half with no note on that row, in the column mirroring
 * the other half's gem (the hand that would copy the other one is the one that gets hit); the
 * chart's empty half, if it has one, gets it twice as often. One wall a row at most: on early
 * charts every row is a place for one, and two draws a row made walls the rule, not a rule. From track 7, holds
 * become long walls in their own column. A wall that would break the solvability rules is not
 * drawn; a hold that can't be a long wall stays a gem at its head.
 */
export function generateTrack(chart: Pick<Chart, 'notes'>, number: number, timing: Pick<TimingData, 'beatToTime'>, random: () => number): SplitTrack {
  const rules = STAGE_RULES[stageOf(number)];
  const playable = chart.notes.filter((n) => n.type !== 'mine');
  const perHalf = [0, 0];
  for (const n of playable) perHalf[halfOf(n.lane)]!++;
  const emptyHalf = [0, 1].map((h) => playable.length > 0 && perHalf[h]! / playable.length < EMPTY_HALF_SHARE);

  const objects: Omit<SplitObject, 'id'>[] = [];
  /** End (beat) of the latest object of each half */
  const lastEnd = [-Infinity, -Infinity];
  /** A long wall in progress in each half: its column and end */
  const longWall: ({ column: number; endBeat: number } | null)[] = [null, null];

  for (const row of rows(playable)) {
    const beat = row[0]!.beat;
    const time = row[0]!.time;
    for (const h of [0, 1]) {
      const lw = longWall[h];
      if (lw && lw.endBeat < beat) longWall[h] = null;
    }
    // Per half: one gem, at most one long wall
    const plan = [0, 1].map((h) => {
      const notes = row.filter((n) => halfOf(n.lane) === h);
      const holds = rules.longWalls ? notes.filter(isHold) : [];
      const taps = notes.filter((n) => !holds.includes(n));
      // Both lanes of a half held: one wall, the other hold is played as a gem
      if (holds.length > 1) taps.push(holds.splice(Math.floor(random() * holds.length), 1)[0]!);
      const gem = taps.length ? pickOne(taps, random) : null;
      return { gem, hold: holds[0] ?? null };
    });

    const placed: (Omit<SplitObject, 'id'> | null)[][] = [[], []];
    for (const h of [0, 1]) {
      const { gem, hold } = plan[h]!;
      const busy = longWall[h];
      const gap = beat - lastEnd[h]! >= MIN_WALL_GAP_BEATS - 1e-9;
      const wallFree = gap && !busy;
      // A gem under a long wall of its own column can't be caught: not drawn
      let gemColumn = gem && !(busy && busy.column === gem.lane) ? gem.lane : null;
      if (hold) {
        if (wallFree) {
          placed[h]!.push({ kind: 'wall', column: hold.lane, time, beat, endTime: hold.endTime!, endBeat: hold.endBeat! });
          longWall[h] = { column: hold.lane, endBeat: hold.endBeat! };
        } else if (gemColumn === null && !(busy && busy.column === hold.lane)) gemColumn = hold.lane;
      }
      if (gemColumn !== null) placed[h]!.push({ kind: 'gem', column: gemColumn, time, beat });
    }
    // A short wall, once both halves' gems are known: one draw per row, in one of the places it may go
    if (rules.walls > 0) {
      const slots: { h: number; column: number; weight: number }[] = [];
      for (const h of [0, 1]) {
        if (placed[h]!.some((o) => o?.kind === 'wall')) continue;
        if (beat - lastEnd[h]! < MIN_WALL_GAP_BEATS - 1e-9 || longWall[h]) continue;
        const mine = placed[h]!.find((o) => o?.kind === 'gem');
        const theirs = placed[1 - h]!.find((o) => o?.kind === 'gem');
        const column = mine ? mine.column ^ 1 : theirs ? 3 - theirs.column : null;
        if (column !== null) slots.push({ h, column, weight: emptyHalf[h] ? EMPTY_HALF_BOOST : 1 });
      }
      if (slots.length && random() < rules.walls) {
        let pick = random() * slots.reduce((sum, x) => sum + x.weight, 0);
        const slot = slots.find((x) => (pick -= x.weight) < 0) ?? slots.at(-1)!;
        placed[slot.h]!.push({ kind: 'wall', column: slot.column, time, beat });
      }
    }
    for (const h of [0, 1]) {
      for (const o of placed[h]!) {
        if (!o) continue;
        objects.push(o);
        lastEnd[h] = Math.max(lastEnd[h]!, o.endBeat ?? o.beat);
      }
    }
  }

  objects.sort((a, b) => a.time - b.time || a.column - b.column);
  const withIds = objects.map((o, id) => ({ ...o, id }));
  return { number, objects: withIds, swaps: rules.swap ? swapWindows(withIds, timing) : [] };
}

/**
 * Swap windows: the track plays SWAP_BARS bars as usual from the bar of its first object, then
 * SWAP_BARS bars swapped, and so on. Only windows that start before the last object are kept.
 */
export function swapWindows(objects: readonly SplitObject[], timing: Pick<TimingData, 'beatToTime'>): SwapWindow[] {
  const first = objects[0];
  if (!first) return [];
  const last = Math.max(...objects.map(endBeatOf));
  const bar = BEATS_PER_BAR;
  const out: SwapWindow[] = [];
  for (let fromBeat = (Math.floor(first.beat / bar) + SWAP_BARS) * bar; fromBeat < last; fromBeat += 2 * SWAP_BARS * bar) {
    const toBeat = fromBeat + SWAP_BARS * bar;
    out.push({ fromBeat, toBeat, from: timing.beatToTime(fromBeat), to: timing.beatToTime(toBeat) });
  }
  return out;
}

// ----------------------------------------------------------------------------
// Solvability
// ----------------------------------------------------------------------------

/**
 * Every way a track could break the rules, empty when it is sound: in one half, a wall and a gem
 * never share a column at the same time (a long wall covers its whole length), two walls never
 * overlap (both columns closed), a row holds one gem at most, and a wall never arrives less than
 * an eighth note after the end of the previous object of its half.
 */
export function violations(track: Pick<SplitTrack, 'objects'>): string[] {
  const out: string[] = [];
  for (const h of [0, 1]) {
    const objs = track.objects.filter((o) => halfOf(o.column) === h).sort((a, b) => a.beat - b.beat);
    const walls = objs.filter((o) => o.kind === 'wall');
    const gems = objs.filter((o) => o.kind === 'gem');
    const at = (o: SplitObject) => `beat ${o.beat}, column ${o.column + 1}`;
    for (let i = 1; i < gems.length; i++) if (Math.abs(gems[i]!.beat - gems[i - 1]!.beat) < 1e-6) out.push(`two gems on one row (${at(gems[i]!)})`);
    // Sweeps in beat order: tracks run to thousands of objects
    let wallsEnd = -Infinity;
    for (const w of walls) {
      if (w.beat <= wallsEnd + 1e-6) out.push(`walls overlap (${at(w)})`);
      wallsEnd = Math.max(wallsEnd, endBeatOf(w));
      for (let i = firstBeatAtOrAfter(gems, w.beat - 1e-6); i < gems.length && gems[i]!.beat <= endBeatOf(w) + 1e-6; i++) {
        if (gems[i]!.column === w.column) out.push(`gem under a wall (${at(gems[i]!)})`);
      }
    }
    /** End of every object on an earlier row */
    let prev = -Infinity;
    for (let i = 0; i < objs.length; ) {
      let j = i;
      while (j < objs.length && objs[j]!.beat - objs[i]!.beat < 1e-6) j++;
      for (let k = i; k < j; k++) {
        const o = objs[k]!;
        if (o.kind === 'wall' && o.beat - prev < MIN_WALL_GAP_BEATS - 1e-6) out.push(`wall less than an eighth after the previous object (${at(o)})`);
      }
      for (let k = i; k < j; k++) prev = Math.max(prev, endBeatOf(objs[k]!));
      i = j;
    }
  }
  return out;
}

function firstBeatAtOrAfter(objs: readonly SplitObject[], beat: number): number {
  let lo = 0;
  let hi = objs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (objs[mid]!.beat < beat) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// ----------------------------------------------------------------------------
// Swap
// ----------------------------------------------------------------------------

export function swappedAt(swaps: readonly SwapWindow[], songMs: number): boolean {
  return swaps.some((w) => songMs >= w.from && songMs < w.to);
}

/**
 * The column a lane's key puts an orb in. Swapped, the left hand's keys move the right orb
 * (← column 3, ↓ column 4) and the right hand's the left orb (↑ column 1, → column 2).
 * The same function gives the key whose color a column takes: the mapping is its own inverse.
 */
export const columnFor = (lane: number, swapped: boolean): number => (swapped ? lane ^ 2 : lane);
export const laneOf = columnFor;

/** The swap window whose announcement bar (the bar before it) holds `songMs`, if any */
export function announcedSwap(swaps: readonly SwapWindow[], songMs: number, timing: Pick<TimingData, 'beatToTime'>): SwapWindow | null {
  return swaps.find((w) => songMs >= timing.beatToTime(w.fromBeat - BEATS_PER_BAR) && songMs < w.from) ?? null;
}

/**
 * How swapped the column colors look, 0..1: they cross over during the bar before a window
 * (the announcement), stay swapped through it and cross back during its last bar.
 */
export function swapBlend(swaps: readonly SwapWindow[], beat: number): number {
  for (const w of swaps) {
    if (beat < w.fromBeat - BEATS_PER_BAR || beat >= w.toBeat) continue;
    if (beat < w.fromBeat) return (beat - (w.fromBeat - BEATS_PER_BAR)) / BEATS_PER_BAR;
    if (beat >= w.toBeat - BEATS_PER_BAR) return (w.toBeat - beat) / BEATS_PER_BAR;
    return 1;
  }
  return 0;
}

/**
 * The tones that announce each window: a rising arpeggio (lane tones C E G B, one per beat) over
 * the bar before it, and a falling one over its last bar, so the hands are warned both ways.
 */
export function swapTones(swaps: readonly SwapWindow[], timing: Pick<TimingData, 'beatToTime'>): { at: number; lane: number }[] {
  const out: { at: number; lane: number }[] = [];
  for (const w of swaps) {
    for (let i = 0; i < BEATS_PER_BAR; i++) out.push({ at: timing.beatToTime(w.fromBeat - BEATS_PER_BAR + i), lane: i });
    for (let i = 0; i < BEATS_PER_BAR; i++) out.push({ at: timing.beatToTime(w.toBeat - BEATS_PER_BAR + i), lane: BEATS_PER_BAR - 1 - i });
  }
  return out.sort((a, b) => a.at - b.at);
}

// ----------------------------------------------------------------------------
// A run: positions and arrivals
// ----------------------------------------------------------------------------

export type SplitEvent =
  | { type: 'catch'; object: SplitObject; sharp: boolean }
  | { type: 'miss'; object: SplitObject }
  /** `at`: when the orb met the wall (a long wall can be entered after its head) */
  | { type: 'hit'; object: SplitObject; at: number; lives: number }
  | { type: 'dodge'; object: SplitObject };

export interface SplitTally {
  gems: number;
  total: number;
  sharp: number;
  hits: number;
}

interface Move {
  t: number;
  column: number;
}

/**
 * One attempt at a track. `press` with each key press's song time, oldest first; `advance` with
 * the song time up to which arrivals are settled (the caller keeps a grace behind the clock, so a
 * press dispatched just before a frame still counts). An object is settled on where its orb is
 * at the instant it reaches the line: a move at that very instant counts as in place.
 */
export class SplitRun {
  lives = LIVES;
  gems = 0;
  sharp = 0;
  hits = 0;
  readonly total: number;
  private next = 0;
  /** Long walls whose head has passed the line, checked up to `checked` */
  private active: { wall: SplitObject; checked: number }[] = [];
  private readonly moves: [Move[], Move[]] = [[{ t: -Infinity, column: START_COLUMNS[0] }], [{ t: -Infinity, column: START_COLUMNS[1] }]];
  private settled = -Infinity;

  constructor(readonly track: SplitTrack) {
    this.total = track.objects.filter((o) => o.kind === 'gem').length;
  }

  get over(): boolean {
    return this.lives <= 0;
  }

  /** Every object has passed the line */
  get done(): boolean {
    return this.next >= this.track.objects.length && this.active.length === 0;
  }

  /** The orb's column right now (its last move) */
  column(orb: number): number {
    return this.moves[orb as 0 | 1].at(-1)!.column;
  }

  /** A key press at song time `t`: the orb its key moves goes to its column (the last key pressed wins) */
  press(lane: number, t: number): { orb: number; column: number; moved: boolean } | null {
    if (this.over) return null;
    const column = columnFor(lane, swappedAt(this.track.swaps, t));
    const orb = halfOf(column);
    const list = this.moves[orb as 0 | 1];
    const last = list.at(-1)!;
    if (last.column === column) return { orb, column, moved: false };
    // A press processed after its arrivals were settled moves the orb from then on, never in the past
    list.push({ t: Math.max(t, this.settled, last.t), column });
    return { orb, column, moved: true };
  }

  private moveAt(orb: number, t: number): Move {
    const list = this.moves[orb as 0 | 1];
    for (let i = list.length - 1; i >= 0; i--) if (list[i]!.t <= t) return list[i]!;
    return list[0]!;
  }

  /** Settle every arrival up to `songMs` */
  advance(songMs: number): SplitEvent[] {
    const out: SplitEvent[] = [];
    const objs = this.track.objects;
    while (!this.over && this.next < objs.length && objs[this.next]!.time <= songMs) {
      const o = objs[this.next++]!;
      this.checkLong(o.time, out);
      if (this.over) break;
      const orb = halfOf(o.column);
      const m = this.moveAt(orb, o.time);
      if (o.kind === 'gem') {
        if (m.column === o.column) {
          const sharp = m.t >= o.time - SHARP_MS;
          this.gems++;
          if (sharp) this.sharp++;
          out.push({ type: 'catch', object: o, sharp });
        } else out.push({ type: 'miss', object: o });
      } else if (m.column === o.column) this.hit(o, o.time, out);
      else if (o.endTime !== undefined) this.active.push({ wall: o, checked: o.time });
      else out.push({ type: 'dodge', object: o });
    }
    if (!this.over) this.checkLong(songMs, out);
    this.settled = Math.max(this.settled, songMs);
    return out;
  }

  /** Long walls in progress: an orb moved into one before its end is hit */
  private checkLong(upTo: number, out: SplitEvent[]): void {
    for (const a of [...this.active]) {
      if (this.over) return;
      const end = Math.min(upTo, a.wall.endTime!);
      const into = this.moves[halfOf(a.wall.column) as 0 | 1].find((m) => m.t > a.checked && m.t <= end && m.column === a.wall.column);
      if (into) {
        this.active.splice(this.active.indexOf(a), 1);
        this.hit(a.wall, into.t, out);
      } else if (upTo >= a.wall.endTime!) {
        this.active.splice(this.active.indexOf(a), 1);
        out.push({ type: 'dodge', object: a.wall });
      } else a.checked = end;
    }
  }

  private hit(o: SplitObject, at: number, out: SplitEvent[]): void {
    this.lives--;
    this.hits++;
    out.push({ type: 'hit', object: o, at, lives: this.lives });
  }

  tally(): SplitTally {
    return { gems: this.gems, total: this.total, sharp: this.sharp, hits: this.hits };
  }
}

/** Gems caught for 2 stars */
export const STAR_GEMS = 0.9;

/**
 * 1 star: the track finished with a life left; 2: and at least 90 % of the gems; 3: and no wall
 * hit. On tracks 1-3 there are no walls, so 2 stars there are 3.
 */
export function starsFor(finished: boolean, t: Pick<SplitTally, 'gems' | 'total' | 'hits'>): number {
  if (!finished) return 0;
  const enough = t.total === 0 || t.gems / t.total >= STAR_GEMS - 1e-9;
  return 1 + (enough ? 1 : 0) + (enough && t.hits === 0 ? 1 : 0);
}

// ----------------------------------------------------------------------------
// Seeded random: a track's walls are the same on every attempt
// ----------------------------------------------------------------------------

/** FNV-1a */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32 */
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
