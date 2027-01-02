import { describe, expect, it, vi } from 'vitest';

// The game controller's options for the arcade Run's cards: each one absent leaves the chart as it
// always played; present, it reaches the score rules, the playfield and the results.

vi.mock('../../../src/audio', () => ({ audio: { play1: vi.fn(), stun: vi.fn(), mood: vi.fn() } }));

import { GameController, chartModsFor, type GameOptions } from '../../../src/core/game';
import { JudgeEngine, type JudgeEvent } from '../../../src/core/judge';
import { buildTimingData } from '../../../src/core/timing-data';
import { DEFAULT_SETTINGS, DIRECTIONS, type Chart, type Note, type Song } from '../../../src/types';
import type { Stage } from '../../../src/render/stage';
import type { Hud } from '../../../src/render/hud';
import type { PlayfieldFrame } from '../../../src/render/playfield';

const noop: object = new Proxy(() => noop, { get: () => noop, apply: () => noop });

const note = (id: number, lane = 0): Note => ({ id, time: id * 500, beat: id, lane, direction: DIRECTIONS[lane]!, type: 'tap', quant: 4 });
const miss = (n: Note): JudgeEvent => ({ kind: 'tap', note: n, grade: 'miss', offset: 180, time: n.time + 180 });
const great = (n: Note): JudgeEvent => ({ kind: 'tap', note: n, grade: 'great', offset: 60, time: n.time + 60 });
const boo = (n: Note): JudgeEvent => ({ kind: 'tap', note: n, grade: 'boo', offset: 160, time: n.time + 160 });

interface Inner {
  opts: GameOptions;
  notes: Note[];
  rate: number;
  song: Song;
  chart: Chart;
  timing: ReturnType<typeof buildTimingData>;
  judge: JudgeEngine;
  handsRemoved: number;
  score: { life: number; shields?: number };
  resetRun(): void;
  handle(events: JudgeEvent[]): void;
  render(songNow: number, ahead: number, time: number, dt: number): void;
  results(): { shieldsLeft?: number; finalLife: number };
}

function controller(opts: Partial<GameOptions>, stage: object = noop) {
  const g = new GameController(stage as Stage, noop as Hud, { ...DEFAULT_SETTINGS, arrowsAhead: false });
  const inner = g as unknown as Inner;
  const notes = [note(1), note(2), note(3)];
  const timing = { beat0Ms: 0, bpms: [{ beat: 0, bpm: 120 }], stops: [], delays: [] };
  inner.opts = { autoplay: false, multiplayer: false, ...opts };
  inner.notes = notes;
  inner.rate = 1;
  inner.handsRemoved = 0;
  inner.chart = { difficulty: 'Medium', level: 5, notes, timing };
  inner.song = { id: 's', title: 'S', artist: 'A', bpm: 120, musicFile: 'x.ogg', previewStart: 0, previewLength: 10, charts: [inner.chart], timing };
  inner.timing = buildTimingData(timing);
  inner.resetRun();
  return { g, inner, notes };
}

describe('Run options in the game controller', () => {
  it('without rules a miss costs life and nothing reports a shield', () => {
    const onShield = vi.fn();
    const { inner, notes } = controller({ onShield });
    inner.handle([miss(notes[0]!)]);
    expect(inner.score.life).toBe(40);
    expect(onShield).not.toHaveBeenCalled();
    expect('shieldsLeft' in inner.results()).toBe(false);
  });

  it('a shield charge spent is reported with what is left, and the results carry it', () => {
    const onShield = vi.fn();
    const { inner, notes } = controller({ rules: { shields: 2 }, initialLife: 30, onShield });
    inner.handle([miss(notes[0]!)]);
    expect(onShield).toHaveBeenCalledWith(1);
    expect(inner.score.life).toBe(30);
    inner.handle([miss(notes[1]!)]);
    inner.handle([miss(notes[2]!)]);
    expect(onShield.mock.calls).toEqual([[1], [0]]);
    expect(inner.results()).toMatchObject({ shieldsLeft: 0, finalLife: 20 });
  });

  it('Glass in play: a Great costs 5 life; a shield charge takes it instead, and is reported', () => {
    const onShield = vi.fn();
    const { inner, notes } = controller({ rules: { comboFrom: 'perfect', shields: 1 }, initialLife: 50, onShield });
    inner.handle([great(notes[0]!)]);
    expect(onShield).toHaveBeenCalledWith(0);
    expect(inner.score.life).toBe(50.5);
    inner.handle([great(notes[1]!)]);
    expect(inner.score.life).toBe(45.5);
    expect(inner.results()).toMatchObject({ shieldsLeft: 0, finalLife: 45.5 });
  });

  it('Steady Hands in play: a Boo costs nothing; without rules the same Great and Boo play as always', () => {
    const steady = controller({ rules: { comboFrom: 'boo' }, initialLife: 50 });
    steady.inner.handle([great(steady.notes[0]!), boo(steady.notes[1]!)]);
    expect(steady.inner.score.life).toBe(50.5);
    const plain = controller({ initialLife: 50 });
    plain.inner.handle([great(plain.notes[0]!), boo(plain.notes[1]!)]);
    expect(plain.inner.score.life).toBe(45.5);
  });

  it('the playfield gets the Sudden / Hidden visibility only when asked', () => {
    const frames: PlayfieldFrame[] = [];
    const stage = { playfield: { update: (f: PlayfieldFrame) => frames.push(f) }, background: noop, size: { width: 800, height: 600 }, render: noop };
    const plain = controller({}, stage);
    plain.inner.judge = new JudgeEngine(plain.notes);
    plain.inner.render(0, 0, 0, 0.016);
    expect('visibility' in frames[0]!).toBe(false);
    const sudden = controller({ visibility: { appearAt: 0.55 } }, stage);
    sudden.inner.judge = new JudgeEngine(sudden.notes);
    sudden.inner.render(0, 0, 0, 0.016);
    expect(frames[1]!.visibility).toEqual({ appearAt: 0.55 });
  });

  it('No mines: the player setting, or forced by a card; battles keep the chart as written', () => {
    const off = { noHands: false, noMines: false };
    expect(chartModsFor(off, { multiplayer: false })).toEqual({ noHands: false, noMines: false });
    expect(chartModsFor(off, { multiplayer: false, removeMines: true })).toEqual({ noHands: false, noMines: true });
    expect(chartModsFor({ noHands: true, noMines: true }, { multiplayer: false, removeMines: false })).toEqual({ noHands: true, noMines: true });
    expect(chartModsFor({ noHands: true, noMines: true }, { multiplayer: true, removeMines: true })).toEqual({ noHands: false, noMines: false });
    // As written (Ramp): the player's comfort options stay out, the game's own mine removal still applies
    expect(chartModsFor({ noHands: true, noMines: true }, { multiplayer: false, asWritten: true })).toEqual({ noHands: false, noMines: false });
    expect(chartModsFor({ noHands: true, noMines: false }, { multiplayer: false, asWritten: true, removeMines: true })).toEqual({ noHands: false, noMines: true });
    expect(chartModsFor({ noHands: true, noMines: true }, { multiplayer: false, asWritten: true, removeMines: true })).toEqual({ noHands: false, noMines: true });
  });
});
