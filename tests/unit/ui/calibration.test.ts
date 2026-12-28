import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Calibration: audio-only tap measurement, then a live visual sync check on
// the exact gameplay clock with ±5 ms nudging before applying.

const audio = vi.hoisted(() => ({
  unlock: vi.fn(async () => {}),
  loadSfx: vi.fn(async () => {}),
  stopPreview: vi.fn(),
  setSong: vi.fn(),
  play: vi.fn(),
  sync: vi.fn(),
  stopSong: vi.fn(),
  play1: vi.fn(),
  scheduleAt: vi.fn(),
  songTimeAt: vi.fn((t: number) => t),
  scheduledSongTimeMs: vi.fn(() => 0),
}));
vi.mock('../../../src/audio', () => ({ audio }));
vi.mock('../../../src/ui/dom', async (real) => {
  const noop: object = new Proxy(() => noop, { get: () => noop, apply: () => noop });
  return { ...(await real<typeof import('../../../src/ui/dom')>()), fitCanvas: () => ({ ctx: noop, w: 400, h: 200 }) };
});

import { CalibrationScreen, robustOffset } from '../../../src/ui/calibration';

const key = (code: string, init: KeyboardEventInit = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { code, ...init }));

describe('CalibrationScreen', () => {
  let screen: CalibrationScreen;
  let onDone: ReturnType<typeof vi.fn>;
  let rafCb: FrameRequestCallback | null = null;

  beforeEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = '';
    rafCb = null;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafCb = cb;
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    onDone = vi.fn();
    screen = new CalibrationScreen(document.body, { onDone });
  });

  afterEach(() => {
    key('Escape');
    vi.unstubAllGlobals();
  });

  it('shows S D K L keys and keeps the visual check hidden while tapping', async () => {
    await screen.show(-109, 750);
    const lead = document.querySelector('.calib-lead')!.textContent!;
    expect(lead).toContain('SDKL');
    expect(lead).not.toContain('DFJK');
    expect(document.querySelector('.calib-verify')!.classList.contains('hidden')).toBe(true);
    expect(document.querySelector('.calib-scale')!.classList.contains('hidden')).toBe(false);
  });

  it('enters visual sync check after 24 taps, keeps claps running, and applies after nudging', async () => {
    await screen.show(0, 750);

    // 24 taps consistently -110 ms early starting after the 4 warm-up beats
    for (let i = 0; i < 24; i++) {
      const beatMs = (4 + i) * 600;
      audio.songTimeAt.mockReturnValueOnce(beatMs - 110);
      key('Space');
    }

    // Chimes once, switches to verify without stopping the metronome
    expect(audio.play1).toHaveBeenCalledWith('ui-select');
    expect(audio.stopSong).not.toHaveBeenCalled();
    expect(document.querySelector('.calib-verify')!.classList.contains('hidden')).toBe(false);
    expect(document.querySelector('.calib-scale')!.classList.contains('hidden')).toBe(true);
    expect(document.querySelector('.calib-nudge-val b')!.textContent).toBe('-110 ms');

    // Preview frame runs on the visual check canvas
    audio.songTimeAt.mockReturnValue(20000);
    rafCb!(20000);

    // Nudge +5 ms with ], +1 ms with Shift+], then apply with Enter
    key('BracketRight');
    key('BracketRight', { shiftKey: true });
    expect(document.querySelector('.calib-nudge-val b')!.textContent).toBe('-104 ms');
    key('Enter');

    expect(onDone).toHaveBeenCalledWith(-104);
    expect(audio.stopSong).toHaveBeenCalledOnce();
  });

  it('V jumps straight to visual check at the current offset; R restarts tapping', async () => {
    await screen.show(-109, 750);
    key('KeyV');
    expect(document.querySelector('.calib-verify')!.classList.contains('hidden')).toBe(false);
    expect(document.querySelector('.calib-nudge-val b')!.textContent).toBe('-109 ms');

    key('BracketLeft');
    expect(document.querySelector('.calib-nudge-val b')!.textContent).toBe('-114 ms');

    key('KeyR');
    expect(document.querySelector('.calib-verify')!.classList.contains('hidden')).toBe(true);
    expect(document.querySelector('.calib-scale')!.classList.contains('hidden')).toBe(false);
  });

  it('robustOffset rejects outliers and needs at least 8 taps', () => {
    expect(robustOffset([1, 2, 3])).toBeNull();
    const res = robustOffset([-110, -108, -112, -109, -111, -107, -110, -109, 200]);
    expect(res?.offset).toBe(-109);
  });
});
