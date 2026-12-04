import { describe, expect, it } from 'vitest';
import {
  BEATS_PER_BAR,
  LIVES,
  MIN_GAP_BEATS,
  MIN_GAP_MS,
  MIN_PLAIN_BARS,
  SHARP_MS,
  STAGE_RULES,
  START_COLUMNS,
  SWAP_BARS,
  SWAP_QUIET_BEATS,
  SWAP_QUIET_MS,
  SWAP_SHIFT_BARS,
  SplitRun,
  columnFor,
  endTimeOf,
  generateTrack,
  halfOf,
  hashString,
  laneOf,
  moveSpans,
  seededRandom,
  stageOf,
  starsFor,
  swapBlend,
  swapTones,
  swappedAt,
  violations,
  type SplitObject,
  type SplitTrack,
  type SwapWindow,
} from '../../../../src/arcade/split/rules';
import { chartOf, measure, perfectPresses, sm, trackedCharts } from './fixtures';

/** Frames every 16 ms: presses up to the frame, arrivals settled 25 ms behind it (the screen's grace) */
function playFrames(track: SplitTrack, presses: { lane: number; t: number }[]): SplitRun {
  const run = new SplitRun(track);
  const end = Math.max(0, ...track.objects.map(endTimeOf)) + 200;
  let i = 0;
  for (let now = (track.objects[0]?.time ?? 0) - 1000; now <= end && !run.over; now += 16) {
    while (i < presses.length && presses[i]!.t <= now) run.press(presses[i]!.lane, presses[i++]!.t);
    run.advance(now - 25);
  }
  run.advance(Infinity);
  return run;
}

const byKind = (t: SplitTrack, kind: SplitObject['kind']) => t.objects.filter((o) => o.kind === kind);

/** 16 measures of quarter notes cycling ← ↓ ↑ → in pairs: one note per half on every row */
const crossing = chartOf(sm(Array.from({ length: 16 }, () => measure(4, (i) => ['1010', '0101', '1001', '0110'][i]!))));

/** A hand-made object: `time` defaults to 120 BPM */
const obj = (id: number, kind: SplitObject['kind'], column: number, beat: number, o: { endBeat?: number; time?: number; endTime?: number } = {}): SplitObject => ({
  id,
  kind,
  column,
  beat,
  time: o.time ?? beat * 500,
  ...(o.endBeat === undefined ? {} : { endBeat: o.endBeat, endTime: o.endTime ?? o.endBeat * 500 }),
});
const swap = (fromBeat: number, toBeat: number): SwapWindow => ({ fromBeat, toBeat, from: fromBeat * 500, to: toBeat * 500 });

/** Per half, how long after the end of the previous objects (earlier rows) each wall arrives */
function wallGaps(track: SplitTrack): { beats: number; ms: number }[] {
  const out: { beats: number; ms: number }[] = [];
  for (const h of [0, 1]) {
    const objs = track.objects.filter((o) => halfOf(o.column) === h);
    for (const w of objs.filter((o) => o.kind === 'wall')) {
      const before = objs.filter((o) => o.beat < w.beat - 1e-6);
      if (!before.length) continue;
      out.push({ beats: w.beat - Math.max(...before.map((o) => o.endBeat ?? o.beat)), ms: w.time - Math.max(...before.map(endTimeOf)) });
    }
  }
  return out;
}

describe('stages: new rules with the track number', () => {
  it('1-3 gems only, 4-6 walls, 7-9 long walls, 10+ Swap', () => {
    expect([1, 3, 4, 6, 7, 9, 10, 25].map(stageOf)).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
    expect(STAGE_RULES[1]).toEqual({ walls: 0, longWalls: false, swap: false });
    expect(STAGE_RULES[2].walls).toBeGreaterThan(0);
    expect(STAGE_RULES[2].longWalls).toBe(false);
    expect(STAGE_RULES[3].longWalls).toBe(true);
    expect(STAGE_RULES[4].swap).toBe(true);
  });
});

describe('generation from a chart', () => {
  it('a note in lane c is a gem in column c, at its time; mines are left out', () => {
    const { chart, timing } = chartOf(sm([measure(4, (i) => ['1000', '0100', '00M0', '0001'][i]!)]));
    const track = generateTrack(chart, 1, timing, seededRandom(1));
    expect(track.objects.map((o) => [o.kind, o.column, o.time])).toEqual([
      ['gem', 0, 0],
      ['gem', 1, 500],
      ['gem', 3, 1500],
    ]);
  });

  it('tracks 1-3 have no wall; holds are gems at their head', () => {
    const { chart, timing } = chartOf(sm([measure(4, (i) => ['2000', '3001', '0020', '0030'][i]!), measure(4, () => '1010')]));
    for (const n of [1, 2, 3]) {
      const track = generateTrack(chart, n, timing, seededRandom(n));
      expect(byKind(track, 'wall')).toEqual([]);
      expect(track.objects.filter((o) => o.beat === 0)).toMatchObject([{ kind: 'gem', column: 0 }]);
    }
  });

  it('a row with both lanes of one half keeps one gem in that half (an orb is in one column)', () => {
    const { chart, timing } = chartOf(sm([measure(4, () => '1111')]));
    const track = generateTrack(chart, 1, timing, seededRandom(7));
    for (const beat of [0, 1, 2, 3]) {
      const row = track.objects.filter((o) => o.beat === beat);
      expect(row.map((o) => halfOf(o.column)).sort()).toEqual([0, 1]);
    }
  });

  it('the same track and seed give the same rows; another seed other walls', () => {
    const a = generateTrack(crossing.chart, 5, crossing.timing, seededRandom(42));
    const b = generateTrack(crossing.chart, 5, crossing.timing, seededRandom(42));
    const c = generateTrack(crossing.chart, 5, crossing.timing, seededRandom(43));
    expect(a).toEqual(b);
    expect(c.objects).not.toEqual(a.objects);
    expect(hashString('song|Easy|5')).toBe(hashString('song|Easy|5'));
    expect(hashString('song|Easy|5')).not.toBe(hashString('song|Easy|6'));
  });

  it('from track 4 a wall stands beside a gem of its half, or mirrors the other half’s gem', () => {
    const { chart, timing } = chartOf(sm(Array.from({ length: 16 }, () => measure(4, (i) => ['1000', '0001', '0100', '0010'][i]!))));
    const track = generateTrack(chart, 4, timing, seededRandom(3));
    const walls = byKind(track, 'wall');
    expect(walls.length).toBeGreaterThan(0);
    for (const w of walls) {
      const row = track.objects.filter((o) => o.kind === 'gem' && o.beat === w.beat);
      const beside = row.some((g) => halfOf(g.column) === halfOf(w.column) && g.column === (w.column ^ 1));
      const mirror = row.some((g) => halfOf(g.column) !== halfOf(w.column) && g.column === 3 - w.column);
      expect(beside || mirror).toBe(true);
      expect(w.endTime).toBeUndefined();
    }
  });

  it('a row gets one wall at most, with the stage’s probability, beside its gem or mirroring it', () => {
    // One note per row, a beat apart in each half: every row has a place beside its gem and one mirroring it
    const long = chartOf(sm(Array.from({ length: 200 }, () => measure(4, (i) => ['1000', '0001', '0100', '0010'][i]!))));
    for (const [n, stage] of [[4, 2], [7, 3], [10, 4]] as const) {
      const track = generateTrack(long.chart, n, long.timing, seededRandom(n));
      const walls = byKind(track, 'wall');
      expect(new Set(walls.map((w) => w.beat)).size).toBe(walls.length);
      expect(walls.length / 800).toBeCloseTo(STAGE_RULES[stage].walls, 1);
      const gemAt = (w: SplitObject) => track.objects.find((g) => g.kind === 'gem' && g.beat === w.beat)!;
      const beside = walls.filter((w) => halfOf(gemAt(w).column) === halfOf(w.column)).length;
      // Both kinds, about evenly
      expect(beside / walls.length).toBeGreaterThan(0.35);
      expect(beside / walls.length).toBeLessThan(0.65);
    }
  });

  it('a wall never comes less than an eighth after the previous object of its half', () => {
    // 16th notes alternating ← and → : each half has an object every eighth, never closer
    const sixteenths = chartOf(sm(Array.from({ length: 8 }, () => measure(16, (i) => (i % 2 ? '0001' : '1000')))));
    const t1 = generateTrack(sixteenths.chart, 6, sixteenths.timing, seededRandom(5));
    expect(byKind(t1, 'wall').length).toBeGreaterThan(0);
    // 16th notes on ← only: the left half never gets a wall, the right one only mirrors at an eighth apart
    const jacks = chartOf(sm(Array.from({ length: 8 }, () => measure(16, () => '1000'))));
    const t2 = generateTrack(jacks.chart, 6, jacks.timing, seededRandom(5));
    expect(byKind(t2, 'wall').filter((w) => halfOf(w.column) === 0)).toEqual([]);
    const right = byKind(t2, 'wall').map((w) => w.beat);
    for (let i = 1; i < right.length; i++) expect(right[i]! - right[i - 1]!).toBeGreaterThanOrEqual(MIN_GAP_BEATS);
    expect(violations(t1)).toEqual([]);
    expect(violations(t2)).toEqual([]);
  });

  it('no gem lands in a wall’s column less than the gap after it: a 48th or a 192nd flam keeps the wall out', () => {
    // Every beat: ← then ↓ a 48th (42 ms) or a 192nd (10 ms) later. A wall beside ← would stand in
    // column 2 just before the ↓ gem; beside ↓ it would come right after the ← gem
    for (const rowsPerBeat of [12, 48]) {
      const { chart, timing } = chartOf(sm(Array.from({ length: 64 }, () => measure(rowsPerBeat * 4, (i) => (i % rowsPerBeat === 0 ? '1000' : i % rowsPerBeat === 1 ? '0100' : null)))));
      for (let seed = 0; seed < 8; seed++) {
        const track = generateTrack(chart, 5, timing, seededRandom(seed));
        expect(byKind(track, 'wall').filter((w) => halfOf(w.column) === 0)).toEqual([]);
        // The other half still gets its walls, mirroring the left hand
        expect(byKind(track, 'wall').length).toBeGreaterThan(20);
        expect(violations(track)).toEqual([]);
      }
    }
  });

  it('a hold whose column gets a gem right after its end stays a gem: no long wall then', () => {
    // A hold on ← over beats 0-2, then ← again a 48th after its end (42 ms), or an eighth after it
    const holdThen = (row: number) => chartOf(sm([measure(48, (i) => (i === 0 ? '2000' : i === 24 ? '3000' : i === row ? '1000' : null)), measure(4, () => null)]));
    const close = holdThen(25);
    for (let seed = 0; seed < 8; seed++) {
      const track = generateTrack(close.chart, 8, close.timing, seededRandom(seed));
      expect(track.objects.some((o) => o.endTime !== undefined)).toBe(false);
      const gems = track.objects.filter((o) => o.kind === 'gem' && halfOf(o.column) === 0);
      expect(gems.map((o) => o.column)).toEqual([0, 0]);
      expect(gems[1]!.beat).toBeCloseTo(25 / 12, 6);
      expect(violations(track)).toEqual([]);
    }
    const spaced = generateTrack(holdThen(30).chart, 8, holdThen(30).timing, seededRandom(1));
    expect(spaced.objects.find((o) => o.endTime !== undefined)).toMatchObject({ kind: 'wall', column: 0, beat: 0, endBeat: 2 });
    expect(violations(spaced)).toEqual([]);
  });

  it('a BPM spike (a gimmick warp) packs beats into milliseconds: walls keep 120 ms from the previous object', () => {
    // Beats 8-12 at 60000 BPM last 4 ms. Quarter notes on ← ↓ only: the empty right half gets mirror walls
    const spike = chartOf(sm(Array.from({ length: 6 }, () => measure(4, (i) => (i % 2 ? '0100' : '1000'))), { bpms: '0=120,8=60000,12=120' }));
    expect(spike.timing.beatToTime(9) - spike.timing.beatToTime(8)).toBeLessThan(2);
    let walls = 0;
    for (let seed = 0; seed < 16; seed++) {
      const track = generateTrack(spike.chart, 5, spike.timing, seededRandom(seed));
      walls += byKind(track, 'wall').length;
      for (const g of wallGaps(track)) {
        expect(g.beats).toBeGreaterThanOrEqual(MIN_GAP_BEATS - 1e-6);
        expect(g.ms).toBeGreaterThanOrEqual(MIN_GAP_MS - 1e-6);
      }
      expect(violations(track)).toEqual([]);
    }
    expect(walls).toBeGreaterThan(16);
  });

  it('a chart that leaves one half empty gets more walls there, so both hands work', () => {
    const leftOnly = chartOf(sm(Array.from({ length: 100 }, () => measure(4, (i) => (i % 2 ? '0100' : '1000')))));
    const track = generateTrack(leftOnly.chart, 5, leftOnly.timing, seededRandom(9));
    const right = byKind(track, 'wall').filter((w) => halfOf(w.column) === 1);
    const left = byKind(track, 'wall').filter((w) => halfOf(w.column) === 0);
    // A row's wall goes to the empty half twice as often as beside the gem
    expect(right.length / 400).toBeCloseTo((STAGE_RULES[2].walls * 2) / 3, 1);
    expect(right.length / left.length).toBeGreaterThan(1.5);
    expect(right.every((w) => track.objects.some((g) => g.kind === 'gem' && g.beat === w.beat && g.column === 3 - w.column))).toBe(true);
  });

  it('from track 7 a hold is a long wall in its own column, for its whole length', () => {
    const { chart, timing } = chartOf(sm([measure(4, (i) => ['1000', '0000', '2000', '0010'][i]!), measure(4, (i) => ['3000', '0100', '0000', '0000'][i]!)]));
    const t7 = generateTrack(chart, 7, timing, seededRandom(1));
    const long = t7.objects.find((o) => o.endTime !== undefined)!;
    expect(long).toMatchObject({ kind: 'wall', column: 0, beat: 2, endBeat: 4, time: 1000, endTime: 2000 });
    expect(violations(t7)).toEqual([]);
    // On track 6 the same hold is a gem
    const t6 = generateTrack(chart, 6, timing, seededRandom(1));
    expect(t6.objects.find((o) => o.beat === 2)).toMatchObject({ kind: 'gem', column: 0 });
    expect(t6.objects.some((o) => o.endTime !== undefined)).toBe(false);
  });

  it('a hold too close after the previous object of its half stays a gem', () => {
    // A tap on ↓ a 16th before a hold on ←: no long wall there
    const { chart, timing } = chartOf(sm([measure(16, (i) => (i === 3 ? '0100' : i === 4 ? '2000' : i === 12 ? '3000' : null))]));
    const track = generateTrack(chart, 8, timing, seededRandom(1));
    expect(track.objects.find((o) => o.beat === 1)).toMatchObject({ kind: 'gem', column: 0 });
    expect(track.objects.some((o) => o.endTime !== undefined)).toBe(false);
  });

  it('both lanes of a half held: one long wall, the other hold a gem, never both columns closed', () => {
    const { chart, timing } = chartOf(sm([measure(4, (i) => ['2200', '0000', '3300', '0000'][i]!)]));
    for (let seed = 0; seed < 10; seed++) {
      const track = generateTrack(chart, 7, timing, seededRandom(seed));
      const left = track.objects.filter((o) => halfOf(o.column) === 0);
      expect(left.filter((o) => o.kind === 'wall')).toMatchObject([{ endBeat: 2 }]);
      expect(left.filter((o) => o.kind === 'gem')).toHaveLength(1);
      expect(violations(track)).toEqual([]);
    }
  });
});

describe('solvability on generated tracks', () => {
  const charts = trackedCharts();

  it('the tracked library has charts to test on', () => {
    expect(charts.length).toBeGreaterThanOrEqual(20);
  });

  it('every tracked chart, at every stage and many seeds: the rules are never broken', () => {
    let walls = 0;
    let swaps = 0;
    for (const { name, chart, timing } of charts) {
      for (const n of [1, 4, 7, 10, 14]) {
        for (let seed = 0; seed < 8; seed++) {
          const track = generateTrack(chart, n, timing, seededRandom(hashString(`${name}|${n}|${seed}`)));
          walls += byKind(track, 'wall').length;
          swaps += track.swaps.length;
          const v = violations(track);
          if (v.length) throw new Error(`${name}, track ${n}, seed ${seed}: ${v[0]}`);
        }
      }
    }
    // The checker had walls and Swap edges to look at
    expect(walls).toBeGreaterThan(10000);
    expect(swaps).toBeGreaterThan(100);
  });

  it('track 10+ on every tracked chart: no object that needs a move has its span within a beat of a Swap edge', () => {
    let edges = 0;
    let spans = 0;
    for (const { name, chart, timing } of charts) {
      for (const n of [10, 14]) {
        for (let seed = 0; seed < 8; seed++) {
          const track = generateTrack(chart, n, timing, seededRandom(hashString(`${name}|${n}|${seed}`)));
          const moves = moveSpans(track.objects);
          spans += moves.length;
          for (const w of track.swaps) {
            for (const [beat, ms] of [
              [w.fromBeat, w.from],
              [w.toBeat, w.to],
            ] as const) {
              edges++;
              for (const s of moves) {
                // Entirely before the quiet zone, or entirely after it, in beats and in ms
                const clear = (s.toBeat <= beat - SWAP_QUIET_BEATS + 1e-6 || s.fromBeat >= beat + SWAP_QUIET_BEATS - 1e-6) && (s.to <= ms - SWAP_QUIET_MS + 1e-6 || s.from >= ms + SWAP_QUIET_MS - 1e-6);
                if (!clear) throw new Error(`${name}, track ${n}, seed ${seed}: a move from beat ${s.fromBeat} to ${s.toBeat} straddles the edge at ${beat}`);
              }
            }
          }
        }
      }
    }
    expect(edges).toBeGreaterThan(100);
    expect(spans).toBeGreaterThan(10000);
  });

  it('track 10+ Swap windows: whole beats, a quiet end SWAP_BARS ± SWAP_SHIFT_BARS after the start, plain play between two', () => {
    for (const { name, chart, timing } of charts) {
      const track = generateTrack(chart, 10, timing, seededRandom(hashString(`${name}|10`)));
      const firstBar = Math.floor(track.objects[0]!.beat / BEATS_PER_BAR) * BEATS_PER_BAR;
      let plain = firstBar;
      for (const w of track.swaps) {
        expect(Number.isInteger(w.fromBeat) && Number.isInteger(w.toBeat)).toBe(true);
        expect(w.fromBeat - plain).toBeGreaterThanOrEqual(MIN_PLAIN_BARS * BEATS_PER_BAR);
        expect(Math.abs(w.toBeat - w.fromBeat - SWAP_BARS * BEATS_PER_BAR)).toBeLessThanOrEqual(SWAP_SHIFT_BARS * BEATS_PER_BAR);
        expect([w.from, w.to]).toEqual([timing.beatToTime(w.fromBeat), timing.beatToTime(w.toBeat)]);
        plain = w.toBeat;
      }
    }
  });

  it('a player who never misses, following the colors, catches every gem and is never hit, on every tracked chart', () => {
    let walls = 0;
    let long = 0;
    let swaps = 0;
    for (const { name, chart, timing } of charts) {
      for (const n of [4, 7, 10, 14]) {
        const track = generateTrack(chart, n, timing, seededRandom(hashString(`${name}|${n}`)));
        walls += byKind(track, 'wall').length;
        long += track.objects.filter((o) => o.endTime !== undefined).length;
        swaps += track.swaps.length;
        const run = playFrames(track, perfectPresses(track));
        expect({ name, n, gems: run.gems, hits: run.hits }).toEqual({ name, n, gems: run.total, hits: 0 });
        expect(run.done).toBe(true);
        expect(starsFor(true, run.tally())).toBe(3);
      }
    }
    // The walls, long walls and Swaps were there to meet
    expect(walls).toBeGreaterThan(500);
    expect(long).toBeGreaterThan(20);
    expect(swaps).toBeGreaterThan(20);
  });

  it('the checker itself finds each kind of broken row', () => {
    const check = (...objects: SplitObject[]) => violations({ objects, swaps: [] });
    expect(check(obj(0, 'gem', 0, 0), obj(1, 'gem', 1, 0))[0]).toMatch('two gems');
    expect(check(obj(0, 'wall', 0, 0, { endBeat: 2 }), obj(1, 'gem', 0, 1))[0]).toMatch('gem under a wall');
    expect(check(obj(0, 'wall', 0, 0, { endBeat: 2 }), obj(1, 'wall', 1, 1)).join()).toMatch('walls overlap');
    expect(check(obj(0, 'gem', 2, 0), obj(1, 'wall', 3, 0.25))[0]).toMatch('wall less than the minimum gap after the previous object');
    expect(check(obj(0, 'gem', 2, 0), obj(1, 'wall', 3, 0.5), obj(2, 'wall', 0, 0))).toEqual([]);
  });

  it('the checker measures in ms as well as in beats, and looks ahead of a wall too', () => {
    const check = (...objects: SplitObject[]) => violations({ objects, swaps: [] });
    // arcade.sm Challenge, beat 72: a wall in column 2, then a gem in column 2 a 48th later (31 ms at 160 BPM)
    const arcade = charts.find((c) => c.name.startsWith('arcade.sm Challenge'))!.timing;
    const at = (beat: number) => ({ time: arcade.beatToTime(beat) });
    expect(arcade.beatToTime(72.25) - arcade.beatToTime(72 + 1 / 6)).toBeCloseTo(31.25, 1);
    expect(check(obj(0, 'wall', 1, 72 + 1 / 6, at(72 + 1 / 6)), obj(1, 'gem', 1, 72.25, at(72.25)))[0]).toMatch('gem less than the minimum gap after a wall in its column');
    // A 192nd flam at 160 BPM: 8 ms
    expect(check(obj(0, 'wall', 0, 4, { time: 1500 }), obj(1, 'gem', 0, 4 + 1 / 48, { time: 1507.8 }))[0]).toMatch('minimum gap after a wall');
    // Right after a long wall's end
    expect(check(obj(0, 'wall', 0, 0, { endBeat: 2 }), obj(1, 'gem', 0, 2.25))[0]).toMatch('minimum gap after a wall');
    // A BPM spike: a beat after the previous object, 1 ms later
    expect(check(obj(0, 'gem', 2, 8, { time: 4000 }), obj(1, 'wall', 3, 9, { time: 4001 }))[0]).toMatch('wall less than the minimum gap after the previous object');
    // Enough beats but too few ms the other way: a gem an eighth after a wall, 5 ms later
    expect(check(obj(0, 'wall', 0, 8, { time: 4000 }), obj(1, 'gem', 0, 8.5, { time: 4005 }))[0]).toMatch('minimum gap after a wall');
    // Fine: the other column right after a wall, or the wall's column the full gap after it
    expect(check(obj(0, 'wall', 0, 0, { endBeat: 2 }), obj(1, 'gem', 1, 2.25))).toEqual([]);
    expect(check(obj(0, 'wall', 0, 0), obj(1, 'gem', 0, MIN_GAP_BEATS))).toEqual([]);
  });

  it('the checker finds a move needed within a beat of a Swap edge', () => {
    // ← at beat 30, ↓ at 32.5: the left orb moves across the edge at 32
    const objects = [obj(0, 'gem', 0, 30), obj(1, 'gem', 1, 32.5)];
    expect(violations({ objects, swaps: [swap(32, 64)] })[0]).toMatch('a move needed near the Swap edge at beat 32');
    // The end edge counts as much as the start
    expect(violations({ objects, swaps: [swap(0, 32)] })[0]).toMatch('Swap edge at beat 32');
    // ↓ at 31: arrives a beat before the edge, the move is over before it
    expect(violations({ objects: [obj(0, 'gem', 0, 29), obj(1, 'gem', 1, 31)], swaps: [swap(32, 64)] })).toEqual([]);
    // The right orb starts in column 4: a first gem in column 3 needs a move from the start
    expect(violations({ objects: [obj(0, 'gem', 2, 32.5)], swaps: [swap(32, 64)] })[0]).toMatch('half 2');
    expect(violations({ objects: [obj(0, 'gem', 3, 32.5)], swaps: [swap(32, 64)] })).toEqual([]);
  });
});

describe('Swap', () => {
  /** 40 bars of ← → jumps: the orbs never have to leave their outer columns, every beat is quiet */
  const long = chartOf(sm(Array.from({ length: 40 }, () => measure(4, () => '1001'))));

  it('from track 10: 8 bars as usual, 8 bars swapped, and so on, from the bar of the first object', () => {
    expect(generateTrack(long.chart, 9, long.timing, seededRandom(1)).swaps).toEqual([]);
    const track = generateTrack(long.chart, 10, long.timing, seededRandom(1));
    // 120 BPM: a bar is 2 s. Objects from bar 0 to bar 39
    expect(track.swaps.map((w) => [w.fromBeat, w.toBeat, w.from, w.to])).toEqual([
      [32, 64, 16000, 32000],
      [96, 128, 48000, 64000],
    ]);
    expect(swappedAt(track.swaps, 15999)).toBe(false);
    expect(swappedAt(track.swaps, 16000)).toBe(true);
    expect(swappedAt(track.swaps, 31999)).toBe(true);
    expect(swappedAt(track.swaps, 32000)).toBe(false);
  });

  it('an edge where an orb has to move goes to the nearest quiet beat, the later one on a tie', () => {
    // ↓ instead of ← on beat 32: the left orb moves over beats 31-32 and back over 32-33
    const { chart, timing } = chartOf(sm(Array.from({ length: 40 }, (_, bar) => measure(4, (i) => (bar === 8 && i === 0 ? '0101' : '1001')))));
    const track = generateTrack(chart, 10, timing, seededRandom(1));
    expect(moveSpans(track.objects).map((s) => [s.fromBeat, s.toBeat])).toEqual([
      [31, 32],
      [32, 33],
    ]);
    // 32, 33 and 31 are within a beat of a move; 34 and 30 are not, 34 is later. The end follows the start
    expect(track.swaps.map((w) => [w.fromBeat, w.toBeat])).toEqual([
      [34, 66],
      [98, 130],
    ]);
    expect(violations(track)).toEqual([]);
    // The same move at the planned end: the end moves, the start doesn't
    const atEnd = chartOf(sm(Array.from({ length: 40 }, (_, bar) => measure(4, (i) => (bar === 16 && i === 0 ? '0101' : '1001')))));
    expect(generateTrack(atEnd.chart, 10, atEnd.timing, seededRandom(1)).swaps[0]).toMatchObject({ fromBeat: 32, toBeat: 66 });
  });

  it('a stretch where an orb has to move every beat gets no Swap: fewer Swaps, never an unfair one', () => {
    const busy = chartOf(sm(Array.from({ length: 40 }, () => measure(4, (i) => ['1000', '0001', '0100', '0010'][i]!))));
    expect(generateTrack(busy.chart, 10, busy.timing, seededRandom(1)).swaps).toEqual([]);
    // Busy but for bars 8-9 and 16-17: one Swap, from the first quiet beat after the move into bar 8
    // to the first one after the move into bar 16; after that, no quiet start is left
    const twoLulls = chartOf(sm(Array.from({ length: 40 }, (_, bar) => measure(4, (i) => ([8, 9, 16, 17].includes(bar) ? '1001' : ['1000', '0001', '0100', '0010'][i]!)))));
    for (let seed = 0; seed < 8; seed++) {
      const track = generateTrack(twoLulls.chart, 10 + seed, twoLulls.timing, seededRandom(seed));
      expect(track.swaps.map((w) => [w.fromBeat, w.toBeat])).toEqual([[33, 65]]);
      expect(violations(track)).toEqual([]);
    }
  });

  it('swapped, the left hand’s keys move the right orb and the right hand’s the left one, in order', () => {
    expect([0, 1, 2, 3].map((l) => columnFor(l, false))).toEqual([0, 1, 2, 3]);
    expect([0, 1, 2, 3].map((l) => columnFor(l, true))).toEqual([2, 3, 0, 1]);
    // A column takes the color of the key that reaches it
    expect([0, 1, 2, 3].map((c) => laneOf(c, true))).toEqual([2, 3, 0, 1]);
  });

  it('a rising tone over the bar before a window, a falling one over its last bar', () => {
    const track = generateTrack(long.chart, 10, long.timing, seededRandom(1));
    const tones = swapTones(track.swaps, long.timing);
    expect(tones.slice(0, 8)).toEqual([
      { at: 14000, lane: 0 },
      { at: 14500, lane: 1 },
      { at: 15000, lane: 2 },
      { at: 15500, lane: 3 },
      { at: 30000, lane: 3 },
      { at: 30500, lane: 2 },
      { at: 31000, lane: 1 },
      { at: 31500, lane: 0 },
    ]);
  });

  it('the colors cross over during the bar before, stay swapped, and cross back over the last bar', () => {
    const swaps = [{ fromBeat: 32, toBeat: 64, from: 16000, to: 32000 }];
    expect(swapBlend(swaps, 27.9)).toBe(0);
    expect(swapBlend(swaps, 28)).toBe(0);
    expect(swapBlend(swaps, 30)).toBe(0.5);
    expect(swapBlend(swaps, 32)).toBe(1);
    expect(swapBlend(swaps, 59)).toBe(1);
    expect(swapBlend(swaps, 62)).toBe(0.5);
    expect(swapBlend(swaps, 64)).toBe(0);
    expect(BEATS_PER_BAR).toBe(4);
  });

  it('during a window ← puts the right orb in column 3', () => {
    const track: SplitTrack = { number: 10, objects: [], swaps: [{ fromBeat: 32, toBeat: 64, from: 16000, to: 32000 }] };
    const run = new SplitRun(track);
    expect(run.press(0, 16000)).toEqual({ orb: 1, column: 2, moved: true });
    expect(run.press(3, 17000)).toEqual({ orb: 0, column: 1, moved: true });
    expect(run.press(0, 32000)).toEqual({ orb: 0, column: 0, moved: true });
  });
});

describe('a run: positions, arrivals, lives', () => {
  const gem = (id: number, column: number, time: number): SplitObject => ({ id, kind: 'gem', column, time, beat: time / 500 });
  const wall = (id: number, column: number, time: number, endTime?: number): SplitObject => ({
    id,
    kind: 'wall',
    column,
    time,
    beat: time / 500,
    ...(endTime === undefined ? {} : { endTime, endBeat: endTime / 500 }),
  });
  const run = (...objects: SplitObject[]) => new SplitRun({ number: 1, objects, swaps: [] });

  it('position, not taps: an orb stays where it was put, and catches what lands on it', () => {
    const r = run(gem(0, 1, 1000), gem(1, 1, 1500), gem(2, 1, 2000));
    r.press(1, 200);
    expect(r.advance(2000).map((e) => e.type)).toEqual(['catch', 'catch', 'catch']);
    expect(r.gems).toBe(3);
  });

  it('caught when the orb is in the column at the arrival instant; a move 1 ms later is a miss', () => {
    const r = run(gem(0, 1, 1000), gem(1, 3 - 1, 2000));
    r.press(1, 1000);
    r.press(2, 2001);
    expect(r.advance(3000)).toMatchObject([
      { type: 'catch', sharp: true },
      { type: 'miss', object: { id: 1 } },
    ]);
  });

  it('a move into the gem’s column within 50 ms of its arrival is a sharp catch', () => {
    const r = run(gem(0, 1, 1000), gem(1, 0, 2000), gem(2, 1, 3000), gem(3, 1, 3500));
    r.press(1, 1000 - SHARP_MS);
    r.press(0, 2000 - SHARP_MS - 1);
    r.press(1, 2990);
    // Already there: no move, nothing sharp
    r.press(1, 3490);
    const e = r.advance(4000);
    expect(e.map((x) => x.type === 'catch' && x.sharp)).toEqual([true, false, true, false]);
    expect(r.sharp).toBe(2);
  });

  it('an orb that never moved catches without a sharp', () => {
    const r = run(gem(0, START_COLUMNS[0], 100));
    expect(r.advance(100)).toEqual([{ type: 'catch', object: gem(0, 0, 100), sharp: false }]);
  });

  it('holding two keys of one half: the last one pressed wins', () => {
    const r = run(gem(0, 0, 1000));
    r.press(0, 500);
    r.press(1, 600);
    expect(r.column(0)).toBe(1);
    expect(r.advance(1000)[0]!.type).toBe('miss');
  });

  it('a wall hits the orb under it on arrival and costs a life; leaving just before is a dodge', () => {
    const r = run(wall(0, 0, 1000), wall(1, 3, 1000));
    r.press(3, 999);
    expect(r.advance(1000)).toMatchObject([
      { type: 'hit', object: { id: 0 }, at: 1000, lives: LIVES - 1 },
      { type: 'hit', object: { id: 1 }, at: 1000, lives: LIVES - 2 },
    ]);
    const s = run(wall(0, 0, 1000));
    s.press(1, 999.9);
    expect(s.advance(1000)).toMatchObject([{ type: 'dodge' }]);
  });

  it('a long wall: stay out for its whole length; entering it midway is a hit then', () => {
    const r = run(wall(0, 1, 1000, 3000));
    r.press(1, 2000);
    expect(r.advance(1500)).toEqual([]);
    expect(r.advance(2500)).toMatchObject([{ type: 'hit', at: 2000 }]);
    expect(r.advance(4000)).toEqual([]);
    const s = run(wall(0, 1, 1000, 3000), gem(1, 1, 3500));
    s.press(1, 3001);
    expect(s.advance(4000).map((e) => e.type)).toEqual(['dodge', 'catch']);
    expect(s.hits).toBe(0);
  });

  it('a long wall hit at its head counts once', () => {
    const r = run(wall(0, 0, 1000, 3000));
    r.press(1, 1500);
    r.press(0, 2000);
    expect(r.advance(4000).map((e) => e.type)).toEqual(['hit']);
    expect(r.lives).toBe(LIVES - 1);
  });

  it('three hits and the run is over: nothing more is settled or moved', () => {
    const r = run(wall(0, 0, 1000), wall(1, 0, 2000), wall(2, 0, 3000), gem(3, 0, 4000));
    expect(r.advance(5000).map((e) => e.type)).toEqual(['hit', 'hit', 'hit']);
    expect(r.over).toBe(true);
    expect(r.press(1, 5000)).toBeNull();
    expect(r.advance(6000)).toEqual([]);
  });

  it('a press processed after its arrival was settled moves the orb from then on', () => {
    const r = run(gem(0, 1, 1000), gem(1, 1, 2000));
    expect(r.advance(1100)[0]!.type).toBe('miss');
    r.press(1, 950);
    expect(r.advance(2000)).toMatchObject([{ type: 'catch', sharp: false }]);
  });

  it('a press handled late into a long wall in progress is a hit, from the instant it was placed at', () => {
    // The review's probe: settled up to 1500, then a press stamped 1490 arrives
    const r = run(wall(0, 1, 1000, 3000));
    expect(r.advance(1500)).toEqual([]);
    r.press(1, 1490);
    expect(r.advance(3100)).toMatchObject([{ type: 'hit', object: { id: 0 }, at: 1500, lives: LIVES - 1 }]);
    expect(r.hits).toBe(1);
    // Pressed at the very instant settled: the same
    const s = run(wall(0, 1, 1000, 3000));
    s.advance(1500);
    s.press(1, 1500);
    expect(s.advance(3100)).toMatchObject([{ type: 'hit', at: 1500 }]);
  });

  it('a press handled late is never a sharp catch: it moved the orb later than it was pressed', () => {
    // Pressed 60 ms before the gem, handled once 1500 was settled: placed at 1500, 20 ms before it
    const r = run(gem(0, 1, 1520));
    r.advance(1500);
    r.press(1, 1460);
    expect(r.advance(1600)).toEqual([{ type: 'catch', object: gem(0, 1, 1520), sharp: false }]);
    // Even pressed within the 50 ms: what is not judged at its own time earns no bonus
    const s = run(gem(0, 1, 1520));
    s.advance(1500);
    s.press(1, 1490);
    expect(s.advance(1600)).toMatchObject([{ type: 'catch', sharp: false }]);
    expect(s.sharp).toBe(0);
    // Handled in time, the same press is sharp
    const t = run(gem(0, 1, 1520));
    t.advance(1480);
    t.press(1, 1490);
    expect(t.advance(1600)).toMatchObject([{ type: 'catch', sharp: true }]);
  });

  it('done once every object has passed, long walls to their end', () => {
    const r = run(gem(0, 0, 1000), wall(1, 2, 1000, 3000));
    r.advance(2000);
    expect(r.done).toBe(false);
    r.advance(3000);
    expect(r.done).toBe(true);
  });
});

describe('stars', () => {
  it('1 finished, 2 at 90 % of the gems, 3 with that and no wall hit', () => {
    expect(starsFor(false, { gems: 100, total: 100, hits: 0 })).toBe(0);
    expect(starsFor(true, { gems: 89, total: 100, hits: 0 })).toBe(1);
    expect(starsFor(true, { gems: 90, total: 100, hits: 2 })).toBe(2);
    expect(starsFor(true, { gems: 90, total: 100, hits: 0 })).toBe(3);
    expect(starsFor(true, { gems: 27, total: 30, hits: 0 })).toBe(3);
  });
});
