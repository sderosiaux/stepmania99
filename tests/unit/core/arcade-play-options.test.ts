import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// GameController sections: arcade play, practice loops and fixed passages for comparing edits.

const audio = vi.hoisted(() => ({
  unlock: vi.fn(async () => {}),
  stopPreview: vi.fn(),
  stopMenuMusic: vi.fn(),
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

describe('GameController section and play options', () => {
  let frameCb: FrameRequestCallback | null;
  let hud: Record<'show' | 'showPause' | 'update' | 'holdResult', ReturnType<typeof vi.fn>>;
  const drawn = vi.fn();
  /** How long an arrow is in sight, on a field that is laid out when a song starts */
  let inSight = 0;
  let game: GameController;

  const start = async (notes: Note[], opts: Partial<GameOptions> = {}, settings: Partial<Settings> = {}, track: Partial<Song> = {}) => {
    const stage = fake<Stage>({ laneScreenSpan: () => [0.3, 0.7], receptorScreenY: () => 0.2, size: { width: 800, height: 600 }, setPerspective: (p: string) => (inSight = p === 'flat' ? 567 : 200), inSightMs: () => inSight, playfield: fake({ update: drawn, wayMs: () => 700 }) });
    game = new GameController(stage, fake<Hud>(hud), { ...DEFAULT_SETTINGS, arrowsAhead: false, ...settings });
    const chart = chartOf(notes);
    await game.start({ ...song(chart), ...track }, chart, { autoplay: false, multiplayer: false, ...opts });
    return game as unknown as { notes: readonly Note[] };
  };
  const frame = (songMs: number) => {
    audio.songTimeAt.mockReturnValue(songMs);
    frameCb!(0);
  };

  beforeEach(() => {
    vi.clearAllMocks();
    frameCb = null;
    hud = { show: vi.fn(), showPause: vi.fn(), update: vi.fn(), holdResult: vi.fn() };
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
  const review = { from: 4000, to: 7000, review: true };

  it('flags missing music alongside the gameplay badge and keeps the silent clock running', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    audio.loadMusic.mockRejectedValueOnce(new Error('decode failed'));
    try {
      await start(notes, { autoplay: true }, {}, { basePath: '/songs', musicFile: 'track.ogg', silent: false });
      expect(audio.loadMusic).toHaveBeenCalledWith('/songs/track.ogg');
      expect(audio.setSong).toHaveBeenCalledWith(null, 1);
      expect(game.isPlaying).toBe(true);
      expect(hud.show.mock.calls[0]![2]).toBe('AUTOPLAY · MUSIC UNAVAILABLE');
    } finally {
      warn.mockRestore();
    }
  });

  it('shows no warning for a silent drill or a successfully decoded song', async () => {
    await start(notes);
    expect(audio.loadMusic).not.toHaveBeenCalled();
    expect(hud.show.mock.calls[0]![2]).toBe('');
    game.stop();
    const buffer = { duration: 10 };
    audio.loadMusic.mockResolvedValueOnce(buffer);
    await start(notes, {}, {}, { basePath: '/songs', musicFile: 'track.ogg', silent: false });
    expect(audio.setSong).toHaveBeenLastCalledWith(buffer, 1);
    expect(hud.show.mock.calls[1]![2]).toBe('');
  });

  it.each([[5000, 6000], [4300, 5300]])('review keeps the same rests and progress with notes at %i and %i', async (first, last) => {
    await start([tap(0, first, 1), tap(1, last, 2)], { practice: review, rate: 1.25 });
    expect(audio.play).toHaveBeenCalledWith(1500); // two real seconds before the passage
    frame(4750);
    expect(hud.update).toHaveBeenLastCalledWith(expect.objectContaining({ progress: 0.25, elapsedMs: 4750, totalMs: 7000 }));
    frame(6999);
    expect(audio.play).toHaveBeenCalledTimes(1);
    frame(7000);
    expect(audio.play.mock.calls).toEqual([[1500], [1500]]);
  });

  it('normal practice still loops from two seconds before the first note to 600 ms after the last', async () => {
    await start(notes, { practice: { from: 4000, to: 7000 } });
    frame(6599);
    expect(audio.play.mock.calls).toEqual([[3000]]);
    frame(6600);
    expect(audio.play.mock.calls).toEqual([[3000], [3000]]);
  });

  it('hidden practice is the same loop, its arrows gone before they arrive', async () => {
    await start(notes, { practice: { from: 4000, to: 7000, hidden: true }, rate: 0.5 });
    expect(hud.show.mock.calls[0]![2]).toBe('HIDDEN · 0.5×');
    frame(4000);
    expect(drawn.mock.lastCall![0]).toMatchObject({ visibility: { vanishAt: 100 / 700 } });
    expect(hud.update.mock.lastCall![0]).toMatchObject({ hidden: { ms: 100, best: 0, beaten: false } });
    // At half speed, half as much of the song goes by before a change shows
    expect((game as unknown as { blind: { rate: number } }).blind.rate).toBe(0.5);
    expect(audio.play).toHaveBeenCalledTimes(1);
    frame(6300);
    expect(audio.play).toHaveBeenCalledTimes(2);
  });

  it('hidden practice leaves time to read an arrow on the field this run is played on', async () => {
    await start(notes, { practice: { from: 4000, to: 7000, hidden: true } }, { perspective: 'tilted' });
    frame(4000);
    expect(hud.update.mock.lastCall![0]).toMatchObject({ hidden: { ms: 50, best: 0, beaten: false } });
  });

  it('a loop shows its arrows to the end', async () => {
    await start(notes, { practice: { from: 4000, to: 7000 } });
    frame(4000);
    expect(drawn.mock.lastCall![0]).not.toHaveProperty('visibility');
    expect(hud.update.mock.lastCall![0]).toMatchObject({ hidden: null });
  });

  it('review waits for both freezes crossing the cut and ignores new notes after it', async () => {
    const holds = [0, 3].map((lane): Note => ({ ...tap(lane, 6900, lane), type: 'hold', endTime: 7500 }));
    await start([...holds, tap(4, 7200, 1)], { practice: review, autoplay: true });
    frame(7000);
    frame(7500);
    expect(audio.play).toHaveBeenCalledTimes(1);
    expect(hud.update).toHaveBeenLastCalledWith(expect.objectContaining({ combo: 2 }));
    frame(7530);
    expect(hud.holdResult.mock.calls).toEqual([['ok'], ['ok']]);
    expect(audio.play).toHaveBeenCalledTimes(2);
    expect(audio.play1).not.toHaveBeenCalled(); // no chime over the next lead-in
  });

  it('review allows a tap on the end boundary its full late window and input grace', async () => {
    await start([tap(0, 7000, 0)], { practice: review });
    frame(7205);
    expect(audio.play).toHaveBeenCalledTimes(1);
    frame(7206);
    expect(audio.play).toHaveBeenCalledTimes(2);
  });

  it('review rejects a window with only mines or no notes before touching audio', async () => {
    const outside = tap(0, 3950, 0);
    await expect(start([outside], { practice: review })).rejects.toThrow('No playable notes');
    await expect(start([outside, { ...tap(1, 4500, 1), type: 'mine' }], { practice: review })).rejects.toThrow('No playable notes');
    expect(audio.unlock).not.toHaveBeenCalled();
    expect(frameCb).toBeNull();
  });

  it('review lets the music play through the 100 combo milestone', async () => {
    const stream = Array.from({ length: 100 }, (_, i) => tap(i, 4000 + i * 125, i % 4));
    await start(stream, { practice: { ...review, to: 18000 }, autoplay: true });
    frame(17000);
    expect(hud.update).toHaveBeenLastCalledWith(expect.objectContaining({ combo: 100 }));
    expect(audio.play1).not.toHaveBeenCalled();
  });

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
