import { describe, expect, it } from 'vitest';
import {
  COARSE_STEP,
  DISTRACTORS,
  END_REVERSALS,
  FEEDBACK_MS,
  FIXATION_MAX_MS,
  FIXATION_MIN_MS,
  LEVELS,
  MASK_MS,
  MAX_DISCARDED,
  MAX_TRIALS,
  MEASURE_INTERVALS,
  RING_SLOTS,
  RefreshMeter,
  SIDE_SLOT,
  START_MS,
  Staircase,
  VisionAttempt,
  checkFrames,
  levelOf,
  maskDueAt,
  planTrial,
  sidePoint,
  slotPoint,
  startFrames,
  thresholdMs,
  type VisionView,
} from '../../../../src/arcade/vision/rules';

const HZ60 = 1000 / 60;
const HZ120 = 1000 / 120;

/** Deterministic random: a fixed sequence, cycled */
const seq =
  (...values: number[]) =>
  () => {
    const v = values.shift()!;
    values.push(v);
    return v;
  };

/** A small seeded PRNG for long runs */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a * 1664525 + 1013904223) >>> 0;
    return a / 4294967296;
  };
}

describe('refresh rate', () => {
  it('is the median of 60 frame intervals, from 61 frames', () => {
    const m = new RefreshMeter();
    for (let i = 0; i < MEASURE_INTERVALS; i++) m.add(i * HZ120);
    expect(m.done).toBe(false);
    expect(m.intervalMs).toBeNull();
    m.add(MEASURE_INTERVALS * HZ120);
    expect(m.done).toBe(true);
    expect(m.intervalMs).toBeCloseTo(HZ120, 9);
  });

  it('a few dropped frames do not move it', () => {
    const m = new RefreshMeter();
    let t = 0;
    for (let i = 0; i <= MEASURE_INTERVALS; i++) {
      m.add(t);
      t += i % 10 === 3 ? 2 * HZ60 : HZ60;
    }
    expect(m.intervalMs).toBeCloseTo(HZ60, 9);
  });

  it('the first display time is 267 ms at any rate, counted in frames', () => {
    expect(START_MS).toBeCloseTo(266.67, 2);
    expect(startFrames(HZ60)).toBe(16);
    expect(startFrames(HZ120)).toBe(32);
    expect(startFrames(1000 / 144)).toBe(38);
    expect(startFrames(1000 / 75)).toBe(20);
    expect(startFrames(1000 / 59.94)).toBe(16);
  });
});

describe('staircase', () => {
  it('two successes in a row lower D by 3 frames, one failure raises it by 3', () => {
    const s = new Staircase(16);
    s.record(true);
    expect(s.frames).toBe(16);
    s.record(true);
    expect(s.frames).toBe(13);
    s.record(true);
    s.record(false);
    // A failure after one success: the streak starts over
    expect(s.frames).toBe(16);
    s.record(true);
    expect(s.frames).toBe(16);
  });

  it('a reversal is the D of the trial that turned it around; 3 frames a step until the second, then 1', () => {
    const s = new Staircase(16);
    [true, true, true, true].forEach((ok) => s.record(ok)); // 16 → 13 → 10
    expect(s.frames).toBe(10);
    expect(s.reversals).toEqual([]);
    s.record(false); // turns up at 10: first reversal, still coarse
    expect(s.reversals).toEqual([10]);
    expect(s.frames).toBe(13);
    s.record(false); // same direction: no reversal
    expect(s.frames).toBe(16);
    s.record(true);
    s.record(true); // turns down at 16: second reversal, fine from here
    expect(s.reversals).toEqual([10, 16]);
    expect(s.frames).toBe(15);
    s.record(false); // third reversal at 15
    expect(s.reversals).toEqual([10, 16, 15]);
    expect(s.frames).toBe(16);
    expect(s.steps.map((x) => x.reversal)).toEqual([false, false, false, false, true, false, false, true, true]);
    expect(s.steps.map((x) => x.frames)).toEqual([16, 16, 13, 13, 10, 13, 16, 16, 15]);
  });

  it('never goes under 1 frame; a failure there is a reversal at 1', () => {
    const s = new Staircase(4);
    for (let i = 0; i < 8; i++) s.record(true);
    expect(s.frames).toBe(1);
    expect(s.reversals).toEqual([]);
    s.record(false);
    expect(s.reversals).toEqual([1]);
    expect(s.frames).toBe(1 + COARSE_STEP);
  });

  it('ends after 8 reversals', () => {
    const s = new Staircase(16);
    // Down to 10, then alternate fail / success-success: each turn is a reversal
    [true, true, true, true].forEach((ok) => s.record(ok));
    while (!s.done) {
      s.record(false);
      if (!s.done) {
        s.record(true);
        s.record(true);
      }
    }
    expect(s.reversals).toHaveLength(END_REVERSALS);
    const n = s.trials;
    s.record(true);
    expect(s.trials).toBe(n);
  });

  it('ends after 60 trials whatever the reversals', () => {
    const s = new Staircase(16);
    for (let i = 0; i < 100; i++) s.record(false);
    expect(s.trials).toBe(MAX_TRIALS);
    expect(s.done).toBe(true);
    expect(s.reversals).toEqual([]);
    expect(s.endFrames).toBe(16 + 59 * COARSE_STEP);
  });

  it('threshold: mean display time over the last 6 reversals, in ms', () => {
    expect(thresholdMs([10, 16, 5, 7, 4, 6, 5, 7], 7, HZ60)).toBeCloseTo((34 / 6) * HZ60, 9);
    expect(thresholdMs([10, 16, 5, 7, 4, 6, 5, 7], 7, HZ120)).toBeCloseTo((34 / 6) * HZ120, 9);
    // Fewer: the ones there are
    expect(thresholdMs([9, 12, 6], 8, HZ60)).toBeCloseTo(9 * HZ60, 9);
    // None: the last display time tried
    expect(thresholdMs([], 1, HZ60)).toBeCloseTo(HZ60, 9);
  });
});

describe('trial plan', () => {
  it('level 1: a center arrow only; fixation 500 to 1000 ms', () => {
    const p = planTrial(levelOf(1), seq(0, 0.6, 0.3));
    expect(p.fixationMs).toBe(FIXATION_MIN_MS);
    expect(p.direction).toBe(2);
    expect(p.side).toBeNull();
    expect(p.distractors).toEqual([]);
    for (let i = 0; i < 200; i++) {
      const q = planTrial(levelOf(1), Math.random);
      expect(q.fixationMs).toBeGreaterThanOrEqual(FIXATION_MIN_MS);
      expect(q.fixationMs).toBeLessThan(FIXATION_MAX_MS);
      expect([0, 1, 2, 3]).toContain(q.direction);
    }
  });

  it('level 2: a side, no clutter', () => {
    const p = planTrial(levelOf(2), seq(0.5, 0.1, 0.99));
    expect(p.direction).toBe(0);
    expect(p.side).toBe(3);
    expect(p.distractors).toEqual([]);
  });

  it('levels 3 and 4: 16 distractors, the three other sides always among them, never on the star', () => {
    for (const id of [3, 4] as const) {
      const r = prng(id);
      for (let i = 0; i < 100; i++) {
        const p = planTrial(levelOf(id), r);
        const slots = p.distractors.map((d) => d.slot);
        expect(slots).toHaveLength(DISTRACTORS);
        expect(new Set(slots).size).toBe(DISTRACTORS);
        expect(slots).not.toContain(SIDE_SLOT[p.side!]);
        for (const s of SIDE_SLOT) if (s !== SIDE_SLOT[p.side!]) expect(slots).toContain(s);
        expect(slots.every((s) => s >= 0 && s < RING_SLOTS)).toBe(true);
        expect(p.distractors.every((d) => d.kind >= 0 && d.kind < 4)).toBe(true);
      }
    }
  });

  it('a draw of exactly 1 still lands in range', () => {
    const p = planTrial(levelOf(4), () => 0.9999999999);
    expect(p.direction).toBe(3);
    expect(p.side).toBe(3);
  });

  it('levels: ring at 30 % then 45 % of the screen height, clutter on 3 and 4', () => {
    expect(LEVELS.map((l) => [l.id, l.name, l.ring, l.clutter])).toEqual([
      [1, 'Focus', null, false],
      [2, 'Split', 0.3, false],
      [3, 'Clutter', 0.3, true],
      [4, 'Wide', 0.45, true],
    ]);
  });

  it('each side sits where its key points: ← left, ↓ bottom, ↑ top, → right', () => {
    expect(sidePoint(0, 3)).toEqual({ x: -3, y: 0 });
    expect(sidePoint(1, 3)).toEqual({ x: 0, y: -3 });
    expect(sidePoint(2, 3)).toEqual({ x: 0, y: 3 });
    expect(sidePoint(3, 3)).toEqual({ x: 3, y: 0 });
    // Slots between are 18° apart on the same ring
    const p = slotPoint(1, 2);
    expect(Math.hypot(p.x, p.y)).toBeCloseTo(2, 9);
    expect(Math.atan2(p.y, p.x)).toBeCloseTo(Math.PI / 10, 9);
  });
});

describe('frame check', () => {
  const ok = (stimAt: number, frames: number, f = HZ60) => ({ stimAt, afterStim: stimAt + f, maskAt: stimAt + frames * f, afterMask: stimAt + (frames + 1) * f });

  it('passes when every frame came on time, jitter under half a frame included', () => {
    const r = checkFrames(ok(1000, 5), 5, HZ60);
    expect(r.ok).toBe(true);
    expect(r.shownMs).toBeCloseTo(5 * HZ60, 9);
    expect(checkFrames({ ...ok(1000, 5), maskAt: 1000 + 5 * HZ60 + 3 }, 5, HZ60).ok).toBe(true);
    expect(checkFrames(ok(1000, 1), 1, HZ60).ok).toBe(true);
  });

  it('fails when the mask came a frame late (a dropped frame where it was due)', () => {
    const f = { ...ok(1000, 5), maskAt: 1000 + 6 * HZ60, afterMask: 1000 + 7 * HZ60 };
    const r = checkFrames(f, 5, HZ60);
    expect(r).toMatchObject({ ok: false, reason: 'duration' });
    expect(r.shownMs).toBeCloseTo(6 * HZ60, 9);
  });

  it('fails just past half a frame off', () => {
    expect(checkFrames({ ...ok(1000, 5), maskAt: 1000 + 5.51 * HZ60, afterMask: 1000 + 6.51 * HZ60 }, 5, HZ60).ok).toBe(false);
    expect(checkFrames({ ...ok(1000, 5), maskAt: 1000 + 5.49 * HZ60, afterMask: 1000 + 6.49 * HZ60 }, 5, HZ60).ok).toBe(true);
  });

  it('fails when the stimulus frame itself was late: a gap right after it', () => {
    expect(checkFrames({ ...ok(1000, 5), afterStim: 1000 + 2 * HZ60 }, 5, HZ60)).toMatchObject({ ok: false, reason: 'stimulus-late' });
  });

  it('fails when the mask frame was late: the stimulus stayed up longer', () => {
    expect(checkFrames({ ...ok(1000, 5), afterMask: 1000 + 7 * HZ60 }, 5, HZ60)).toMatchObject({ ok: false, reason: 'mask-late' });
  });

  it('the mask is due D frames after the stimulus frame, half a frame early allowed for jitter', () => {
    expect(maskDueAt(1000, 4, HZ60)).toBeCloseTo(1000 + 3.5 * HZ60, 9);
  });
});

/** Drives an attempt with frames on a fixed refresh, and presses at chosen times */
function driver(level: 1 | 2 | 3 | 4, frameMs = HZ60, random: () => number = prng(7)) {
  const a = new VisionAttempt(levelOf(level), random);
  let t = 1000;
  let view: VisionView = a.frame(t);
  const views: VisionView[] = [view];
  const step = (ms = frameMs) => {
    t += ms;
    view = a.frame(t);
    views.push(view);
    return view;
  };
  const until = (kind: VisionView['kind'], max = 2000) => {
    for (let i = 0; i < max && view.kind !== kind; i++) step();
    if (view.kind !== kind) throw new Error(`no ${kind}, at ${view.kind}`);
    return view;
  };
  return {
    a,
    step,
    until,
    get t() {
      return t;
    },
    get view() {
      return view;
    },
    views,
  };
}

describe('attempt', () => {
  it('measures 60 intervals before the first trial, then starts D at 16 frames on 60 Hz', () => {
    const d = driver(1);
    for (let i = 0; i < MEASURE_INTERVALS - 1; i++) expect(d.step().kind).toBe('measure');
    expect(d.a.stair).toBeNull();
    expect(d.step().kind).toBe('fixation');
    expect(d.a.frameMs).toBeCloseTo(HZ60, 9);
    expect(d.a.frames).toBe(16);
  });

  it('at 120 Hz, D starts at 32 frames: the same 267 ms', () => {
    const d = driver(1, HZ120);
    d.until('fixation');
    expect(d.a.frames).toBe(32);
    expect(d.a.hz).toBeCloseTo(120, 6);
  });

  it('refuses to start under 50 Hz', () => {
    const d = driver(2, 1000 / 30);
    for (let i = 0; i < MEASURE_INTERVALS; i++) d.step();
    expect(d.view.kind).toBe('end');
    expect(d.a.end).toBe('refused');
    expect(d.a.hz).toBeCloseTo(30, 6);
    expect(d.a.stair).toBeNull();
  });

  it('49.9 Hz is refused, 50 Hz is not', () => {
    const low = driver(1, 1000 / 49.9);
    low.until('end');
    expect(low.a.end).toBe('refused');
    const ok = driver(1, 1000 / 50);
    ok.until('fixation');
    expect(ok.a.end).toBeNull();
  });

  it('a trial: fixation for its time, the stimulus for exactly D frames, the mask for 200 ms, then the question', () => {
    const d = driver(2);
    const fix = d.until('fixation');
    const fixAt = d.t;
    const plan = (fix as Extract<VisionView, { kind: 'fixation' }>).plan;
    d.until('stimulus');
    const stimAt = d.t;
    expect(stimAt - fixAt).toBeGreaterThanOrEqual(plan.fixationMs);
    expect(stimAt - fixAt - plan.fixationMs).toBeLessThan(HZ60);
    let stimFrames = 1;
    while (d.step().kind === 'stimulus') stimFrames++;
    expect(stimFrames).toBe(16);
    expect(d.view.kind).toBe('mask');
    const maskAt = d.t;
    expect(maskAt - stimAt).toBeCloseTo(16 * HZ60, 6);
    let maskFrames = 1;
    while (d.step().kind === 'mask') maskFrames++;
    expect(maskFrames).toBe(12);
    expect(d.t - maskAt).toBeCloseTo(MASK_MS, 6);
    expect(d.view).toMatchObject({ kind: 'answer', ask: 'center' });
  });

  it('answers: the center first, then the side; both right lower D after two trials', () => {
    const d = driver(2);
    for (let trial = 0; trial < 2; trial++) {
      const v = d.until('answer') as Extract<VisionView, { kind: 'answer' }>;
      expect(d.a.press(v.plan.direction, d.t + 5)).toEqual({ type: 'center', lane: v.plan.direction });
      expect(d.step()).toMatchObject({ kind: 'answer', ask: 'edge' });
      const r = d.a.press(v.plan.side!, d.t + 5);
      expect(r).toMatchObject({ type: 'answered', center: true, edge: true, success: true, frames: 16 });
      expect(d.step()).toMatchObject({ kind: 'feedback', center: true, edge: true });
    }
    expect(d.a.frames).toBe(13);
  });

  it('one wrong answer of the two is a failure: D goes up', () => {
    const d = driver(2);
    const v = d.until('answer') as Extract<VisionView, { kind: 'answer' }>;
    d.a.press(v.plan.direction, d.t + 1);
    const r = d.a.press((v.plan.side! + 1) % 4, d.t + 2);
    expect(r).toMatchObject({ center: true, edge: false, success: false });
    expect(d.a.frames).toBe(19);
  });

  it('level 1: one answer, the center', () => {
    const d = driver(1);
    const v = d.until('answer') as Extract<VisionView, { kind: 'answer' }>;
    expect(d.a.press((v.plan.direction + 2) % 4, d.t + 1)).toMatchObject({ type: 'answered', center: false, edge: null, success: false });
  });

  it('keys pressed during the flash or the mask are ignored, even when read after the question opened', () => {
    const d = driver(2);
    d.until('stimulus');
    const during = d.t + 2;
    expect(d.a.press(0, during)).toBeNull();
    d.until('mask');
    const masked = d.t + 2;
    expect(d.a.press(1, masked)).toBeNull();
    d.until('answer');
    // A press stamped inside the mask, processed now: still ignored
    expect(d.a.press(2, masked + 1)).toBeNull();
    expect(d.a.press(2, d.t)).toEqual({ type: 'center', lane: 2 });
  });

  it('no time limit on answers', () => {
    const d = driver(1);
    d.until('answer');
    for (let i = 0; i < 3000; i++) expect(d.step().kind).toBe('answer');
  });

  it('feedback for 700 ms, then the next trial', () => {
    const d = driver(1);
    const v = d.until('answer') as Extract<VisionView, { kind: 'answer' }>;
    const at = d.t + 3;
    d.a.press(v.plan.direction, at);
    d.step();
    while (d.view.kind === 'feedback') d.step();
    expect(d.view.kind).toBe('fixation');
    expect(d.t).toBeGreaterThanOrEqual(at + FEEDBACK_MS);
  });

  it('a dropped frame where the mask was due: the trial is replayed silently at the same D, and counted', () => {
    const d = driver(2);
    d.until('stimulus');
    for (let i = 0; i < 15; i++) d.step();
    expect(d.view.kind).toBe('stimulus');
    // The frame where the mask was due never comes: the next one is 2 frames later
    expect(d.step(2 * HZ60).kind).toBe('mask');
    d.until('fixation');
    expect(d.a.discarded).toBe(1);
    expect(d.a.stair!.trials).toBe(0);
    expect(d.a.frames).toBe(16);
    // No question was asked in between
    const last = d.views.slice(-20).map((v) => v.kind);
    expect(last).not.toContain('answer');
  });

  it('a frame skipped mid-flash changes nothing on screen: the trial counts', () => {
    const d = driver(2);
    d.until('stimulus');
    d.step();
    d.step();
    d.step(2 * HZ60);
    d.until('answer');
    expect(d.a.discarded).toBe(0);
  });

  it('a late stimulus frame (gap right after it) throws the trial away', () => {
    const d = driver(2);
    d.until('stimulus');
    d.step(2 * HZ60);
    d.until('fixation');
    expect(d.a.discarded).toBe(1);
  });

  it('a late mask frame (gap right after it) throws the trial away', () => {
    const d = driver(2);
    d.until('mask');
    d.step(2 * HZ60);
    d.until('fixation');
    expect(d.a.discarded).toBe(1);
  });

  it(`stops, unsaved, at ${MAX_DISCARDED} replays`, () => {
    const d = driver(1);
    for (let i = 0; i < MAX_DISCARDED; i++) {
      d.until('mask');
      d.step(2 * HZ60);
      d.until(i === MAX_DISCARDED - 1 ? 'end' : 'fixation');
    }
    expect(d.a.end).toBe('dropped');
  });

  it('a whole attempt with an observer good down to ~5 frames ends on 8 reversals, threshold near 5 frames', () => {
    const d = driver(1, HZ60, prng(11));
    for (let guard = 0; guard < 500 && !d.a.end; guard++) {
      const v = d.until('answer') as Extract<VisionView, { kind: 'answer' }>;
      const right = d.a.frames! >= 5;
      d.a.press(right ? v.plan.direction : (v.plan.direction + 1) % 4, d.t + 1);
      while (d.step().kind === 'feedback');
    }
    expect(d.a.end).toBe('done');
    expect(d.view.kind).toBe('end');
    const s = d.a.stair!;
    expect(s.reversals).toHaveLength(END_REVERSALS);
    expect(s.reversals.slice(-6).every((r) => r === 4 || r === 5)).toBe(true);
    expect(d.a.threshold!).toBeGreaterThanOrEqual(4 * HZ60);
    expect(d.a.threshold!).toBeLessThanOrEqual(5 * HZ60);
  });
});
