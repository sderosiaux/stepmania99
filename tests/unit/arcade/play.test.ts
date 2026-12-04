import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// playChart drives GameController for the arcade: Esc pauses then quits, Enter resumes, the chart
// stops with its game (abort), and the arcade's defaults (rate 1, its own pause wording) hold.

const h = vi.hoisted(() => {
  class FakeGame {
    static last: FakeGame | null = null;
    static startResult: Promise<void> = Promise.resolve();
    isPaused = false;
    isResuming = false;
    canPause = true;
    life = 42;
    onFinish: ((r: unknown) => void) | null = null;
    opts: Record<string, unknown> | null = null;
    stops = 0;
    constructor() {
      FakeGame.last = this;
    }
    start(_song: unknown, _chart: unknown, opts: Record<string, unknown>) {
      this.opts = opts;
      return FakeGame.startResult;
    }
    stop() {
      this.stops++;
    }
    pause() {
      this.isPaused = true;
    }
    resume() {
      this.isPaused = false;
    }
  }
  return { FakeGame };
});
vi.mock('../../../src/core/game', () => ({ GameController: h.FakeGame }));

import { makePlayChart, type PlayOptions, type PlayOutcome } from '../../../src/arcade/play';
import { DEFAULT_SETTINGS, type Chart, type Song } from '../../../src/types';

const key = (code: string) => window.dispatchEvent(new KeyboardEvent('keydown', { code }));
const game = () => h.FakeGame.last!;
const deps = { stage: {} as never, hud: {} as never, settings: () => ({ ...DEFAULT_SETTINGS, rate: 1.5 }) };
const song = {} as Song;
const chart = {} as Chart;

describe('playChart', () => {
  beforeEach(() => {
    h.FakeGame.last = null;
    h.FakeGame.startResult = Promise.resolve();
    document.body.className = '';
  });
  afterEach(() => vi.restoreAllMocks());

  it("arcade defaults: 1.0x and the arcade's pause wording, even when a game passes them as undefined", () => {
    // Typed code can't pass undefined (exactOptionalPropertyTypes); an untyped spread could
    void makePlayChart(deps)(song, chart, { rate: undefined, quitLabel: undefined, badge: 'X' } as unknown as PlayOptions);
    expect(game().opts).toMatchObject({ autoplay: false, multiplayer: false, rate: 1, quitLabel: 'leave this chart', badge: 'X' });
    void makePlayChart(deps)(song, chart, { rate: 1.1, quitLabel: 'abandon' });
    expect(game().opts).toMatchObject({ rate: 1.1, quitLabel: 'abandon' });
  });

  it('a finished chart resolves with its results and leaves the in-game state', async () => {
    const p = makePlayChart(deps)(song, chart);
    expect(document.body.classList.contains('in-game')).toBe(true);
    game().onFinish!({ score: 1 });
    expect(await p).toEqual({ kind: 'finished', results: { score: 1 } });
    expect(document.body.classList.contains('in-game')).toBe(false);
  });

  it('Esc pauses, Enter resumes, Esc on the pause quits with the life at that moment; keys stop reaching it after', async () => {
    const p = makePlayChart(deps)(song, chart);
    key('Escape');
    expect(game().isPaused).toBe(true);
    key('Enter');
    expect(game().isPaused).toBe(false);
    key('Escape');
    game().life = 17;
    key('Escape');
    expect(await p).toEqual({ kind: 'quit', life: 17 });
    expect(game().stops).toBe(1);
    key('Escape');
    expect(game().stops).toBe(1);
  });

  it('a chart that fails to start resolves as an error and cleans up', async () => {
    h.FakeGame.startResult = Promise.reject(new Error('no music'));
    const out: PlayOutcome = await makePlayChart(deps)(song, chart);
    expect(out.kind).toBe('error');
    expect(game().stops).toBe(1);
    expect(document.body.classList.contains('in-game')).toBe(false);
  });

  it('the chart stops with its game: aborting quits it, and a chart asked after the abort never starts', async () => {
    const abort = new AbortController();
    const play = makePlayChart(deps, abort.signal);
    const p = play(song, chart);
    game().life = 30;
    abort.abort();
    expect(await p).toEqual({ kind: 'quit', life: 30 });
    expect(game().stops).toBe(1);
    expect(document.body.classList.contains('in-game')).toBe(false);
    h.FakeGame.last = null;
    expect(await play(song, chart)).toEqual({ kind: 'quit', life: 0 });
    expect(h.FakeGame.last).toBeNull();
  });
});
