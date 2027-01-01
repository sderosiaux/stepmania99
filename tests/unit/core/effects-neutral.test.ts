import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The promise behind every effect: a run plays, judges and scores the same with all of them or none.
// The real controller, judge, score, input and playfield; only the audio clock, the
// GPU and the HUD are stand-ins.

const audio = vi.hoisted(() => {
  const clock = { song: 0 };
  return {
    clock,
    unlock: vi.fn(async () => {}), setVolumes: vi.fn(), loadSfx: vi.fn(async () => {}), stopPreview: vi.fn(), stopMenuMusic: vi.fn(),
    setSong: vi.fn(), play: vi.fn(), sync: vi.fn(), pause: vi.fn(), stopSong: vi.fn(), fadeOut: vi.fn(), tapeStop: vi.fn(), play1: vi.fn(),
    stun: vi.fn(), mood: vi.fn(), scheduleAt: vi.fn(), scheduleCountdown: vi.fn(), clearScheduled: vi.fn(),
    scheduledSongTimeMs: vi.fn(() => 0), songDurationMs: 0,
    /** Events carry the song time they were sent at (see press) */
    songTimeAt: vi.fn((t: number) => (t >= 1e9 ? t - 1e9 : clock.song)),
  };
});
vi.mock('../../../src/audio', () => ({ audio }));
vi.mock('../../../src/multiplayer/game-manager', () => ({ multiplayerGameManager: { setOnAttackReceived: vi.fn(), setOnOpponentEliminated: vi.fn() } }));

import { GameController, type GameOptions } from '../../../src/core/game';
import { Playfield } from '../../../src/render/playfield';
import { DEFAULT_SETTINGS, DIRECTIONS, type Chart, type Held, type Note, type NoteType, type ResultsData, type Settings, type Song } from '../../../src/types';
import type { Stage } from '../../../src/render/stage';
import type { Hud, HudFrame } from '../../../src/render/hud';

/** A seeded draw, so that a run can be replayed */
const random = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const noop: object = new Proxy(() => noop, { get: () => noop, apply: () => noop });
const fake = <T extends object>(own: Record<string, unknown>): T => new Proxy(own, { get: (o, k) => (k in o ? o[k as string] : noop) }) as T;
const KEYS = ['KeyS', 'KeyD', 'KeyK', 'KeyL'];

/** 300 notes at 8 a second: taps, jumps, freezes, mines */
function chart(): Chart {
  const rnd = random(11);
  const notes: Note[] = [];
  let id = 0;
  for (let i = 0; i < 240; i++) {
    const time = 1000 + i * 125;
    const lane = Math.floor(rnd() * 4);
    const type: NoteType = i % 17 === 5 ? 'hold' : i % 29 === 7 ? 'mine' : 'tap';
    const add = (l: number, t: NoteType) =>
      notes.push({ id: id++, time, beat: time / 500, lane: l, direction: DIRECTIONS[l]!, type: t, quant: i % 4 === 0 ? 4 : i % 2 === 0 ? 8 : 16, ...(t === 'hold' ? { endTime: time + 300, endBeat: (time + 300) / 500 } : {}) });
    add(lane, type);
    if (i % 8 === 0) add((lane + 2) % 4, 'tap');
  }
  return { difficulty: 'Hard', level: 11, notes, timing: { beat0Ms: 0, bpms: [{ beat: 0, bpm: 120 }], stops: [], delays: [] } };
}

interface KeyAt {
  at: number;
  code: string;
  down: boolean;
}
/** What one pair of hands did: spread around the beat, some arrows missed, some mines stepped on */
function hands(c: Chart): KeyAt[] {
  const rnd = random(23);
  const out: KeyAt[] = [];
  for (const n of c.notes) {
    if (rnd() < (n.type === 'mine' ? 0.5 : 0.04)) continue;
    const at = n.time + (rnd() + rnd() + rnd() - 1.5) * 70;
    out.push({ at, code: KEYS[n.lane]!, down: true }, { at: n.endTime ? n.endTime + 10 : at + 45, code: KEYS[n.lane]!, down: false });
  }
  return out.sort((a, b) => a.at - b.at);
}

describe('effects never reach the game', () => {
  let frame: FrameRequestCallback;
  beforeEach(() => {
    audio.clock.song = -3000;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => ((frame = cb), 1));
    vi.stubGlobal('cancelAnimationFrame', () => {});
  });
  afterEach(() => vi.unstubAllGlobals());

  const send = (k: KeyAt) => {
    const e = new KeyboardEvent(k.down ? 'keydown' : 'keyup', { code: k.code, cancelable: true });
    Object.defineProperty(e, 'timeStamp', { value: 1e9 + k.at });
    window.dispatchEvent(e);
  };

  async function play(settings: Partial<Settings>, opts: Partial<GameOptions>, fps: number): Promise<ResultsData> {
    const c = chart();
    const song: Song = { id: 's', title: 'S', artist: 'A', bpm: 120, musicFile: '', previewStart: 0, previewLength: 0, charts: [c], timing: c.timing, silent: true };
    const stage = fake<Stage>({
      playfield: new Playfield(),
      laneScreenSpan: () => [0.3, 0.7], receptorScreenY: () => 0.2, size: { width: 800, height: 600 },
    });
    const game = new GameController(stage, noop as Hud, { ...DEFAULT_SETTINGS, ...settings });
    await game.start(song, c, { autoplay: false, multiplayer: false, initialLife: 100, ...opts });
    const keys = hands(c);
    let k = 0;
    for (let t = 0; t < 32_500; t += 1000 / fps) {
      while (k < keys.length && keys[k]!.at <= t) send(keys[k++]!);
      audio.clock.song = t;
      frame(t);
    }
    const r = (game as unknown as { results(): ResultsData }).results();
    game.stop();
    return r;
  }
  const judged = ({ score, exScore, maxCombo, judgmentCounts, holdCounts, minesHit, percentage, finalLife, offsets, errors, lossCurve, lifeHistory, grade, failed }: ResultsData) =>
    ({ score, exScore, maxCombo, judgmentCounts, holdCounts, minesHit, percentage, finalLife, offsets, errors, lossCurve, lifeHistory, grade, failed });

  it('everything on, or Focus and nothing: the same judgments, score and life', async () => {
    const full = await play({ effects: 'full' }, {}, 60);
    const bare = await play({ effects: 'focus' }, {}, 60);
    expect(judged(full)).toEqual(judged(bare));
    // The run was worth comparing
    expect(full.judgmentCounts.miss).toBeGreaterThan(3);
    expect(full.minesHit).toBeGreaterThan(1);
  });

  it('nor does the frame rate, with the effects on: 48 and 144 fps judge alike', async () => {
    const [slow, fast] = [await play({ effects: 'full' }, {}, 48), await play({ effects: 'full' }, {}, 144)];
    expect(slow.offsets).toEqual(fast.offsets);
    expect(slow.score).toBe(fast.score);
  });
});

describe('a run with everything on, from lead-in to results', () => {
  let perf = 0;
  let frame: FrameRequestCallback;
  let pads: { index: number; mapping: string; timestamp: number; axes: number[]; buttons: { pressed: boolean }[] }[] = [];
  beforeEach(() => {
    vi.clearAllMocks();
    perf = 1e6;
    pads = [];
    vi.spyOn(performance, 'now').mockImplementation(() => perf);
    vi.stubGlobal('navigator', { ...navigator, getGamepads: () => pads });
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => ((frame = cb), 1));
    vi.stubGlobal('cancelAnimationFrame', () => {});
    audio.scheduledSongTimeMs.mockReturnValue(0);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const note = (id: number, lane: number, time: number): Note => ({ id, time, beat: time / 500, lane, direction: DIRECTIONS[lane]!, type: 'tap', quant: 4 });
  const run = async (notes: Note[], opts: Partial<GameOptions> = {}) => {
    const c: Chart = { difficulty: 'Hard', level: 5, notes, timing: { beat0Ms: 0, bpms: [{ beat: 0, bpm: 120 }], stops: [], delays: [] } };
    const song: Song = { id: 's', title: 'S', artist: 'A', bpm: 120, musicFile: '', previewStart: 0, previewLength: 0, charts: [c], timing: c.timing, silent: true };
    const update = vi.fn();
    const crest = vi.fn();
    const shown: HudFrame[] = [];
    const stage = fake<Stage>({
      playfield: fake({ update }), background: fake({ crest }),
      laneScreenSpan: () => [0.3, 0.7], receptorScreenY: () => 0.2, size: { width: 800, height: 600 },
    });
    const game = new GameController(stage, fake<Hud>({ update: (f: HudFrame) => shown.push(f) }), { ...DEFAULT_SETTINGS });
    audio.clock.song = -3000;
    await game.start(song, c, { autoplay: false, multiplayer: false, ...opts });
    const inner = game as unknown as { phase: string };
    const to = (t: number) => {
      perf += Math.max(0, t - audio.clock.song);
      audio.clock.song = t;
      frame(t);
    };
    const press = (lane: number, at: number) => {
      const e = new KeyboardEvent('keydown', { code: KEYS[lane]!, cancelable: true });
      Object.defineProperty(e, 'timeStamp', { value: 1e9 + at });
      window.dispatchEvent(e);
      const up = new KeyboardEvent('keyup', { code: KEYS[lane]!, cancelable: true });
      Object.defineProperty(up, 'timeStamp', { value: 1e9 + at + 20 });
      window.dispatchEvent(up);
    };
    return { game, inner, stage, update, crest, shown, to, press };
  };

  it('after the last frame of a song, nothing is drawn or heard of the run', async () => {
    const r = await run([note(0, 0, 1000), note(1, 1, 1500)]);
    for (const [lane, t] of [[0, 1000], [1, 1500]] as const) {
      r.press(lane, t);
      r.to(t + 30);
    }
    let results: ResultsData | null = null;
    r.game.onFinish = (x) => (results = x);
    for (let t = 1600; t < 12_000 && !results; t += 100) r.to(t);
    expect(results!.maxCombo).toBe(2);
    expect(audio.mood).toHaveBeenLastCalledWith(null);
    const drawn = r.update.mock.calls.length;
    expect(r.inner.phase).toBe('done');
    frame(0);
    expect(r.update.mock.calls.length).toBe(drawn);
  });

  // Twenty arrows, 400 ms apart from 1000; `late`: by how much some of them are hit late
  const line = Array.from({ length: 20 }, (_, i) => note(i, i % 4, 1000 + i * 400));
  const hands = (r: Awaited<ReturnType<typeof run>>, upTo: number, late: Record<number, number> = {}) => {
    for (let i = 0; i < upTo; i++) {
      const at = 1000 + i * 400;
      r.press(i % 4, at + (late[i] ?? 0));
      r.to(at + (late[i] ?? 0) + 40);
    }
  };
  const book = (best: Held = {}) => {
    const kept: Held[] = [];
    return { kept, heldBook: { best: vi.fn(() => best), keep: (h: Held) => void kept.push(h) } };
  };

  it('AAAA is held until the first Perfect, AAA until the first Great, the rest to the end', async () => {
    const { kept, heldBook } = book({ AAAA: 1200 });
    const r = await run(line, { showPossible: true, heldBook });
    let results: ResultsData | null = null;
    r.game.onFinish = (x) => (results = x);
    hands(r, 20, { 3: 35, 11: 70 });
    for (let t = 9000; t < 20_000 && !results; t += 200) r.to(t);
    const held = { AAAA: 2200, AAA: 5400, AA: Infinity, A: Infinity };
    expect(results!.held).toEqual({ run: held, best: { AAAA: 1200 } });
    // Once, however the run is closed
    expect(kept).toEqual([held]);
    const grades = r.shown.map((f) => f.possible!.grade);
    expect([...new Set(grades)]).toEqual(['AAAA', 'AAA', 'AA']);
    expect(r.shown.at(-1)!.possible!.score).toBe(results!.score);
  });

  it('a run given up or started over counts as far as it went: that is how one learns to hold', async () => {
    const { kept, heldBook } = book();
    const r = await run(line, { showPossible: true, heldBook });
    hands(r, 5, { 2: 35 });
    r.game.restart();
    expect(kept).toEqual([{ AAAA: 1800, AAA: 2600, AA: 2600, A: 2600 }]);
    // The next run chases what was just kept
    expect(heldBook.best).toHaveBeenCalledTimes(2);
    audio.clock.song = -3000;
    r.to(-2900);
    hands(r, 3);
    r.game.stop();
    expect(kept[1]).toEqual({ AAAA: 1800, AAA: 1800, AA: 1800, A: 1800 });
  });

  it('closing the window in the middle of a song counts too', async () => {
    const { kept, heldBook } = book();
    const r = await run(line, { heldBook });
    hands(r, 3);
    window.dispatchEvent(new Event('pagehide'));
    expect(kept).toEqual([{ AAAA: 1800, AAA: 1800, AA: 1800, A: 1800 }]);
    r.game.stop();
    expect(kept).toHaveLength(1);
  });

  it('leaving before the first arrow keeps nothing', async () => {
    const { kept, heldBook } = book();
    const r = await run(line, { heldBook });
    r.to(500);
    r.game.stop();
    expect(kept).toEqual([]);
  });

  it('holding a grade farther than ever sends gold up the skyline, once, and not for a grade already lost', async () => {
    const { heldBook } = book({ AAAA: 5000, AAA: 3900, AA: Infinity });
    const r = await run(line, { showPossible: true, heldBook });
    hands(r, 8, { 1: 35 });
    expect(r.crest).not.toHaveBeenCalled();
    hands(r, 14, { 1: 35 });
    expect(r.crest).toHaveBeenCalledOnce();
    r.game.stop();
  });

  it('not while the arrow that ended the best run may be missed again: a miss is known late', async () => {
    const stream = Array.from({ length: 8 }, (_, i) => note(i, i % 4, 1000 + i * 100));
    const r = await run(stream, { showPossible: true, heldBook: book({ AAAA: 1200, AAA: 1200, AA: 1200 }).heldBook });
    for (const i of [0, 1, 3, 4]) {
      r.press(i % 4, 1000 + i * 100);
      r.to(1002 + i * 100);
    }
    expect(r.shown.at(-1)!.possible).toMatchObject({ grade: 'AAAA', heldTo: 1400 });
    r.to(1420);
    expect(r.shown.at(-1)!.possible!.grade).not.toBe('AAAA');
    expect(r.crest).not.toHaveBeenCalled();
    r.game.stop();
  });

  it('a review plays the mix as it was recorded, whatever the run does', async () => {
    const heard = async (opts: Partial<GameOptions>) => {
      const r = await run(line, opts);
      hands(r, 3);
      const last = audio.mood.mock.lastCall![0] as unknown;
      r.game.stop();
      return last;
    };
    expect(await heard({})).toMatchObject({ danger: 0 });
    expect(await heard({ practice: { from: 0, to: 9000, review: true } })).toBeNull();
  });

  it('shows nothing of it where a run is not a whole song played alone', async () => {
    const r = await run(line);
    r.to(900);
    expect(r.shown.at(-1)!.possible).toBeNull();
    r.game.stop();
  });
});
