import { describe, it, expect } from 'vitest';
import { expectedWithin, sdForShare, breakdown, coach, distanceFrom, groupStats, landed, offsetStats } from '../../../src/ui/precision';
import { gradeForOffset } from '../../../src/core/judge';
import type { HitSample } from '../../../src/types';

const hit = (offset: number, extra: Partial<HitSample> = {}): HitSample => ({ offset, quant: 4, jump: false, lane: 0, ...extra });

describe('precision model', () => {
  it('matches the normal distribution', () => {
    // ±1σ ≈ 68.3%, ±1.645σ ≈ 90%
    expect(expectedWithin(0, 22.5)).toBeCloseTo(0.6827, 3);
    expect(expectedWithin(0, 22.5 / 1.6449)).toBeCloseTo(0.9, 3);
    expect(sdForShare(0.9)).toBeCloseTo(13.68, 1);
  });

  it('an offset costs Marvelous at the same spread', () => {
    expect(expectedWithin(15, 12)).toBeLessThan(expectedWithin(0, 12));
  });

  it('the distance to the arrow counts what is early or late as well as what is spread out', () => {
    expect(offsetStats([-3, -3, -3])).toEqual({ mean: -3, sd: 0, distance: 3 });
    expect(offsetStats([-5, 5, -5, 5])).toEqual({ mean: 0, sd: 5, distance: 5 });
    expect(offsetStats([-1, 7]).distance).toBe(5);
    expect(offsetStats([])).toEqual({ mean: 0, sd: 0, distance: 0 });
    expect(landed([NaN, 4, -2, NaN])).toEqual([4, -2]);
  });

  it('is told within 2 ms from the judgments alone, near or far, centered or early', () => {
    let seed = 11;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (const [mean, sd] of [[0, 9], [0, 14], [-10, 17], [0, 20], [-12, 22], [5, 30]] as const) {
      const hits = Array.from({ length: 2000 }, () => mean + sd * Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random()));
      const judged = { marvelous: 0, perfect: 0, great: 0, good: 0, boo: 0, miss: 0 };
      for (const ms of hits) judged[gradeForOffset(ms) ?? 'miss']++;
      expect(Math.abs(distanceFrom(judged) - offsetStats(hits).distance), `${mean} ± ${sd}`).toBeLessThan(2);
    }
  });

  it('has an answer where every hit got the same judgment', () => {
    const none = { marvelous: 0, perfect: 0, great: 0, good: 0, boo: 0 };
    const all = (judgment: keyof typeof none) => distanceFrom({ ...none, [judgment]: 200 });
    expect(all('marvelous')).toBeGreaterThan(4);
    expect(all('marvelous')).toBeLessThan(9);
    expect(['perfect', 'great', 'good', 'boo'].map((j) => Math.round(all(j as 'perfect')))).toEqual([32, 59, 106, 150]);
  });

  it('groups hits by context and drops tiny groups', () => {
    const hits = [...Array(10)].map((_, i) => hit(i % 2 ? 5 : -5)).concat([...Array(3)].map(() => hit(30, { jump: true })));
    const g = breakdown(hits);
    expect(g.map((x) => x.label)).toEqual(['Singles', '4ths']);
    expect(groupStats('x', hits.slice(0, 10))).toMatchObject({ n: 10, mean: 0, sd: 5, marvelous: 1 });
  });

  it('points at the context that drifts', () => {
    const hits = [...Array(60)].map((_, i) => hit(((i % 5) - 2) * 6)).concat([...Array(20)].map((_, i) => hit(18 + (i % 3), { jump: true })));
    const lines = coach(hits);
    expect(lines[0]).toMatch(/σ/);
    expect(lines.some((l) => l.startsWith('Jumps land') && l.includes('later'))).toBe(true);
  });
});
