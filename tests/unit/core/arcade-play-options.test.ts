import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The arcade's basic GameController options: a section played once (failing allowed, unlike a
// practice loop), the starting life, the rate, the HUD badge and the pause card's wording.

const audio = vi.hoisted(() => ({
  unlock: vi.fn(async () => {}),
  stopPreview: vi.fn(),
  stopMenuMusic: vi.fn(),
  setVolumes: vi.fn(),
  loadSfx: vi.fn(async () => {}),
  setSong: vi.fn(),
  play: vi.fn(),
  sync: vi.fn(),
  songTimeAt: vi.fn(() => -3000),
  scheduledSongTimeMs: vi.fn(() => -3000),
  scheduleAt: vi.fn(),
  play1: vi.fn(),
  tapeStop: vi.fn(),
  fadeOut: vi.fn(),
  stopSong: vi.fn(),
  pause: vi.fn(),
}));
vi.mock('../../../src/audio', () => ({ audio }));

import { GameController, type GameOptions } from '../../../src/core/game';
import { DEFAULT_SETTINGS, DIRECTIONS, type Chart, type Note, type Settings, type Song } from '../../../src/types';
import type { Stage } from '../../../src/render/stage';
import type { Hud } from '../../../src/render/hud';

const noop: object = new Proxy(() => noop, { get: () => noop, apply: () => noop });
/** An object whose missing members are no-ops */
const fake = <T extends object>(own: Record<string, unknown>): T => new Proxy(own, { get: (o, k) => (k in o ? o[k as string] : noop) }) as T;

const tap = (id: number, time: number, lane: number): Note => ({ id, time, beat: time / 500, lane, direction: DIRECTIONS[lane]!, type: 'tap', quant: 4 });
const chartOf = (notes: Note[]): Chart => ({ difficulty: 'Challenge', level: 1, notes, timing: { beat0Ms: 0, bpms: [{ beat: 0, bpm: 120 }], stops: [], delays: [] } });
const song = (chart: Chart): Song => ({ id: 's', title: 'S', artist: 'A', bpm: 120, musicFile: '', previewStart: 0, previewLength: 0, charts: [chart], timing: chart.timing, silent: true });

describe('GameController arcade play options', () => {
  let frameCb: FrameRequestCallback | null;
  let hud: { show: ReturnType<typeof vi.fn>; showPause: ReturnType<typeof vi.fn> };
  let game: GameController;

  const start = async (notes: Note[], opts: Partial<GameOptions> = {}, settings: Partial<Settings> = {}) => {
    const stage = fake<Stage>({ laneScreenSpan: () => [0.3, 0.7], receptorScreenY: () => 0.2, size: { width: 800, height: 600 } });
    game = new GameController(stage, fake<Hud>(hud), { ...DEFAULT_SETTINGS, ...settings });
    const chart = chartOf(notes);
    await game.start(song(chart), chart, { autoplay: false, multiplayer: false, ...opts });
    return game as unknown as { notes: readonly Note[] };
  };
  const frame = (songMs: number) => {
    audio.songTimeAt.mockReturnValue(songMs);
    frameCb!(0);
  };

  beforeEach(() => {
    vi.clearAllMocks();
    frameCb = null;
    hud = { show: vi.fn(), showPause: vi.fn() };
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      frameCb = cb;
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
  });

  afterEach(() => {
    game.stop();
    vi.unstubAllGlobals();
  });

  const notes = [tap(0, 1000, 0), tap(1, 5000, 1), tap(2, 6000, 2), tap(3, 9000, 3)];

  it('section: only its notes, and it can fail, where a practice loop of the same range cannot', async () => {
    expect((await start(notes, { section: { from: 4000, to: 7000 }, initialLife: 10 })).notes.map((n) => n.id)).toEqual([1, 2]);
    frame(5500);
    expect(game.life).toBe(0);
    expect(game.isPlaying).toBe(false);
    game.stop();
    await start(notes, { practice: { from: 4000, to: 7000 }, initialLife: 10 });
    frame(5500);
    expect(game.life).toBe(0);
    expect(game.isPlaying).toBe(true);
  });

  it('initialLife sets where the bar starts; without it, the usual 50', async () => {
    await start(notes, { initialLife: 37 });
    expect(game.life).toBe(37);
    game.stop();
    await start(notes);
    expect(game.life).toBe(50);
  });

  it("rate: the arcade's rate wins over the player's setting; without it, the setting", async () => {
    await start(notes, { rate: 1.25 }, { rate: 1.5 });
    expect(audio.setSong).toHaveBeenLastCalledWith(null, 1.25);
    game.stop();
    await start(notes, {}, { rate: 1.5 });
    expect(audio.setSong).toHaveBeenLastCalledWith(null, 1.5);
  });

  it("badge and quitLabel: the HUD names the arcade game, the pause card says where Esc leads", async () => {
    await start(notes, { badge: 'RUN · FLOOR 2', quitLabel: 'abandon the run' });
    expect(String(hud.show.mock.calls[0]![2])).toMatch(/^RUN · FLOOR 2/);
    game.pause();
    expect(hud.showPause).toHaveBeenLastCalledWith(true, false, 'abandon the run');
    game.stop();
    await start(notes);
    game.pause();
    expect(hud.showPause).toHaveBeenLastCalledWith(true, false, undefined);
  });
});
