import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const audio = vi.hoisted(() => ({
  play1: vi.fn(),
  stopPreview: vi.fn(),
  stopMenuMusic: vi.fn(),
  stopSong: vi.fn(),
  scheduleAt: vi.fn(),
  scheduledSongTimeMs: vi.fn(() => -5000),
  songTimeAt: vi.fn(() => -5000),
  paused: false,
}));
vi.mock('../../../../src/audio', () => ({ audio }));

import { RampScreen, type RampDeps, type RampInput, type RampStage } from '../../../../src/arcade/ramp/screen';
import { ramp } from '../../../../src/arcade/ramp';
import { RAMP_KEY, notesPerSecond, rampPlan, rampRuns, stageBpm, stageEnergy, type RampRun } from '../../../../src/arcade/ramp/rules';
import type { PlayOptions, PlayOutcome } from '../../../../src/arcade/play';
import { DEFAULT_SETTINGS, type Chart, type ResultsData, type Song } from '../../../../src/types';
import type { LaneInput } from '../../../../src/input';

const SEED = 42;
const counts = (o: Partial<ResultsData['judgmentCounts']> = {}): ResultsData['judgmentCounts'] => ({ marvelous: 0, perfect: 0, great: 0, good: 0, boo: 0, miss: 0, ...o });
/** What playChart hands back when the life bar empties on a note at `breakAt` */
const failedAt = (breakAt: number, judged = counts({ marvelous: 90, miss: 10 })) =>
  ({ kind: 'finished', results: { failed: true, errors: [{ time: breakAt, kind: 'miss' }], lifeHistory: [{ time: breakAt + 180, life: 0 }], judgmentCounts: judged } as unknown as ResultsData }) satisfies PlayOutcome;

describe('Ramp screen', () => {
  let parent: HTMLElement;
  let queue: LaneInput[];
  let clock: number;
  let offsetMs: number;
  let screen: RampScreen;
  let onClose: ReturnType<typeof vi.fn>;
  let played: { song: Song; chart: Chart; opts: PlayOptions; resolve: (o: PlayOutcome) => void }[];
  const stage = { renderMenu: vi.fn(), setPerspective: vi.fn() } satisfies RampStage;
  const lanes = { start: vi.fn(), stop: vi.fn(), pollGamepads: vi.fn(), drain: () => queue.splice(0) } satisfies RampInput;

  const press = (lane: number) => queue.push({ lane, timestamp: clock, pressed: true, source: 'keyboard' });
  const frame = (t = clock + 16) => {
    clock = t;
    screen.frame(t);
  };
  const key = (code: string) => window.dispatchEvent(new KeyboardEvent('keydown', { code }));
  const card = () => parent.querySelector('.ramp:not(.hidden) .arc-card')!.textContent!.replace(/\s+/g, ' ');
  const root = () => parent.querySelector('.ramp') as HTMLElement;
  const text = (sel: string) => root().querySelector(sel)?.textContent ?? '';
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const scheduled = () => audio.scheduleAt.mock.calls.map(([id, at]) => [id, Math.round(at as number)]);
  const run = (date: number, start: number, stage: number): RampRun => ({ date, start, stage, accuracy: 90 });

  const open = () => {
    const deps: RampDeps = {
      stage,
      settings: () => ({ ...DEFAULT_SETTINGS, offsetMs }),
      playChart: (song, chart, opts = {}) => new Promise((resolve) => played.push({ song, chart, opts, resolve })),
      onClose,
      lanes,
      now: () => clock,
      seed: () => SEED,
    };
    screen = new RampScreen(parent, deps);
    screen.show();
  };

  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.clearAllMocks();
    audio.paused = false;
    audio.scheduledSongTimeMs.mockReturnValue(-5000);
    audio.songTimeAt.mockReturnValue(-5000);
    queue = [];
    clock = 10_000;
    offsetMs = 0;
    played = [];
    onClose = vi.fn();
    parent = document.createElement('div');
    document.body.appendChild(parent);
  });

  afterEach(() => {
    screen.close();
    parent.remove();
    vi.unstubAllGlobals();
  });

  it('intro card: the rule, the start (stage 0 when never played) and an empty history that says what will show', () => {
    open();
    expect(card()).toContain('Ramp');
    expect(card()).toContain('Stage 0 · 100 BPM');
    expect(card()).toContain('After the first one, this shows your best stage from each start');
    frame();
    expect(stage.renderMenu).toHaveBeenCalledWith(expect.objectContaining({ energy: stageEnergy(0) }));
  });

  it('← → move among the open starts only; the last start played comes preselected', () => {
    rampRuns.add(run(1000, 0, 12));
    open();
    expect(card()).toContain('Stage 0 · 100 BPM');
    for (let i = 0; i < 4; i++) press(3);
    frame();
    expect(card()).toContain(`Stage 10 · ${Math.round(stageBpm(10))} BPM`);
    press(0);
    frame();
    expect(card()).toContain(`Stage 5 · ${Math.round(stageBpm(5))} BPM`);
    screen.close();
    rampRuns.add(run(2000, 10, 11));
    open();
    expect(card()).toContain('Stage 10 ·');
  });

  it('Enter plays a generated, silent stream from the chosen start, as written, badged RAMP', () => {
    rampRuns.add(run(1000, 0, 7));
    open();
    press(3);
    frame();
    key('Enter');
    expect(played).toHaveLength(1);
    const { song, chart, opts } = played[0]!;
    expect(song.silent).toBe(true);
    expect(chart.notes).toEqual(rampPlan(5, SEED).chart.notes);
    expect(chart.timing.bpms[0]!.bpm).toBeCloseTo(stageBpm(5), 9);
    expect(opts).toMatchObject({ badge: 'RAMP', asWritten: true });
    expect(screen.playing).toBe(true);
    expect(parent.querySelector('.ramp')!.classList.contains('playing')).toBe(true);
    expect(document.body.classList.contains('ramp-run')).toBe(true);
    // The game starts the input manager afresh
    expect(lanes.stop).toHaveBeenCalled();
  });

  it('↑ starts too, but not in the first second after a card shows (a pad stomp)', () => {
    open();
    press(2);
    frame(clock + 500);
    expect(played).toHaveLength(0);
    press(2);
    frame(clock + 600);
    expect(played).toHaveLength(1);
  });

  it('background energy follows the stage on the song clock', () => {
    open();
    key('Enter');
    const plan = rampPlan(0, SEED);
    const energy = played[0]!.opts.energy!;
    expect(energy(-1000)).toBe(stageEnergy(0));
    expect(energy(plan.stageStarts[3]! + 1)).toBe(stageEnergy(3));
  });

  it('the click track: a beat ahead on the audio clock from a one-bar count-in, an accent on each stage change', () => {
    open();
    key('Enter');
    // Still the previous timeline: nothing
    audio.scheduledSongTimeMs.mockReturnValue(60_000);
    frame();
    expect(scheduled()).toEqual([]);
    audio.scheduledSongTimeMs.mockReturnValue(-3200);
    frame();
    expect(scheduled()).toEqual([]);
    audio.scheduledSongTimeMs.mockReturnValue(-2500);
    frame();
    expect(scheduled()).toEqual([['assist-clap', -2400]]);
    audio.scheduleAt.mockClear();
    const plan = rampPlan(0, SEED);
    const change = plan.stageStarts[1]!;
    for (let t = -2400; t <= change; t += 100) {
      audio.scheduledSongTimeMs.mockReturnValue(t);
      frame();
    }
    const beats = scheduled().filter(([id]) => id === 'assist-clap');
    // The rest of the count-in, stage 0's 32 beats, stage 1's first
    expect(beats).toHaveLength(3 + 32 + 1);
    expect(new Set(beats.map(([, at]) => at)).size).toBe(beats.length);
    expect(scheduled().filter(([id]) => id === 'grade-slam')).toEqual([['grade-slam', Math.round(change)]]);
  });

  it('a pause cancels what was scheduled: nothing while paused, the clicks after the pause point again on resume', () => {
    open();
    key('Enter');
    audio.scheduledSongTimeMs.mockReturnValue(-3000);
    frame();
    audio.scheduledSongTimeMs.mockReturnValue(1000);
    frame();
    expect(scheduled().at(-1)).toEqual(['assist-clap', 1200]);
    audio.scheduleAt.mockClear();
    audio.paused = true;
    audio.scheduledSongTimeMs.mockReturnValue(950);
    frame();
    frame();
    expect(scheduled()).toEqual([]);
    audio.paused = false;
    audio.scheduledSongTimeMs.mockReturnValue(960);
    frame();
    expect(scheduled()).toEqual([['assist-clap', 1200]]);
  });

  it('the tempo meter beside the lanes: stage, BPM and bars to the next +5 %, with the player offset; it flashes on a new stage', () => {
    offsetMs = 20;
    open();
    key('Enter');
    const plan = rampPlan(0, SEED);
    const meter = () => ({
      stage: text('.ramp-meter-stage'),
      bpm: text('.ramp-meter-bpm b'),
      next: text('.ramp-meter-next'),
      up: (root().querySelector('.ramp-meter') as HTMLElement).dataset.up,
    });
    audio.songTimeAt.mockReturnValue(10);
    frame();
    expect(meter()).toEqual({ stage: 'Stage 0', bpm: '100', next: 'Count-in', up: undefined });
    audio.songTimeAt.mockReturnValue(25);
    frame();
    expect(meter()).toMatchObject({ stage: 'Stage 0', bpm: '100', next: '+5 % in 8 bars', up: undefined });
    // 10 ms of song time past stage 1's start, minus the 20 ms offset: still stage 0, in its last bar
    audio.songTimeAt.mockReturnValue(plan.stageStarts[1]! + 10);
    frame();
    expect(meter()).toMatchObject({ stage: 'Stage 0', next: '+5 % in 1 bar', up: undefined });
    audio.songTimeAt.mockReturnValue(plan.stageStarts[1]! + 20);
    frame();
    expect(meter()).toEqual({ stage: 'Stage 1', bpm: '105', next: '+5 % in 8 bars', up: '1' });
  });

  it('when the life bar empties, clicks stop and the meter holds where the run broke', () => {
    open();
    key('Enter');
    audio.scheduledSongTimeMs.mockReturnValue(-3000);
    audio.songTimeAt.mockReturnValue(-3000);
    frame();
    played[0]!.opts.onFail!();
    const plan = rampPlan(0, SEED);
    audio.scheduledSongTimeMs.mockReturnValue(plan.stageStarts[2]!);
    audio.songTimeAt.mockReturnValue(plan.stageStarts[2]!);
    frame();
    expect(scheduled()).toEqual([]);
    expect(text('.ramp-meter-stage')).not.toBe('Stage 2');
  });

  it('a break is saved and shown: the stage, its tempo and notes/s, accuracy, the history', async () => {
    open();
    key('Enter');
    const plan = rampPlan(0, SEED);
    played[0]!.resolve(failedAt(plan.stageStarts[2]! + 50));
    await flush();
    const runs = rampRuns.all();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ start: 0, stage: 2, accuracy: 90 });
    expect(screen.playing).toBe(false);
    expect(parent.querySelector('.ramp')!.classList.contains('playing')).toBe(false);
    expect(document.body.classList.contains('ramp-run')).toBe(false);
    expect(lanes.start).toHaveBeenCalledTimes(2);
    expect(card()).toContain('Stage 2');
    expect(card()).toContain('First run');
    expect(card()).toContain(`At the break: 110 BPM · ${notesPerSecond(2).toFixed(1)} notes/s`);
    expect(card()).toContain('Accuracy 90.0%');
    expect(card()).toContain('1 run · best 2');
    expect(ramp.status()).toMatch(/^Best stage 2 · /);
    // Again: same start, and no score from this attempt goes anywhere else
    key('Enter');
    expect(played).toHaveLength(2);
  });

  it('a new best says by how much, and a new start unlocked says so', async () => {
    rampRuns.add(run(1000, 0, 4));
    open();
    key('Enter');
    const plan = rampPlan(0, SEED);
    played[0]!.resolve(failedAt(plan.stageStarts[6]! + 50));
    await flush();
    expect(card()).toContain('New best · +2');
    expect(card()).toContain('Start at stage 5 unlocked');
    expect(audio.play1).toHaveBeenCalledWith('clear-fanfare', expect.anything());
  });

  it('below the best: how many stages short', async () => {
    rampRuns.add(run(1000, 0, 9));
    open();
    key('Enter');
    played[0]!.resolve(failedAt(rampPlan(0, SEED).stageStarts[6]! + 50));
    await flush();
    expect(card()).toContain('3 stages below your best (9)');
  });

  it('quit from the pause menu: nothing saved, the card says so', async () => {
    open();
    key('Enter');
    played[0]!.resolve({ kind: 'quit', life: 40 });
    await flush();
    expect(rampRuns.all()).toEqual([]);
    expect(card()).toContain('Run stopped, not saved.');
    expect(localStorage.getItem(RAMP_KEY)).toBeNull();
  });

  it('a chart that cannot start: nothing saved, a notice', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    open();
    key('Enter');
    played[0]!.resolve({ kind: 'error', error: new Error('no audio') });
    await flush();
    expect(rampRuns.all()).toEqual([]);
    expect(card()).toContain('could not start');
    expect(err).toHaveBeenCalled();
  });

  it('Esc: on a card back to the mosaic; during an attempt it belongs to the game (pause, quit)', async () => {
    open();
    key('Enter');
    key('Escape');
    key('Enter');
    expect(onClose).not.toHaveBeenCalled();
    expect(played).toHaveLength(1);
    played[0]!.resolve({ kind: 'quit', life: 50 });
    await flush();
    key('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('close leaves nothing behind, and twice is safe', () => {
    open();
    key('Enter');
    screen.close();
    expect(lanes.stop).toHaveBeenCalled();
    expect(audio.stopSong).toHaveBeenCalled();
    expect(document.body.classList.contains('ramp-run')).toBe(false);
    expect(stage.setPerspective).toHaveBeenLastCalledWith(DEFAULT_SETTINGS.perspective);
    key('Escape');
    key('Enter');
    expect(onClose).not.toHaveBeenCalled();
    expect(played).toHaveLength(1);
    expect(() => screen.close()).not.toThrow();
  });

  it('a chart that ends after close changes nothing', async () => {
    open();
    key('Enter');
    screen.close();
    played[0]!.resolve(failedAt(100));
    await flush();
    expect(rampRuns.all()).toEqual([]);
  });
});

describe('Ramp tile', () => {
  beforeEach(() => localStorage.clear());

  it('a ladder: no status until played, then the best stage', () => {
    expect(ramp.id).toBe('ramp');
    expect(ramp.family).toBe('ladder');
    expect(ramp.status()).toBeNull();
    rampRuns.add({ date: new Date(2026, 11, 3).getTime(), start: 5, stage: 13, accuracy: 88 });
    expect(ramp.status()).toBe('Best stage 13 from 5 · 3 Dec');
  });

  it('malformed saved data reads as never played', () => {
    localStorage.setItem(RAMP_KEY, JSON.stringify([{ date: 1, start: 2, stage: 1, accuracy: 0 }]));
    expect(ramp.status()).toBeNull();
  });
});
