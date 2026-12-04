import { beforeEach, describe, expect, it, vi } from 'vitest';
import { arcadeKey, runStore, stateStore, isLane, isCount } from '../../../src/arcade/storage';
import { keyLabel, resetKeyLabels } from '../../../src/arcade/keys';
import { createScoreState } from '../../../src/core/score';
import { byDayPart, bestOf, usualOf } from '../../../src/arcade/history';

type Run = { date: number; score: number };
const parse = (raw: unknown): Run | null => {
  const r = raw as Partial<Run>;
  return typeof r?.date === 'number' && typeof r.score === 'number' ? { date: r.date, score: r.score } : null;
};

describe('arcade storage', () => {
  beforeEach(() => localStorage.clear());

  it('keys are per game and versioned', () => {
    expect(arcadeKey('tempo')).toBe('sm99.arcade.tempo.v1');
    expect(arcadeKey('run', 2)).toBe('sm99.arcade.run.v2');
  });

  it('runs: oldest first, malformed ones dropped, capped', () => {
    const store = runStore<Run>('k', parse, 3);
    store.add({ date: 3, score: 1 });
    store.add({ date: 1, score: 2 });
    localStorage.setItem('k', JSON.stringify([...JSON.parse(localStorage.getItem('k')!), { date: 'x' }, { date: 2, score: 5 }]));
    expect(store.all().map((r) => r.date)).toEqual([1, 2, 3]);
    store.add({ date: 4, score: 0 });
    expect(store.all().map((r) => r.date)).toEqual([2, 3, 4]);
    localStorage.setItem('k', '{oops');
    expect(store.all()).toEqual([]);
  });

  it('state: the initial value when missing or malformed', () => {
    const store = stateStore<{ tier: number }>('s', (raw) => (isCount((raw as { tier?: unknown })?.tier) ? (raw as { tier: number }) : null), () => ({ tier: 1 }));
    expect(store.get()).toEqual({ tier: 1 });
    store.set({ tier: 4 });
    expect(store.get()).toEqual({ tier: 4 });
    localStorage.setItem('s', '{"tier":-2}');
    expect(store.get()).toEqual({ tier: 1 });
    expect(isLane(3)).toBe(true);
    expect(isLane(4)).toBe(false);
  });
});

describe('history helpers', () => {
  const at = (h: number) => new Date(2026, 11, 3, h).getTime();
  const runs = [
    { date: at(8), v: 300 },
    { date: at(9), v: 280 },
    { date: at(22), v: Infinity },
  ];

  it('best, usual and day parts skip attempts without a value', () => {
    expect(bestOf(runs, (r) => r.v, true)!.v).toBe(280);
    expect(bestOf(runs, (r) => r.v, false)!.v).toBe(300);
    expect(usualOf(runs.slice(0, 2), (r) => r.v)).toBe(290);
    expect(byDayPart(runs, (r) => r.v)).toEqual({
      night: { runs: 0, median: null },
      morning: { runs: 2, median: 290 },
      afternoon: { runs: 0, median: null },
      evening: { runs: 1, median: null },
    });
  });
});

describe('key labels', () => {
  it('US names until a layout is known, then what the key prints', () => {
    resetKeyLabels();
    expect(keyLabel('KeyQ')).toBe('Q');
    expect(keyLabel('Digit5')).toBe('5');
    resetKeyLabels({ get: (code) => (code === 'KeyQ' ? 'a' : undefined) });
    expect(keyLabel('KeyQ')).toBe('A');
    expect(keyLabel('KeyW')).toBe('W');
    resetKeyLabels();
  });
});

describe('arcade life', () => {
  it('a run can start with the life it carried over, clamped to the bar', () => {
    expect(createScoreState(10, 0).life).toBe(50);
    expect(createScoreState(10, 0, 23).life).toBe(23);
    expect(createScoreState(10, 0, 140).life).toBe(100);
  });
});

describe('a storage that refuses writes', () => {
  it('saving reports false instead of throwing (a game saves from its frame loop)', () => {
    const store = runStore<Run>('full', parse);
    const state = stateStore<{ n: number }>('full-state', () => null, () => ({ n: 0 }));
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(store.add({ date: 1, score: 1 })).toBe(false);
    expect(state.set({ n: 1 })).toBe(false);
    spy.mockRestore();
    warn.mockRestore();
    expect(store.add({ date: 1, score: 1 })).toBe(true);
  });
});
