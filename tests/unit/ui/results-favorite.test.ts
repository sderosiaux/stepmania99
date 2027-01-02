import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// F on the results screen: the song just played turned out worth finding again.
// Exercise the controls and timed sound cues. The canvases draw into nothing.

vi.mock('../../../src/audio', () => ({ audio: { play1: vi.fn(), speechMs: vi.fn(() => 1400), stopVoice: vi.fn() } }));
vi.mock('../../../src/ui/chart-stats', () => ({ chartStats: () => ({ startMs: 0, endMs: 1000, density: [] }) }));
vi.mock('../../../src/ui/dom', async (real) => {
  const noop: object = new Proxy(() => noop, { get: () => noop, apply: () => noop });
  return { ...(await real<typeof import('../../../src/ui/dom')>()), fitCanvas: () => ({ ctx: noop, w: 100, h: 50 }) };
});

import { audio } from '../../../src/audio';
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
} as unknown as ResultsData;

const marked = () => JSON.parse(localStorage.getItem('sm99.favorites.v1') ?? '[]') as string[];
const pressed = () => document.querySelector('[data-act="fav"]')!.getAttribute('aria-pressed');
const key = (code: string, init: KeyboardEventInit = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { code, ...init }));

describe('results', () => {
  let screen: ResultsScreen;
  const cb = { onContinue: vi.fn(), onRetry: vi.fn(), onApplySongOffset: vi.fn(), onCenterJudge: vi.fn() };

  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '';
    screen = new ResultsScreen(document.body, cb);
  });

  afterEach(() => {
    screen.hide();
    document.body.classList.remove('night');
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function stage(failed: boolean) {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', vi.fn());
    screen.show({ ...run, failed }, !failed, false);
    document.body.querySelectorAll<HTMLElement>('*').forEach((el) => { el.animate = vi.fn(); });
  }

  it('waits for the spoken grade before the record and stops the announcer on exit', () => {
    stage(false);
    vi.advanceTimersByTime(3200);
    expect(audio.play1).toHaveBeenCalledWith('vo-grade-a');
    expect(audio.play1).not.toHaveBeenCalledWith('vo-new-record');
    vi.advanceTimersByTime(600);
    expect(audio.play1).toHaveBeenCalledWith('vo-new-record');
    key('Enter');
    expect(audio.stopVoice).toHaveBeenCalledOnce();
  });

  it('does not repeat the failure call over the grade', () => {
    stage(true);
    vi.advanceTimersByTime(4000);
    expect(audio.play1).toHaveBeenCalledWith('grade-slam', expect.objectContaining({ gain: expect.any(Number) }));
    expect(vi.mocked(audio.play1).mock.calls.some(([id]) => id.startsWith('vo-'))).toBe(false);
  });

  it.each(['night', 'reduced motion'])('reveals every result in place with the announcer in %s', (mode) => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    vi.stubGlobal('requestAnimationFrame', vi.fn());
    vi.stubGlobal('matchMedia', () => ({ matches: mode === 'reduced motion' }));
    document.body.classList.toggle('night', mode === 'night');
    screen.show({ ...run, grade: 'AAAA', isFullCombo: true }, true, false);
    const animate = vi.fn();
    document.querySelectorAll<HTMLElement>('.results, .results *').forEach((el) => { el.animate = animate; });
    const grade = document.querySelector<HTMLElement>('.res-grade')!;
    expect(grade.style.opacity).toBe('0');
    vi.advanceTimersByTime(4500);
    expect(grade.textContent).toBe('AAAA');
    for (const el of document.querySelectorAll<HTMLElement>('.res-grade, .res-fc, .res-record, .res-judgments li')) {
      expect(el.style.opacity).toBe('1');
    }
    expect(animate).not.toHaveBeenCalled();
    expect(audio.play1).toHaveBeenCalledWith('vo-grade-aaaa');
    expect(audio.play1).toHaveBeenCalledWith('vo-new-record');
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

  it('says where each grade went, against the best of it, down to the one held to the end', () => {
    const held = { run: { AAAA: 4000, AAA: 17_000, AA: Infinity, A: Infinity }, best: { AAAA: 9000, AAA: 15_000, AA: Infinity } };
    screen.show({ ...run, held }, false, false);
    const chips = [...document.querySelectorAll('.res-held u')].map((e) => e.textContent!.replace(/\s+/g, ' ').trim());
    expect(chips).toEqual(['AAAA until 0:04 best 0:09', 'AAA until 0:17 NEW BEST', 'AA to the end']);
    // A first run has nothing to beat, and a run that does not count says nothing
    screen.show({ ...run, held: { run: { AAAA: 4000, AAA: 4000, AA: 4000, A: 4000 }, best: {} } }, false, false);
    expect([...document.querySelectorAll('.res-held u')].map((e) => e.textContent!.replace(/\s+/g, ' ').trim())).toEqual(['AAAA until 0:04']);
    screen.show(run, false, false);
    expect(document.querySelector('.res-held')).toBeNull();
  });
});
