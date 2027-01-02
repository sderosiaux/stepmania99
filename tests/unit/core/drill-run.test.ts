import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A hold drill through the real controller, judge and input: it stops on a slip, runs back, and plays on.

const audio = vi.hoisted(() => {
  const clock = { song: 0 };
  return {
    clock,
    unlock: vi.fn(async () => {}), setVolumes: vi.fn(), loadSfx: vi.fn(async () => {}), stopPreview: vi.fn(), stopMenuMusic: vi.fn(),
    setSong: vi.fn(), play: vi.fn((from: number) => void (clock.song = from)), sync: vi.fn(), pause: vi.fn(), stopSong: vi.fn(), fadeOut: vi.fn(), tapeStop: vi.fn(), play1: vi.fn(),
    stun: vi.fn(), mood: vi.fn(), scheduleAt: vi.fn(), scheduleCountdown: vi.fn(), clearScheduled: vi.fn(), scheduledSongTimeMs: vi.fn(() => 0), songDurationMs: 0,
    /** Events carry the song time they were sent at (see press) */
    songTimeAt: vi.fn((t: number) => (t >= 1e9 ? t - 1e9 : clock.song)),
  };
});
vi.mock('../../../src/audio', () => ({ audio }));
vi.mock('../../../src/multiplayer/game-manager', () => ({ multiplayerGameManager: { setOnAttackReceived: vi.fn(), setOnOpponentEliminated: vi.fn() } }));

import { GameController, type GameOptions } from '../../../src/core/game';
import type { DrillGrade } from '../../../src/core/drill';
import { displayDelay } from '../../../src/render/display-delay';
import { DEFAULT_SETTINGS, DIRECTIONS, type Chart, type Note, type Song } from '../../../src/types';
import type { Stage } from '../../../src/render/stage';
import type { Hud, HudFrame } from '../../../src/render/hud';
import type { PlayfieldFrame } from '../../../src/render/playfield';

const noop: object = new Proxy(() => noop, { get: () => noop, apply: () => noop });
const fake = <T extends object>(own: Record<string, unknown>): T => new Proxy(own, { get: (o, k) => (k in o ? o[k as string] : noop) }) as T;
const KEYS = ['KeyS', 'KeyD', 'KeyK', 'KeyL'];
const FRAME = 1000 / 60;

describe('hold drill, played', () => {
  let perf = 0;
  let frame: FrameRequestCallback;
  let running: GameController | null = null;
  beforeEach(() => {
    vi.clearAllMocks();
    perf = 1e6;
    audio.clock.song = -3000;
    vi.spyOn(performance, 'now').mockImplementation(() => perf);
    vi.stubGlobal('navigator', { ...navigator, getGamepads: () => [] });
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => ((frame = cb), 1));
    vi.stubGlobal('cancelAnimationFrame', () => {});
  });
  afterEach(() => {
    // Or a key left down in one test is still down in the next: the input manager is shared
    running?.stop();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  // 120 BPM, an arrow every half second from 1 s: checkpoints 4 s apart at first, on even seconds from 0
  const note = (i: number): Note => ({ id: i, time: 1000 + i * 500, beat: 2 + i, lane: i % 4, direction: DIRECTIONS[i % 4]!, type: 'tap', quant: 4 });
  /** `freeze`: an arrow held for 2 s */
  const start = async (count = 20, grade: DrillGrade | null = 'AAA', opts: Partial<GameOptions> & { assistTick?: boolean; arrowsAhead?: boolean; freeze?: number } = {}) => {
    const best = { arrows: 2, ms: 1200 };
    const chart: Chart = { difficulty: 'Hard', level: 5, notes: Array.from({ length: count }, (_, i) => (i === opts.freeze ? { ...note(i), type: 'hold', endTime: note(i).time + 2000, endBeat: note(i).beat + 4 } : note(i))), timing: { beat0Ms: 0, bpms: [{ beat: 0, bpm: 120 }], stops: [], delays: [] } };
    const song: Song = { id: 's', title: 'S', artist: 'A', bpm: 120, musicFile: '', previewStart: 0, previewLength: 0, charts: [chart], timing: chart.timing, silent: true };
    const field: PlayfieldFrame[] = [];
    const shown: HudFrame[] = [];
    const [crest, slip, keep, combo] = [vi.fn(), vi.fn(), vi.fn(), vi.fn()];
    const stage = fake<Stage>({
      playfield: fake({ update: (f: PlayfieldFrame) => void field.push(f), wayMs: () => 700 }), inSightMs: () => 567, background: fake({ crest }),
      laneScreenSpan: () => [0.3, 0.7], receptorScreenY: () => 0.2, size: { width: 800, height: 600 },
    });
    const { assistTick = false, arrowsAhead = false, freeze: _freeze, ...more } = opts;
    const game = new GameController(stage, fake<Hud>({ update: (f: HudFrame) => void shown.push(f), slip, combo }), { ...DEFAULT_SETTINGS, arrowsAhead, assistTick });
    running = game;
    await game.start(song, chart, { autoplay: false, multiplayer: false, ...(grade ? { drill: { grade, best: () => best, keep } } : {}), ...more });
    const inner = game as unknown as { phase: string; judge: { getNotes(): readonly Note[]; get(n: Note): { grade?: string; hold?: { active: boolean } } } };
    /** `ms` of real time, frame by frame */
    const run = (ms: number) => {
      for (let t = 0; t < ms; t += FRAME) {
        perf += FRAME;
        audio.clock.song += FRAME;
        frame(perf);
      }
    };
    const to = (song: number) => run(Math.max(0, song - audio.clock.song));
    const key = (type: string, lane: number, at: number) => {
      const e = new KeyboardEvent(type, { code: KEYS[lane]!, cancelable: true });
      Object.defineProperty(e, 'timeStamp', { value: 1e9 + at });
      window.dispatchEvent(e);
    };
    /** Hits arrow `i`, `off` ms late */
    const hit = (i: number, off = 0) => {
      to(note(i).time + off);
      key('keydown', i % 4, note(i).time + off);
      key('keyup', i % 4, note(i).time + off + 15);
      run(FRAME);
    };
    return { game, inner, run, to, key, hit, field, shown, crest, slip, keep, combo };
  };
  const ids = (r: Awaited<ReturnType<typeof start>>) => r.inner.judge.getNotes().map((n) => n.id);

  it('a Great stops everything, on the arrow, and says by how much', async () => {
    const r = await start();
    for (const i of [0, 1]) r.hit(i, 30);
    expect(r.inner.phase).toBe('playing');
    r.hit(2, 62);
    expect(r.inner.phase).toBe('halted');
    expect(audio.tapeStop).toHaveBeenCalledOnce();
    expect(r.slip).toHaveBeenCalledWith({ kind: 'late', lane: 2, time: 2000, ms: expect.closeTo(62, 5) });
    r.run(200);
    // The field stands at the moment of the press, the arrow still on it, alone in full light
    expect(r.field.at(-1)).toMatchObject({ songTime: 2062, slipped: { id: 2 } });
    expect(r.inner.judge.get(note(2)).grade).toBeUndefined();
    expect(r.shown.at(-1)!.drill).toMatchObject({ grade: 'AAA', tries: 2 });
  });

  it('then runs back into the music, which is playing again, with no jump, and every arrow since the checkpoint is there', async () => {
    const r = await start();
    for (let i = 0; i < 12; i++) r.hit(i);
    // Out of the 9.5 s from the first arrow to the last, the checkpoint at 4 s
    expect(r.shown.at(-1)!.drill!.passed).toBeCloseTo((4000 - 1000) / 9500, 6);
    r.hit(12, -70);
    const before = r.field.length;
    r.run(1000);
    expect(r.inner.phase).toBe('playing');
    // The second passage starts at 4 s: arrow 6
    expect(ids(r)[0]).toBe(6);
    expect(audio.play).toHaveBeenLastCalledWith(4000 - 1250, 340);
    const times = r.field.slice(before).map((f) => f.songTime);
    const low = times.indexOf(Math.min(...times));
    for (let i = 1; i <= low; i++) expect(times[i]!).toBeLessThanOrEqual(times[i - 1]! + 1e-6);
    for (let i = low + 1; i < times.length; i++) expect(times[i]! - times[i - 1]!).toBeLessThan(3 * FRAME);
    for (let i = 6; i < 13; i++) r.hit(i);
    expect(r.inner.phase).toBe('playing');
  });

  it('going back gives back the combo and the judgments of the checkpoint: a slip costs its passage and no more', async () => {
    const r = await start();
    for (let i = 0; i < 10; i++) r.hit(i, i === 3 || i === 7 ? 30 : 0);
    expect(r.shown.at(-1)).toMatchObject({ combo: 10, counts: { marvelous: 8, perfect: 2 } });
    r.hit(10, 70);
    // Stopped: what the run had is still there to read, and the Great is not part of it
    expect(r.shown.at(-1)).toMatchObject({ combo: 10, counts: { marvelous: 8, perfect: 2, great: 0 } });
    r.run(1000);
    // Arrows 0 to 5 were before the checkpoint at 4 s
    expect(r.shown.at(-1)).toMatchObject({ combo: 6, counts: { marvelous: 5, perfect: 1 } });
    expect(r.combo).toHaveBeenLastCalledWith(6);
    r.hit(6);
    expect(r.shown.at(-1)!.combo).toBe(7);
  });

  it('a hundred crossed again after a slip is not announced again', async () => {
    const r = await start(110);
    for (let i = 0; i < 101; i++) r.hit(i);
    const said = () => audio.play1.mock.calls.filter(([id]) => id === 'vo-combo-100').length;
    expect(said()).toBe(1);
    r.hit(101, 70);
    r.run(1000);
    const from = ids(r)[0]!;
    expect(from).toBeLessThan(100);
    for (let i = from; i < 105; i++) r.hit(i);
    expect(r.shown.at(-1)!.combo).toBe(105);
    expect(said()).toBe(1);
  });

  it('two arrows lost in the same frame are one slip', async () => {
    const r = await start();
    r.to(900);
    r.key('keydown', 0, 1070);
    r.key('keydown', 1, 1570);
    audio.clock.song = 1600;
    r.run(FRAME);
    expect(r.slip).toHaveBeenCalledOnce();
    expect(r.shown.at(-1)!.drill!.tries).toBe(2);
  });

  it('a freeze hit late is left where it was too, not held on its receptor', async () => {
    const r = await start(20, 'AAA', { freeze: 2 });
    for (const i of [0, 1]) r.hit(i);
    r.hit(2, 69);
    expect(r.inner.phase).toBe('halted');
    const rt = r.inner.judge.get(note(2));
    expect([rt.grade, rt.hold!.active]).toEqual([undefined, false]);
    expect(r.field.at(-1)!.songTime).toBe(2069);
  });

  it('an arrow never hit is shown where it should have been', async () => {
    const r = await start();
    r.to(1300);
    expect(r.slip).toHaveBeenCalledWith(expect.objectContaining({ kind: 'missed', ms: 0 }));
    expect(r.field.at(-1)!.songTime).toBe(1000);
  });

  it('for AAAA a Perfect is enough to stop it', async () => {
    const r = await start(20, 'AAAA');
    r.hit(0, 10);
    expect(r.inner.phase).toBe('playing');
    r.hit(1, 30);
    expect(r.inner.phase).toBe('halted');
  });

  it('drawn ahead, the field comes back to the press within a tenth of a second, and the press is judged as before', async () => {
    const r = await start(20, 'AAA', { arrowsAhead: true });
    r.hit(0);
    // 20 ms, as long as no key has told how late the screen is
    expect(r.field.at(-1)).toMatchObject({ songTime: audio.clock.song + 20, ahead: 20 });
    r.hit(1, 62);
    expect(r.slip).toHaveBeenCalledWith(expect.objectContaining({ kind: 'late', ms: 62 }));
    expect(r.field.at(-1)!.songTime).toBeGreaterThan(1562);
    r.run(100);
    expect(r.field.at(-1)).toMatchObject({ songTime: 1562, ahead: 0 });
  });

  it('keeps every arrow of every try, the ones that got away too, until the player leaves', async () => {
    const keepHits = vi.fn();
    const r = await start(20, 'AAA', { keepHits });
    r.hit(0, -5);
    r.hit(1, 62);
    r.run(1500);
    r.hit(0, 3);
    r.to(1800);
    expect(r.inner.phase).toBe('halted');
    r.game.stop();
    r.game.stop();
    expect(keepHits.mock.calls).toEqual([[{ times: [1000, 1500, 1000, 1500], lanes: [0, 1, 0, 1], offsets: [-5, 62, 3, NaN] }, { steps: 20, leadMs: 0, hiddenMs: 0 }]]);
  });

  it('starting over and closing the window keep what was played, with how far ahead it was drawn; an autoplay is nobody’s', async () => {
    const keepHits = vi.fn();
    const r = await start(20, 'AAA', { keepHits, arrowsAhead: true });
    r.hit(0);
    r.game.pause();
    r.game.restart();
    expect(keepHits.mock.calls).toEqual([[expect.objectContaining({ times: [1000] }), { steps: 20, leadMs: 20, hiddenMs: 0 }]]);
    r.hit(0);
    window.dispatchEvent(new Event('pagehide'));
    expect(keepHits).toHaveBeenCalledTimes(2);
    r.game.stop();
    const machine = await start(20, null, { keepHits, autoplay: true });
    machine.to(3000);
    machine.game.stop();
    expect(keepHits).toHaveBeenCalledTimes(2);
  });

  it('follows the screen when its delay changes in the middle of a song, and stands still ahead too while paused on the way back', async () => {
    const r = await start(20, 'AAA', { arrowsAhead: true });
    r.hit(0);
    displayDelay.ms = 40;
    try {
      r.hit(1);
      expect(r.field.at(-1)!.ahead).toBeLessThan(40);
      for (let i = 2; i < 8; i++) r.hit(i);
      expect(r.field.at(-1)!.ahead).toBeCloseTo(40, 0);
      r.hit(8, 62);
      while (r.inner.phase !== 'rewinding') r.run(FRAME);
      r.game.pause();
      r.run(50);
      const [from] = audio.play.mock.lastCall!;
      expect(r.field.at(-1)!.songTime).toBeCloseTo(from + 40, 0);
    } finally {
      displayDelay.ms = 20;
    }
  });

  it('a game left while its song loads has nothing to keep', () => {
    expect(() => new GameController(fake<Stage>({}), fake<Hud>({}), DEFAULT_SETTINGS).stop()).not.toThrow();
  });

  it('Esc is heard while it is stopped: it waits at the start of the next try', async () => {
    const r = await start();
    r.hit(0, 62);
    r.game.pause();
    expect(r.inner.phase).toBe('paused');
    r.run(500);
    const still = r.field.at(-1)!.songTime;
    expect(still).toBeCloseTo(1000 - 1250 - DEFAULT_SETTINGS.offsetMs, 5);
    r.game.resume();
    r.run(1600);
    expect(r.inner.phase).toBe('playing');
    expect(audio.play).toHaveBeenLastCalledWith(1000 - 1250, 120);
    r.game.stop();
  });

  it('the longest streak is kept at each slip and on the way out, and gold goes up when it beats the best', async () => {
    const r = await start();
    for (const i of [0, 1, 2]) r.hit(i);
    expect(r.crest).not.toHaveBeenCalled();
    r.hit(3);
    expect(r.crest).toHaveBeenCalledOnce();
    r.hit(4, 62);
    expect(r.keep).toHaveBeenLastCalledWith({ arrows: 4, ms: 1500 });
    r.run(1000);
    for (let i = 0; i < 6; i++) r.hit(i);
    window.dispatchEvent(new Event('pagehide'));
    expect(r.keep).toHaveBeenLastCalledWith({ arrows: 6, ms: 2500 });
    r.game.stop();
    expect(r.crest).toHaveBeenCalledTimes(2);
  });

  it('starting over from the pause card is a new drill, and keeps the best', async () => {
    const r = await start();
    for (let i = 0; i < 10; i++) r.hit(i);
    r.hit(10, 62);
    r.game.pause();
    expect(r.game.restart()).toBe(true);
    expect(r.keep).toHaveBeenLastCalledWith({ arrows: 10, ms: 4500 });
    audio.clock.song = -1000;
    r.run(FRAME);
    expect(r.shown.at(-1)).toMatchObject({ combo: 0, drill: { tries: 1, ms: 0, passed: expect.any(Number) } });
    expect(ids(r)).toHaveLength(20);
    r.hit(0);
    expect([r.inner.phase, r.shown.at(-1)!.combo]).toEqual(['playing', 1]);
  });

  it('at another rate the music comes back as long before the first arrow, in real time', async () => {
    const r = await start(20, 'AAA', { rate: 1.5 });
    r.hit(0, 62 * 1.5);
    expect(r.slip.mock.calls[0]![0].ms).toBeCloseTo(62, 5);
    r.run(600);
    expect(audio.play).toHaveBeenLastCalledWith(1000 - 1250 * 1.5, 340);
  });

  it('the assist claps of the arrows left unplayed are cancelled, and come back from the checkpoint', async () => {
    const r = await start(20, 'AAA', { assistTick: true });
    const claps = () => audio.scheduleAt.mock.calls.filter(([id]) => id === 'assist-clap').map(([, at]) => at as number);
    audio.scheduledSongTimeMs.mockImplementation(() => audio.clock.song);
    for (let i = 0; i < 10; i++) r.hit(i);
    audio.clearScheduled.mockClear();
    r.hit(10, 62);
    expect(audio.clearScheduled).toHaveBeenCalledOnce();
    const before = claps().length;
    r.run(2400);
    // Arrow 6, the first after the checkpoint, and none of those before it
    expect(claps()[before]).toBe(4000);
    // Nor after a pause while it was stopped
    for (const i of [6, 7]) r.hit(i);
    r.hit(8, 62);
    r.game.pause();
    const paused = claps().length;
    r.game.resume();
    r.run(4000);
    expect(claps()[paused]).toBe(4000);
    audio.scheduledSongTimeMs.mockImplementation(() => 0);
  });

  /** Crosses it with one slip on the way, on arrow 8 */
  const cross = async (r: Awaited<ReturnType<typeof start>>) => {
    for (let i = 0; i < 8; i++) r.hit(i);
    r.hit(8, 62);
    r.run(1000);
    for (const n of ids(r)) r.hit(n);
  };

  it('the end of the song is the end of the drill, in however many tries; a grade is only for one go', async () => {
    const r = await start(16);
    const done = vi.fn();
    r.game.onFinish = done;
    await cross(r);
    r.run(5000);
    expect(done).toHaveBeenCalledOnce();
    expect(r.game.drillReport!.drill).toMatchObject({ complete: true, whole: false });
    expect(audio.play1).toHaveBeenCalledWith('vo-cleared', expect.anything());

    const one = await start(8);
    one.game.onFinish = done;
    one.hit(0, 62);
    one.run(1000);
    for (let i = 0; i < 8; i++) one.hit(i);
    one.run(5000);
    expect(done).toHaveBeenCalledTimes(2);
    expect(one.game.drillReport!.drill.whole).toBe(true);
    expect(audio.play1).toHaveBeenCalledWith('vo-grade-aaa', expect.anything());
  });

  it('a section held in pieces starts again from its top, until it holds in one go', async () => {
    const r = await start(16, 'AAA', { section: { from: 0, to: 60_000 } });
    const done = vi.fn();
    r.game.onFinish = done;
    await cross(r);
    r.run(1500);
    expect(done).not.toHaveBeenCalled();
    expect(ids(r)).toHaveLength(16);
    expect(r.shown.at(-1)!.combo).toBe(0);
    for (let i = 0; i < 16; i++) r.hit(i);
    r.run(5000);
    expect(done).toHaveBeenCalledOnce();
  });

  describe('hidden practice', () => {
    const hidden = (count: number, over: Partial<GameOptions> = {}) => {
      const keepHidden = vi.fn();
      return start(count, null, { practice: { from: 1000, to: note(count - 1).time, hidden: true }, hiddenBook: { best: () => 100, keep: keepHidden }, ...over }).then((r) => ({ ...r, keepHidden }));
    };
    const shown = (r: { shown: HudFrame[] }) => r.shown.at(-1)!.hidden!;
    const gone = (r: { field: PlayfieldFrame[] }) => r.field.at(-1)!.visibility!.vanishAt! * 700;

    it('arrows vanish sooner once the count is known to be full, without a jump, and a best that is beaten is kept', async () => {
      const keepHits = vi.fn();
      const r = await hidden(60, { keepHits });
      for (let i = 0; i < 16; i++) r.hit(i);
      expect([shown(r).ms, gone(r)]).toEqual([100, 100]);
      r.run(FRAME * Math.ceil(250 / FRAME));
      expect(shown(r).ms).toBe(150);
      expect(gone(r)).toBeGreaterThan(100);
      expect(gone(r)).toBeLessThan(150);
      r.run(100);
      expect(gone(r)).toBeCloseTo(150);
      // 100 was the best already
      expect([r.keepHidden.mock.calls.length, shown(r)]).toEqual([0, { ms: 150, best: 100, beaten: false }]);
      for (let i = 16; i < 33; i++) r.hit(i);
      r.run(300);
      expect([r.keepHidden.mock.calls, shown(r), r.crest.mock.calls.length]).toEqual([[[150]], { ms: 200, best: 150, beaten: true }, 1]);
      r.game.stop();
      expect(keepHits).toHaveBeenCalledWith(expect.objectContaining({ times: expect.any(Array) }), { steps: 60, leadMs: 0, hiddenMs: 150 });
    });

    it('goes on from one lap to the next', async () => {
      const r = await hidden(17);
      for (let i = 0; i < 17; i++) r.hit(i);
      r.run(700);
      expect([shown(r).ms, audio.play.mock.calls.length]).toEqual([150, 2]);
      for (let i = 0; i < 16; i++) r.hit(i);
      r.run(300);
      expect(shown(r).ms).toBe(200);
    });

    it('comes back at the third slip, and a new start goes back to the first step', async () => {
      const r = await hidden(60);
      for (let i = 0; i < 17; i++) r.hit(i);
      expect(shown(r).ms).toBe(150);
      r.hit(17, 62);
      r.hit(18, 62);
      expect(shown(r).ms).toBe(150);
      r.hit(19, 62);
      expect(shown(r).ms).toBe(100);
      for (let i = 20; i < 38; i++) r.hit(i);
      expect(shown(r).ms).toBe(150);
      r.game.restart();
      r.run(FRAME);
      expect(shown(r).ms).toBe(100);
    });
  });
});
