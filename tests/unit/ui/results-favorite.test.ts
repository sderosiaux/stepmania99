import { beforeEach, describe, expect, it, vi } from 'vitest';

// F on the results screen: the song just played turned out worth finding again.
// Only the buttons and the keys are looked at: the canvases draw into nothing.

vi.mock('../../../src/audio', () => ({ audio: { play1: vi.fn() } }));
vi.mock('../../../src/ui/chart-stats', () => ({ chartStats: () => ({ startMs: 0, endMs: 1000, density: [] }) }));
vi.mock('../../../src/ui/dom', async (real) => {
  const noop: object = new Proxy(() => noop, { get: () => noop, apply: () => noop });
  return { ...(await real<typeof import('../../../src/ui/dom')>()), fitCanvas: () => ({ ctx: noop, w: 100, h: 50 }) };
});

import { ResultsScreen } from '../../../src/ui/results';
import type { ResultsData } from '../../../src/types';

const direction = { count: 0, avgTiming: 0 };
const run = {
  song: { id: 'P/Song', title: 'Song', artist: 'A' },
  chart: { difficulty: 'Hard', level: 9 },
  score: 900000,
  exScore: 100,
  maxExScore: 120,
  grade: 'A',
  maxCombo: 50,
  judgmentCounts: { marvelous: 1, perfect: 0, great: 0, good: 0, boo: 0, miss: 0 },
  holdCounts: { ok: 0, ng: 0 },
  minesHit: 0,
  totalNotes: 1,
  percentage: 90,
  failed: false,
  isFullCombo: false,
  offsets: [],
  hits: [],
  errors: [],
  lossCurve: [],
  rate: 1,
  lifeHistory: [],
  directionStats: { left: direction, down: direction, up: direction, right: direction },
  autoplay: false,
  handsRemoved: 0,
  minesRemoved: 0,
} as unknown as ResultsData;

const marked = () => JSON.parse(localStorage.getItem('sm99.favorites.v1') ?? '[]') as string[];
const pressed = () => document.querySelector('[data-act="fav"]')!.getAttribute('aria-pressed');
const key = (code: string, init: KeyboardEventInit = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { code, ...init }));

describe('results: F marks the song a favorite', () => {
  let screen: ResultsScreen;
  const cb = { onContinue: vi.fn(), onRetry: vi.fn(), onApplyOffset: vi.fn() };

  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '';
    screen?.hide();
    screen = new ResultsScreen(document.body, cb);
  });

  it('F marks, F again unmarks; the button follows and the screen stays', () => {
    screen.show(run, false, false);
    expect(pressed()).toBe('false');
    key('KeyF');
    expect([marked(), pressed()]).toEqual([['P/Song'], 'true']);
    key('KeyF');
    expect([marked(), pressed()]).toEqual([[], 'false']);
    expect(cb.onContinue).not.toHaveBeenCalled();
  });

  it('a song already marked shows so, and the button unmarks it', () => {
    localStorage.setItem('sm99.favorites.v1', JSON.stringify(['P/Song']));
    screen.show(run, false, true);
    expect(pressed()).toBe('true');
    (document.querySelector('[data-act="fav"]') as HTMLElement).click();
    expect(marked()).toEqual([]);
  });

  it('Ctrl+F is left to the browser', () => {
    screen.show(run, false, false);
    key('KeyF', { ctrlKey: true });
    expect(marked()).toEqual([]);
  });
});
