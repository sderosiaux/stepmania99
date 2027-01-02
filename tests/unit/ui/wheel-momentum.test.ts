import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The song wheel is a mass: it glides to the focused row and keeps its speed between two presses.

const audio = vi.hoisted(() => ({
  play1: vi.fn(), muffle: vi.fn(), playMenuMusic: vi.fn(), stopMenuMusic: vi.fn(), playPreview: vi.fn(async () => true),
  stopPreview: vi.fn(), cancelPreviewLoad: vi.fn(), previewTimeAt: vi.fn(() => null),
}));
vi.mock('../../../src/audio', () => ({ audio }));
vi.mock('../../../src/core/loader', () => ({ loadSong: () => new Promise(() => {}), songDir: () => '', assetUrl: () => null }));

import { SongSelectScreen } from '../../../src/ui/song-select';
import { DEFAULT_SETTINGS } from '../../../src/types';
import type { SongEntry } from '../../../src/core/manifest';

const entry = (i: number): SongEntry =>
  ({
    id: `P/${String(i).padStart(2, '0')}`, pack: 'P', path: '', file: '', title: `Song ${String(i).padStart(2, '0')}`, artist: 'A', musicFile: 'm.ogg',
    previewStart: 0, previewLength: 10, bpmMin: 120, bpmMax: 120, timing: { beat0Ms: 0, bpms: [], stops: [], delays: [] },
    charts: [{ difficulty: 'Medium', level: 5, steps: 100 }],
  }) as unknown as SongEntry;

describe('song wheel', () => {
  let screen: SongSelectScreen;
  const key = (code: string) => window.dispatchEvent(new KeyboardEvent('keydown', { code, cancelable: true }));
  const rows = () => [...document.querySelectorAll<HTMLElement>('.wheel-item')];
  const y = (el: HTMLElement) => Number(/translate3d\([^,]+, (-?[\d.]+)px/.exec(el.style.transform)![1]);
  const active = () => document.querySelector<HTMLElement>('.wheel-item.active')!;
  const title = (el: HTMLElement) => el.querySelector('.wi-title')!.textContent!.replace('★', '');
  const settle = () => {
    for (let i = 0; i < 180; i++) screen.tick(1 / 60);
  };

  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '';
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const noop = vi.fn();
    screen = new SongSelectScreen(document.body, DEFAULT_SETTINGS, { onPlay: noop, onCalibrate: noop, onPadSetup: noop, onSettings: noop, onJukebox: noop, onArcade: noop, onProgress: noop });
    screen.show(Array.from({ length: 40 }, (_, i) => entry(i)), DEFAULT_SETTINGS);
  });
  afterEach(() => {
    screen.hide();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('focuses the next song at once, and lets the picture catch up without a jump', () => {
    settle();
    const before = new Map(rows().map((el) => [title(el), y(el)]));
    key('ArrowDown');
    expect(title(active())).toBe('Song 01');
    // Same frame: every row is still where it was
    for (const el of rows()) if (before.has(title(el))) expect(y(el)).toBeCloseTo(before.get(title(el))!, 0);
    settle();
    expect(y(active())).toBeCloseTo(0, 1);
  });

  it('carries its speed: two quick presses travel faster than one', () => {
    settle();
    const speedAfter = (presses: number) => {
      for (let i = 0; i < presses; i++) {
        key('ArrowDown');
        for (let f = 0; f < 3; f++) screen.tick(1 / 60);
      }
      const a = y(active());
      screen.tick(1 / 60);
      const v = Math.abs(y(active()) - a);
      settle();
      return v;
    };
    expect(speedAfter(5)).toBeGreaterThan(speedAfter(1) * 1.5);
  });

  it('a jump across the library comes in from the edge, by the short way', () => {
    settle();
    key('ArrowUp');
    // From the first song up to the last: one row, not thirty-nine
    expect(title(active())).toBe('Song 39');
    expect(Math.abs(y(active()))).toBeLessThan(80);
    settle();
    expect(rows().length).toBeLessThanOrEqual(19);
  });

  it('a mouse notch is one row, even the 4 px one macOS sends; a trackpad’s stream costs a distance', () => {
    settle();
    let t = 1000;
    const wheel = (deltaY: number, after: number) => {
      const e = new WheelEvent('wheel', { deltaY, cancelable: true });
      Object.defineProperty(e, 'timeStamp', { value: (t += after) });
      document.querySelector('.wheel')!.dispatchEvent(e);
    };
    for (let i = 0; i < 3; i++) wheel(4, 150);
    expect(title(active())).toBe('Song 03');
    wheel(-120, 300);
    expect(title(active())).toBe('Song 02');
    // A swipe: one row at once, then one per 48 px
    for (let i = 0; i < 25; i++) wheel(8, i === 0 ? 400 : 8);
    expect(title(active())).toBe('Song 07');
  });

  it.each([2, 5, 12])('a list of %i rows is a list: no row ever jumps across the others', (n) => {
    screen.hide();
    screen.show(Array.from({ length: n }, (_, i) => entry(i)), DEFAULT_SETTINGS);
    settle();
    for (const code of ['ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowDown', 'ArrowUp', 'ArrowUp']) {
      const before = new Map(rows().map((el) => [title(el), y(el)]));
      key(code);
      expect(rows()).toHaveLength(n);
      for (const el of rows()) expect(Math.abs(y(el) - before.get(title(el))!)).toBeLessThan(n > 6 ? 78 * 7 : 1);
      settle();
      expect(rows().map(title)).toEqual([...rows()].sort((a, b) => y(a) - y(b)).map(title));
    }
  });

  it.each([14, 17])('a wheel of %i rows, hardly more than the screen shows, has them all around the focus after any run of presses', (n) => {
    screen.hide();
    screen.show(Array.from({ length: n }, (_, i) => entry(i)), DEFAULT_SETTINGS);
    settle();
    for (const code of ['ArrowDown', 'ArrowUp']) {
      for (let i = 0; i < 5; i++) key(code);
      settle();
      const at = rows().map((el) => Math.round(y(el) / 78));
      for (let k = -6; k <= 6; k++) expect(at).toContain(k);
    }
  });

  it('costs nothing at rest', () => {
    settle();
    const el = active();
    const set = vi.spyOn(el.style, 'transform', 'set');
    for (let i = 0; i < 10; i++) screen.tick(1 / 60);
    expect(set).not.toHaveBeenCalled();
  });
});
