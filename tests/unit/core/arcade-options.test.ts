import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Options an arcade game passes to GameController through playChart: a chart played as written
// (Ramp's generated hands survive No hands), the background energy from the game, and the
// moment the life bar empties (Ramp stops its click track there).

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

describe('GameController arcade options', () => {
  let frameCb: FrameRequestCallback | null;
  let background: { update: ReturnType<typeof vi.fn> };
  let game: GameController;

  const start = async (notes: Note[], opts: Partial<GameOptions> = {}, settings: Partial<Settings> = {}) => {
    const stage = fake<Stage>({ background: fake({ update: background.update }), laneScreenSpan: () => [0.3, 0.7], receptorScreenY: () => 0.2, size: { width: 800, height: 600 } });
    game = new GameController(stage, noop as Hud, { ...DEFAULT_SETTINGS, arrowsAhead: false, ...settings });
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
    background = { update: vi.fn() };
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

  it('asWritten: the player’s No hands leaves a generated hand alone', async () => {
    const hand = [tap(0, 1000, 0), tap(1, 1000, 1), tap(2, 1000, 2)];
    expect((await start(hand, {}, { noHands: true })).notes).toHaveLength(2);
    game.stop();
    expect((await start(hand, { asWritten: true }, { noHands: true })).notes).toHaveLength(3);
  });

  it('energy: the background takes the game’s energy at the song time instead of the combo’s', async () => {
    const energy = vi.fn((ms: number) => (ms > 0 ? 0.8 : 0.3));
    await start([tap(0, 5000, 0)], { energy });
    frame(-1000);
    expect(background.update).toHaveBeenLastCalledWith(expect.objectContaining({ energy: 0.3 }));
    frame(1000);
    expect(energy).toHaveBeenLastCalledWith(1000);
    expect(background.update).toHaveBeenLastCalledWith(expect.objectContaining({ energy: 0.8 }));
  });

  it('without it, the combo still drives the background', async () => {
    await start([tap(0, 5000, 0)]);
    frame(1000);
    expect(background.update).toHaveBeenLastCalledWith(expect.objectContaining({ energy: 0 }));
  });

  it('onFail: called once, when the life bar empties', async () => {
    const onFail = vi.fn();
    // Life starts at 50, a miss costs 10: the fifth miss is fatal
    await start(
      Array.from({ length: 8 }, (_, i) => tap(i, 1000 + i * 100, i % 4)),
      { onFail }
    );
    frame(1300);
    expect(onFail).not.toHaveBeenCalled();
    frame(5000);
    expect(onFail).toHaveBeenCalledTimes(1);
    frame(6000);
    expect(onFail).toHaveBeenCalledTimes(1);
  });
});
