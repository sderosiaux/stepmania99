import { beforeEach, describe, expect, it } from 'vitest';
import {
  VISION_KEY,
  bestRun,
  byDayPartOn,
  onLevel,
  parseVisionRun,
  parseVisionState,
  round1,
  unlockedLevel,
  usual,
  visionRuns,
  visionState,
  type VisionRun,
} from '../../../../src/arcade/vision/records';
import { thresholdMs } from '../../../../src/arcade/vision/rules';
import { vision } from '../../../../src/arcade/vision';

const F60 = 1000 / 60;

/** A run that holds together: its threshold follows from its reversals */
function run(over: Partial<VisionRun> = {}): VisionRun {
  const base = { date: 1000, level: 1 as const, refreshMs: F60, trials: 40, discarded: 0, reversals: [10, 13, 5, 6, 5, 6, 4, 6], endFrames: 6, effects: 'full' as const, ...over };
  return { ...base, threshold: round1(thresholdMs(base.reversals, base.endFrames, base.refreshMs)), ...over };
}

describe('saved Vision attempts', () => {
  beforeEach(() => localStorage.clear());

  it('a sound attempt reads back as it was', () => {
    const r = run();
    expect(r.threshold).toBe(round1((32 / 6) * F60));
    expect(parseVisionRun(JSON.parse(JSON.stringify(r)))).toEqual(r);
  });

  it('the 60-trial end with fewer reversals, or none, is an end too', () => {
    expect(parseVisionRun(run({ trials: 60, reversals: [7, 9, 8] }))).not.toBeNull();
    expect(parseVisionRun(run({ trials: 60, reversals: [], endFrames: 1 }))).not.toBeNull();
  });

  it.each([
    ['not an object', null],
    ['a list', []],
    ['no date', { ...run(), date: 'x' }],
    ['level 0', { ...run(), level: 0 }],
    ['level 5', { ...run(), level: 5 }],
    ['level 2.5', { ...run(), level: 2.5 }],
    ['a refresh under 50 Hz', run({ refreshMs: 1000 / 49 })],
    ['a zero refresh', { ...run(), refreshMs: 0 }],
    ['no trials', run({ trials: 0, reversals: [] })],
    ['more than 60 trials', run({ trials: 61 })],
    ['a fractional trial count', { ...run(), trials: 40.5 }],
    ['negative discards', run({ discarded: -1 })],
    ['as many discards as stop an attempt', run({ discarded: 30 })],
    ['more than 8 reversals', run({ reversals: [5, 6, 5, 6, 5, 6, 5, 6, 5] })],
    ['a reversal of 0 frames', run({ reversals: [10, 13, 5, 6, 5, 6, 0, 6] })],
    ['a fractional reversal', run({ reversals: [10, 13, 5, 6, 5, 6, 4.5, 6] })],
    ['an end the protocol does not have (5 reversals, 40 trials)', run({ reversals: [10, 13, 5, 6, 5] })],
    ['no last D', { ...run(), endFrames: 0 }],
    ['an unknown effects mode', { ...run(), effects: 'neon' }],
    ['a threshold that does not follow from its reversals', { ...run(), threshold: 50 }],
    ['no threshold', { ...run(), threshold: null }],
  ])('drops %s', (_, raw) => {
    expect(parseVisionRun(raw)).toBeNull();
  });

  it('the store keeps the sound ones, oldest first, under sm99.arcade.vision.v1', () => {
    expect(VISION_KEY).toBe('sm99.arcade.vision.v1');
    localStorage.setItem(VISION_KEY, JSON.stringify([run({ date: 3000 }), { date: 5 }, run({ date: 2000, level: 2 }), { ...run(), threshold: 1 }]));
    expect(visionRuns.all().map((r) => r.date)).toEqual([2000, 3000]);
    visionRuns.add(run({ date: 2500 }));
    expect(visionRuns.all().map((r) => r.date)).toEqual([2000, 2500, 3000]);
  });

  it('unreadable data reads as no attempts', () => {
    localStorage.setItem(VISION_KEY, '{nope');
    expect(visionRuns.all()).toEqual([]);
  });
});

describe('Vision levels open', () => {
  beforeEach(() => localStorage.clear());

  it('starts on level 1, only level 1 open', () => {
    expect(visionState.get()).toEqual({ unlocked: 1, level: 1 });
  });

  it('a chosen level above the open ones, or anything malformed, falls back to the start', () => {
    expect(parseVisionState({ unlocked: 2, level: 3 })).toBeNull();
    expect(parseVisionState({ unlocked: 5, level: 1 })).toBeNull();
    expect(parseVisionState({ unlocked: 2 })).toBeNull();
    expect(parseVisionState('2')).toBeNull();
    expect(parseVisionState({ unlocked: 3, level: 2 })).toEqual({ unlocked: 3, level: 2 });
    localStorage.setItem(`${VISION_KEY}.state`, JSON.stringify({ unlocked: 2, level: 4 }));
    expect(visionState.get()).toEqual({ unlocked: 1, level: 1 });
  });

  it('the next level opens at 120 ms or less on the current one, never past level 4', () => {
    const st = { unlocked: 1, level: 1 } as const;
    expect(unlockedLevel([run({ reversals: [8, 11, 8, 9, 8, 9, 8, 9], endFrames: 9 })], st)).toBe(1); // 141.7 ms
    expect(unlockedLevel([run({ reversals: [8, 11, 7, 8, 7, 7, 7, 7], endFrames: 7 })], st)).toBe(2); // 119.4 ms
    expect(unlockedLevel([run({ level: 4 })], st)).toBe(4);
    // The saved state counts too: runs are capped, the state is not
    expect(unlockedLevel([], { unlocked: 3, level: 1 })).toBe(3);
  });
});

describe('Vision stats, per level', () => {
  const at = (h: number, over: Partial<VisionRun>) => run({ date: new Date(2026, 11, 3, h).getTime(), ...over });
  const runs = [
    at(9, { level: 1, reversals: [10, 13, 6, 7, 6, 7, 6, 7] }),
    at(10, { level: 1 }),
    at(20, { level: 2, reversals: [10, 13, 9, 9, 9, 9, 9, 9], endFrames: 9 }),
  ];

  it('best and usual on one level never mix in another', () => {
    expect(onLevel(runs, 1)).toHaveLength(2);
    expect(bestRun(runs, 1)!.threshold).toBe(round1((32 / 6) * F60));
    expect(bestRun(runs, 2)!.threshold).toBe(150);
    expect(bestRun(runs, 3)).toBeNull();
    expect(usual(runs, 2)).toBe(150);
  });

  it('by time of day', () => {
    const parts = byDayPartOn(runs, 1);
    expect(parts.morning.runs).toBe(2);
    expect(parts.evening.runs).toBe(0);
    expect(byDayPartOn(runs, 2).evening).toEqual({ runs: 1, median: 150 });
  });

  it('the tile says nothing before any attempt, then the last level played: best and usual', () => {
    localStorage.clear();
    expect(vision.status()).toBeNull();
    runs.forEach((r) => visionRuns.add(r));
    expect(vision.status()).toBe('Level 2 · best 150 ms · usual 150');
  });
});
