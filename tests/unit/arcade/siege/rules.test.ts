import { beforeEach, describe, expect, it } from 'vitest';
import {
  INNER_QUARTER,
  KEEP_ATTEMPTS,
  PIERCE_MS,
  TRAVEL_MS,
  UPGRADE_IDS,
  arenaFor,
  bandFor,
  bandLabel,
  coreDelta,
  drawOffers,
  drawUpgrades,
  eligibleUpgrades,
  enemyAt,
  levelForXp,
  levelThreshold,
  noStacks,
  parseSiegeAttempt,
  pathFraction,
  pruneAttempts,
  rankFor,
  siegeAttempts,
  siegeProgress,
  starsFor,
  tapPoints,
  unlockedUpgrades,
  upgradeLine,
  weakestSide,
  xpProgress,
  type SiegeAttempt,
} from '../../../../src/arcade/siege/rules';
import type { SongEntry } from '../../../../src/core/manifest';
import type { Difficulty } from '../../../../src/types';

/** Deterministic random: a fixed sequence, cycled */
const seq =
  (...values: number[]) =>
  () => {
    const v = values.shift()!;
    values.push(v);
    return v;
  };

// A 16 × 9 plane: ring 1.17, gate 1.72; left/right edges at 8, top/bottom at 4.5
const arena = arenaFor({ width: 16, height: 9 });

describe('enemy paths', () => {
  it('every enemy takes TRAVEL_MS from its edge to its gate, whatever the side', () => {
    expect(TRAVEL_MS).toBe(1600);
    const note = 10_000;
    // At the edge 1.6 s before, at the gate on its note time, for each side
    expect(enemyAt(0, note, note - TRAVEL_MS, arena)).toMatchObject({ x: -8, y: 0, d: 1 });
    expect(enemyAt(3, note, note - TRAVEL_MS, arena)).toMatchObject({ x: 8, y: 0, d: 1 });
    expect(enemyAt(2, note, note - TRAVEL_MS, arena)).toMatchObject({ x: 0, y: 4.5, d: 1 });
    expect(enemyAt(1, note, note - TRAVEL_MS, arena)).toMatchObject({ x: 0, y: -4.5, d: 1 });
    for (const lane of [0, 1, 2, 3]) {
      const p = enemyAt(lane, note, note, arena);
      expect(p.d).toBe(0);
      expect(Math.hypot(p.x, p.y)).toBeCloseTo(arena.gate);
    }
  });

  it('a key is always on the side its arrow points to: ← left, ↓ bottom, ↑ top, → right', () => {
    const at = (lane: number) => enemyAt(lane, 1000, 500, arena);
    expect(at(0).x).toBeLessThan(0);
    expect(at(1).y).toBeLessThan(0);
    expect(at(2).y).toBeGreaterThan(0);
    expect(at(3).x).toBeGreaterThan(0);
    expect([at(0).y, at(3).y, at(1).x, at(2).x]).toEqual([0, 0, 0, 0]);
  });

  it('straight and steady without Slow Field: halfway in time is halfway in distance', () => {
    const p = enemyAt(3, 2000, 2000 - TRAVEL_MS / 2, arena);
    expect(p.d).toBeCloseTo(0.5);
    expect(p.x).toBeCloseTo(arena.gate + (8 - arena.gate) / 2);
  });

  it('past the gate it crashes on into the core, never beyond its center', () => {
    const late = enemyAt(0, 1000, 1150, arena);
    expect(late.d).toBeLessThan(0);
    expect(Math.abs(late.x)).toBeLessThan(arena.gate);
    expect(enemyAt(0, 1000, 5000, arena).x).toBe(-0);
  });

  it('Slow Field: the last 30% of the path takes 45% (I) or 60% (II) of the time; arrival unchanged', () => {
    expect(pathFraction(0.3 * TRAVEL_MS, 0)).toBeCloseTo(0.3);
    expect(pathFraction(0.45 * TRAVEL_MS, 1)).toBeCloseTo(0.3);
    expect(pathFraction(0.6 * TRAVEL_MS, 2)).toBeCloseTo(0.3);
    for (const slow of [0, 1, 2]) {
      expect(pathFraction(0, slow)).toBe(0);
      expect(pathFraction(TRAVEL_MS, slow)).toBeCloseTo(1);
    }
    // Near the ring an enemy moves slower with each stack: more reading time
    const near = (slow: number) => pathFraction(200, slow);
    expect(near(1)).toBeLessThan(near(0));
    expect(near(2)).toBeLessThan(near(1));
  });

  it('the inner quarter (Shockwave) is 400 ms deep, deeper with Slow Field', () => {
    expect(pathFraction(400, 0)).toBeCloseTo(INNER_QUARTER);
    expect(pathFraction(600, 1)).toBeCloseTo(INNER_QUARTER);
    expect(pathFraction(800, 2)).toBeCloseTo(INNER_QUARTER);
  });
});

describe('XP and levels', () => {
  it('thresholds 30, 70, 120, 180, 250…, each step 10 more', () => {
    expect([1, 2, 3, 4, 5, 6].map(levelThreshold)).toEqual([30, 70, 120, 180, 250, 330]);
  });

  it('level from XP, and progress in the current level', () => {
    expect(levelForXp(0)).toBe(1);
    expect(levelForXp(29)).toBe(1);
    expect(levelForXp(30)).toBe(2);
    expect(levelForXp(69)).toBe(2);
    expect(levelForXp(70)).toBe(3);
    expect(levelForXp(250)).toBe(6);
    expect(xpProgress(50)).toEqual({ level: 2, from: 30, to: 70, share: 0.5 });
  });
});

describe('upgrades', () => {
  it('the starting pool is five; Turret comes at rank 2, Leech at rank 3', () => {
    expect(unlockedUpgrades(1)).toEqual(['pierce', 'shockwave', 'plating', 'slow', 'overcharge']);
    expect(unlockedUpgrades(2)).toContain('turret');
    expect(unlockedUpgrades(2)).not.toContain('leech');
    expect(unlockedUpgrades(3)).toEqual([...UPGRADE_IDS]);
  });

  it('a maxed upgrade is no longer offered; Turret needs a side to cover', () => {
    const stacks = { ...noStacks(), pierce: 3, overcharge: 1, shockwave: 1 };
    expect(eligibleUpgrades(stacks, 3, false)).toEqual(['shockwave', 'plating', 'slow', 'leech']);
    expect(eligibleUpgrades(stacks, 3, true)).toContain('turret');
    // Turret stacks without limit
    expect(eligibleUpgrades({ ...noStacks(), turret: 9 }, 2, true)).toContain('turret');
  });

  it('three different upgrades, drawn at random', () => {
    const pool = eligibleUpgrades(noStacks(), 1, false);
    const a = drawUpgrades(pool, seq(0.1, 0.5, 0.9, 0.3));
    expect(a).toHaveLength(3);
    expect(new Set(a).size).toBe(3);
    expect(a.every((id) => pool.includes(id))).toBe(true);
    expect(drawUpgrades(pool, seq(0.1, 0.5, 0.9, 0.3))).toEqual(a);
    expect(drawUpgrades(pool, seq(0.9, 0.9, 0.9, 0.9))).not.toEqual(a);
    expect(drawUpgrades(['plating'], Math.random)).toEqual(['plating']);
  });

  it('each card says what the next stack does', () => {
    expect(PIERCE_MS).toEqual([120, 150, 180]);
    expect(upgradeLine('pierce', noStacks())).toContain('120 ms');
    expect(upgradeLine('pierce', { ...noStacks(), pierce: 1 })).toContain('150 ms');
    expect(upgradeLine('pierce', { ...noStacks(), pierce: 2 })).toContain('180 ms');
    expect(upgradeLine('shockwave', { ...noStacks(), shockwave: 1 })).toContain('every 30 combo');
    expect(upgradeLine('turret', noStacks(), { lane: 3, misses: 4 })).toContain('→, 4 misses');
    expect(upgradeLine('leech', { ...noStacks(), leech: 1 })).toContain('2 per beat');
  });

  it('the weakest side has the most misses; a tie goes to the one that missed last', () => {
    expect(weakestSide([0, 0, 0, 0], [-Infinity, -Infinity, -Infinity, -Infinity])).toBeNull();
    expect(weakestSide([1, 3, 0, 2], [10, 5, 0, 20])).toBe(1);
    expect(weakestSide([2, 0, 0, 2], [10, 0, 0, 20])).toBe(3);
    expect(weakestSide([2, 0, 0, 2], [30, 0, 0, 20])).toBe(0);
  });

  it('a side with no enemy left to come is never the weakest: Turret would have nothing to shoot', () => {
    const at = [10, 0, 0, 20];
    expect(weakestSide([3, 0, 0, 1], at, [false, true, true, true])).toBe(3);
    expect(weakestSide([3, 0, 0, 1], at, [false, true, true, false])).toBeNull();
    // A side that never missed is not weak, enemies or not
    expect(weakestSide([3, 0, 0, 0], at, [false, true, true, true])).toBeNull();
  });
});

describe('score and core', () => {
  it('points per judgment, Marvelous doubled by Overcharge', () => {
    expect(tapPoints('marvelous', false)).toBe(1000);
    expect(tapPoints('perfect', false)).toBe(980);
    expect(tapPoints('great', false)).toBe(650);
    expect(tapPoints('good', false)).toBe(250);
    expect(tapPoints('miss', false)).toBe(0);
    expect(tapPoints('marvelous', true)).toBe(2000);
    expect(tapPoints('perfect', true)).toBe(980);
  });

  it("the core follows the game's life table, but Good and Boo chip it (-2, -5); Overcharge doubles both", () => {
    expect(coreDelta({ kind: 'tap', grade: 'marvelous' }, false)).toBe(1);
    expect(coreDelta({ kind: 'tap', grade: 'great' }, false)).toBe(0.5);
    expect(coreDelta({ kind: 'tap', grade: 'good' }, false)).toBe(-2);
    expect(coreDelta({ kind: 'tap', grade: 'boo' }, false)).toBe(-5);
    expect(coreDelta({ kind: 'tap', grade: 'good' }, true)).toBe(-4);
    expect(coreDelta({ kind: 'tap', grade: 'boo' }, true)).toBe(-10);
    // Overcharge leaves the rest alone
    expect(coreDelta({ kind: 'tap', grade: 'miss' }, true)).toBe(-10);
    expect(coreDelta({ kind: 'tap', grade: 'marvelous' }, true)).toBe(1);
    expect(coreDelta({ kind: 'hold', grade: 'ng' }, false)).toBe(-8);
    expect(coreDelta({ kind: 'mine' }, false)).toBe(-10);
  });
});

describe('rank, bands and stars', () => {
  it('a rank every 6 stars, 5 at most', () => {
    expect([0, 5, 6, 11, 12, 24, 30, 99].map(rankFor)).toEqual([1, 1, 2, 2, 3, 5, 5, 5]);
  });

  it('chart levels 3-5 at rank 1, 5-7, 7-9, 9-11, 11+ at rank 5', () => {
    expect([1, 2, 3, 4, 5].map(bandFor)).toEqual([
      { min: 3, max: 5 },
      { min: 5, max: 7 },
      { min: 7, max: 9 },
      { min: 9, max: 11 },
      { min: 11, max: Infinity },
    ]);
    expect(bandLabel(5)).toBe('11+');
    expect(bandLabel(2)).toBe('5-7');
  });

  it('1 star cleared, 2 at 90%+, 3 for a full combo, none for a defeat', () => {
    expect(starsFor({ cleared: false, accuracy: 99, fullCombo: false })).toBe(0);
    expect(starsFor({ cleared: true, accuracy: 89.99, fullCombo: false })).toBe(1);
    expect(starsFor({ cleared: true, accuracy: 90, fullCombo: false })).toBe(2);
    expect(starsFor({ cleared: true, accuracy: 70, fullCombo: true })).toBe(3);
  });
});

const entry = (id: string, charts: [Difficulty, number, number][]): SongEntry => ({
  id,
  pack: 'P',
  path: id,
  file: `${id}.sm`,
  title: id,
  artist: 'A',
  musicFile: 'm.ogg',
  previewStart: 0,
  previewLength: 10,
  bpmMin: 120,
  bpmMax: 120,
  timing: { beat0Ms: 0, bpms: [{ beat: 0, bpm: 120 }], stops: [], delays: [] },
  charts: charts.map(([difficulty, level, steps]) => ({ difficulty, level, steps })),
});

describe('song offers', () => {
  const library = [
    entry('a', [
      ['Easy', 3, 50],
      ['Hard', 9, 300],
    ]),
    entry('b', [['Easy', 4, 60]]),
    entry('c', [
      ['Easy', 5, 70],
      ['Medium', 6, 90],
    ]),
    entry('d', [['Medium', 7, 120]]),
    entry('e', [['Easy', 4, 0]]),
    entry('f', [['Challenge', 12, 500]]),
  ];

  it('3 different songs, each with a chart in the band', () => {
    for (let i = 0; i < 20; i++) {
      const offers = drawOffers(library, 1, Math.random);
      expect(offers).toHaveLength(3);
      expect(new Set(offers.map((o) => o.entry.id)).size).toBe(3);
      for (const o of offers) {
        expect(o.inBand).toBe(true);
        expect(o.chart.level).toBeGreaterThanOrEqual(3);
        expect(o.chart.level).toBeLessThanOrEqual(5);
      }
      // A chart without notes is never offered
      expect(offers.some((o) => o.entry.id === 'e')).toBe(false);
    }
  });

  it('the same random gives the same offers', () => {
    const ids = (r: () => number) => drawOffers(library, 1, r).map((o) => `${o.entry.id}:${o.chart.difficulty}`);
    expect(ids(seq(0.2, 0.7, 0.4, 0.9))).toEqual(ids(seq(0.2, 0.7, 0.4, 0.9)));
  });

  it('a band short of songs is filled with the nearest levels, flagged', () => {
    const offers = drawOffers(library, 5, seq(0.3, 0.6, 0.1));
    expect(offers[0]).toMatchObject({ inBand: true, chart: { level: 12 } });
    // Then the nearest: a's Hard 9, then d's Medium 7
    expect(offers.slice(1).map((o) => [o.entry.id, o.chart.level, o.inBand])).toEqual([
      ['a', 9, false],
      ['d', 7, false],
    ]);
  });

  it('an empty library offers nothing', () => {
    expect(drawOffers([], 1, Math.random)).toEqual([]);
  });
});

const attempt = (over: Partial<SiegeAttempt> = {}): SiegeAttempt => ({
  date: 1000,
  songId: 'pack/song',
  difficulty: 'Easy',
  title: 'Song',
  chartLevel: 4,
  score: 120_000,
  accuracy: 92.5,
  cleared: true,
  fullCombo: false,
  level: 4,
  upgrades: ['pierce', 'plating', 'pierce'],
  ...over,
});

describe('saved attempts', () => {
  beforeEach(() => localStorage.clear());

  it('a well-formed attempt reads back as it was', () => {
    expect(parseSiegeAttempt(JSON.parse(JSON.stringify(attempt())))).toEqual(attempt());
  });

  it('anything malformed is dropped, never repaired', () => {
    const bad: unknown[] = [
      null,
      [],
      'x',
      { ...attempt(), date: 'today' },
      { ...attempt(), songId: '' },
      { ...attempt(), difficulty: 'Expert' },
      { ...attempt(), score: -1 },
      { ...attempt(), score: 1.5 },
      { ...attempt(), accuracy: 101 },
      { ...attempt(), cleared: 'yes' },
      { ...attempt(), cleared: false, fullCombo: true },
      { ...attempt(), level: 0 },
      { ...attempt(), upgrades: ['pierce', 'laser'] },
      // More upgrades than level-ups
      { ...attempt(), level: 2, upgrades: ['pierce', 'plating'] },
      { ...attempt(), title: undefined },
    ];
    for (const b of bad) expect(parseSiegeAttempt(b)).toBeNull();
  });

  it('pruning keeps the last attempts and every older one holding a record: stars, rank and bests never move', () => {
    const fc = attempt({ date: 1, songId: 'a', fullCombo: true, score: 500 });
    const best = attempt({ date: 2, songId: 'b', accuracy: 50, score: 900 });
    const stars = attempt({ date: 3, songId: 'b', accuracy: 95, score: 400 });
    const fillers = Array.from({ length: 6 }, (_, i) => attempt({ date: 10 + i, songId: i % 2 ? 'a' : 'b', accuracy: 50, score: 100 }));
    const defeat = attempt({ date: 4, songId: 'c', cleared: false, score: 99_999 });
    const all = [fc, best, stars, defeat, ...fillers];
    const kept = pruneAttempts(all, 3);
    expect(kept).toEqual([fc, best, stars, ...fillers.slice(-3)]);
    const before = siegeProgress(all);
    const after = siegeProgress(kept);
    expect([after.stars, after.rank]).toEqual([before.stars, before.rank]);
    expect([...after.charts.entries()].filter(([, c]) => c.stars > 0 || c.best !== null)).toEqual(
      [...before.charts.entries()].filter(([, c]) => c.stars > 0 || c.best !== null)
    );
    // Under the cap nothing goes
    expect(pruneAttempts(all, 100)).toEqual(all);
  });

  it(`the store prunes on write past ${KEEP_ATTEMPTS} attempts, a record set long ago included`, () => {
    const record = attempt({ date: 0, songId: 'old', fullCombo: true, score: 777 });
    const rest = Array.from({ length: KEEP_ATTEMPTS }, (_, i) => attempt({ date: 1 + i, cleared: false, score: 1 }));
    localStorage.setItem('sm99.arcade.siege.v1', JSON.stringify([record, attempt({ date: 0.5, cleared: false }), ...rest]));
    siegeAttempts.add(attempt({ date: KEEP_ATTEMPTS + 1, cleared: false }));
    const saved = siegeAttempts.all();
    expect(saved).toHaveLength(KEEP_ATTEMPTS + 1);
    expect(saved[0]).toEqual(record);
    expect(siegeProgress(saved).charts.get('old::Easy')).toEqual({ stars: 3, best: 777 });
  });

  it('the store keeps every attempt under sm99.arcade.siege.v1 and drops malformed ones', () => {
    localStorage.setItem('sm99.arcade.siege.v1', JSON.stringify([attempt({ date: 3 }), { date: 2 }, attempt({ date: 1 })]));
    expect(siegeAttempts.all().map((a) => a.date)).toEqual([1, 3]);
    siegeAttempts.add(attempt({ date: 2 }));
    expect(siegeAttempts.all().map((a) => a.date)).toEqual([1, 2, 3]);
  });

  it('progress: best stars and best cleared score per chart; replaying only adds what it improves', () => {
    const p = siegeProgress([
      attempt({ accuracy: 80, score: 100 }),
      attempt({ accuracy: 95, score: 90 }),
      attempt({ accuracy: 99, score: 500, cleared: false }),
      attempt({ difficulty: 'Medium', fullCombo: true, score: 300 }),
    ]);
    expect(p.charts.get('pack/song::Easy')).toEqual({ stars: 2, best: 100 });
    expect(p.charts.get('pack/song::Medium')).toEqual({ stars: 3, best: 300 });
    expect(p.stars).toBe(5);
    expect(p.rank).toBe(1);
    expect(p.toNext).toBe(1);
  });

  it('a defeat earns no star and no best', () => {
    const p = siegeProgress([attempt({ cleared: false, score: 9999 })]);
    expect(p.charts.get('pack/song::Easy')).toEqual({ stars: 0, best: null });
    expect(p.stars).toBe(0);
  });

  it('every 6 stars raise the rank; nothing left to reach at rank 5', () => {
    const fc = (i: number) => attempt({ songId: `s${i}`, fullCombo: true });
    expect(siegeProgress([fc(1), fc(2)]).rank).toBe(2);
    const top = siegeProgress(Array.from({ length: 10 }, (_, i) => fc(i)));
    expect(top.rank).toBe(5);
    expect(top.toNext).toBeNull();
  });
});
