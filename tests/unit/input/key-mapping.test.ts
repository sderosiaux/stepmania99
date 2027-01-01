import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/audio', () => ({
  audio: {
    play1: vi.fn(),
    stun: vi.fn(),
    mood: vi.fn(),
    unlock: vi.fn(async () => {}),
    stopPreview: vi.fn(),
    stopMenuMusic: vi.fn(),
    setVolumes: vi.fn(),
    loadSfx: vi.fn(async () => {}),
    setSong: vi.fn(),
    play: vi.fn(),
    sync: vi.fn(),
    songTimeAt: vi.fn(() => -2000),
    scheduledSongTimeMs: vi.fn(() => -2000),
    scheduleCountdown: vi.fn(),
    stopSong: vi.fn(),
  },
}));

import { InputManager } from '../../../src/input';
import { KeyLearner, laneForKeyCode, parseKeyMapping } from '../../../src/input/key-mapping';
import { KeySetupScreen } from '../../../src/ui/key-setup';
import { OPTIONS, PANEL_GROUPS, optionForKey, stepOption } from '../../../src/ui/options';
import { loadSettings, saveSettings } from '../../../src/ui/storage';
import { fitCanvas } from '../../../src/ui/dom';
import { Playfield } from '../../../src/render/playfield';
import { GameController } from '../../../src/core/game';
import { DEFAULT_SETTINGS, DIRECTIONS, type Chart, type Note, type Song } from '../../../src/types';
import type { Stage } from '../../../src/render/stage';
import type { Hud } from '../../../src/render/hud';

describe('4K key mapping & KeyLearner', () => {
  it('defaults to S D K L + Arrow keys, validates custom layouts, and rejects reserved/duplicate keys', () => {
    expect(laneForKeyCode('KeyS', null)).toBe(0);
    expect(laneForKeyCode('ArrowRight', ['KeyD', 'KeyF', 'KeyJ', 'KeyK'])).toBe(3);
    expect(laneForKeyCode('KeyF', ['KeyD', 'KeyF', 'KeyJ', 'KeyK'])).toBe(1);
    expect(laneForKeyCode('KeyS', ['KeyD', 'KeyF', 'KeyJ', 'KeyK'])).toBeUndefined();

    expect(parseKeyMapping(['KeyD', 'KeyF', 'KeyJ', 'KeyK'])).toEqual(['KeyD', 'KeyF', 'KeyJ', 'KeyK']);
    expect(parseKeyMapping(['KeyS', 'KeyD', 'KeyK', 'KeyL'])).toBeNull();
    expect(parseKeyMapping(['KeyD', 'KeyD', 'KeyJ', 'KeyK'])).toBeNull();
    expect(parseKeyMapping(['Escape', 'KeyF', 'KeyJ', 'KeyK'])).toBeNull();
    expect(parseKeyMapping('bad')).toBeNull();

    const learner = new KeyLearner();
    expect(learner.feed('Escape')).toBeNull();
    expect(learner.feed('KeyQ')).toBe(0);
    expect(learner.feed('KeyQ')).toBeNull();
    expect(learner.feed('KeyW')).toBe(1);
    expect(learner.feed('KeyE')).toBe(2);
    expect(learner.feed('KeyR')).toBe(3);
    expect(learner.done).toBe(true);
    expect(learner.mapping()).toEqual(['KeyQ', 'KeyW', 'KeyE', 'KeyR']);
  });
});

describe('KeySetupScreen', () => {
  let parent: HTMLElement;

  beforeEach(() => {
    parent = document.createElement('div');
    document.body.appendChild(parent);
  });

  afterEach(() => {
    parent.remove();
  });

  it('learns four custom keys (including KeyR), tests presses, and resets on Backspace', () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    const screen = new KeySetupScreen(parent, { onSave, onClose });
    screen.show(null);

    const press = (code: string) => window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
    press('KeyD');
    press('KeyF');
    press('KeyJ');
    expect(onSave).not.toHaveBeenCalled();
    press('KeyR');
    expect(onSave).toHaveBeenCalledWith(['KeyD', 'KeyF', 'KeyJ', 'KeyR']);

    // Pressing bound KeyR highlights lane 3 instead of restarting
    press('KeyR');
    expect(parent.querySelector('[data-lane="3"]')!.classList.contains('pressed')).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyR', bubbles: true }));

    // Backspace restores S D K L (null)
    press('Backspace');
    expect(onSave).toHaveBeenLastCalledWith(null);
    press('Enter');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('InputManager pad debounce, timestamp guard & zero-alloc drain', () => {
  afterEach(() => vi.unstubAllGlobals());

  const makePad = (pressed: number[], timestamp: number): Gamepad =>
    ({
      id: 'L-TEK Pad',
      index: 0,
      mapping: '',
      timestamp,
      connected: true,
      buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: pressed.includes(i), touched: false, value: pressed.includes(i) ? 1 : 0 })),
      axes: [0, 0],
    }) as unknown as Gamepad;

  it('absorbs dance-pad switch bounce within padDebounceMs with zero press latency, and releases past the window', () => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    let current = makePad([], 1000);
    vi.stubGlobal('navigator', { ...navigator, getGamepads: () => [current] });

    const m = new InputManager();
    m.setPadDebounce(25);
    m.start();

    // Empty drain returns shared empty array
    expect(m.drain()).toHaveLength(0);

    // Initial step at 1005 -> immediate press, 0 ms delay
    now = 1005;
    current = makePad([0], 1004.2);
    m.pollGamepads();
    expect(m.drain()).toEqual([{ lane: 0, timestamp: 1004.2, pressed: true, source: 'gamepad' }]);

    // 8 ms contact bounce open at 1020, re-closed at 1028 (< 25 ms) -> absorbed!
    now = 1020;
    current = makePad([], 1019.5);
    m.pollGamepads();
    expect(m.isLaneHeld(0)).toBe(true);
    expect(m.drain()).toHaveLength(0);

    now = 1028;
    current = makePad([0], 1027.8);
    m.pollGamepads();
    expect(m.drain()).toHaveLength(0);
    expect(m.isLaneHeld(0)).toBe(true);

    // Real release at 1100 held open for 26 ms -> emits release with original 1099.4 timestamp
    now = 1100;
    current = makePad([], 1099.4);
    m.pollGamepads();
    expect(m.drain()).toHaveLength(0);
    now = 1126;
    current = makePad([], 1099.4);
    m.pollGamepads();
    expect(m.drain()).toEqual([{ lane: 0, timestamp: 1099.4, pressed: false, source: 'gamepad' }]);
    m.stop();
  });

  it('falls back to poll performance.now() when a driver reports stale or epoch Gamepad.timestamp', () => {
    vi.spyOn(performance, 'now').mockReturnValue(2000);
    let current = makePad([1], 1_735_000_000_000); // bogus epoch timestamp
    vi.stubGlobal('navigator', { ...navigator, getGamepads: () => [current] });
    const m = new InputManager();
    m.start();
    m.pollGamepads();
    expect(m.drain()[0]!.timestamp).toBe(2000);
    current = makePad([2], 500); // stale timestamp 1.5 s old
    m.pollGamepads();
    expect(m.drain().find((e) => e.lane === 2)!.timestamp).toBe(2000);
    m.stop();
  });
});

describe('new options, persistence, fitCanvas idempotence, Playfield & Quick Restart', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it('steps and persists scroll, windows (noBoo), padDebounceMs and keyMapping with malformed-data fallback', () => {
    expect(PANEL_GROUPS.find((g) => g.title === 'Display')?.ids).toContain('scroll');
    expect(PANEL_GROUPS.find((g) => g.title === 'Timing')?.ids).toContain('windows');
    expect(optionForKey({ code: 'KeyD', shiftKey: false })).toEqual({ id: 'scroll', dir: 1 });
    expect(optionForKey({ code: 'KeyW', shiftKey: false })).toEqual({ id: 'windows', dir: 1 });
    expect(optionForKey({ code: 'KeyZ', shiftKey: false })).toEqual({ id: 'debounce', dir: 1 });
    expect(optionForKey({ code: 'KeyK', shiftKey: false })).toEqual({ id: 'keys', dir: 1 });

    let s = stepOption(DEFAULT_SETTINGS, 'scroll', 1);
    s = stepOption(s, 'windows', 1);
    s = stepOption(s, 'debounce', 1);
    s = { ...s, keyMapping: ['KeyD', 'KeyF', 'KeyJ', 'KeyK'] };
    expect(s).toMatchObject({ scroll: 'down', noBoo: true, padDebounceMs: 15 });
    expect(OPTIONS.scroll.value(s)).toBe('Downscroll');
    expect(OPTIONS.windows.value(s)).toBe('Tight (no Boo)');
    expect(OPTIONS.debounce.value(s)).toBe('15 ms');

    saveSettings(s);
    expect(loadSettings()).toMatchObject({ scroll: 'down', noBoo: true, padDebounceMs: 15, keyMapping: ['KeyD', 'KeyF', 'KeyJ', 'KeyK'] });

    localStorage.setItem('sm99.settings.v2', JSON.stringify({ scroll: 'diagonal', padDebounceMs: 999, keyMapping: ['Escape'] }));
    expect(loadSettings()).toMatchObject({ scroll: 'up', padDebounceMs: 0, keyMapping: null });
  });

  it('fitCanvas does not reallocate canvas.width when dimensions are unchanged', () => {
    const canvas = document.createElement('canvas');
    Object.defineProperty(canvas, 'clientWidth', { value: 240 });
    Object.defineProperty(canvas, 'clientHeight', { value: 40 });
    const clearRect = vi.fn();
    vi.spyOn(canvas, 'getContext').mockReturnValue({ setTransform: vi.fn(), clearRect } as unknown as CanvasRenderingContext2D);
    fitCanvas(canvas);
    const widthSpy = vi.spyOn(canvas, 'width', 'set');
    fitCanvas(canvas);
    expect(widthSpy).not.toHaveBeenCalled();
    expect(clearRect).toHaveBeenCalledWith(0, 0, 240, 40);
  });

  it('Playfield renders instanced bursts, compacts particles, and supports 2D Downscroll', () => {
    const pf = new Playfield();
    pf.setPerspective('flat', true);
    pf.hitAt(0, 0, 'marvelous');
    pf.update({
      songTime: 0,
      beat: 0,
      time: 0.05,
      dt: 0.016,
      cmod: 500,
      rate: 1,
      notes: [],
      runtime: () => ({ resolved: false }),
      held: [false, false, false, false],
      combo: 10,
    });
    const internal = pf as unknown as { dir: number; burstMesh: { count: number }; pCount: number };
    expect(internal.dir).toBe(1);
    expect(internal.burstMesh.count).toBe(1);
    expect(internal.pCount).toBe(22);

    // Advance past burst/particle lifetime: both counters drop cleanly back to 0
    pf.update({
      songTime: 1000,
      beat: 2,
      time: 2.0,
      dt: 1.0,
      cmod: 500,
      rate: 1,
      notes: [],
      runtime: () => ({ resolved: false }),
      held: [false, false, false, false],
      combo: 10,
    });
    expect(internal.burstMesh.count).toBe(0);
    expect(internal.pCount).toBe(0);
  });

  it('GameController.restart() resets the run in-place without re-fetching audio', async () => {
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const noop: object = new Proxy(() => noop, { get: () => noop, apply: () => noop });
    const stage = new Proxy(
      { laneScreenSpan: () => [0.3, 0.7], receptorScreenY: () => 0.2, size: { width: 800, height: 600 } },
      { get: (o, k) => (k in o ? o[k as keyof typeof o] : noop) }
    ) as unknown as Stage;
    const note: Note = { id: 0, time: 1000, beat: 2, lane: 0, direction: DIRECTIONS[0]!, type: 'tap', quant: 4 };
    const chart: Chart = { difficulty: 'Hard', level: 8, notes: [note], timing: { beat0Ms: 0, bpms: [{ beat: 0, bpm: 120 }], stops: [], delays: [] } };
    const song: Song = { id: 's', title: 'S', artist: 'A', bpm: 120, musicFile: '', previewStart: 0, previewLength: 0, charts: [chart], timing: chart.timing, silent: true };

    const game = new GameController(stage, noop as Hud, DEFAULT_SETTINGS);
    await game.start(song, chart, { autoplay: false, multiplayer: false });
    expect(game.restart()).toBe(true);
    expect(game.isPlaying).toBe(true);
    game.stop();
  });
});
