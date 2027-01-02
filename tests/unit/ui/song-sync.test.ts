import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Per-song sync screen: the Listen step (loop + quarter-note claps + waveform),
// the blind Tap step that measures the offset, the Check step that confirms it
// with arrows, and live manual gameplay nudging (T for Assist Tick,
// Shift+[ / ] for song offset).

const audio = vi.hoisted(() => ({
  unlock: vi.fn(async () => {}),
  loadSfx: vi.fn(async () => {}),
  loadMusic: vi.fn(),
  stopPreview: vi.fn(),
  stopMenuMusic: vi.fn(),
  playMenuMusic: vi.fn(),
  playPreview: vi.fn(async () => false),
  cancelPreviewLoad: vi.fn(),
  setVolumes: vi.fn(),
  setSong: vi.fn(),
  play: vi.fn(),
  sync: vi.fn(),
  stopSong: vi.fn(),
  clearScheduled: vi.fn(),
  scheduleAt: vi.fn(),
  scheduleCountdown: vi.fn(),
  play1: vi.fn(),
  stun: vi.fn(),
  mood: vi.fn(),
  songTimeAt: vi.fn(() => 0),
  scheduledSongTimeMs: vi.fn(() => 0),
  scheduleLeadMs: 30,
  songDurationMs: 30000,
  tapeStop: vi.fn(),
  fadeOut: vi.fn(),
  pause: vi.fn(),
}));
vi.mock('../../../src/audio', () => ({ audio }));
vi.mock('../../../src/core/loader', () => ({
  songDir: () => '/songs/Vospi/Tsugaru',
  assetUrl: (base: string, file: string) => `${base}/${file}`,
  loadSong: vi.fn(async () => null),
}));
const syncedSongs = vi.hoisted(() => ({ read: vi.fn(async () => {}), subscribe: vi.fn() }));
vi.mock('../../../src/ui/synced-songs', () => ({ syncedSongs }));
const drawn = vi.hoisted(() => vi.fn());
vi.mock('../../../src/ui/sync-lane', async (real) => ({ ...(await real<typeof import('../../../src/ui/sync-lane')>()), drawSyncLane: (_: unknown, lane: unknown) => drawn(lane) }));
vi.mock('../../../src/ui/dom', async (real) => {
  const noop: object = new Proxy(() => noop, { get: () => noop, apply: () => noop });
  return { ...(await real<typeof import('../../../src/ui/dom')>()), fitCanvas: () => ({ ctx: noop, w: 400, h: 74 }), toast: vi.fn() };
});

import { PASS_TAPS, SongSyncScreen, measureLoopMs, nearestBeat, passVerdict, waveformEnvelope } from '../../../src/ui/song-sync';
import { SongSelectScreen } from '../../../src/ui/song-select';
import { getHand, saveSongSync, setSongOffset } from '../../../src/ui/storage';
import { GameController } from '../../../src/core/game';
import { OPTIONS, PANEL_GROUPS, optionForKey } from '../../../src/ui/options';
import { DEFAULT_SETTINGS, DIRECTIONS, type Chart, type Note, type Settings, type Song } from '../../../src/types';
import { loadSong } from '../../../src/core/loader';
import type { SongEntry } from '../../../src/core/manifest';
import type { Stage } from '../../../src/render/stage';
import type { Hud } from '../../../src/render/hud';

const key = (code: string, init: KeyboardEventInit = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { code, ...init }));
const noop: object = new Proxy(() => noop, { get: () => noop, apply: () => noop });
const fake = <T extends object>(own: Record<string, unknown>): T => new Proxy(own, { get: (o, k) => (k in o ? o[k as string] : noop) }) as T;

const entry: SongEntry = {
  id: 'Vospi/Tsugaru',
  pack: 'Vospi',
  path: 'Vospi/Tsugaru',
  file: 'song.sm',
  title: 'Tsugaru 180',
  artist: 'Vospi',
  musicFile: 'music.mp3',
  previewStart: 10,
  previewLength: 12,
  bpmMin: 120,
  bpmMax: 120,
  timing: { beat0Ms: 0, bpms: [{ beat: 0, bpm: 120 }], stops: [], delays: [] },
  charts: [{ difficulty: 'Hard', level: 11, steps: 500 }],
};

const fakeBuffer = (durationSec = 40): AudioBuffer => {
  const length = 4000;
  const ch = Float32Array.from({ length }, (_, i) => Math.sin(i * 0.2) * (i > 2000 ? 1 : 0.25));
  return { duration: durationSec, length, numberOfChannels: 1, sampleRate: 100, getChannelData: () => ch } as unknown as AudioBuffer;
};

describe('waveformEnvelope', () => {
  it('computes peak-normalized RMS bins across the audio buffer', () => {
    const bins = waveformEnvelope(fakeBuffer(), 8);
    expect(bins).toHaveLength(8);
    expect(Math.max(...bins)).toBeCloseTo(1, 5);
    expect(bins[0]!).toBeLessThan(bins[6]!);
  });

  it('handles empty buffers cleanly', () => {
    const empty = { length: 0, getChannelData: () => new Float32Array(0) } as unknown as AudioBuffer;
    expect(waveformEnvelope(empty, 8)).toEqual([]);
  });
});

describe('beat grid helpers', () => {
  const grid = (bpm: number, n = 100) => Array.from({ length: n }, (_, i) => ({ time: (i * 60000) / bpm }));

  it('nearestBeat gives the closest beat and the signed distance to it', () => {
    const beats = grid(120);
    expect(nearestBeat(beats, 970)).toEqual({ index: 2, dev: -30 });
    expect(nearestBeat(beats, 1040)).toEqual({ index: 2, dev: 40 });
    expect(nearestBeat(beats, -80)).toEqual({ index: 0, dev: -80 });
    expect(nearestBeat(beats, 49_500 + 120)).toEqual({ index: 99, dev: 120 });
    expect(nearestBeat([], 500)).toBeNull();
  });

  it('measureLoopMs keeps the loop to whole measures, as close to the target as the grid allows', () => {
    // 120 BPM: 4 measures are exactly 8 s
    expect(measureLoopMs(grid(120), 10_000, 8000)).toBe(8000);
    // 140 BPM: 5 measures (8571 ms) are closer to 8 s than 4 (6857 ms)
    expect(measureLoopMs(grid(140), 10_000, 8000)).toBeCloseTo((20 * 60000) / 140, 6);
    // Past the end of the grid there is nothing to snap to
    expect(measureLoopMs(grid(120, 10), 4000, 8000)).toBe(8000);
  });

  it('passVerdict: scattered taps are not trusted, a median within 5 ms is in sync', () => {
    expect(passVerdict({ median: -30, spread: 9 })).toBe('off');
    expect(passVerdict({ median: 5, spread: 9 })).toBe('centered');
    expect(passVerdict({ median: 1, spread: 25 })).toBe('noisy');
  });
});

describe('SongSyncScreen', () => {
  let screen: SongSyncScreen;
  let onDone: ReturnType<typeof vi.fn>;
  let rafCb: FrameRequestCallback | null = null;
  /** Opens it on a song the player has given this offset */
  const show = (song: SongEntry, offsetMs: number, settings: Settings) => {
    setSongOffset(song.id, offsetMs);
    return screen.show(song, 'Hard', settings);
  };

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    document.body.innerHTML = '';
    rafCb = null;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafCb = cb;
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    audio.loadMusic.mockResolvedValue(fakeBuffer(40));
    audio.songTimeAt.mockReturnValue(10000);
    audio.scheduledSongTimeMs.mockReturnValue(10000);
    onDone = vi.fn();
    screen = new SongSyncScreen(document.body, { onDone });
  });

  afterEach(() => {
    key('Escape');
    vi.unstubAllGlobals();
  });

  it('loops from previewStart, schedules 1-2-3-4 beat claps, nudges live without stopping music, and saves on Enter', async () => {
    await show(entry, -50, DEFAULT_SETTINGS);

    expect(audio.play).toHaveBeenCalledWith(10000, 40);
    // First tick at 10000 ms (beat 20 = 10000 ms, downbeat; with -50 ms offset => 9950 < 10000 so next beat is 21 = 10500 - 50 = 10450)
    audio.scheduledSongTimeMs.mockReturnValue(10200);
    rafCb!(0);
    expect(audio.scheduleAt).toHaveBeenCalledWith('assist-clap', 10450, 0.62);

    // Nudge -5 ms with [, -1 ms with Shift+[ -> clears queued claps only (music stays running)
    audio.scheduleAt.mockClear();
    key('BracketLeft');
    key('BracketLeft', { shiftKey: true });
    expect(audio.clearScheduled).toHaveBeenCalledTimes(2);
    expect(audio.stopSong).not.toHaveBeenCalled();
    expect(document.querySelector('.calib-nudge-val b')!.textContent).toBe('-56 ms');

    // Rescheduled beat lands at 10500 - 56 = 10444 ms
    rafCb!(16);
    expect(audio.scheduleAt).toHaveBeenCalledWith('assist-clap', 10444, 0.62);

    // Space mutes claps; Space again unmutes
    audio.scheduleAt.mockClear();
    key('Space');
    expect(document.querySelector('.sync-clap-state')!.textContent).toBe('CLAPS MUTED');
    rafCb!(32);
    expect(audio.scheduleAt).not.toHaveBeenCalled();
    key('Space');
    expect(document.querySelector('.sync-clap-state')!.textContent).toBe('1-2-3-4 BEAT CLAPS');

    // ArrowRight shifts loop forward by 8 s
    audio.play.mockClear();
    key('ArrowRight');
    expect(audio.play).toHaveBeenCalledWith(18000, 40);

    // Enter saves -56 ms
    key('Enter');
    expect(onDone).toHaveBeenCalledWith(-56);
    expect(audio.stopSong).toHaveBeenCalledOnce();
  });

  it('untouched, it saves nothing: an offset nobody chose would outrank the one the audio calls for', async () => {
    await show(entry, -56, DEFAULT_SETTINGS);
    key('Enter');
    expect(onDone).toHaveBeenCalledWith(null);
  });

  it('a song not read yet is read first, and starts from what its audio calls for', async () => {
    vi.mocked(loadSong).mockResolvedValueOnce({ id: entry.id, charts: [], timing: entry.timing } as unknown as Song);
    syncedSongs.read.mockImplementationOnce(async () => saveSongSync(entry.id, { ms: 9, sure: true, size: 1, timing: 0 }));
    await screen.show(entry, 'Hard', DEFAULT_SETTINGS);
    expect(document.querySelector('.calib-nudge-val b')!.textContent).toBe('+9 ms');
    expect(document.querySelector('.sync-was')!.textContent).toBe('unchanged');
    expect(document.querySelector('[data-act="reset"]')!.textContent).toBe('0 Reset +9 ms');
    expect(document.querySelector('.calib-readout')!.textContent).toContain('this song calls for +9 ms');
  });

  it('0 resets offset to 0 ms and Esc cancels without saving', async () => {
    await show(entry, -56, DEFAULT_SETTINGS);
    key('Digit0');
    expect(document.querySelector('.calib-nudge-val b')!.textContent).toBe('0 ms');
    expect(document.querySelector('.sync-was')!.textContent).toBe('was -56 ms');
    key('Escape');
    expect(onDone).toHaveBeenCalledWith(null);
  });

  it('loops whole measures and restarts one play() lead before the end, on the scheduling clock', async () => {
    const bpm = 140;
    await show({ ...entry, bpmMin: bpm, bpmMax: bpm, timing: { beat0Ms: 0, bpms: [{ beat: 0, bpm }], stops: [], delays: [] } }, 0, DEFAULT_SETTINGS);
    expect(audio.play).toHaveBeenCalledTimes(1);
    const loopEnd = 10_000 + (20 * 60000) / bpm;

    audio.scheduledSongTimeMs.mockReturnValue(loopEnd - 31);
    rafCb!(0);
    expect(audio.play).toHaveBeenCalledTimes(1);

    audio.scheduledSongTimeMs.mockReturnValue(loopEnd - 30);
    rafCb!(16);
    expect(audio.play).toHaveBeenCalledTimes(2);
    expect(audio.play).toHaveBeenLastCalledWith(10_000, 40);
  });

  describe('Tap and Check steps', () => {
    const GLOBAL = 20;
    const keys = ['ArrowLeft', 'ArrowDown', 'ArrowUp', 'ArrowRight', 'KeyS', 'KeyL'];
    const $ = (sel: string) => document.querySelector(sel) as HTMLElement;
    const progress = () => $('.calib-progress-fill').style.transform;
    /** A press heard at this song time, through the gameplay input queue */
    const tap = (heardMs: number, i = 0) => {
      const code = keys[i % keys.length]!;
      audio.songTimeAt.mockReturnValue(heardMs);
      key(code);
      window.dispatchEvent(new KeyboardEvent('keyup', { code }));
      rafCb!(0);
    };
    /** One pass of taps `ms` off the grid on average. The grid is at 120 BPM, heard at chart time + global + song offset */
    const pass = (ms: number, songOffset: number, scatter = 6) => {
      for (let i = 0; i < PASS_TAPS; i++) tap(11_000 + i * 500 + GLOBAL + songOffset + ms + ((i % 3) - 1) * scatter, i);
    };

    it('Tap measures blind: no claps, no arrows, no tap shown until the pass ends, then one key applies the correction', async () => {
      await show(entry, -50, { ...DEFAULT_SETTINGS, offsetMs: GLOBAL });
      key('Digit2');
      expect($('.sync-step.on').dataset.mode).toBe('tap');
      expect($('.sync-tap').classList.contains('hidden')).toBe(false);
      expect($('.calib-preview').classList.contains('hidden')).toBe(true);
      expect($('.sync-clap-state').textContent).toBe('CLAPS OFF');

      // Nothing follows the grid: no clap is scheduled, and the arrows are taps instead of loop moves
      audio.scheduleAt.mockClear();
      audio.play.mockClear();
      audio.scheduledSongTimeMs.mockReturnValue(10_200);
      rafCb!(0);
      expect(audio.scheduleAt).not.toHaveBeenCalled();

      // A press in the first 600 ms of a lap (the seam) stays out of the pass
      tap(10_300);
      expect(progress()).toBe('scaleX(0)');

      // 23 taps, 30 ms early: counted, but nowhere on screen
      for (let i = 0; i < PASS_TAPS - 1; i++) tap(11_000 + i * 500 + GLOBAL - 50 - 30 + ((i % 3) - 1) * 6, i);
      expect(progress()).toBe(`scaleX(${(PASS_TAPS - 1) / PASS_TAPS})`);
      expect(document.querySelectorAll('.sync-dot')).toHaveLength(0);
      expect($('.sync-track-note').textContent).toContain('hidden until the pass ends');
      expect(document.querySelector('[data-act="propose"]')).toBeNull();
      expect(audio.play).not.toHaveBeenCalled();

      // The 24th ends the pass on a chime, shows the taps and proposes -30 ms
      audio.play1.mockClear();
      tap(11_000 + 23 * 500 + GLOBAL - 50 - 30);
      expect(audio.play1).toHaveBeenCalledWith('ui-select');
      expect(document.querySelectorAll('.sync-dot')).toHaveLength(PASS_TAPS);
      expect($('.sync-pass').dataset.verdict).toBe('off');
      expect($('.sync-pass b').textContent).toBe('-30 ms');
      expect($('.sync-proposal').textContent).toContain('30 ms early');
      expect($('[data-act="propose"]').textContent).toContain('Set offset to -80 ms');
      // Proposed, not applied
      expect($('.calib-nudge-val b').textContent).toBe('-50 ms');

      key('KeyO');
      expect($('.calib-nudge-val b').textContent).toBe('-80 ms');
      expect($('.sync-step.on').dataset.mode).toBe('check');
      expect($('.calib-preview').classList.contains('hidden')).toBe(false);
      expect($('.sync-tap').classList.contains('hidden')).toBe(true);

      // Check at the new offset: hits land on the grid, the pass confirms and proposes nothing
      pass(2, -80);
      const chips = document.querySelectorAll<HTMLElement>('.sync-pass');
      expect(chips).toHaveLength(2);
      expect(chips[1]!.dataset.verdict).toBe('centered');
      expect($('.calib-readout').textContent).toContain('Locked in');
      expect(document.querySelector('[data-act="propose"]')).toBeNull();

      key('Enter');
      expect(onDone).toHaveBeenCalledWith(-80);
    });

    it('a pass with arrows never proposes an offset, and says it is the player when the blind pass was centered', async () => {
      await show(entry, 0, { ...DEFAULT_SETTINGS, offsetMs: GLOBAL });
      key('Digit3');
      pass(-14, 0);
      expect($('.sync-pass').dataset.verdict).toBe('off');
      expect($('.calib-readout').textContent).toContain('With arrows you hit 14 ms early');
      expect($('.calib-readout').textContent).toContain('measure it in step');
      expect(document.querySelector('[data-act="propose"]')).toBeNull();
      key('KeyO');
      expect($('.calib-nudge-val b').textContent).toBe('0 ms');

      key('Digit2');
      pass(1, 0);
      expect($('.calib-readout').textContent).toContain('In sync by ear');
      key('Digit3');
      pass(-14, 0);
      expect($('.calib-readout').textContent).toContain('that is you, not the song');
    });

    it('on a song in sync the taps are the hand, and it comes off the other songs', async () => {
      const at = { ...DEFAULT_SETTINGS, offsetMs: GLOBAL };
      const other = { ...entry, id: 'P/Other' };
      await show(other, 0, at);
      key('Digit2');
      expect($('.calib-readout').textContent).toContain('One pass on a ✓ song first');
      key('Escape');

      // Played 21 ms later than its audio calls for: the taps land 3 ms early on that grid, 18 ms late on the music
      saveSongSync(entry.id, { ms: 9, sure: true, size: 1, timing: 0 });
      await show(entry, 30, at);
      key('Digit2');
      expect($('.calib-readout').textContent).toBe('');
      // Too scattered to tell a hand
      pass(-3, 30, 60);
      expect(getHand(GLOBAL)).toBeNull();
      pass(-3, 30);
      expect(getHand(GLOBAL)).toBe(18);
      expect($('.calib-readout').textContent).toContain('your hand, 18 ms late');
      expect($('.calib-readout').textContent).toContain('puts the arrows back on its beat (+9 ms)');
      expect($('.sync-pass:last-child').textContent).toBe('Tap+18 msyour hand');
      key('Digit0');
      pass(18, 9);
      expect($('.calib-readout').textContent).toContain('your hand, 18 ms late');
      expect(document.querySelector('[data-act="propose"]')).toBeNull();
      key('KeyO');
      expect($('.calib-nudge-val b').textContent).toBe('+9 ms');
      key('Escape');

      await show(other, 0, at);
      key('Digit2');
      pass(48, 0);
      expect($('.sync-pass b').textContent).toBe('+30 ms');
      expect($('.sync-proposal').textContent).toContain('your own +18 ms taken off');
      expect($('[data-act="propose"]').textContent).toContain('Set offset to +30 ms');
      key('Escape');

      // Calibrated again, the hand is to be told again
      await show(other, 0, { ...at, offsetMs: GLOBAL + 5 });
      key('Digit2');
      expect($('.calib-readout').textContent).toContain('One pass on a ✓ song first');
    });

    it('Check counts from the center of the judge, like a song', async () => {
      await show(entry, 0, { ...DEFAULT_SETTINGS, offsetMs: GLOBAL, judgeMs: -11 });
      key('Digit3');
      pass(-11, 0);
      expect($('.sync-pass b').textContent).toBe('0 ms');
      key('Digit2');
      pass(0, 0);
      expect($('.sync-pass:last-child b').textContent).toBe('0 ms');
    });

    it('Check draws the reds ahead, and has them wait on the receptor like a song', async () => {
      await show(entry, 0, { ...DEFAULT_SETTINGS, offsetMs: GLOBAL, eyeMs: 5 });
      key('Digit3');
      const nearest = (heardMs: number) => {
        audio.songTimeAt.mockReturnValue(heardMs + GLOBAL);
        rafCb!(0);
        return (drawn.mock.lastCall![0] as { arrows: number[] }).arrows.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a));
      };
      // 20 ms for the screen, 5 for the eyes
      expect(nearest(11_940)).toBe(35);
      expect([nearest(11_980), nearest(12_000), nearest(12_010)]).toEqual([0, 0, -10]);
    });

    it('scattered taps are not turned into a correction, and a nudge restarts the pass', async () => {
      await show(entry, 0, { ...DEFAULT_SETTINGS, offsetMs: GLOBAL });
      key('Digit2');
      pass(-30, 0, 60);
      expect($('.sync-pass').dataset.verdict).toBe('noisy');
      expect($('.calib-readout').textContent).toContain('Too scattered');
      expect(document.querySelector('[data-act="propose"]')).toBeNull();

      for (let i = 0; i < 5; i++) tap(11_000 + i * 500 + GLOBAL, i);
      expect(progress()).toBe(`scaleX(${5 / PASS_TAPS})`);
      key('BracketRight');
      expect(progress()).toBe('scaleX(0)');
      // The reading was taken at 0 ms: it says nothing of +5 ms
      expect($('.calib-readout').textContent).toContain('No reading at this offset yet');
    });
  });
});

describe('Sync song option & live gameplay manual nudging', () => {
  it('Sync song is declared on U under Timing and triggers onSongSync from song select', () => {
    expect(PANEL_GROUPS.find((g) => g.title === 'Timing')?.ids).toContain('songsync');
    expect(optionForKey({ code: 'KeyU', shiftKey: false })).toEqual({ id: 'songsync', dir: 1 });
    expect(OPTIONS.songsync.solo).toBe(true);

    document.body.innerHTML = '';
    const onSongSync = vi.fn();
    const select = new SongSelectScreen(document.body, DEFAULT_SETTINGS, {
      onPlay: vi.fn(),
      onCalibrate: vi.fn(),
      onSongSync,
      onPadSetup: vi.fn(),
      onSettings: vi.fn(),
      onJukebox: vi.fn(),
      onArcade: vi.fn(),
      onProgress: vi.fn(),
    });
    select.show([entry], DEFAULT_SETTINGS);
    key('KeyU');
    expect(onSongSync).toHaveBeenCalledWith(entry, 'Hard');
    select.hide();
  });

  it('GameController.setSongOffset and live assistTick toggle reschedule claps and pulse the HUD badge', async () => {
    vi.clearAllMocks();
    let frameCb: FrameRequestCallback | null = null;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      frameCb = cb;
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const hud = { show: vi.fn(), setBadge: vi.fn(), update: vi.fn() };
    const playfieldUpdate = vi.fn();
    const note: Note = { id: 0, time: 2000, beat: 4, lane: 0, direction: DIRECTIONS[0]!, type: 'tap', quant: 4 };
    const chart: Chart = { difficulty: 'Hard', level: 10, notes: [note], timing: { beat0Ms: 0, bpms: [{ beat: 0, bpm: 120 }], stops: [], delays: [] } };
    const song: Song = { id: 'Vospi/Tsugaru', title: 'Tsugaru', artist: 'Vospi', bpm: 120, musicFile: '', previewStart: 0, previewLength: 0, charts: [chart], timing: chart.timing, silent: true };
    const stage = fake<Stage>({
      laneScreenSpan: () => [0.3, 0.7],
      receptorScreenY: () => 0.2,
      size: { width: 800, height: 600 },
      playfield: fake({ update: playfieldUpdate }),
    });
    const game = new GameController(stage, fake<Hud>(hud), { ...DEFAULT_SETTINGS, assistTick: false });
    await game.start(song, chart, { autoplay: false, multiplayer: false, songOffsetMs: 0 });

    // Turn on Assist Tick mid-song (T)
    audio.scheduledSongTimeMs.mockReturnValue(1800);
    audio.songTimeAt.mockReturnValue(1800);
    game.setSettings({ ...DEFAULT_SETTINGS, assistTick: true });
    frameCb!(1800);
    expect(audio.scheduleAt).toHaveBeenCalledWith('assist-clap', 2000, 0.8);

    // Live manual nudge (Shift+[) to -55 ms clears queued claps, pulses badge, and reschedules at 1945 ms
    audio.scheduleAt.mockClear();
    game.setSongOffset(-55);
    expect(audio.clearScheduled).toHaveBeenCalled();
    expect(hud.setBadge).toHaveBeenCalledWith('SONG −55ms', true);
    frameCb!(1816);
    expect(audio.scheduleAt).toHaveBeenCalledWith('assist-clap', 1945, 0.8);

    game.stop();
    vi.unstubAllGlobals();
  });
});
