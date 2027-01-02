import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HitRun, Hits } from '../../../src/ui/hit-log';

// What is kept of a run and what is read back. The database is a stand-in: one store, in order of its keys.

const about: Omit<HitRun, 'date' | keyof Hits> = { songId: 'P/S', difficulty: 'Hard', mode: 'song', rate: 1, offsetMs: -4, songOffsetMs: 9, judgeMs: -11, output: null, screenMs: 21, leadMs: 25, hiddenMs: 0 };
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
    openCursor: () => ask((req) => {
      const order = [...kept].sort((a, b) => b.date - a.date);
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

  it('without a database nothing is kept, and nothing breaks', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const { keepRun, lastRuns } = await import('../../../src/ui/hit-log');
    await keepRun(hits(24), about);
    expect(await lastRuns(5, () => true)).toEqual([]);
  });
});
