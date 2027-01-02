import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Calibration: audio-only tap measurement, then a visual check on the exact
// gameplay clock, where the arrows are moved and the measured offset is not.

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
const drawn = vi.hoisted(() => vi.fn());
vi.mock('../../../src/ui/sync-lane', async (real) => ({ ...(await real<typeof import('../../../src/ui/sync-lane')>()), drawSyncLane: (_: unknown, lane: unknown) => drawn(lane) }));
vi.mock('../../../src/ui/dom', async (real) => {
  const noop: object = new Proxy(() => noop, { get: () => noop, apply: () => noop });
  return { ...(await real<typeof import('../../../src/ui/dom')>()), fitCanvas: () => ({ ctx: noop, w: 400, h: 200 }) };
});

import { CalibrationScreen, robustOffset } from '../../../src/ui/calibration';

const now = { offsetMs: 0, arrowsAhead: true, eyeMs: 0 };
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
    await screen.show({ ...now, offsetMs: -109 }, 750);
    const lead = document.querySelector('.calib-lead')!.textContent!;
    expect(lead).toContain('SDKL');
    expect(lead).not.toContain('DFJK');
    expect(document.querySelector('.calib-verify')!.classList.contains('hidden')).toBe(true);
    expect(document.querySelector('.calib-scale')!.classList.contains('hidden')).toBe(false);
  });

  it('24 taps give the offset of the hands, then the eyes move the arrows and nothing else', async () => {
    await screen.show(now, 750);

    // 24 taps consistently -110 ms early starting after the 4 warm-up beats
    for (let i = 0; i < 24; i++) {
      const beatMs = (4 + i) * 600;
      audio.songTimeAt.mockReturnValueOnce(beatMs - 110);
      key('Space');
    }

    // Chimes once, restarts cleanly onto the 1.2 s visual sync check
    expect(audio.play1).toHaveBeenCalledWith('ui-select');
    expect(audio.setSong).toHaveBeenCalledTimes(2);
    expect(document.querySelector('.calib-verify')!.classList.contains('hidden')).toBe(false);
    expect(document.querySelector('.calib-scale')!.classList.contains('hidden')).toBe(true);
    // Nothing measured on the screen yet: the usual 20 ms
    expect(document.querySelector('.calib-nudge-val b')!.textContent).toBe('20 ms');

    // Preview frame runs on the single-lane visual check canvas
    audio.songTimeAt.mockReturnValue(2400);
    rafCb!(2400);
    // 110 ms past the beat of the hands, and 20 more for the screen: 130 past its receptor
    expect((drawn.mock.lastCall![0] as { arrows: number[] }).arrows).toContain(-130);

    // Live test tap, judged at the offset just measured
    audio.songTimeAt.mockReturnValueOnce(2400 - 110 + 6);
    key('Space');
    expect(document.querySelector('.calib-tap-ms')!.textContent).toBe('+6 ms');
    expect(document.querySelector('.calib-tap-grade')!.textContent).toBe('MARVELOUS');

    // [ brings the arrows sooner by 5 ms, Shift+[ by 1. The same press is judged as before
    key('BracketLeft');
    key('BracketLeft', { shiftKey: true });
    expect(document.querySelector('.calib-nudge-val b')!.textContent).toBe('26 ms');
    audio.songTimeAt.mockReturnValueOnce(2400 - 110 + 6);
    key('Space');
    expect(document.querySelector('.calib-tap-ms')!.textContent).toBe('+6 ms');
    key('Enter');

    expect(onDone).toHaveBeenCalledWith({ offsetMs: -110, arrowsAhead: true, eyeMs: 6 });
    expect(audio.stopSong).toHaveBeenCalledOnce();
  });

  it('V jumps straight to visual check at the current offset; R restarts tapping', async () => {
    await screen.show({ ...now, offsetMs: -109 }, 750);
    key('KeyV');
    expect(document.querySelector('.calib-verify')!.classList.contains('hidden')).toBe(false);
    expect(document.querySelector('.calib-readout')!.textContent).toContain('Hands -109 ms');

    key('BracketRight');
    expect(document.querySelector('.calib-nudge-val b')!.textContent).toBe('15 ms');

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
