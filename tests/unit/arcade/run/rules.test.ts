import { beforeEach, describe, expect, it } from 'vitest';
import {
  bestByAscension,
  clearFloor,
  currentFloor,
  effectsNow,
  endRun,
  lastPact,
  parseProgress,
  parseRunRecord,
  progressAfter,
  runProgress,
  runRuns,
  runScore,
  startRun,
  starsFor,
  takeCard,
  targetNow,
  type RunRecord,
  type RunState,
} from '../../../../src/arcade/run/rules';
import type { CardId } from '../../../../src/arcade/run/cards';

const cleared = (r: RunState, score: number, life: number, shieldsLeft = r.shields, songId = `song${r.floors.length}`) => clearFloor(r, { songId, score, life, shieldsLeft });

describe('a run, floor by floor', () => {
  it('starts on floor 1 at the game initial life, ×1, no shield', () => {
    const r = startRun(0, 7);
    expect(r).toMatchObject({ life: 50, multiplier: 1, shields: 0, floors: [] });
    expect(currentFloor(r)).toBe(1);
    expect(targetNow(r)).toBe(6);
  });

  it('a cleared floor banks its score and carries its life and shields', () => {
    let r = cleared(startRun(0, 7), 900_000, 38);
    expect(r).toMatchObject({ floors: [900_000], life: 38, played: ['song0'] });
    expect(currentFloor(r)).toBe(2);
    r = cleared(takeCard(r, 'shield'), 800_000, 40, 0);
    expect(r.shields).toBe(0);
  });

  it('Second Wind +25, capped at 100; All In drops life to 30 (never up) and doubles; Shield adds a charge up to 3', () => {
    const r = cleared(startRun(0, 7), 1, 90);
    expect(takeCard(r, 'second-wind').life).toBe(100);
    expect(takeCard(cleared(startRun(0, 7), 1, 40), 'second-wind').life).toBe(65);
    expect(takeCard(r, 'all-in')).toMatchObject({ life: 30, multiplier: 2 });
    // Under 30 it is not a heal
    expect(takeCard(cleared(startRun(0, 7), 1, 10), 'all-in')).toMatchObject({ life: 10, multiplier: 2 });
    expect(takeCard(cleared(startRun(0, 7), 1, 30), 'all-in').life).toBe(30);
    let s = r;
    for (let i = 0; i < 5; i++) s = takeCard(s, 'shield');
    expect(s.shields).toBe(3);
  });

  it('pacts multiply the run, and the multiplier covers every floor', () => {
    let r = cleared(startRun(0, 7), 900_000, 50);
    r = takeCard(r, 'overdrive');
    r = cleared(r, 800_000, 50);
    r = takeCard(r, 'glass');
    r = cleared(r, 700_000, 50);
    r = takeCard(r, 'overdrive');
    expect(r.multiplier).toBeCloseTo(1.25 * 1.4 * 1.25);
    expect(runScore(r)).toBe(Math.round(2_400_000 * 1.25 * 1.4 * 1.25));
  });

  it('the cards in force on the floor being played', () => {
    let r = cleared(startRun(0, 7), 1, 50);
    r = takeCard(r, 'breather');
    expect(currentFloor(r)).toBe(2);
    expect(targetNow(r)).toBe(5);
    expect(effectsNow(r).active).toEqual(['breather']);
    r = takeCard(cleared(r, 1, 50), 'overdrive');
    expect(targetNow(r)).toBe(7);
    expect(effectsNow(r)).toMatchObject({ rate: 1.1, active: ['overdrive'] });
  });

  it('Ascension raises every target', () => {
    expect(targetNow(startRun(3, 7))).toBe(9);
  });
});

describe('the end of a run', () => {
  const play = (cards: CardId[], floors: number): RunState => {
    let r = startRun(1, 7);
    for (let f = 0; f < floors; f++) {
      r = cleared(r, 500_000, 40);
      const c = cards[f];
      if (c && f < 6) r = takeCard(r, c);
    }
    return r;
  };

  it('stars: one per floor cleared, three for the boss', () => {
    expect([0, 1, 3, 6, 7].map(starsFor)).toEqual([0, 1, 3, 6, 9]);
  });

  it('a death keeps its stars, its floor and its cards', () => {
    const rec = endRun(play(['glass', 'shield', 'no-regen'], 3), 1234, false);
    expect(rec).toEqual({ date: 1234, ascension: 1, comfort: 7, score: Math.round(1_500_000 * 1.4 * 1.3), cleared: 3, multiplier: 1.4 * 1.3, cards: ['glass', 'shield', 'no-regen'], stars: 3, abandoned: false });
    expect(lastPact(rec.cards)).toBe('no-regen');
    expect(lastPact(['shield', 'second-wind'])).toBeNull();
  });

  it('the boss beaten is never an abandon', () => {
    const rec = endRun(play(['shield', 'shield', 'shield', 'shield', 'shield', 'shield'], 7), 1, true);
    expect(rec).toMatchObject({ cleared: 7, stars: 9, abandoned: false });
  });

  it('progression: stars add up, cards unlock every 10, the boss unlocks the next Ascension up to 5', () => {
    const won = (ascension: number): RunRecord => ({ ...endRun(play([], 7), 1, false), ascension });
    let p = { stars: 8, ascension: 0 };
    let next = progressAfter(p, won(0));
    expect(next).toEqual({ progress: { stars: 17, ascension: 1 }, cards: ['clean-sweep'], ascension: 1 });
    p = next.progress;
    next = progressAfter(p, endRun(play([], 3), 1, false));
    expect(next).toEqual({ progress: { stars: 20, ascension: 1 }, cards: ['vampire'], ascension: null });
    // Beating a lower Ascension again unlocks nothing new
    expect(progressAfter({ stars: 0, ascension: 3 }, won(1)).ascension).toBeNull();
    expect(progressAfter({ stars: 0, ascension: 5 }, won(5)).progress.ascension).toBe(5);
  });

  it('best per Ascension', () => {
    const r = (ascension: number, score: number) => ({ ...endRun(startRun(ascension, 6), score, false), score });
    const best = bestByAscension([r(0, 10), r(0, 30), r(1, 5), r(0, 20)]);
    expect(best.get(0)!.score).toBe(30);
    expect(best.get(1)!.score).toBe(5);
    expect(best.has(2)).toBe(false);
  });
});

describe('Run storage', () => {
  const good = (): RunRecord => ({ date: 5, ascension: 2, comfort: 8, score: 1_000_000, cleared: 3, multiplier: 1.4, cards: ['glass', 'shield'], stars: 3, abandoned: true });

  beforeEach(() => localStorage.clear());

  it('round trip under its own keys', () => {
    runRuns.add(good());
    expect(runRuns.all()).toEqual([good()]);
    expect(JSON.parse(localStorage.getItem('sm99.arcade.run.v1')!)).toHaveLength(1);
    runProgress.set({ stars: 12, ascension: 2 });
    expect(runProgress.get()).toEqual({ stars: 12, ascension: 2 });
    expect(localStorage.getItem('sm99.arcade.run.progress.v1')).not.toBeNull();
  });

  it('drops a run with anything off', () => {
    expect(parseRunRecord(good())).toEqual(good());
    const bad: unknown[] = [
      null,
      [],
      { ...good(), date: 'x' },
      { ...good(), ascension: 6 },
      { ...good(), ascension: 1.5 },
      { ...good(), score: -1 },
      { ...good(), cleared: 8 },
      { ...good(), multiplier: 0.5 },
      { ...good(), cards: ['glass', 'joker'] },
      { ...good(), cards: ['glass', 'shield', 'shield', 'shield'] },
      { ...good(), stars: 9 },
      { ...good(), abandoned: 'yes' },
      { ...good(), cleared: 7, stars: 9, abandoned: true },
    ];
    for (const b of bad) expect(parseRunRecord(b)).toBeNull();
    localStorage.setItem('sm99.arcade.run.v1', JSON.stringify([good(), { ...good(), date: 'x' }, { ...good(), date: 9 }]));
    expect(runRuns.all().map((r) => r.date)).toEqual([5, 9]);
  });

  it('progress: malformed falls back to nothing earned', () => {
    expect(parseProgress({ stars: 3, ascension: 1 })).toEqual({ stars: 3, ascension: 1 });
    for (const b of [null, { stars: -1, ascension: 0 }, { stars: 1, ascension: 6 }, { stars: 1.5, ascension: 0 }, { stars: 1 }]) expect(parseProgress(b)).toBeNull();
    localStorage.setItem('sm99.arcade.run.progress.v1', '{"stars":"many","ascension":0}');
    expect(runProgress.get()).toEqual({ stars: 0, ascension: 0 });
    localStorage.setItem('sm99.arcade.run.progress.v1', '{broken');
    expect(runProgress.get()).toEqual({ stars: 0, ascension: 0 });
  });
});
