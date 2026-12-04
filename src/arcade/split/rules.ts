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
//
// Gaps are kept in beats and in ms together: the field scrolls in song time,
// and old gimmick charts fake warps with huge BPMs that fit many beats in a
// few ms, so a rule in beats alone lets two objects land on the same frame.
// ============================================================================

export const LIVES = 3;
/** A move into a gem's column this close before it lands is a sharp catch */
export const SHARP_MS = 50;
/**
 * The minimum gap around a wall, in its half: it never arrives less than this after the previous
 * object, and no gem lands in its column less than this after its end. An eighth note...
 */
export const MIN_GAP_BEATS = 0.5;
/** ...and never less than this in song time */
export const MIN_GAP_MS = 120;
export const BEATS_PER_BAR = 4;
/** A Swap is planned for this many bars; the track plays as many bars unswapped before the first and between two */
export const SWAP_BARS = 8;
/** No orb has to move this close to a Swap edge, on either side: a beat... */
export const SWAP_QUIET_BEATS = 1;
/** ...and never less than this in song time */
export const SWAP_QUIET_MS = 250;
/** A Swap's end moves at most this far from SWAP_BARS bars after its start to find a quiet beat */
export const SWAP_SHIFT_BARS = 4;
/** A Swap's start leaves at least this much plain play after the previous one (or the first bar) */
export const MIN_PLAIN_BARS = 2;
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

/** `later` comes at least the minimum gap after `earlier`, in beats and in ms */
const gapOk = (earlier: { beat: number; time: number }, later: { beat: number; time: number }): boolean =>
  later.beat - earlier.beat >= MIN_GAP_BEATS - 1e-6 && later.time - earlier.time >= MIN_GAP_MS - 1e-6;

/**
 * A chart becomes a track. A note in lane c is a gem in column c (one per half and row: an orb
 * is in one column at a time). From track 4, a row gets a wall with the stage's chance: in the
 * other column of a gem's half, or, in a half with no note on that row, in the column mirroring
 * the other half's gem (the hand that would copy the other one is the one that gets hit); the
 * chart's empty half, if it has one, gets it twice as often. One wall a row at most: on early
 * charts every row is a place for one, and two draws a row made walls the rule, not a rule. From track 7, holds
 * become long walls in their own column. A wall that would break the solvability rules is not
 * drawn; a hold that can't be a long wall stays a gem at its head.
 *
 * The gap after a wall looks ahead at the chart, not at the gems: which note of a later row
 * becomes its half's gem is drawn later, and every gem in column c is a note of lane c. So a wall
 * is not drawn when any note of its lane lands less than the minimum gap after its end.
 */
export function generateTrack(chart: Pick<Chart, 'notes'>, number: number, timing: Pick<TimingData, 'beatToTime'>, random: () => number): SplitTrack {
  const rules = STAGE_RULES[stageOf(number)];
  const playable = chart.notes.filter((n) => n.type !== 'mine');
  const perHalf = [0, 0];
  for (const n of playable) perHalf[halfOf(n.lane)]!++;
  const emptyHalf = [0, 1].map((h) => playable.length > 0 && perHalf[h]! / playable.length < EMPTY_HALF_SHARE);
  /** Each lane's notes by beat: what may become a gem in that column */
  const lanes: Note[][] = [[], [], [], []];
  for (const n of playable) lanes[n.lane]?.push(n);
  for (const l of lanes) l.sort((a, b) => a.beat - b.beat);
  /** A note of `lane` lands after `end` (a later row) but less than the minimum gap after it */
  const noteSoonAfter = (lane: number, end: { beat: number; time: number }): boolean => {
    const notes = lanes[lane]!;
    // Beat and time both grow along a lane: the first note after `end` is the closest
    const next = notes[firstBeatAtOrAfter(notes, end.beat + 1e-6)];
    return next !== undefined && !gapOk(end, next);
  };

  const objects: Omit<SplitObject, 'id'>[] = [];
  /** End of the latest object of each half */
  const lastEnd = [
    { beat: -Infinity, time: -Infinity },
    { beat: -Infinity, time: -Infinity },
  ];
  /** A long wall in progress in each half: its column and end */
  const longWall: ({ column: number; endBeat: number } | null)[] = [null, null];

  for (const row of rows(playable)) {
    const beat = row[0]!.beat;
    const time = row[0]!.time;
    const at = { beat, time };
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
      const wallFree = gapOk(lastEnd[h]!, at) && !busy;
      // A gem under a long wall of its own column can't be caught: not drawn
      let gemColumn = gem && !(busy && busy.column === gem.lane) ? gem.lane : null;
      if (hold) {
        if (wallFree && !noteSoonAfter(hold.lane, { beat: hold.endBeat!, time: hold.endTime! })) {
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
        if (!gapOk(lastEnd[h]!, at) || longWall[h]) continue;
        const mine = placed[h]!.find((o) => o?.kind === 'gem');
        const theirs = placed[1 - h]!.find((o) => o?.kind === 'gem');
        const column = mine ? mine.column ^ 1 : theirs ? 3 - theirs.column : null;
        if (column !== null && !noteSoonAfter(column, at)) slots.push({ h, column, weight: emptyHalf[h] ? EMPTY_HALF_BOOST : 1 });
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
        const end = lastEnd[h]!;
        lastEnd[h] = { beat: Math.max(end.beat, o.endBeat ?? o.beat), time: Math.max(end.time, o.endTime ?? o.time) };
      }
    }
  }

  objects.sort((a, b) => a.time - b.time || a.column - b.column);
  const withIds = objects.map((o, id) => ({ ...o, id }));
  return { number, objects: withIds, swaps: rules.swap ? swapWindows(withIds, timing) : [] };
}

/**
 * Where an orb has to move: in its half, after the end of one object and before the arrival of
 * the next one that needs the other column (a gem in it, or a wall in the orb's column). An orb
 * starts in its START_COLUMNS column, so a first object elsewhere needs a move from the start.
 * Sorted by start.
 */
export interface MoveSpan {
  half: number;
  fromBeat: number;
  toBeat: number;
  /** Song ms */
  from: number;
  to: number;
}

export function moveSpans(objects: readonly SplitObject[]): MoveSpan[] {
  const out: MoveSpan[] = [];
  const byTime = [...objects].sort((a, b) => a.time - b.time || a.beat - b.beat);
  for (const h of [0, 1]) {
    let column: number = START_COLUMNS[h as 0 | 1];
    let endBeat = -Infinity;
    let end = -Infinity;
    for (const o of byTime) {
      if (halfOf(o.column) !== h) continue;
      // Two columns a half: a wall leaves the orb one place, as a gem does
      const want = o.kind === 'gem' ? o.column : o.column ^ 1;
      if (want !== column) out.push({ half: h, fromBeat: endBeat, toBeat: o.beat, from: end, to: o.time });
      column = want;
      endBeat = Math.max(endBeat, endBeatOf(o));
      end = Math.max(end, endTimeOf(o));
    }
  }
  return out.sort((a, b) => a.fromBeat - b.fromBeat || a.from - b.from);
}

/** A move span reaches into the quiet zone around a Swap edge (at `beat`, `time` ms) */
const nearEdge = (s: MoveSpan, beat: number, time: number): boolean =>
  (s.fromBeat < beat + SWAP_QUIET_BEATS - 1e-6 && s.toBeat > beat - SWAP_QUIET_BEATS + 1e-6) || (s.from < time + SWAP_QUIET_MS - 1e-6 && s.to > time - SWAP_QUIET_MS + 1e-6);

/** Whether a beat is quiet: spans sorted by start, with the running maximum of their ends (tracks run to thousands of spans) */
function quietTest(spans: readonly MoveSpan[], timing: Pick<TimingData, 'beatToTime'>): (beat: number) => boolean {
  const index = (key: (s: MoveSpan) => number, end: (s: MoveSpan) => number) => {
    const sorted = [...spans].sort((a, b) => key(a) - key(b));
    const starts = sorted.map(key);
    let max = -Infinity;
    const ends = sorted.map((s) => (max = Math.max(max, end(s))));
    /** Some span starts before `before` and ends after `after` */
    return (before: number, after: number): boolean => {
      let lo = 0;
      let hi = starts.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (starts[mid]! < before) lo = mid + 1;
        else hi = mid;
      }
      return lo > 0 && ends[lo - 1]! > after;
    };
  };
  const inBeats = index((s) => s.fromBeat, (s) => s.toBeat);
  const inMs = index((s) => s.from, (s) => s.to);
  return (beat) => {
    const time = timing.beatToTime(beat);
    return !inBeats(beat + SWAP_QUIET_BEATS - 1e-6, beat - SWAP_QUIET_BEATS + 1e-6) && !inMs(time + SWAP_QUIET_MS - 1e-6, time - SWAP_QUIET_MS + 1e-6);
  };
}

/**
 * Swap windows. The plan: SWAP_BARS bars as usual from the bar of the first object, then SWAP_BARS
 * bars swapped, SWAP_BARS as usual, and so on. A gem that lands just after an edge is already
 * drawn in the new key's color while a press before the edge still moves the old orb, so each
 * edge goes on a quiet whole beat, where neither orb has to move within SWAP_QUIET_BEATS (and
 * SWAP_QUIET_MS) on either side:
 *   - the start: the quiet beat nearest the planned one (the later one on a tie), before the last
 *     object, at least MIN_PLAIN_BARS after the previous window (or the first bar), and with a
 *     quiet end;
 *   - the end: the quiet beat nearest SWAP_BARS bars after the start, at most SWAP_SHIFT_BARS away.
 * The next window is planned SWAP_BARS bars after this one's end. Where no quiet start is left,
 * the track has no more windows: a dense chart gets fewer Swaps, never an unfair one.
 */
export function swapWindows(objects: readonly SplitObject[], timing: Pick<TimingData, 'beatToTime'>): SwapWindow[] {
  const first = objects[0];
  if (!first) return [];
  const last = Math.max(...objects.map(endBeatOf));
  const bar = BEATS_PER_BAR;
  const quiet = quietTest(moveSpans(objects), timing);
  /** Whole beats from `target` outward, the later one first on a tie */
  function* around(target: number, reach: number): Generator<number> {
    yield target;
    for (let d = 1; d <= reach; d++) yield* [target + d, target - d];
  }
  const endFor = (fromBeat: number): number | null => {
    for (const beat of around(fromBeat + SWAP_BARS * bar, SWAP_SHIFT_BARS * bar)) if (quiet(beat)) return beat;
    return null;
  };
  const out: SwapWindow[] = [];
  const firstBar = Math.floor(first.beat / bar) * bar;
  let planned = firstBar + SWAP_BARS * bar;
  let lo = firstBar + MIN_PLAIN_BARS * bar;
  /** A window starts before the last object */
  const hi = Math.ceil(last) - 1;
  while (planned <= hi) {
    let found: SwapWindow | null = null;
    for (const fromBeat of around(planned, Math.max(hi - planned, planned - lo))) {
      if (fromBeat < lo || fromBeat > hi || !quiet(fromBeat)) continue;
      const toBeat = endFor(fromBeat);
      if (toBeat === null) continue;
      found = { fromBeat, toBeat, from: timing.beatToTime(fromBeat), to: timing.beatToTime(toBeat) };
      break;
    }
    if (!found) break;
    out.push(found);
    lo = found.toBeat + MIN_PLAIN_BARS * bar;
    planned = found.toBeat + SWAP_BARS * bar;
  }
  return out;
}

// ----------------------------------------------------------------------------
// Solvability
// ----------------------------------------------------------------------------

/**
 * Every way a track could break the rules, empty when it is sound. In one half: a wall and a gem
 * never share a column at the same time (a long wall covers its whole length), two walls never
 * overlap (both columns closed), a row holds one gem at most, a wall never arrives less than the
 * minimum gap (MIN_GAP_BEATS and MIN_GAP_MS) after the end of the previous object, and no gem
 * lands in a wall's column less than that after the wall's end. And no orb has to move in the
 * quiet zone around a Swap edge. Gaps are checked in ms as well as in beats: the field scrolls
 * in time, and a BPM gimmick can put many beats in a few ms.
 */
export function violations(track: Pick<SplitTrack, 'objects' | 'swaps'>): string[] {
  const out: string[] = [];
  const at = (o: SplitObject) => `beat ${+o.beat.toFixed(3)}, ${+o.time.toFixed(1)} ms, column ${o.column + 1}`;
  for (const h of [0, 1]) {
    const objs = track.objects.filter((o) => halfOf(o.column) === h).sort((a, b) => a.beat - b.beat);
    const walls = objs.filter((o) => o.kind === 'wall');
    const gems = objs.filter((o) => o.kind === 'gem');
    for (let i = 1; i < gems.length; i++) if (Math.abs(gems[i]!.beat - gems[i - 1]!.beat) < 1e-6) out.push(`two gems on one row (${at(gems[i]!)})`);
    // Sweeps in beat order (time grows with the beat): tracks run to thousands of objects
    let wallsEnd = -Infinity;
    for (const w of walls) {
      if (w.beat <= wallsEnd + 1e-6) out.push(`walls overlap (${at(w)})`);
      wallsEnd = Math.max(wallsEnd, endBeatOf(w));
      const end = { beat: endBeatOf(w), time: endTimeOf(w) };
      for (let i = firstBeatAtOrAfter(gems, w.beat - 1e-6); i < gems.length && !gapOk(end, gems[i]!); i++) {
        const g = gems[i]!;
        if (g.column !== w.column) continue;
        if (g.beat <= end.beat + 1e-6) out.push(`gem under a wall (${at(g)})`);
        else out.push(`gem less than the minimum gap after a wall in its column (${at(g)}, ${+(g.time - end.time).toFixed(1)} ms after it)`);
      }
    }
    /** End of every object on an earlier row */
    let prev = { beat: -Infinity, time: -Infinity };
    for (let i = 0; i < objs.length; ) {
      let j = i;
      while (j < objs.length && objs[j]!.beat - objs[i]!.beat < 1e-6) j++;
      for (let k = i; k < j; k++) {
        const o = objs[k]!;
        if (o.kind === 'wall' && !gapOk(prev, o)) out.push(`wall less than the minimum gap after the previous object (${at(o)}, ${+(o.time - prev.time).toFixed(1)} ms after it)`);
      }
      for (let k = i; k < j; k++) prev = { beat: Math.max(prev.beat, endBeatOf(objs[k]!)), time: Math.max(prev.time, endTimeOf(objs[k]!)) };
      i = j;
    }
  }
  const spans = moveSpans(track.objects);
  for (const w of track.swaps) {
    for (const [beat, time] of [
      [w.fromBeat, w.from],
      [w.toBeat, w.to],
    ] as const) {
      for (const s of spans) {
        if (nearEdge(s, beat, time)) out.push(`a move needed near the Swap edge at beat ${beat} (half ${s.half + 1}, between beats ${+s.fromBeat.toFixed(3)} and ${+s.toBeat.toFixed(3)})`);
      }
    }
  }
  return out;
}

function firstBeatAtOrAfter(objs: readonly { beat: number }[], beat: number): number {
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
  /** Handled after its instant was settled, so placed later than pressed: never a sharp catch */
  late: boolean;
}

/**
 * One attempt at a track. `press` with each key press's song time, oldest first; `advance` with
 * the song time up to which arrivals are settled (the caller keeps a grace behind the clock, so a
 * press dispatched just before a frame still counts). An object is settled on where its orb is
 * at the instant it reaches the line: a move at that very instant counts as in place. A press
 * handled after its instant was settled moves the orb from the settled instant on, and is never
 * a sharp catch: it is not where the player put it.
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
  private readonly moves: [Move[], Move[]] = [[{ t: -Infinity, column: START_COLUMNS[0], late: false }], [{ t: -Infinity, column: START_COLUMNS[1], late: false }]];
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
    const at = Math.max(t, this.settled, last.t);
    list.push({ t: at, column, late: at > t });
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
          const sharp = !m.late && m.t >= o.time - SHARP_MS;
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

  /**
   * Long walls in progress: an orb moved into one before its end is hit. A press handled late is
   * placed at the instant already checked, not after it: the orb's column there counts too.
   */
  private checkLong(upTo: number, out: SplitEvent[]): void {
    for (const a of [...this.active]) {
      if (this.over) return;
      const end = Math.min(upTo, a.wall.endTime!);
      const orb = halfOf(a.wall.column);
      const into =
        this.moveAt(orb, a.checked).column === a.wall.column ? { t: a.checked } : this.moves[orb as 0 | 1].find((m) => m.t > a.checked && m.t <= end && m.column === a.wall.column);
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
  const enough = enoughGems(t);
  return 1 + (enough ? 1 : 0) + (enough && t.hits === 0 ? 1 : 0);
}

/** The share of gems the second star asks for */
export const enoughGems = (t: Pick<SplitTally, 'gems' | 'total'>): boolean => t.total === 0 || t.gems / t.total >= STAR_GEMS - 1e-9;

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
