import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Per-song chart sync offset: storage validation, gameplay clock & Assist Tick,
// results screen reset, and song-select display/nudging. And the center of the
// judge, which is not an offset: it follows the player and moves nothing else.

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
const log = vi.hoisted(() => ({ runs: [] as HitRun[] }));
vi.mock('../../../src/ui/hit-log', () => ({ lastRuns: async (count: number, wanted: (run: HitRun) => boolean) => log.runs.filter(wanted).slice(0, count) }));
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

import { getHand, getHidden, getSongOffset, getSongOffsets, learnHand, saveHidden, saveSongSync, setSongOffset, SONG_OFFSET_LIMIT_MS } from '../../../src/ui/storage';
import { GameController } from '../../../src/core/game';
import { ResultsScreen } from '../../../src/ui/results';
import { SongSelectScreen } from '../../../src/ui/song-select';
import { OPTIONS, optionForKey, stepOption } from '../../../src/ui/options';
import type { HitRun } from '../../../src/ui/hit-log';
import { DEFAULT_SETTINGS, DIRECTIONS, JUDGE_LIMIT_MS, type Chart, type Note, type ResultsData, type Song } from '../../../src/types';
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
    expect(getSongOffsets()).toEqual({ ok: -42, zero: 0, huge: 300 });
    for (const broken of ['{broken', '[1]', JSON.stringify({ 'P/Song': [9, 1], 'P/Other': [9, 1, 'x', 0], 'P/Third': null })]) {
      localStorage.setItem('sm99.sync.v1', broken);
      expect(getSongOffset('P/Song')).toBe(0);
    }
  });
});

describe('what else is remembered, when it makes no sense', () => {
  beforeEach(() => localStorage.clear());

  it('the hand on music', () => {
    for (const broken of ['{broken', '{}', '[-4]', '[-4,"x"]', '[-4,null]', '[-4,18,1e999]']) {
      localStorage.setItem('sm99.hand.v1', broken);
      expect(getHand(-4)).toBeNull();
    }
    for (const ms of [10, 18, 20, 22, 90, 16]) learnHand(-4, ms);
    // The middle one of the last five, at this global offset and no other
    expect([getHand(-4), getHand(0)]).toEqual([20, null]);
  });

  it('the longest without arrows', () => {
    for (const broken of ['{broken', '[]', '{"P/S::Hard":"x"}', '{"P/S::Hard":null}']) {
      localStorage.setItem('sm99.hidden.v1', broken);
      expect(getHidden('P/S', 'Hard')).toBe(0);
    }
    saveHidden('P/S', 'Hard', 350);
    expect([getHidden('P/S', 'Hard'), getHidden('P/S', 'Easy')]).toEqual([350, 0]);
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
    game = new GameController(stage, fake<Hud>(hud), { ...DEFAULT_SETTINGS, arrowsAhead: false, offsetMs: -100, assistTick: true });
    await game.start(song, chart, { autoplay: false, multiplayer: false, rate: 0.5, songOffsetMs: -56, ownOffset: true });

    expect(hud.show.mock.calls[0]![2]).toBe('0.5× · SONG −56ms');

    // Visual songTime subtracts global * rate + songOffsetMs = (-100 * 0.5) + (-56) = -106
    audio.songTimeAt.mockReturnValue(894);
    audio.scheduledSongTimeMs.mockReturnValue(900);
    frameCb!(0);
    expect(playfieldUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ songTime: 1000 }));
    // Assist Tick shifts only by songOffsetMs (-56), never by global offset (-100)
    expect(audio.scheduleAt).toHaveBeenCalledWith('assist-clap', 944, 0.8);
  });

  it('centers the judge where the player hits: the press counts for it, the picture does not move', async () => {
    const note: Note = { id: 0, time: 1000, beat: 2, lane: 0, direction: DIRECTIONS[0]!, type: 'tap', quant: 4 };
    const chart: Chart = { difficulty: 'Hard', level: 10, notes: [note], timing: { beat0Ms: 0, bpms: [{ beat: 0, bpm: 120 }], stops: [], delays: [] } };
    const song: Song = { id: 'P/Song', title: 'S', artist: 'A', bpm: 120, musicFile: '', previewStart: 0, previewLength: 0, charts: [chart], timing: chart.timing, silent: true };
    const update = vi.fn();
    const stage = fake<Stage>({ laneScreenSpan: () => [0.3, 0.7], receptorScreenY: () => 0.2, size: { width: 800, height: 600 }, playfield: fake({ update }) });
    /** A press 10 ms of music before the arrow, at half rate: 20 ms early for the player */
    const press = async (judgeMs: number) => {
      hud.judgment.mockClear();
      audio.songTimeAt.mockReturnValue(-3000);
      game = new GameController(stage, fake<Hud>(hud), { ...DEFAULT_SETTINGS, arrowsAhead: false, judgeMs });
      await game.start(song, chart, { autoplay: false, multiplayer: false, rate: 0.5 });
      audio.songTimeAt.mockReturnValue(990);
      for (const type of ['keydown', 'keyup']) window.dispatchEvent(new KeyboardEvent(type, { code: 'ArrowLeft' }));
      frameCb!(0);
      game.stop();
      return { drawnAt: update.mock.lastCall![0].songTime as number, late: hud.judgment.mock.calls[0]![1] as number };
    };
    expect(await press(0)).toEqual({ drawnAt: 990, late: -20 });
    expect(await press(-11)).toEqual({ drawnAt: 990, late: -9 });
    expect(await press(30)).toEqual({ drawnAt: 990, late: -50 });
  });

  it('an autoplay hits on the arrow, wherever the player does', async () => {
    const note: Note = { id: 0, time: 1000, beat: 2, lane: 0, direction: DIRECTIONS[0]!, type: 'tap', quant: 4 };
    const chart: Chart = { difficulty: 'Hard', level: 10, notes: [note], timing: { beat0Ms: 0, bpms: [{ beat: 0, bpm: 120 }], stops: [], delays: [] } };
    const song: Song = { id: 'P/Song', title: 'S', artist: 'A', bpm: 120, musicFile: '', previewStart: 0, previewLength: 0, charts: [chart], timing: chart.timing, silent: true };
    game = new GameController(fake<Stage>({ laneScreenSpan: () => [0.3, 0.7], receptorScreenY: () => 0.2, size: { width: 800, height: 600 } }), fake<Hud>(hud), { ...DEFAULT_SETTINGS, arrowsAhead: false, judgeMs: -35 });
    await game.start(song, chart, { autoplay: true, multiplayer: false });
    audio.songTimeAt.mockReturnValue(990);
    frameCb!(0);
    expect(hud.judgment).not.toHaveBeenCalled();
    audio.songTimeAt.mockReturnValue(1000);
    frameCb!(0);
    expect(hud.judgment).toHaveBeenCalledOnce();
  });
});

describe('ResultsScreen song offset and center of the judge', () => {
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
  const onApplySongOffset = vi.fn(setSongOffset);
  const onCenterJudge = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '';
    vi.clearAllMocks();
    screen = new ResultsScreen(document.body, { onContinue: vi.fn(), onRetry: vi.fn(), onApplySongOffset, onCenterJudge });
    log.runs = [];
  });

  afterEach(() => screen.hide());

  it('shows the offset the player gave, and goes back to the one the audio calls for', () => {
    saveSongSync('P/Tsugaru', { ms: -51, sure: false, size: 1, timing: 0 });
    setSongOffset('P/Tsugaru', -56);
    screen.show(makeRun({ offsets: new Array(50).fill(0), songOffsetMs: -56 }), false, false);
    expect(document.querySelector('.res-offset-meta')!.textContent).toContain('global -109 ms · song -56 ms');
    document.querySelector<HTMLButtonElement>('[data-act="reset-song-offset"]')!.click();
    expect(getSongOffsets()).toEqual({});
    expect(document.querySelector('.res-song-off')!.textContent).toBe('-51 ms');
    expect(document.querySelector('[data-act="reset-song-offset"]')).toBeNull();
  });

  const offer = async (over: Partial<ResultsData>) => {
    screen.show(makeRun(over), false, false);
    await new Promise((done) => setTimeout(done));
    const el = document.querySelector('.res-suggest')!;
    return el.classList.contains('hidden') ? '' : el.textContent!;
  };
  /** A run in the log: where the judge was, and where every press landed against it */
  const kept = (judgeMs: number, hitMs: number, arrows = 120, mode: HitRun['mode'] = 'song') => ({ mode, rate: 1, judgeMs, output: null, offsets: new Float32Array(arrows).fill(hitMs) }) as unknown as HitRun;
  const hits = (ms: number, arrows = 120) => ({ offsets: new Array<number>(arrows).fill(ms) });

  const key = () => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyO' }));

  it('offers to center the judge where the last runs landed, wherever it was then, and moves no offset', async () => {
    // The last three do not count: a glance at a song, one left to play by itself, and hidden arrows
    log.runs = [kept(0, -31), kept(0, -34), kept(-5, -24), kept(0, 60, 40), kept(0, NaN), kept(0, 20, 120, 'hidden')];
    const text = await offer(hits(-31));
    expect(text).toContain('Lately you hit 31 ms early');
    expect(text).toContain('arrows and music stay where they are');
    key();
    key();
    expect(onCenterJudge.mock.calls).toEqual([[-31]]);
    expect(onApplySongOffset).not.toHaveBeenCalled();
    expect(document.querySelector('.res-offset-meta')!.textContent).toBe('offset -109 ms · judge -31 ms');
  });

  it('a few ms are a habit to lose, not to settle on: said, never offered', async () => {
    log.runs = [kept(0, -11), kept(0, -14), kept(0, -19)];
    expect(await offer(hits(-19))).toBe('');
    expect(document.querySelector('.res-early-late')!.textContent).toBe('You tend to hit early');
  });

  it('one song that lands elsewhere, or one run on a new machine, does not move the judge', async () => {
    log.runs = [kept(-31, 40), kept(-31, 1), kept(-31, -2)];
    expect(await offer({ ...hits(40), judgeMs: -31 })).toBe('');
    log.runs = [kept(0, 40), kept(0, 42)];
    expect(await offer(hits(40))).toBe('');
  });

  it('runs on another output say nothing of this one', async () => {
    log.runs = [kept(0, 35), kept(0, 36), { ...kept(0, 35), output: 'Headset' }, { ...kept(0, 35), output: 'Headset' }];
    expect(await offer(hits(35))).toBe('');
  });

  it('back among the habits, the judge goes back on the arrows, and never follows one', async () => {
    log.runs = [kept(25, -17), kept(25, -17), kept(0, 8)];
    expect(await offer({ ...hits(-17), judgeMs: 25 })).toContain('Lately you hit 17 ms early O Put the judge back on the arrows');
    key();
    expect(onCenterJudge.mock.calls).toEqual([[0]]);
    expect(document.querySelector('.res-suggest')!.textContent).toContain('Judge centered on the arrows');
    log.runs = [kept(25, -36), kept(25, -36), kept(25, -36)];
    await offer({ ...hits(-36), judgeMs: 25 });
    key();
    expect(onCenterJudge).toHaveBeenLastCalledWith(0);
  });

  it('says how far off the hits are, further than the judge can go', async () => {
    log.runs = [kept(0, 150), kept(0, 150), kept(0, 150)];
    expect(await offer(hits(150))).toContain('Lately you hit 150 ms late');
    key();
    expect(onCenterJudge).toHaveBeenLastCalledWith(JUDGE_LIMIT_MS);
  });

  it('nothing is offered after an autoplay, and the usual distance is told from five songs of about that level on', async () => {
    const spread = (sd: number, level = 11) => ({ ...kept(0, 0), level, offsets: Float32Array.from({ length: 120 }, (_, i) => (i % 2 ? sd : -sd)) }) as HitRun;
    // An easy song, a drill, another speed, and one of version 1.5.0, whose level was not kept
    const { level: _, ...unknown } = spread(4);
    log.runs = [spread(12), spread(14), spread(5, 3), { ...spread(4), mode: 'drill' }, { ...spread(4), rate: 1.1 }, unknown as HitRun, spread(16), spread(11)];
    await offer(hits(30));
    expect(document.querySelector('.res-usual')!.textContent).toBe('');
    log.runs.push(spread(20));
    await offer(hits(30));
    expect(document.querySelector('.res-usual')!.textContent).toBe(', usually 14.0 at this level');
    expect(document.querySelector('.res-timing-head')!.textContent).toContain('30.0 ms from the arrow, usually');
    expect(await offer({ ...hits(30), autoplay: true })).toBe('');
  });
});

describe('Arrows ahead option', () => {
  it('on and off, with what the eyes add to it', () => {
    const shown = (s: Partial<typeof DEFAULT_SETTINGS>) => OPTIONS.ahead.value({ ...DEFAULT_SETTINGS, ...s });
    expect([shown({}), shown({ eyeMs: 6 }), shown({ arrowsAhead: false }), shown({ arrowsAhead: false, eyeMs: 6 })]).toEqual(['20 ms', '26 ms (screen 20)', 'Off', 'Off (eyes 6 ms)']);
    expect(stepOption(DEFAULT_SETTINGS, 'ahead', 1).arrowsAhead).toBe(false);
  });
});

describe('Judge option', () => {
  it('moves by 1 ms, within its limits', () => {
    const from = (judgeMs: number, dir: number) => stepOption({ ...DEFAULT_SETTINGS, judgeMs }, 'judge', dir).judgeMs;
    expect([from(0, -1), from(-11, 1), from(JUDGE_LIMIT_MS, 1), from(-JUDGE_LIMIT_MS, -1)]).toEqual([-1, -10, JUDGE_LIMIT_MS, -JUDGE_LIMIT_MS]);
    expect([0, -11, 4].map((judgeMs) => OPTIONS.judge.value({ ...DEFAULT_SETTINGS, judgeMs }))).toEqual(['On the arrow', '-11 ms', '+4 ms']);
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
      onProgress: vi.fn(),
    });
  });

  afterEach(() => select.hide());

  it('Shift+[ / ] is reserved for per-song offset, not global offset', () => {
    expect(optionForKey({ code: 'BracketLeft', shiftKey: true })).toBeNull();
    expect(optionForKey({ code: 'BracketRight', shiftKey: true })).toBeNull();
    expect(optionForKey({ code: 'BracketLeft', shiftKey: false })).toEqual({ id: 'offset', dir: -1 });
  });

  it('a song in sync says so on the wheel and its card; the player’s own offset is told against what was measured', () => {
    saveSongSync(entry.id, { ms: 9, sure: true, size: 1, timing: 0 });
    select.show([entry], DEFAULT_SETTINGS);
    const [wheel, card] = [document.querySelector('.wi-offset')!, document.querySelector('.meta-song-offset')!];
    expect([wheel.textContent, wheel.classList.contains('heard'), wheel.classList.contains('hidden')]).toEqual([' · ✓ synced', true, false]);
    expect([card.textContent, card.classList.contains('hidden')]).toEqual(['✓ Synced ±1 msarrows moved +9 ms', false]);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'BracketLeft', shiftKey: true }));
    expect(card.textContent).toBe('Song offset −+4 ms+its audio says +9 ms×');
    document.querySelector<HTMLButtonElement>('.meta-song-offset [data-reset]')!.click();
    expect([getSongOffset(entry.id), wheel.textContent]).toEqual([9, ' · ✓ synced']);
  });

  it('what its file calls for is not the player’s to drop', () => {
    saveSongSync(entry.id, { ms: -51, sure: false, size: 1, timing: 0 });
    select.show([entry], DEFAULT_SETTINGS);
    expect(document.querySelector('.wi-offset')!.classList.contains('hidden')).toBe(true);
    expect(document.querySelector('.meta-song-offset b')!.textContent).toBe('-51 ms');
    expect(document.querySelector('.meta-song-offset [data-reset]')).toBeNull();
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
