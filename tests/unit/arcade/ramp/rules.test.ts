import { beforeEach, describe, expect, it } from 'vitest';
import {
  ClickScheduler,
  COUNT_IN_BEATS,
  RAMP_KEY,
  ROWS_PER_BEAT,
  STAGE_BEATS,
  STAGES_GENERATED,
  accuracyOf,
  bestRun,
  compareRun,
  generateRows,
  notesPerSecond,
  openCheckpoints,
  parseRampRun,
  rampPlan,
  rampRuns,
  rampStatus,
  runFrom,
  seededRandom,
  stageAt,
  tempoMeter,
  BEATS_PER_BAR,
  stageBpm,
  stageEnergy,
  type Click,
  type RampRun,
  type Row,
} from '../../../../src/arcade/ramp/rules';
import { buildTimingData, quantizeBeat } from '../../../../src/core/timing-data';
import type { Note } from '../../../../src/types';

const SEEDS = [1, 2, 3, 42, 1234, 99999, 0xdeadbeef, 7, 8, 9];
const STARTS = [0, 5, 10, 15, 20];

/** Notes per row (beat), in order */
function rowsOf(notes: readonly Note[]): { beat: number; time: number; lanes: number[] }[] {
  const out: { beat: number; time: number; lanes: number[] }[] = [];
  for (const n of notes) {
    const last = out.at(-1);
    if (last && last.beat === n.beat) last.lanes.push(n.lane);
    else out.push({ beat: n.beat, time: n.time, lanes: [n.lane] });
  }
  return out;
}

describe('tempo', () => {
  it('stage n runs at 100 × 1.05^n BPM, four notes per beat', () => {
    expect(stageBpm(0)).toBe(100);
    expect(stageBpm(1)).toBeCloseTo(105, 9);
    expect(stageBpm(10)).toBeCloseTo(162.89, 2);
    expect(stageBpm(15)).toBeCloseTo(207.89, 2);
    expect(notesPerSecond(0)).toBeCloseTo(6.667, 3);
    // The spec's example: stage 10, ~163 BPM, 10.9 notes/s
    expect(notesPerSecond(10)).toBeCloseTo(10.86, 2);
  });

  it('the tempo meter: the stage and its rounded BPM, the bars left before the next +5 %, the way through the stage', () => {
    const plan = rampPlan(10, 1);
    const [s0, s1] = [plan.stageStarts[0]!, plan.stageStarts[1]!];
    expect(tempoMeter(plan, -500)).toEqual({ stage: 10, bpm: 163, barsLeft: STAGE_BEATS / BEATS_PER_BAR, progress: 0 });
    const bar = (4 * 60000) / stageBpm(10);
    expect(tempoMeter(plan, s0 + bar * 2.5)).toMatchObject({ stage: 10, barsLeft: 6 });
    expect(tempoMeter(plan, s1 - 1)).toMatchObject({ stage: 10, barsLeft: 1 });
    expect(tempoMeter(plan, s1)).toEqual({ stage: 11, bpm: 171, barsLeft: 8, progress: 0 });
    expect(tempoMeter(plan, (s0 + s1) / 2).progress).toBeCloseTo(0.5, 9);
    // The last generated stage: no next increase
    expect(tempoMeter(plan, plan.stageStarts.at(-1)! + 10)).toMatchObject({ stage: 10 + STAGES_GENERATED - 1, barsLeft: 0 });
  });

  it('background energy rises with the stage and tops out', () => {
    expect(stageEnergy(0)).toBeGreaterThan(0);
    for (let s = 1; s <= 20; s++) expect(stageEnergy(s)).toBeGreaterThan(stageEnergy(s - 1));
    expect(stageEnergy(20)).toBe(1);
    expect(stageEnergy(35)).toBe(1);
  });
});

describe('generated chart', () => {
  it('one BPM change per stage, at its first beat', () => {
    for (const start of STARTS) {
      const { chart, song } = rampPlan(start, 1);
      expect(chart.timing.bpms).toHaveLength(STAGES_GENERATED);
      chart.timing.bpms.forEach((b, i) => {
        expect(b.beat).toBe(i * STAGE_BEATS);
        expect(b.bpm).toBeCloseTo(stageBpm(start + i), 9);
      });
      expect(chart.timing.stops).toEqual([]);
      expect(chart.timing.delays).toEqual([]);
      expect(song.silent).toBe(true);
      expect(song.charts).toEqual([chart]);
      expect(song.bpm).toBeCloseTo(stageBpm(start), 9);
    }
  });

  it('note times come from the timing data, sorted, ids in order, quantized as sixteenths', () => {
    const { chart } = rampPlan(10, 5);
    const td = buildTimingData(chart.timing);
    const wrong = chart.notes.filter((n, i) => {
      const prev = chart.notes[i - 1];
      return (
        n.id !== i ||
        n.type !== 'tap' ||
        Math.abs(n.time - td.beatToTime(n.beat)) > 1e-6 ||
        n.quant !== quantizeBeat(n.beat) ||
        n.direction !== ['left', 'down', 'up', 'right'][n.lane] ||
        (prev !== undefined && !(prev.time < n.time || (prev.time === n.time && prev.lane < n.lane)))
      );
    });
    expect(wrong).toEqual([]);
    expect(chart.notes[0]!.time).toBe(0);
    expect(new Set(chart.notes.map((n) => n.quant))).toEqual(new Set([4, 8, 16]));
  });

  it('an unbroken sixteenth stream: one row per sixteenth, far past anyone', () => {
    const { chart } = rampPlan(0, 3);
    const rows = rowsOf(chart.notes);
    expect(rows).toHaveLength(STAGES_GENERATED * STAGE_BEATS * ROWS_PER_BEAT);
    rows.forEach((r, i) => expect(r.beat).toBe(i / ROWS_PER_BEAT));
    // The last stage is beyond any human reading speed
    expect(notesPerSecond(STAGES_GENERATED - 1)).toBeGreaterThan(40);
  });

  it('stage boundaries: each stage is 32 beats at its tempo, its notes inside it', () => {
    for (const start of [0, 15]) {
      const plan = rampPlan(start, 11);
      let t = 0;
      plan.stageStarts.forEach((s, i) => {
        expect(s).toBeCloseTo(t, 6);
        t += (STAGE_BEATS * 60000) / stageBpm(start + i);
      });
      const outside = plan.chart.notes.filter((n) => {
        const i = Math.floor(n.beat / STAGE_BEATS);
        const next = plan.stageStarts[i + 1];
        return n.time < plan.stageStarts[i]! - 1e-6 || (next !== undefined && n.time >= next) || stageAt(plan, n.time) !== start + i;
      });
      expect(outside).toEqual([]);
    }
  });

  it('never asks for one lane faster than a sixteenth at the current tempo', () => {
    for (const start of STARTS) {
      for (const seed of SEEDS.slice(0, 4)) {
        const { chart } = rampPlan(start, seed);
        const td = buildTimingData(chart.timing);
        const lastInLane: (Note | null)[] = [null, null, null, null];
        const tooFast: string[] = [];
        for (const n of chart.notes) {
          const prev = lastInLane[n.lane];
          const sixteenth = 60000 / td.bpmAt(n.beat) / ROWS_PER_BEAT;
          if (prev && n.time - prev.time < sixteenth - 1e-6) tooFast.push(`lane ${n.lane} at beat ${n.beat}`);
          lastInLane[n.lane] = n;
        }
        expect(tooFast).toEqual([]);
      }
    }
  });

  it('the same seed gives the same stream, another seed another one', () => {
    expect(rampPlan(5, 77).chart.notes).toEqual(rampPlan(5, 77).chart.notes);
    expect(rampPlan(5, 78).chart.notes.map((n) => n.lane)).not.toEqual(rampPlan(5, 77).chart.notes.map((n) => n.lane));
  });
});

describe('a pure stream: only the tempo moves', () => {
  const sample = (from: number, count: number): Row[][] => SEEDS.map((seed) => generateRows(from, count, seededRandom(seed)));

  it('every row is one arrow, every stage, every seed: no jumps, jacks or hands at any tempo', () => {
    for (const start of STARTS) {
      const notes = rampPlan(start, 3).chart.notes;
      const rows = rowsOf(notes);
      expect(rows.every((r) => r.lanes.length === 1)).toBe(true);
      expect(rows).toHaveLength(STAGES_GENERATED * STAGE_BEATS * ROWS_PER_BEAT);
    }
  });

  it('no lane twice in a row', () => {
    const twice: string[] = [];
    sample(0, STAGES_GENERATED).forEach((rows, s) => rows.forEach((r, i) => i > 0 && r.lane === rows[i - 1]!.lane && twice.push(`${SEEDS[s]}:${r.beat}`)));
    expect(twice).toEqual([]);
  });

  it('no four-note trill between two lanes', () => {
    const trill: string[] = [];
    sample(0, 20).forEach((rows, s) => {
      for (let i = 3; i < rows.length; i++) {
        const [a, b, c, d] = rows.slice(i - 3, i + 1).map((r) => r.lane);
        if (a === c && b === d && a !== b) trill.push(`${SEEDS[s]}:${rows[i]!.beat}`);
      }
    });
    expect(trill).toEqual([]);
  });

  it('all four lanes come up, in roughly even shares', () => {
    const counts = [0, 0, 0, 0];
    for (const r of generateRows(0, 10, seededRandom(5))) counts[r.lane]!++;
    const total = counts.reduce((a, b) => a + b, 0);
    for (const c of counts) expect(c / total).toBeGreaterThan(0.18);
  });
});

describe('click track', () => {
  it('a beat on every beat from a one-bar count-in, an accent on each stage change', () => {
    const plan = rampPlan(10, 1);
    const td = buildTimingData(plan.chart.timing);
    expect(plan.clicks).toHaveLength(COUNT_IN_BEATS + STAGES_GENERATED * STAGE_BEATS);
    expect(plan.clicks[0]!.at).toBeCloseTo(-COUNT_IN_BEATS * (60000 / stageBpm(10)), 6);
    plan.clicks.forEach((c, i) => expect(c.at).toBeCloseTo(td.beatToTime(i - COUNT_IN_BEATS), 6));
    const accents = plan.clicks.filter((c) => c.accent).map((c) => c.at);
    expect(accents).toHaveLength(STAGES_GENERATED - 1);
    accents.forEach((at, i) => expect(at).toBeCloseTo(plan.stageStarts[i + 1]!, 6));
  });

  it('stageAt: the starting stage before the first note, the new one from its first beat', () => {
    const plan = rampPlan(5, 1);
    expect(stageAt(plan, -2000)).toBe(5);
    expect(stageAt(plan, plan.stageStarts[1]! - 0.001)).toBe(5);
    expect(stageAt(plan, plan.stageStarts[1]!)).toBe(6);
    expect(stageAt(plan, 1e9)).toBe(5 + STAGES_GENERATED - 1);
  });
});

describe('click scheduler', () => {
  const clicks: Click[] = Array.from({ length: 20 }, (_, i) => ({ at: -1000 + i * 250, accent: i === 8 }));
  const ats = (cs: Click[]) => cs.map((c) => c.at);

  it('waits for the attempt timeline: nothing while time still runs on the previous one', () => {
    const s = new ClickScheduler(clicks, 300);
    expect(s.due(120000, false)).toEqual([]);
    expect(s.due(500, false)).toEqual([]);
    expect(ats(s.due(-3200, false))).toEqual([]);
    expect(ats(s.due(-1100, false))).toEqual([-1000]);
  });

  it('each click once, a lookahead ahead of the clock', () => {
    const s = new ClickScheduler(clicks, 300);
    const all: number[] = [];
    for (let t = -1200; t < 4000; t += 16) {
      const due = s.due(t, false);
      for (const c of due) expect(c.at).toBeLessThanOrEqual(t + 300);
      all.push(...ats(due));
    }
    expect(all).toEqual(ats(clicks));
  });

  it('a pause drops what was scheduled: on resume the clicks after the pause point come again', () => {
    const s = new ClickScheduler(clicks, 300);
    s.due(-1100, false);
    expect(ats(s.due(-100, false))).toEqual([-750, -500, -250, 0]);
    // Paused at -120 (heard time): nothing is due while paused
    expect(s.due(-120, true)).toEqual([]);
    expect(s.due(-120, true)).toEqual([]);
    // Resumed: the timeline plays again from just before the pause point
    expect(ats(s.due(-150, false))).toEqual([0]);
  });

  it('a timeline started again (time goes back) is fed again from there', () => {
    const s = new ClickScheduler(clicks, 300);
    s.due(-1100, false);
    s.due(1000, false);
    expect(ats(s.due(-900, false))).toEqual([-750]);
  });
});

describe('attempts', () => {
  const plan = rampPlan(5, 1);
  const counts = (o: Partial<Record<'marvelous' | 'perfect' | 'great' | 'good' | 'boo' | 'miss', number>>) => ({ marvelous: 0, perfect: 0, great: 0, good: 0, boo: 0, miss: 0, ...o });

  it('accuracy: the game percentage over the notes judged', () => {
    expect(accuracyOf(counts({ marvelous: 10 }))).toBe(100);
    expect(accuracyOf(counts({ marvelous: 1, miss: 1 }))).toBe(50);
    expect(accuracyOf(counts({ perfect: 1, great: 1, good: 1, boo: 1 }))).toBeCloseTo((98 + 65 + 25) / 4, 9);
    expect(accuracyOf(counts({}))).toBe(0);
  });

  it('the stage reached is the one the fatal note was in', () => {
    const fatal = plan.stageStarts[3]! + 10;
    const run = runFrom(
      plan,
      { failed: true, errors: [{ time: 100, kind: 'miss' }, { time: fatal, kind: 'miss' }], lifeHistory: [{ time: fatal + 180, life: 0 }], judgmentCounts: counts({ marvelous: 300, miss: 5 }) },
      1700000000000
    );
    expect(run).toEqual({ date: 1700000000000, start: 5, stage: 8, accuracy: Math.round((30000 / 305) * 100) / 100 });
  });

  it('a fatal miss on the last note of a stage counts in that stage, even judged after the change', () => {
    const lastNote = plan.chart.notes.filter((n) => n.time < plan.stageStarts[2]!).at(-1)!;
    const run = runFrom(plan, { failed: true, errors: [{ time: lastNote.time, kind: 'miss' }], lifeHistory: [{ time: lastNote.time + 180, life: 0 }], judgmentCounts: counts({ miss: 1 }) }, 1);
    expect(run.stage).toBe(6);
  });

  it('a stream played to its end reached its last stage', () => {
    const run = runFrom(plan, { failed: false, errors: [], lifeHistory: [], judgmentCounts: counts({ marvelous: 1 }) }, 1);
    expect(run.stage).toBe(5 + STAGES_GENERATED - 1);
  });
});

describe('saved attempts', () => {
  const run = (date: number, start: number, stage: number, accuracy = 90): RampRun => ({ date, start, stage, accuracy });
  beforeEach(() => localStorage.clear());

  it('the key is the game protocol: v2 since the stream became pure (v1 had jumps, jacks and hands)', () => {
    expect(RAMP_KEY).toBe('sm99.arcade.ramp.v2');
  });

  it('parse keeps a well-formed attempt and rejects anything else', () => {
    expect(parseRampRun(run(1000, 5, 12, 93.5))).toEqual(run(1000, 5, 12, 93.5));
    expect(parseRampRun({ ...run(1000, 0, 3), extra: 1 })).toEqual(run(1000, 0, 3));
    for (const bad of [
      null,
      [],
      'run',
      { start: 0, stage: 3, accuracy: 50 },
      run(-5, 0, 3),
      run(1000, 3, 7),
      run(1000, 10, 9),
      run(1000, 0, 2.5),
      run(1000, 0, 3, 101),
      run(1000, 0, 3, -1),
      { ...run(1000, 0, 3), accuracy: '90' },
      { ...run(1000, 0, 3), stage: Infinity },
      // Past the generated stream: unreachable, and would open absurd checkpoints
      run(1000, 0, STAGES_GENERATED),
      run(1000, 5, 5 + STAGES_GENERATED),
      run(1000, 0, 1e9),
    ]) {
      expect(parseRampRun(bad)).toBeNull();
    }
  });

  it('storage round trip, malformed attempts dropped, unreadable data read as none', () => {
    rampRuns.add(run(2000, 0, 8));
    rampRuns.add(run(1000, 0, 4));
    expect(rampRuns.all().map((r) => r.date)).toEqual([1000, 2000]);
    localStorage.setItem(RAMP_KEY, JSON.stringify([run(1000, 0, 4), { date: 3 }, run(2000, 5, 2), run(3000, 5, 9)]));
    expect(rampRuns.all().map((r) => r.date)).toEqual([1000, 3000]);
    localStorage.setItem(RAMP_KEY, '{nope');
    expect(rampRuns.all()).toEqual([]);
  });

  it('checkpoints open every 5 stages reached', () => {
    expect(openCheckpoints([])).toEqual([0]);
    expect(openCheckpoints([run(1, 0, 4)])).toEqual([0]);
    expect(openCheckpoints([run(1, 0, 5)])).toEqual([0, 5]);
    expect(openCheckpoints([run(1, 0, 12), run(2, 0, 3)])).toEqual([0, 5, 10]);
    expect(openCheckpoints([run(1, 10, 15)])).toEqual([0, 5, 10, 15]);
  });

  it('best per checkpoint: the first attempt to reach the highest stage', () => {
    const runs = [run(1, 0, 9), run(2, 5, 14), run(3, 0, 12), run(4, 0, 12), run(5, 5, 11)];
    expect(bestRun(runs, 0)).toBe(runs[2]);
    expect(bestRun(runs, 5)).toBe(runs[1]);
    expect(bestRun(runs, 10)).toBeNull();
    expect(bestRun(runs)).toBe(runs[1]);
  });

  it('comparison with the attempts before, from the same start', () => {
    const before = [run(1, 0, 9), run(2, 5, 7)];
    expect(compareRun(run(3, 0, 11), before)).toEqual({ first: false, previousBest: 9, unlocked: 10 });
    expect(compareRun(run(3, 5, 6), before)).toEqual({ first: false, previousBest: 7, unlocked: null });
    expect(compareRun(run(3, 0, 3), [])).toEqual({ first: true, previousBest: null, unlocked: null });
    expect(compareRun(run(3, 0, 16), [])).toEqual({ first: true, previousBest: null, unlocked: 15 });
  });

  it('tile status: best stage, its start when not 0, and the day it was set', () => {
    expect(rampStatus([])).toBeNull();
    const d = new Date(2026, 11, 3, 20, 0).getTime();
    expect(rampStatus([run(d, 0, 14), run(d + 1, 0, 9)])).toBe('Best stage 14 · 3 Dec');
    expect(rampStatus([run(d, 0, 14), run(d + 1, 10, 16)])).toBe('Best stage 16 from 10 · 3 Dec');
  });
});
