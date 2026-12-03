import { beforeEach, describe, expect, it, vi } from 'vitest';

// No mines: X from song select or the options panel, saved with the settings.
// A comfort option: runs with it (or No hands) on still set records.

vi.mock('../../../src/audio', () => ({ audio: { play1: vi.fn() } }));
vi.mock('../../../src/ui/chart-stats', () => ({ chartStats: () => ({ startMs: 0, endMs: 1000, density: [] }) }));
vi.mock('../../../src/ui/dom', async (real) => {
  const noop: object = new Proxy(() => noop, { get: () => noop, apply: () => noop });
  return { ...(await real<typeof import('../../../src/ui/dom')>()), fitCanvas: () => ({ ctx: noop, w: 100, h: 50 }) };
});

import { CHART_OPTIONS, OPTIONS, PANEL_GROUPS, optionForKey, stepOption } from '../../../src/ui/options';
import { openOptionsPanel } from '../../../src/ui/options-panel';
import { loadSettings, saveSettings } from '../../../src/ui/storage';
import { ResultsScreen, unsavedReasons } from '../../../src/ui/results';
import { DEFAULT_SETTINGS, type ResultsData } from '../../../src/types';

describe('No mines option', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '';
  });

  it('is off by default, under Chart next to No hands, on X', () => {
    expect(DEFAULT_SETTINGS.noMines).toBe(false);
    expect(PANEL_GROUPS.find((g) => g.title === 'Chart')?.ids).toEqual(['nohands', 'nomines']);
    expect(optionForKey({ code: 'KeyX', shiftKey: false })).toEqual({ id: 'nomines', dir: 1 });
    expect(OPTIONS.nomines.value(DEFAULT_SETTINGS)).toBe('Off');
  });

  it('does not keep a run from setting a record, nor does No hands: no gold warning', () => {
    const on = { ...DEFAULT_SETTINGS, noMines: true, noHands: true };
    expect(OPTIONS.nomines.warn?.(on)).toBeFalsy();
    expect(OPTIONS.nohands.warn?.(on)).toBeFalsy();
  });

  it('shows on the song-select bar while on, so it is not forgotten', () => {
    const shown = (s: typeof DEFAULT_SETTINGS) => CHART_OPTIONS.filter((o) => o.on(s)).map((o) => o.id);
    expect(shown(DEFAULT_SETTINGS)).toEqual([]);
    expect(shown({ ...DEFAULT_SETTINGS, noMines: true })).toEqual(['nomines']);
    expect(shown({ ...DEFAULT_SETTINGS, noMines: true, noHands: true })).toEqual(['nohands', 'nomines']);
  });

  it('Ctrl/Cmd+X is left to the browser (cut), as are Cmd+C and Cmd+V', () => {
    for (const mod of [{ ctrlKey: true }, { metaKey: true }]) {
      expect(optionForKey({ code: 'KeyX', shiftKey: false, ...mod })).toBeNull();
      expect(optionForKey({ code: 'KeyC', shiftKey: false, ...mod })).toBeNull();
      expect(optionForKey({ code: 'KeyV', shiftKey: false, ...mod })).toBeNull();
    }
  });

  it('a held X flips it once; a held speed or offset key keeps stepping', () => {
    expect(optionForKey({ code: 'KeyX', shiftKey: false, repeat: true })).toBeNull();
    expect(optionForKey({ code: 'KeyN', shiftKey: false, repeat: true })).toBeNull();
    expect(optionForKey({ code: 'KeyC', shiftKey: false, repeat: true })).toBeNull();
    expect(optionForKey({ code: 'Equal', shiftKey: false, repeat: true })).toEqual({ id: 'speed', dir: 1 });
    expect(optionForKey({ code: 'BracketLeft', shiftKey: false, repeat: true })).toEqual({ id: 'offset', dir: -1 });
    expect(optionForKey({ code: 'Period', shiftKey: false, repeat: true })).toEqual({ id: 'rate', dir: 1 });
  });

  it('in the options panel, a held → on No mines flips it once', () => {
    let settings = DEFAULT_SETTINGS;
    const change = vi.fn((kind: Parameters<typeof stepOption>[1], dir: number) => (settings = stepOption(settings, kind, dir)));
    void openOptionsPanel({ settings: () => settings, inRoom: false, change, calibrate: vi.fn(), padSetup: vi.fn() });
    // Focusing a row puts the panel's cursor on it, as a click or Tab would
    document.querySelector<HTMLButtonElement>('.op-row[data-id="nomines"]')!.focus();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', repeat: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', repeat: true }));
    expect(change).toHaveBeenCalledTimes(1);
    expect(settings.noMines).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape' }));
  });

  it('X flips it either way, and only it', () => {
    const on = stepOption(DEFAULT_SETTINGS, 'nomines', 1);
    expect(on).toEqual({ ...DEFAULT_SETTINGS, noMines: true });
    expect(OPTIONS.nomines.value(on)).toBe('On');
    expect(stepOption(on, 'nomines', -1).noMines).toBe(false);
  });

  it('is kept with the settings; a malformed value falls back to off', () => {
    saveSettings({ ...DEFAULT_SETTINGS, noMines: true });
    expect(loadSettings().noMines).toBe(true);
    localStorage.setItem('sm99.settings.v2', JSON.stringify({ ...DEFAULT_SETTINGS, noMines: 'yes' }));
    expect(loadSettings().noMines).toBe(false);
  });

  it('is not offered in a battle room: every player plays the same chart', () => {
    const change = vi.fn();
    void openOptionsPanel({ settings: () => DEFAULT_SETTINGS, inRoom: true, change, calibrate: vi.fn(), padSetup: vi.fn() });
    expect(document.querySelector<HTMLButtonElement>('.op-row[data-id="nomines"]')!.disabled).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyX' }));
    expect(change).not.toHaveBeenCalled();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape' }));
  });
});

describe('results: what keeps a run from being a record', () => {
  const direction = { count: 0, avgTiming: 0 };
  const run = (over: Partial<ResultsData>) =>
    ({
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
      ...over,
    }) as unknown as ResultsData;
  const label = () => document.querySelector('.res-auto')?.textContent ?? null;
  const screen = () => new ResultsScreen(document.body, { onContinue: vi.fn(), onRetry: vi.fn(), onApplyOffset: vi.fn() });

  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('only autoplay and other rates: No hands and No mines runs are saved', () => {
    expect(unsavedReasons({ autoplay: false, rate: 1 })).toEqual([]);
    expect(unsavedReasons({ autoplay: false, rate: 0.8 })).toEqual(['RATE 0.8×']);
    expect(unsavedReasons({ autoplay: true, rate: 0.8 })).toEqual(['AUTOPLAY']);
  });

  it('a run at another rate says it is not saved', () => {
    const s = screen();
    s.show(run({ rate: 0.8 }), false, false);
    expect(label()).toBe('RATE 0.8× · not saved');
    s.hide();
  });

  it('a No hands run has no such line', () => {
    const s = screen();
    s.show(run({ handsRemoved: 2 }), false, false);
    expect(label()).toBeNull();
    s.hide();
  });

  it('a run as written has no such line', () => {
    const s = screen();
    s.show(run({}), false, false);
    expect(label()).toBeNull();
    s.hide();
  });
});
