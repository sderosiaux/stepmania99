import { describe, expect, it } from 'vitest';
import { chartChoices, comfortLevel, firstOfEachDifficulty, floorTarget, pickRoutes, type Clear } from '../../../../src/arcade/run/library';
import { entry, seeded } from './fixtures';
import type { LetterGrade } from '../../../../src/types';

const clear = (songId: string, grade: LetterGrade, date: number, difficulty = 'Hard'): Clear => ({ songId, difficulty, grade, date });

describe('comfort level R', () => {
  const levels: Record<string, number> = {};
  const levelOf = (songId: string) => levels[songId];

  it('median level of the last 20 charts cleared with A or better, rounded', () => {
    for (let i = 0; i < 30; i++) levels[`s${i}`] = i < 10 ? 3 : 8 + (i % 3);
    // The 10 oldest are level 3 and fall out of the last 20
    const clears = Array.from({ length: 30 }, (_, i) => clear(`s${i}`, 'AA', i));
    expect(comfortLevel(clears, levelOf)).toEqual({ level: 9, charts: 20 });
  });

  it('B and worse do not count, nor charts gone from the library', () => {
    Object.assign(levels, { a: 7, b: 7, c: 8, d: 8, e: 9, f: 12, g: 12 });
    const clears = [clear('a', 'A', 1), clear('b', 'AAAA', 2), clear('c', 'AAA', 3), clear('d', 'AA', 4), clear('e', 'A', 5), clear('f', 'B', 6), clear('g', 'C', 7), clear('gone', 'AA', 8)];
    expect(comfortLevel(clears, levelOf)).toEqual({ level: 8, charts: 5 });
  });

  it('fewer than 5 such charts: R = 6', () => {
    Object.assign(levels, { x: 12, y: 12 });
    expect(comfortLevel([clear('x', 'AA', 1), clear('y', 'AAA', 2)], levelOf)).toEqual({ level: 6, charts: 2 });
    expect(comfortLevel([], levelOf)).toEqual({ level: 6, charts: 0 });
  });

  it('uses the level it is given: the personal one when known', () => {
    const personal: Record<string, number> = { p1: 9.4, p2: 9.4, p3: 9.6, p4: 9.6, p5: 9.4 };
    const clears = Object.keys(personal).map((id, i) => clear(id, 'A', i));
    expect(comfortLevel(clears, (id) => personal[id]).level).toBe(9);
  });
});

describe('floor targets', () => {
  it('R−1, R−1, R, R, R+1, R+1, boss R+1; Ascension adds to all', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map((f) => floorTarget(7, 0, f))).toEqual([6, 6, 7, 7, 8, 8, 8]);
    expect([1, 2, 3, 4, 5, 6, 7].map((f) => floorTarget(7, 2, f))).toEqual([8, 8, 9, 9, 10, 10, 10]);
  });

  it('Breather lowers one floor; never under level 1', () => {
    expect(floorTarget(7, 0, 5, -1)).toBe(7);
    expect(floorTarget(1, 0, 1, -1)).toBe(1);
  });
});

describe('route choice', () => {
  const library = [
    entry('a', [['Easy', 3], ['Medium', 6], ['Hard', 9]]),
    entry('b', [['Easy', 4], ['Medium', 7], ['Hard', 10]]),
    entry('c', [['Medium', 7], ['Hard', 11]]),
    entry('d', [['Medium', 8], ['Challenge', 12]]),
  ];
  const plain = chartChoices(library, () => undefined);

  it('every chart with notes, at the personal level when known', () => {
    const withMine = chartChoices(library, (id, d) => (id === 'a' && d === 'Hard' ? 7.6 : undefined));
    expect(withMine).toHaveLength(10);
    expect(withMine.find((c) => c.entry.id === 'a' && c.chart.difficulty === 'Hard')).toMatchObject({ level: 7.6, mine: 7.6 });
    expect(plain.find((c) => c.entry.id === 'a' && c.chart.difficulty === 'Hard')).not.toHaveProperty('mine');
    const empty = { ...entry('e', [['Hard', 9]]), charts: [{ difficulty: 'Hard' as const, level: 9, steps: 0 }] };
    expect(chartChoices([empty], () => undefined)).toEqual([]);
  });

  it('two charts under one difficulty (an Edit read as a Medium): only the first, the one a loaded song finds', () => {
    const dup = entry('dup', [['Medium', 5], ['Medium', 12], ['Hard', 9]]);
    expect(chartChoices([dup], () => undefined).map((c) => `${c.chart.difficulty} ${c.chart.level}`)).toEqual(['Medium 5', 'Hard 9']);
    expect(firstOfEachDifficulty(dup.charts).map((c) => c.level)).toEqual([5, 9]);
    // The first without notes hides the second all the same: it is the one that would be played
    const silent = { ...dup, charts: [{ difficulty: 'Medium' as const, level: 5, steps: 0 }, { difficulty: 'Medium' as const, level: 12, steps: 50 }] };
    expect(chartChoices([silent], () => undefined)).toEqual([]);
  });

  it('two charts at the target, from two different songs', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const { routes, off } = pickRoutes(plain, 7, new Set(), seeded(seed));
      expect(off).toBeNull();
      expect(routes.map((r) => r.chart.level)).toEqual([7, 7]);
      expect(new Set(routes.map((r) => r.entry.id))).toEqual(new Set(['b', 'c']));
    }
  });

  it('a personal level counts: a 9 that is a 7.6 for you is offered at 8', () => {
    const mine = chartChoices(library, (id, d) => (id === 'a' && d === 'Hard' ? 7.6 : undefined));
    const picks = new Set<string>();
    for (let seed = 1; seed <= 50; seed++) pickRoutes(mine, 8, new Set(), seeded(seed)).routes.forEach((r) => picks.add(`${r.entry.id}:${r.chart.difficulty}`));
    expect(picks).toEqual(new Set(['a:Hard', 'd:Medium']));
  });

  it('nothing at the target: the nearest, and it says so', () => {
    const { routes, off } = pickRoutes(plain, 5, new Set(), seeded(3));
    expect(off).toBe('none');
    expect(routes.every((r) => Math.abs(r.chart.level - 5) === 1)).toBe(true);
    const far = pickRoutes(plain, 20, new Set(), seeded(3));
    expect(far.off).toBe('none');
    expect(far.routes.map((r) => r.chart.level).sort()).toEqual([11, 12]);
  });

  it('the target only in songs already played: the nearest fresh ones, and it says why', () => {
    // Level 7 is b's and c's; a and d are fresh
    for (let seed = 1; seed <= 30; seed++) {
      const { routes, off } = pickRoutes(plain, 7, new Set(['b', 'c']), seeded(seed));
      expect(off).toBe('played');
      expect(new Set(routes.map((r) => r.entry.id))).toEqual(new Set(['a', 'd']));
    }
  });

  it('songs already played in the run are left out while others remain', () => {
    const { routes } = pickRoutes(plain, 7, new Set(['b']), seeded(1));
    expect(routes.map((r) => r.entry.id)).not.toContain('b');
    expect(routes[0]!.entry.id).toBe('c');
    // Only one fresh song left: it comes first, a played one beside it rather than a single route
    for (let seed = 1; seed <= 30; seed++) {
      const tight = pickRoutes(plain, 7, new Set(['a', 'b', 'c']), seeded(seed));
      expect(tight.routes.map((r) => r.entry.id)[0]).toBe('d');
      expect(tight.routes).toHaveLength(2);
      // The played one is at the target: an exact route, no notice
      expect(tight.routes[1]!.chart.level).toBe(7);
      expect(tight.off).toBeNull();
    }
    // No fresh song left: every song is back
    expect(pickRoutes(plain, 7, new Set(['a', 'b', 'c', 'd']), seeded(1)).routes.map((r) => r.chart.level)).toEqual([7, 7]);
  });

  it('a one-song library gives one route, an empty one none', () => {
    expect(pickRoutes(chartChoices([library[0]!], () => undefined), 6, new Set(), seeded(1)).routes).toHaveLength(1);
    expect(pickRoutes([], 6, new Set(), seeded(1))).toEqual({ routes: [], off: 'none' });
  });
});
