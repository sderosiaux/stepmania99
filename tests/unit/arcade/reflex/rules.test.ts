import { describe, it, expect } from 'vitest';
import {
  ReflexSession,
  REFLEX_TRIALS,
  MIN_REACTION_MS,
  TIMEOUT_MS,
  WAIT_MAX_MS,
  WAIT_MIN_MS,
  bestRun,
  byDayPart,
  parseReflexRun,
  shuffledDeck,
  summarize,
  WARMUP_TRIALS,
  targetBox,
  targetIn,
  TARGET_ASPECT,
  usual,
  waitMs,
  type ReflexRun,
  type ReflexTrial,
} from '../../../../src/arcade/reflex/rules';
import { dayPart, median } from '../../../../src/arcade/history';

/** Deterministic random: a fixed sequence, cycled */
const seq =
  (...values: number[]) =>
  () => {
    const v = values.shift()!;
    values.push(v);
    return v;
  };

/** Runs frames until the arrow lights up; returns its lane and onset time */
function waitForArrow(s: ReflexSession, from: number): { lane: number; at: number } {
  for (let t = from; t < from + WAIT_MAX_MS + 100; t += 10) {
    const e = s.tick(t);
    if (e?.type === 'onset') return { lane: e.lane, at: t };
  }
  throw new Error('no arrow');
}

const run = (trials: ReflexTrial[], over: Partial<ReflexRun> = {}): ReflexRun => ({ date: 1000, source: 'keyboard', trials, falseStarts: 0, ...over });
const hits = (ms: number, n = REFLEX_TRIALS): ReflexTrial[] => Array.from({ length: n }, (_, i) => [i % 4, ms]);

describe('protocol', () => {
  it('waits at least the minimum, never past the cap', () => {
    expect(waitMs(() => 0)).toBe(WAIT_MIN_MS);
    expect(waitMs(() => 0.999999999)).toBe(WAIT_MAX_MS);
    for (let i = 0; i < 200; i++) {
      const w = waitMs(Math.random);
      expect(w).toBeGreaterThanOrEqual(WAIT_MIN_MS);
      expect(w).toBeLessThanOrEqual(WAIT_MAX_MS);
    }
  });

  it('shows every lane the same number of times', () => {
    const deck = shuffledDeck(Math.random);
    expect(deck).toHaveLength(REFLEX_TRIALS);
    for (let lane = 0; lane < 4; lane++) expect(deck.filter((l) => l === lane)).toHaveLength(REFLEX_TRIALS / 4);
  });
});

describe('where arrows show', () => {
  it('the box keeps its shape: as tall as fits a wide window, as wide as fits a narrow one', () => {
    expect(targetBox(0, -1, 20, 6)).toEqual({ cx: 0, cy: -1, width: 6 * TARGET_ASPECT, height: 6 });
    expect(targetBox(0, 0, 8, 10)).toEqual({ cx: 0, cy: 0, width: 8, height: 8 / TARGET_ASPECT });
  });

  it('each arrow stays in its own column, ← ↓ ↑ → from left to right, the arrow kept inside', () => {
    const box = targetBox(1, -1, 16, 5);
    const column = box.width / 4;
    const left = box.cx - box.width / 2;
    for (let lane = 0; lane < 4; lane++) {
      const lo = targetIn(box, lane, 1, () => 0);
      const mid = targetIn(box, lane, 1, () => 0.5);
      const hi = targetIn(box, lane, 1, () => 0.999999);
      expect(mid).toEqual({ x: left + column * (lane + 0.5), y: -1 });
      expect(lo.x).toBeCloseTo(left + column * lane + 0.5);
      expect(hi.x).toBeCloseTo(left + column * (lane + 1) - 0.5);
      expect(lo.y).toBe(-1 - box.height / 2);
    }
  });

  it('an arrow wider than its column sits in the column middle', () => {
    const box = targetBox(0, 0, 4, 10);
    expect(targetIn(box, 3, 2, () => 0).x).toBe(1.5);
  });
});

describe('ReflexSession', () => {
  it('lights an arrow after the wait; the right arrow scores the time since the frame that showed it', () => {
    const s = new ReflexSession(0, seq(0.5), 0);
    expect(s.tick(WAIT_MIN_MS - 1)).toBeNull();
    const { lane, at } = waitForArrow(s, 0);
    expect(s.lit).toBe(lane);
    expect(s.press(lane, at + 287.4)).toEqual([{ type: 'hit', lane, ms: 287, warmup: false }]);
    expect(s.trials).toEqual([[lane, 287]]);
    expect(s.lit).toBeNull();
  });

  it('a wrong arrow ends the trial without a time', () => {
    const s = new ReflexSession(0, seq(0.5), 0);
    const { lane, at } = waitForArrow(s, 0);
    const other = (lane + 1) % 4;
    expect(s.press(other, at + 250)).toEqual([{ type: 'wrong', lane, pressed: other, warmup: false }]);
    expect(s.trials).toEqual([[lane, 'wrong']]);
  });

  it('no answer within the timeout: too slow, on to the next', () => {
    const s = new ReflexSession(0, seq(0.5), 0);
    const { lane, at } = waitForArrow(s, 0);
    expect(s.tick(at + TIMEOUT_MS - 1)).toBeNull();
    expect(s.tick(at + TIMEOUT_MS)).toEqual({ type: 'late', lane, warmup: false });
    expect(s.trials).toEqual([[lane, 'late']]);
  });

  it('a press timestamped after the timeout, read before the frame that times out, is late then a false start', () => {
    const s = new ReflexSession(0, seq(0.5), 0);
    const { lane, at } = waitForArrow(s, 0);
    expect(s.press(lane, at + TIMEOUT_MS + 20)).toEqual([{ type: 'late', lane, warmup: false }, { type: 'false-start', pressed: lane, warmup: false }]);
    expect(s.trials).toEqual([[lane, 'late']]);
    expect(s.falseStarts).toBe(1);
  });

  it('pressing before the arrow is a false start: no trial, the wait starts over', () => {
    const s = new ReflexSession(0, seq(0.5), 0);
    const due = waitMs(seq(0.5));
    expect(s.press(1, due - 50)).toEqual([{ type: 'false-start', pressed: 1, warmup: false }]);
    expect(s.falseStarts).toBe(1);
    expect(s.trials).toEqual([]);
    // The wait restarted from the press
    expect(s.tick(due + 10)).toBeNull();
    expect(s.tick(due - 50 + due)?.type).toBe('onset');
  });

  it('under the reaction floor is a guess: a false start, and the arrow comes back later', () => {
    const s = new ReflexSession(0, seq(0.5), 0);
    const { lane, at } = waitForArrow(s, 0);
    expect(s.press(lane, at + MIN_REACTION_MS - 1)).toEqual([{ type: 'false-start', pressed: lane, warmup: false }]);
    expect(s.falseStarts).toBe(1);
    expect(s.trials).toEqual([]);
    expect(s.lit).toBeNull();
    // Still 24 arrows to answer, still 6 of each lane
    const shown: number[] = [];
    let t = at;
    while (!s.done) {
      const a = waitForArrow(s, t);
      shown.push(a.lane);
      s.press(a.lane, a.at + 300);
      t = a.at + 300;
    }
    expect(shown).toHaveLength(REFLEX_TRIALS);
    for (let l = 0; l < 4; l++) expect(shown.filter((x) => x === l)).toHaveLength(REFLEX_TRIALS / 4);
  });

  it('ends after 24 answered arrows; later presses and frames do nothing', () => {
    const s = new ReflexSession(0, Math.random, 0);
    let t = 0;
    for (let i = 0; i < REFLEX_TRIALS; i++) {
      const a = waitForArrow(s, t);
      s.press(a.lane, a.at + 300);
      t = a.at + 300;
    }
    expect(s.done).toBe(true);
    expect(s.press(0, t + 5000)).toEqual([]);
    expect(s.tick(t + 10000)).toBeNull();
    expect(s.run(42)).toEqual({ date: 42, source: 'keyboard', trials: s.trials, falseStarts: 0 });
  });

  it('the run belongs to the input most answers came from', () => {
    const s = new ReflexSession(0, seq(0.5), 0);
    let t = 0;
    for (const source of ['gamepad', 'gamepad', 'keyboard'] as const) {
      const a = waitForArrow(s, t);
      s.press(a.lane, a.at + 400, source);
      t = a.at + 400;
    }
    expect(s.source).toBe('gamepad');
  });
});

describe('warm-up', () => {
  it('opens with one arrow per direction that counts for nothing, then the 24 counted', () => {
    const s = new ReflexSession(0);
    expect(s.warmingUp).toBe(true);
    // A guess during the warm-up: called out, not counted, the arrow comes back
    const first = waitForArrow(s, 0);
    expect(s.press(first.lane, first.at + 50)).toEqual([{ type: 'false-start', pressed: first.lane, warmup: true }]);
    let t = first.at + 50;
    for (let i = 0; i < WARMUP_TRIALS; i++) {
      const a = waitForArrow(s, t);
      // One wrong arrow among them: not counted either
      const [e] = s.press(i === 1 ? (a.lane + 1) % 4 : a.lane, a.at + 300);
      expect(e!.warmup).toBe(true);
      t = a.at + 300;
    }
    expect(s.warmingUp).toBe(false);
    expect(s.warmup.map(([l]) => l).sort()).toEqual([0, 1, 2, 3]);
    expect(s.trials).toEqual([]);
    expect(s.falseStarts).toBe(0);
    for (let i = 0; i < REFLEX_TRIALS; i++) {
      const a = waitForArrow(s, t);
      expect(s.press(a.lane, a.at + 280)).toEqual([{ type: 'hit', lane: a.lane, ms: 280, warmup: false }]);
      t = a.at + 280;
    }
    expect(s.done).toBe(true);
    const run = s.run(1);
    expect(run.trials).toHaveLength(REFLEX_TRIALS);
    expect(run.trials.every(([, o]) => o === 280)).toBe(true);
    expect(run.falseStarts).toBe(0);
  });
});

describe('summarize', () => {
  it('median over every arrow: a miss counts as the slowest', () => {
    const trials: ReflexTrial[] = [...hits(300, 20), [0, 'wrong'], [1, 'late'], [2, 'wrong'], [3, 200]];
    const s = summarize(run(trials, { falseStarts: 2 }));
    expect(s.median).toBe(300);
    expect(s.fastest).toBe(200);
    expect(s.right).toBe(21);
    expect(s.wrong).toBe(2);
    expect(s.late).toBe(1);
    expect(s.falseStarts).toBe(2);
  });

  it('more than half missed: no time at all', () => {
    const trials: ReflexTrial[] = [...hits(150, 11), ...Array.from({ length: 13 }, (_, i): ReflexTrial => [i % 4, 'wrong'])];
    expect(summarize(run(trials)).median).toBe(Infinity);
  });

  it('per lane medians', () => {
    const trials: ReflexTrial[] = Array.from({ length: REFLEX_TRIALS }, (_, i) => [i % 4, 200 + (i % 4) * 10]);
    expect(summarize(run(trials)).perLane).toEqual([200, 210, 220, 230]);
  });

  it('median of an even count is the mean of the middle two', () => {
    expect(median([1, 2, 3, 10])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});

describe('history', () => {
  const at = (h: number, day = 1) => new Date(2026, 11, day, h, 30).getTime();

  it('best and usual stay within one input', () => {
    const runs = [run(hits(300), { date: 1 }), run(hits(250), { date: 2, source: 'gamepad' }), run(hits(280), { date: 3 }), run(hits(320), { date: 4 })];
    expect(summarize(bestRun(runs, 'keyboard')!).median).toBe(280);
    expect(summarize(bestRun(runs, 'gamepad')!).median).toBe(250);
    expect(usual(runs, 'keyboard')).toBe(300);
    expect(usual(runs, 'keyboard', 2)).toBe(300);
    expect(usual([], 'keyboard')).toBeNull();
  });

  it('a run without a time is never the best', () => {
    const lost = run(Array.from({ length: REFLEX_TRIALS }, (_, i): ReflexTrial => [i % 4, 'late']));
    expect(bestRun([lost], 'keyboard')).toBeNull();
  });

  it('day parts by local hour', () => {
    expect(dayPart(at(0))).toBe('night');
    expect(dayPart(at(5))).toBe('night');
    expect(dayPart(at(6))).toBe('morning');
    expect(dayPart(at(12))).toBe('afternoon');
    expect(dayPart(at(18))).toBe('evening');
    expect(dayPart(at(23))).toBe('evening');
  });

  it('per day part: runs and median of medians', () => {
    const runs = [run(hits(300), { date: at(8) }), run(hits(280), { date: at(9, 2) }), run(hits(350), { date: at(23) })];
    expect(byDayPart(runs, 'keyboard')).toEqual({
      night: { runs: 0, median: null },
      morning: { runs: 2, median: 290 },
      afternoon: { runs: 0, median: null },
      evening: { runs: 1, median: 350 },
    });
  });
});

describe('parseReflexRun', () => {
  const ok = run(hits(300));

  it('keeps a well-formed run', () => {
    expect(parseReflexRun(JSON.parse(JSON.stringify(ok)))).toEqual(ok);
  });

  it('drops anything malformed', () => {
    for (const bad of [
      null,
      'x',
      { ...ok, date: 'today' },
      { ...ok, source: 'mouse' },
      { ...ok, falseStarts: -1 },
      { ...ok, falseStarts: 1.5 },
      { ...ok, trials: hits(300, 23) },
      { ...ok, trials: [...hits(300, 23), [4, 300]] },
      { ...ok, trials: [...hits(300, 23), [0, -5]] },
      { ...ok, trials: [...hits(300, 23), [0, 'slow']] },
      { ...ok, trials: [...hits(300, 23), [0]] },
    ]) {
      expect(parseReflexRun(bad)).toBeNull();
    }
  });
});
