import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HitRun, Hits } from '../../../src/ui/hit-log';

// What is kept of a run and what is read back. The database is a stand-in: one store, in order of its keys.

const about: Omit<HitRun, 'date' | keyof Hits> = { songId: 'P/S', difficulty: 'Hard', level: 11, steps: 30, mode: 'song', rate: 1, offsetMs: -4, songOffsetMs: 9, judgeMs: -11, output: null, screenMs: 21, leadMs: 25, hiddenMs: 0 };
const hits = (n: number): Hits => ({ times: Array.from({ length: n }, (_, i) => i * 250), lanes: Array.from({ length: n }, (_, i) => i % 4), offsets: Array.from({ length: n }, (_, i) => (i === 3 ? NaN : i / 2)) });

function fakeDatabase() {
  const kept: HitRun[] = [];
  const ask = (answer: (req: Record<string, unknown>) => void) => {
    const req: Record<string, unknown> = {};
    queueMicrotask(() => answer(req));
    return req;
  };
  const tell = (req: Record<string, unknown>, result: unknown) => ((req.result = result), (req.onsuccess as () => void)());
  const store = (mode: string) => ({
    put: (run: HitRun) => {
      if (mode !== 'readwrite') throw new DOMException('read only', 'ReadOnlyError');
      kept.push(run);
    },
    openCursor: (_range: null, direction = 'next') => ask((req) => {
      const order = [...kept].sort((a, b) => (direction === 'prev' ? b.date - a.date : a.date - b.date));
      const at = (i: number): void => tell(req, i < order.length ? { value: order[i], continue: () => queueMicrotask(() => at(i + 1)) } : null);
      at(0);
    }),
  });
  const made = new Set<string>();
  const db = {
    createObjectStore: (name: string) => void made.add(name),
    transaction: (name: string, mode = 'readonly') => {
      if (!made.has(name)) throw new DOMException(name, 'NotFoundError');
      return { objectStore: () => store(mode) };
    },
  };
  return {
    open: () => ask((req) => {
      req.result = db;
      (req.onupgradeneeded as () => void)();
      tell(req, db);
    }),
  };
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('hit log', () => {
  it('a run is read back as it was played, a missed arrow told from an early one', async () => {
    vi.stubGlobal('indexedDB', fakeDatabase());
    const { keepRun, lastRuns } = await import('../../../src/ui/hit-log');
    await keepRun(hits(24), about);
    const [run] = await lastRuns(5, () => true);
    expect(run).toMatchObject(about);
    expect([...run!.offsets].slice(0, 5)).toEqual([0, 0.5, 1, NaN, 2]);
    expect([run!.times[4], run!.lanes[5]]).toEqual([1000, 1]);
  });

  it('the latest first, as many as asked among those wanted, and a glance at a song is not a run', async () => {
    vi.stubGlobal('indexedDB', fakeDatabase());
    const { keepRun, lastRuns } = await import('../../../src/ui/hit-log');
    for (const [day, mode, arrows] of [[1, 'song', 30], [2, 'drill', 30], [3, 'song', 5], [4, 'song', 40], [5, 'song', 50]] as const) {
      vi.setSystemTime(new Date(2027, 0, day));
      await keepRun(hits(arrows), { ...about, mode });
    }
    const songs = (n: number) => lastRuns(n, (r) => r.mode === 'song').then((runs) => runs.map((r) => r.times.length));
    expect(await songs(2)).toEqual([50, 40]);
    expect(await songs(9)).toEqual([50, 40, 30]);
  });

  it('every run in a few numbers, oldest first: a missed arrow counts among the arrows, not in the distance', async () => {
    vi.stubGlobal('indexedDB', fakeDatabase());
    const { keepRun, allRuns } = await import('../../../src/ui/hit-log');
    const run = (...offsets: number[]): Hits => ({ ...hits(offsets.length), offsets });
    vi.setSystemTime(new Date(2027, 0, 1));
    await keepRun(run(...Array.from({ length: 20 }, (_, i) => (i % 2 ? 30 : -10)), NaN, NaN), about);
    vi.setSystemTime(new Date(2027, 0, 2));
    await keepRun(run(...Array<number>(25).fill(22.5)), { ...about, mode: 'hidden' });
    const first = { date: +new Date(2027, 0, 1), songId: 'P/S', difficulty: 'Hard', mode: 'song', rate: 1, steps: 30, arrows: 22, hits: 20, marvelous: 10, mean: 10, distance: Math.hypot(10, 20) };
    expect(await allRuns()).toEqual([first, { ...first, date: +new Date(2027, 0, 2), mode: 'hidden', arrows: 25, hits: 25, marvelous: 25, mean: 22.5, distance: 22.5 }]);
  });

  it('without a database nothing is kept, and nothing breaks', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const { keepRun, lastRuns, allRuns } = await import('../../../src/ui/hit-log');
    await keepRun(hits(24), about);
    expect(await lastRuns(5, () => true)).toEqual([]);
    expect(await allRuns()).toEqual([]);
  });
});
