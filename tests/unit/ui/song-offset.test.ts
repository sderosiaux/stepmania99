import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Per-song chart sync offset: storage validation, gameplay clock & Assist Tick,
// results screen suggestion/reset, and song-select display/nudging.

const audio = vi.hoisted(() => ({
  unlock: vi.fn(async () => {}),
  stopPreview: vi.fn(),
  stopMenuMusic: vi.fn(),
  playMenuMusic: vi.fn(),
  playPreview: vi.fn(async () => false),
  cancelPreviewLoad: vi.fn(),
  setVolumes: vi.fn(),
  loadSfx: vi.fn(async () => {}),
  loadMusic: vi.fn(),
  songDurationMs: 10000,
  setSong: vi.fn(),
  play: vi.fn(),
  sync: vi.fn(),
  songTimeAt: vi.fn(() => -3000),
  scheduledSongTimeMs: vi.fn(() => -3000),
  scheduleAt: vi.fn(),
  scheduleCountdown: vi.fn(),
  play1: vi.fn(),
  stun: vi.fn(),
  mood: vi.fn(),
  speechMs: vi.fn(() => 1000),
  stopVoice: vi.fn(),
  tapeStop: vi.fn(),
  fadeOut: vi.fn(),
  stopSong: vi.fn(),
  pause: vi.fn(),
}));
vi.mock('../../../src/audio', () => ({ audio }));
vi.mock('../../../src/ui/chart-stats', () => ({ chartStats: () => ({ startMs: 0, endMs: 1000, density: [], durationSec: 1, radar: [0, 0, 0, 0, 0], jumps: 0, holds: 0, rolls: 0, mines: 0, avgNps: 0, peakNps: 0 }) }));
vi.mock('../../../src/ui/dom', async (real) => {
  const noop: object = new Proxy(() => noop, { get: () => noop, apply: () => noop });
  return { ...(await real<typeof import('../../../src/ui/dom')>()), fitCanvas: () => ({ ctx: noop, w: 100, h: 50 }), toast: vi.fn() };
});
vi.mock('../../../src/core/loader', () => ({
  assetUrl: () => null,
  songDir: () => '/songs/P/Song',
  loadSong: vi.fn(() => new Promise(() => {})),
}));

import { getSongOffset, getSongOffsets, setSongOffset, SONG_OFFSET_LIMIT_MS } from '../../../src/ui/storage';
import { GameController } from '../../../src/core/game';
import { ResultsScreen } from '../../../src/ui/results';
import { SongSelectScreen } from '../../../src/ui/song-select';
import { optionForKey } from '../../../src/ui/options';
import { DEFAULT_SETTINGS, DIRECTIONS, type Chart, type Note, type ResultsData, type Song } from '../../../src/types';
import type { Stage } from '../../../src/render/stage';
import type { Hud } from '../../../src/render/hud';
import type { SongEntry } from '../../../src/core/manifest';

const KEY = 'sm99.song-offsets.v1';
const noop: object = new Proxy(() => noop, { get: () => noop, apply: () => noop });
const fake = <T extends object>(own: Record<string, unknown>): T => new Proxy(own, { get: (o, k) => (k in o ? o[k as string] : noop) }) as T;

describe('per-song offset storage', () => {
  beforeEach(() => localStorage.clear());

  it('defaults to 0 and keeps non-zero rounded values clamped to ±300 ms', () => {
    expect(getSongOffset('P/Song')).toBe(0);
    expect(setSongOffset('P/Song', -56.4)).toBe(-56);
    expect(getSongOffset('P/Song')).toBe(-56);
    expect(setSongOffset('P/High', 999)).toBe(SONG_OFFSET_LIMIT_MS);
    expect(setSongOffset('P/Low', -999)).toBe(-SONG_OFFSET_LIMIT_MS);
    expect(getSongOffsets()).toEqual({ 'P/Song': -56, 'P/High': 300, 'P/Low': -300 });
  });

  it('removes the entry when reset to 0', () => {
    setSongOffset('P/Song', -45);
    expect(setSongOffset('P/Song', 0)).toBe(0);
    expect(getSongOffsets()).toEqual({});
  });

  it('ignores malformed saved data and invalid entries', () => {
    localStorage.setItem(KEY, '{broken');
    expect(getSongOffsets()).toEqual({});
    localStorage.setItem(KEY, JSON.stringify([-50, 20]));
    expect(getSongOffsets()).toEqual({});
    localStorage.setItem(KEY, JSON.stringify({ ok: -42, zero: 0, bad: 'nope', nan: null, huge: 500 }));
    expect(getSongOffsets()).toEqual({ ok: -42, huge: 300 });
  });
});

describe('GameController per-song offset', () => {
  let frameCb: FrameRequestCallback | null = null;
  let hud: Record<'show' | 'update' | 'judgment', ReturnType<typeof vi.fn>>;
  let game: GameController;

  beforeEach(() => {
    vi.clearAllMocks();
    frameCb = null;
    hud = { show: vi.fn(), update: vi.fn(), judgment: vi.fn() };
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      frameCb = cb;
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
  });

  afterEach(() => {
    game?.stop();
    vi.unstubAllGlobals();
  });

  it('applies songOffsetMs to visuals, Assist Tick and HUD badge while global offset leaves Assist Tick alone', async () => {
    const note: Note = { id: 0, time: 1000, beat: 2, lane: 0, direction: DIRECTIONS[0]!, type: 'tap', quant: 4 };
    const chart: Chart = { difficulty: 'Hard', level: 10, notes: [note], timing: { beat0Ms: 0, bpms: [{ beat: 0, bpm: 120 }], stops: [], delays: [] } };
    const song: Song = { id: 'P/Song', title: 'S', artist: 'A', bpm: 120, musicFile: '', previewStart: 0, previewLength: 0, charts: [chart], timing: chart.timing, silent: true };
    const playfieldUpdate = vi.fn();
    const stage = fake<Stage>({
      laneScreenSpan: () => [0.3, 0.7],
      receptorScreenY: () => 0.2,
      size: { width: 800, height: 600 },
      playfield: fake({ update: playfieldUpdate }),
    });
    game = new GameController(stage, fake<Hud>(hud), { ...DEFAULT_SETTINGS, offsetMs: -100, assistTick: true });
    await game.start(song, chart, { autoplay: false, multiplayer: false, rate: 0.5, songOffsetMs: -56 });

    expect(hud.show.mock.calls[0]![2]).toBe('0.5× · SONG −56ms');

    // Visual songTime subtracts global * rate + songOffsetMs = (-100 * 0.5) + (-56) = -106
    audio.songTimeAt.mockReturnValue(894);
    audio.scheduledSongTimeMs.mockReturnValue(900);
    frameCb!(0);
    expect(playfieldUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ songTime: 1000 }));
    // Assist Tick shifts only by songOffsetMs (-56), never by global offset (-100)
    expect(audio.scheduleAt).toHaveBeenCalledWith('assist-clap', 944, 0.8);
  });
});

describe('ResultsScreen per-song offset suggestion', () => {
  const direction = { count: 0, avgTiming: 0 };
  const makeRun = (over: Partial<ResultsData> = {}): ResultsData =>
    ({
      song: { id: 'P/Tsugaru', title: 'Tsugaru', artist: 'Vospi' },
      chart: { difficulty: 'Hard', level: 11 },
      score: 950000,
      exScore: 100,
      maxExScore: 120,
      grade: 'AA',
      maxCombo: 50,
      judgmentCounts: { marvelous: 50, perfect: 0, great: 0, good: 0, boo: 0, miss: 0 },
      holdCounts: { ok: 0, ng: 0 },
      minesHit: 0,
      totalNotes: 50,
      percentage: 95,
      failed: false,
      isFullCombo: false,
      offsets: new Array(50).fill(-56),
      hits: [],
      errors: [],
      lossCurve: [],
      rate: 1,
      lifeHistory: [],
      finalLife: 100,
      directionStats: { left: direction, down: direction, up: direction, right: direction },
      autoplay: false,
      handsRemoved: 0,
      globalOffsetMs: -109,
      songOffsetMs: 0,
      ...over,
    }) as unknown as ResultsData;

  let screen: ResultsScreen;
  let onApplySongOffset: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '';
    onApplySongOffset = vi.fn();
    screen = new ResultsScreen(document.body, { onContinue: vi.fn(), onRetry: vi.fn(), onApplySongOffset });
  });

  afterEach(() => screen.hide());

  it('O adjusts this song offset without touching global offset, scaling by rate', () => {
    // At 0.5x rate, -40 ms real = -20 ms song time
    screen.show(makeRun({ rate: 0.5, offsets: new Array(50).fill(-40), songOffsetMs: -10 }), false, false);
    const suggest = document.querySelector('.res-suggest')!;
    expect(suggest.textContent).toContain('Set this song’s offset to -30 ms');
    expect(suggest.textContent).toContain('global stays -109 ms');

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyO' }));
    expect(onApplySongOffset).toHaveBeenCalledWith('P/Tsugaru', -30);
    expect(document.querySelector('.res-song-off')!.textContent).toBe('-30 ms');
  });

  it('shows active song offset and lets the player reset it to 0 ms', () => {
    screen.show(makeRun({ offsets: new Array(50).fill(0), songOffsetMs: -56 }), false, false);
    expect(document.querySelector('.res-offset-meta')!.textContent).toContain('global -109 ms · song -56 ms');
    document.querySelector<HTMLButtonElement>('[data-act="reset-song-offset"]')!.click();
    expect(onApplySongOffset).toHaveBeenCalledWith('P/Tsugaru', 0);
    expect(document.querySelector('.res-song-off')).toBeNull();
  });
});

describe('SongSelectScreen per-song offset display and Shift+[ / ]', () => {
  const entry: SongEntry = {
    id: 'Vospi/Tsugaru',
    pack: 'Vospi',
    path: 'Vospi/Tsugaru',
    file: 'song.sm',
    title: 'Tsugaru 180',
    artist: 'Vospi',
    musicFile: 'music.mp3',
    previewStart: 0,
    previewLength: 10,
    bpmMin: 180,
    bpmMax: 180,
    timing: { beat0Ms: 81, bpms: [{ beat: 0, bpm: 180 }], stops: [], delays: [] },
    charts: [{ difficulty: 'Hard', level: 11, steps: 500 }],
  };

  let select: SongSelectScreen;

  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '';
    vi.clearAllMocks();
    select = new SongSelectScreen(document.body, DEFAULT_SETTINGS, {
      onPlay: vi.fn(),
      onCalibrate: vi.fn(),
      onPadSetup: vi.fn(),
      onSettings: vi.fn(),
      onJukebox: vi.fn(),
      onArcade: vi.fn(),
    });
  });

  afterEach(() => select.hide());

  it('Shift+[ / ] is reserved for per-song offset, not global offset', () => {
    expect(optionForKey({ code: 'BracketLeft', shiftKey: true })).toBeNull();
    expect(optionForKey({ code: 'BracketRight', shiftKey: true })).toBeNull();
    expect(optionForKey({ code: 'BracketLeft', shiftKey: false })).toEqual({ id: 'offset', dir: -1 });
  });

  it('shows the saved offset on the wheel and detail card and supports stepping and resetting', () => {
    setSongOffset(entry.id, -55);
    select.show([entry], { ...DEFAULT_SETTINGS, offsetMs: -109 });

    expect(document.querySelector('.wi-offset')!.textContent).toBe(' · -55ms');
    expect(document.querySelector('.meta-song-offset b')!.textContent).toBe('-55 ms');

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'BracketLeft', shiftKey: true }));
    expect(getSongOffset(entry.id)).toBe(-60);
    expect(document.querySelector('.meta-song-offset b')!.textContent).toBe('-60 ms');
    expect(document.querySelector('.wi-offset')!.textContent).toBe(' · -60ms');

    document.querySelector<HTMLButtonElement>('.meta-song-offset [data-reset]')!.click();
    expect(getSongOffset(entry.id)).toBe(0);
    expect(document.querySelector('.meta-song-offset')!.classList.contains('hidden')).toBe(true);
    expect(document.querySelector('.wi-offset')!.classList.contains('hidden')).toBe(true);
  });
});
