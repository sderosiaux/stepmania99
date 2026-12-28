import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Live adaptive per-song Auto-sync: algorithm convergence & outlier rejection,
// GameController live adjustment + smooth visual glide, HUD badge, options & results.

const audio = vi.hoisted(() => ({
  unlock: vi.fn(async () => {}),
  stopPreview: vi.fn(),
  stopMenuMusic: vi.fn(),
  setVolumes: vi.fn(),
  loadSfx: vi.fn(async () => {}),
  loadMusic: vi.fn(),
  songDurationMs: 30000,
  setSong: vi.fn(),
  play: vi.fn(),
  sync: vi.fn(),
  songTimeAt: vi.fn((t: number) => t),
  scheduledSongTimeMs: vi.fn(() => 0),
  scheduleAt: vi.fn(),
  scheduleCountdown: vi.fn(),
  play1: vi.fn(),
  speechMs: vi.fn(() => 1000),
  stopVoice: vi.fn(),
  tapeStop: vi.fn(),
  fadeOut: vi.fn(),
  stopSong: vi.fn(),
  pause: vi.fn(),
}));
vi.mock('../../../src/audio', () => ({ audio }));
vi.mock('../../../src/ui/chart-stats', () => ({ chartStats: () => ({ startMs: 0, endMs: 1000, density: [] }) }));
vi.mock('../../../src/ui/dom', async (real) => {
  const noop: object = new Proxy(() => noop, { get: () => noop, apply: () => noop });
  return { ...(await real<typeof import('../../../src/ui/dom')>()), fitCanvas: () => ({ ctx: noop, w: 100, h: 50 }) };
});

import { AUTOSYNC_WINDOW, AutoSync } from '../../../src/core/autosync';
import { GameController } from '../../../src/core/game';
import { input } from '../../../src/input';
import { OPTIONS, PANEL_GROUPS, optionForKey, stepOption } from '../../../src/ui/options';
import { ResultsScreen, unsavedReasons } from '../../../src/ui/results';
import { DEFAULT_SETTINGS, DIRECTIONS, type Chart, type Note, type ResultsData, type Song } from '../../../src/types';
import type { Stage } from '../../../src/render/stage';
import type { Hud } from '../../../src/render/hud';

const noop: object = new Proxy(() => noop, { get: () => noop, apply: () => noop });
const fake = <T extends object>(own: Record<string, unknown>): T => new Proxy(own, { get: (o, k) => (k in o ? o[k as string] : noop) }) as T;

describe('AutoSync algorithm', () => {
  it('converges onto a -56 ms chart error within 2–3 windows and locks inside the deadband', () => {
    const sync = new AutoSync(0);
    const trueError = -56;

    const feedWindow = () => {
      let adj = null;
      for (let i = 0; i < AUTOSYNC_WINDOW; i++) {
        // Simulated player taps at trueError relative to chart, minus current correction
        const err = trueError - sync.currentOffset + ((i % 3) - 1) * 3;
        adj = sync.record(err);
      }
      return adj;
    };

    const step1 = feedWindow();
    expect(step1).toEqual({ delta: -42, offset: -42, median: -56 });

    const step2 = feedWindow();
    expect(step2).toEqual({ delta: -10, offset: -52, median: -14 });

    const step3 = feedWindow();
    expect(step3).toEqual({ delta: -3, offset: -55, median: -4 });

    // Remaining error is -1 ms (< 4 ms deadband): stays locked
    const step4 = feedWindow();
    expect(step4).toBeNull();
    expect(sync.currentOffset).toBe(-55);
  });

  it('caps large shifts to ±45 ms per window and converges on a -140 ms desync', () => {
    const sync = new AutoSync(0);
    for (let w = 0; w < 5; w++) {
      for (let i = 0; i < AUTOSYNC_WINDOW; i++) {
        const adj = sync.record(-140 - sync.currentOffset);
        if (adj) expect(Math.abs(adj.delta)).toBeLessThanOrEqual(45);
      }
    }
    expect(Math.abs(sync.currentOffset - -140)).toBeLessThanOrEqual(4);
  });

  it('ignores noisy/flailing windows and stray outliers', () => {
    const noisy = new AutoSync(0);
    for (let i = 0; i < AUTOSYNC_WINDOW; i++) {
      expect(noisy.record(i % 2 === 0 ? -120 : 120)).toBeNull();
    }
    expect(noisy.currentOffset).toBe(0);

    // One stray +160 ms hit among consistent -40 ms hits is rejected by IQR
    const withOutlier = new AutoSync(0);
    let adj = null;
    for (let i = 0; i < AUTOSYNC_WINDOW; i++) {
      adj = withOutlier.record(i === 0 ? 160 : -40);
    }
    expect(adj).toEqual({ delta: -30, offset: -30, median: -40 });
  });

  it('clamps to ±300 ms and resetWindow drops partial samples', () => {
    const sync = new AutoSync(-290, 300);
    for (let i = 0; i < 10; i++) sync.record(-60);
    sync.resetWindow();
    for (let i = 0; i < 10; i++) expect(sync.record(-60)).toBeNull();
    let adj = null;
    for (let i = 0; i < AUTOSYNC_WINDOW - 10; i++) adj = sync.record(-60);
    expect(adj).toEqual({ delta: -10, offset: -300, median: -60 });
  });
});

describe('GameController live Auto-sync', () => {
  let frameCb: FrameRequestCallback | null = null;
  let hud: Record<'show' | 'setBadge' | 'update' | 'judgment' | 'message', ReturnType<typeof vi.fn>>;
  let playfieldUpdate: ReturnType<typeof vi.fn>;
  let game: GameController;

  beforeEach(() => {
    vi.clearAllMocks();
    frameCb = null;
    hud = { show: vi.fn(), setBadge: vi.fn(), update: vi.fn(), judgment: vi.fn(), message: vi.fn() };
    playfieldUpdate = vi.fn();
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      frameCb = cb;
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    audio.songTimeAt.mockImplementation((t: number) => t);
  });

  afterEach(() => {
    game?.stop();
    vi.unstubAllGlobals();
  });

  it('adapts song offset live after 16 early taps, persists it, pulses HUD badge, and glides visuals', async () => {
    const notes: Note[] = Array.from({ length: 20 }, (_, i) => ({
      id: i,
      time: 1000 + i * 500,
      beat: 2 + i,
      lane: i % 4,
      direction: DIRECTIONS[i % 4]!,
      type: 'tap',
      quant: 4,
    }));
    const chart: Chart = { difficulty: 'Hard', level: 11, notes, timing: { beat0Ms: 0, bpms: [{ beat: 0, bpm: 120 }], stops: [], delays: [] } };
    const song: Song = { id: 'Vospi/Tsugaru', title: 'Tsugaru', artist: 'Vospi', bpm: 120, musicFile: '', previewStart: 0, previewLength: 0, charts: [chart], timing: chart.timing, silent: true };
    const stage = fake<Stage>({
      laneScreenSpan: () => [0.3, 0.7],
      receptorScreenY: () => 0.2,
      size: { width: 800, height: 600 },
      playfield: fake({ update: playfieldUpdate }),
    });
    const onSongOffsetChange = vi.fn();
    game = new GameController(stage, fake<Hud>(hud), { ...DEFAULT_SETTINGS, autosync: true });
    await game.start(song, chart, { autoplay: false, multiplayer: false, songOffsetMs: 0, onSongOffsetChange });

    expect(hud.show.mock.calls[0]![2]).toBe('AUTO-SYNC');

    // Feed 16 taps each 56 ms early
    let perf = 1000;
    const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => perf);
    try {
      for (let i = 0; i < AUTOSYNC_WINDOW; i++) {
        const tapTime = notes[i]!.time - 56;
        perf = tapTime + 2;
        const codes = ['ArrowLeft', 'ArrowDown', 'ArrowUp', 'ArrowRight'];
        const code = codes[notes[i]!.lane]!;
        const ev = new KeyboardEvent('keydown', { code });
        Object.defineProperty(ev, 'timeStamp', { value: tapTime });
        window.dispatchEvent(ev);
        window.dispatchEvent(new KeyboardEvent('keyup', { code }));
        frameCb!(perf);
      }

      expect(onSongOffsetChange).toHaveBeenCalledWith(-42);
      expect(hud.setBadge).toHaveBeenLastCalledWith('AUTO-SYNC · SONG −42ms', true);

      // Visual song time glides smoothly rather than jumping all 42 ms in one frame
      const visualAtStep = (playfieldUpdate.mock.calls.at(-1)![0] as { songTime: number }).songTime;
      expect(visualAtStep).toBeLessThan(perf + 42);
      expect(visualAtStep).toBeGreaterThan(perf);
    } finally {
      nowSpy.mockRestore();
      input.stop();
    }
  });

  it('can be toggled on mid-run via setSettings and stays disabled in autoplay', async () => {
    const note: Note = { id: 0, time: 1000, beat: 2, lane: 0, direction: 'left', type: 'tap', quant: 4 };
    const chart: Chart = { difficulty: 'Hard', level: 10, notes: [note], timing: { beat0Ms: 0, bpms: [{ beat: 0, bpm: 120 }], stops: [], delays: [] } };
    const song: Song = { id: 'P/S', title: 'S', artist: 'A', bpm: 120, musicFile: '', previewStart: 0, previewLength: 0, charts: [chart], timing: chart.timing, silent: true };
    const stage = fake<Stage>({ laneScreenSpan: () => [0.3, 0.7], receptorScreenY: () => 0.2, size: { width: 800, height: 600 } });

    game = new GameController(stage, fake<Hud>(hud), { ...DEFAULT_SETTINGS, autosync: false });
    await game.start(song, chart, { autoplay: false, multiplayer: false });
    expect(hud.show.mock.calls[0]![2]).toBe('');
    game.setSettings({ ...DEFAULT_SETTINGS, autosync: true });
    expect(hud.setBadge).toHaveBeenCalledWith('AUTO-SYNC', true);
    game.setSettings({ ...DEFAULT_SETTINGS, autosync: false });
    expect(hud.setBadge).toHaveBeenLastCalledWith('');
    game.stop();

    // Autoplay ignores autosync setting
    game = new GameController(stage, fake<Hud>(hud), { ...DEFAULT_SETTINGS, autosync: true });
    await game.start(song, chart, { autoplay: true, multiplayer: false });
    expect(hud.show.mock.calls[1]![2]).toBe('AUTOPLAY');
  });
});

describe('Auto-sync option & results integration', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '';
  });

  it('is declared on U under Timing, warns when on, and is solo-only', () => {
    expect(DEFAULT_SETTINGS.autosync).toBe(false);
    expect(PANEL_GROUPS.find((g) => g.title === 'Timing')?.ids).toContain('autosync');
    expect(optionForKey({ code: 'KeyU', shiftKey: false })).toEqual({ id: 'autosync', dir: 1 });
    expect(OPTIONS.autosync.solo).toBe(true);
    const on = stepOption(DEFAULT_SETTINGS, 'autosync', 1);
    expect(on.autosync).toBe(true);
    expect(OPTIONS.autosync.warn?.(on)).toBe(true);
  });

  it('marks Auto-sync runs as unsaved and offers O to turn it off instead of double-shifting', () => {
    expect(unsavedReasons({ autoplay: false, rate: 1, autosync: true })).toEqual(['AUTO-SYNC']);
    const onDisableAutosync = vi.fn();
    const onApplySongOffset = vi.fn();
    const screen = new ResultsScreen(document.body, { onContinue: vi.fn(), onRetry: vi.fn(), onApplySongOffset, onDisableAutosync });
    const dir = { count: 0, avgTiming: 0 };
    screen.show(
      {
        song: { id: 'Vospi/Tsugaru', title: 'Tsugaru', artist: 'Vospi' },
        chart: { difficulty: 'Hard', level: 11 },
        score: 940000,
        exScore: 100,
        maxExScore: 120,
        grade: 'AA',
        maxCombo: 50,
        judgmentCounts: { marvelous: 40, perfect: 10, great: 0, good: 0, boo: 0, miss: 0 },
        holdCounts: { ok: 0, ng: 0 },
        minesHit: 0,
        totalNotes: 50,
        percentage: 94,
        failed: false,
        isFullCombo: false,
        offsets: new Array(50).fill(-25),
        hits: [],
        errors: [],
        lossCurve: [],
        rate: 1,
        lifeHistory: [],
        finalLife: 100,
        directionStats: { left: dir, down: dir, up: dir, right: dir },
        autoplay: false,
        handsRemoved: 0,
        globalOffsetMs: -109,
        songOffsetMs: -56,
        autosync: true,
        autosyncStartOffsetMs: 0,
      } as unknown as ResultsData,
      false,
      false
    );

    expect(document.querySelector('.res-auto')!.textContent).toContain('AUTO-SYNC');
    expect(document.querySelector('.res-suggest')!.textContent).toContain('0 ms → -56 ms');
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyO' }));
    expect(onDisableAutosync).toHaveBeenCalledOnce();
    expect(onApplySongOffset).not.toHaveBeenCalled();
    screen.hide();
  });
});
