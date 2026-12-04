import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../src/audio', () => ({ audio: { play1: vi.fn(), stopPreview: vi.fn(), stopMenuMusic: vi.fn() } }));

import { RunScreen, type RunInput, type RunLibrary, type RunStage } from '../../../../src/arcade/run/screen';
import { runProgress, runRuns } from '../../../../src/arcade/run/rules';
import { chartModsFor } from '../../../../src/core/game';
import type { Clear } from '../../../../src/arcade/run/library';
import type { PlayOptions, PlayOutcome } from '../../../../src/arcade/play';
import type { SongEntry } from '../../../../src/core/manifest';
import { DEFAULT_SETTINGS, type Chart, type ResultsData, type Song } from '../../../../src/types';
import type { LaneInput } from '../../../../src/input';
import { entry, seeded, songOf, stream } from './fixtures';

// Seven songs at levels 3 to 12, 80 measures of notes each (160 s at 120 BPM): enough for every floor
const LIBRARY: SongEntry[] = [
  entry('alpha', [['Easy', 4], ['Medium', 6], ['Hard', 9]], 'Alpha'),
  entry('bravo', [['Easy', 3], ['Medium', 5], ['Hard', 8]], 'Bravo'),
  entry('charlie', [['Easy', 4], ['Medium', 6], ['Hard', 10]], 'Charlie'),
  entry('delta', [['Medium', 7], ['Hard', 9]], 'Delta'),
  entry('echo', [['Medium', 5], ['Hard', 7]], 'Echo'),
  entry('foxtrot', [['Medium', 6], ['Challenge', 12]], 'Foxtrot'),
  entry('golf', [['Medium', 7], ['Hard', 8]], 'Golf'),
];

interface Call {
  song: Song;
  chart: Chart;
  opts: PlayOptions;
  resolve: (o: PlayOutcome) => void;
}

const results = (over: Partial<ResultsData> = {}): ResultsData =>
  ({ score: 900_000, percentage: 90, finalLife: 60, failed: false, ...over }) as ResultsData;

describe('Run screen', () => {
  let parent: HTMLElement;
  let screen: RunScreen;
  let queue: LaneInput[];
  let calls: Call[];
  let clock: number;
  let exit: ReturnType<typeof vi.fn>;
  let songs: SongEntry[];
  let broken: Set<string>;
  let clears: Clear[];
  let personal: Record<string, number>;
  /** Loads held until the test settles them */
  let slow: boolean;
  let loads: { entry: SongEntry; resolve: (s: Song) => void; reject: (e: unknown) => void }[];

  const stage = {
    playfield: { updateFree: vi.fn() },
    background: { update: vi.fn(), setImage: vi.fn() },
    size: { width: 1600, height: 900 },
    render: vi.fn(),
    setPerspective: vi.fn(),
    setFocus: vi.fn(),
  } as unknown as RunStage & { setPerspective: ReturnType<typeof vi.fn> };
  const lanes = { start: vi.fn(), stop: vi.fn(), pollGamepads: vi.fn(), drain: () => queue.splice(0) } satisfies RunInput;

  const key = (code: string) => window.dispatchEvent(new KeyboardEvent('keydown', { code }));
  const frame = (dt = 16) => {
    clock += dt;
    screen.frame(clock);
  };
  const lane = (l: number) => {
    queue.push({ lane: l, timestamp: clock, pressed: true, source: 'keyboard' });
    frame();
  };
  /** A lane key on the keyboard: this screen sees the keydown, the input manager queues the lane for the next frame */
  const laneKey = (code: string, l: number) => {
    queue.push({ lane: l, timestamp: clock, pressed: true, source: 'keyboard' });
    key(code);
    frame();
  };
  const armed = () => parent.querySelector('.run-armed') !== null;
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const text = (sel: string) => parent.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const names = (sel: string) => [...parent.querySelectorAll(`${sel} h4`)].map((h) => h.textContent ?? '');
  const phase = () => screen.currentPhase;
  const last = () => calls.at(-1)!;

  /** Enter on the route screen, then wait for the chart to load and the floor to start */
  const playRoute = async () => {
    key('Enter');
    await flush();
    expect(phase()).toBe('play');
  };
  const finishFloor = async (over: Partial<ResultsData> = {}) => {
    last().resolve({ kind: 'finished', results: results(over) });
    await flush();
  };
  /** Take the card with this name (it must be offered), or the first one */
  const take = (name?: string) => {
    expect(phase()).toBe('cards');
    const offered = names('.run-pick.card');
    const at = name ? offered.indexOf(name) : 0;
    expect(at, `${name} in ${offered.join(', ')}`).toBeGreaterThanOrEqual(0);
    for (let i = 0; i < at; i++) lane(3);
    key('Enter');
  };

  const library = (): RunLibrary => ({
    songs: () => songs,
    loadSong: (e) =>
      slow
        ? new Promise<Song>((resolve, reject) => loads.push({ entry: e, resolve, reject }))
        : broken.has(e.id)
          ? Promise.reject(new Error('404'))
          : Promise.resolve(songOf(e, stream(0, 320, 1))),
    level: (id, d) => personal[`${id}::${d}`],
    traits: (id) => (id === 'delta' ? ['jack', 'hand'] : []),
    clears: () => clears,
  });

  /** A fresh screen; a previous one must be closed first (its hidden layer is cleared away) */
  const open = (random: () => number = () => 0) => {
    parent.replaceChildren();
    screen = new RunScreen(
      parent,
      {
        stage,
        settings: () => ({ ...DEFAULT_SETTINGS }),
        exit,
        library: library(),
        playChart: (song, chart, opts = {}) => new Promise<PlayOutcome>((resolve) => calls.push({ song, chart, opts, resolve })),
      },
      lanes,
      () => clock,
      random,
      () => 1_000_000 + clock
    );
    screen.show({ ...DEFAULT_SETTINGS });
  };

  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.clearAllMocks();
    queue = [];
    calls = [];
    clock = 0;
    songs = LIBRARY;
    broken = new Set();
    clears = [];
    personal = {};
    slow = false;
    loads = [];
    exit = vi.fn();
    parent = document.createElement('div');
    document.body.appendChild(parent);
  });

  afterEach(() => {
    screen.close();
    parent.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('intro: the rule, the comfort level (6 by default), an empty history; Esc goes back', () => {
    open();
    expect(phase()).toBe('intro');
    expect(text('.arc-lead')).toContain('Seven floors');
    expect(text('.run-comfort b')).toBe('6');
    expect(text('.run-comfort')).toContain('fewer than 5');
    expect(text('.arc-empty')).toContain('Every run is kept');
    expect(stage.setPerspective).toHaveBeenCalledWith('flat', true);
    key('Escape');
    expect(exit).toHaveBeenCalledOnce();
  });

  it('comfort level from the score book, personal levels first', () => {
    clears = ['alpha', 'bravo', 'charlie', 'delta', 'golf'].map((id, i) => ({ songId: id, difficulty: 'Hard', grade: 'AA', date: i }));
    personal = { 'golf::Hard': 9.2 };
    open();
    // Hard levels 9, 8, 10, 9 and Golf's personal 9.2: median 9
    expect(text('.run-comfort b')).toBe('9');
  });

  it('a whole run: seven floors, a card between each, the boss in full, the run kept with its stars', async () => {
    open();
    key('Enter');
    expect(phase()).toBe('route');
    expect(text('.run-kicker')).toContain('Floor 1 · target level 5');
    expect(parent.querySelectorAll('.run-pick.route')).toHaveLength(2);
    expect(parent.querySelectorAll('.run-floors li')).toHaveLength(7);

    for (let floor = 1; floor <= 7; floor++) {
      await playRoute();
      const { opts } = last();
      expect(opts.badge).toBe(floor === 7 ? 'RUN · FLOOR 7 · BOSS' : `RUN · FLOOR ${floor}`);
      expect(opts.initialLife).toBe(floor === 1 ? 50 : 60);
      expect(opts.rate).toBe(1);
      expect(opts.asWritten).toBe(true);
      if (floor < 7) expect(opts.section!.to - opts.section!.from).toBeLessThanOrEqual(40_000);
      else expect(opts.section).toBeUndefined();
      expect(parent.querySelector('.run-hud .run-hud-mult')).not.toBeNull();
      await finishFloor();
      if (floor < 7) {
        expect(phase()).toBe('cards');
        expect(parent.querySelectorAll('.run-pick.card')).toHaveLength(3);
        take();
        expect(phase()).toBe('route');
      }
    }
    expect(phase()).toBe('end');
    expect(text('.arc-big b')).toBe((7 * 900_000).toLocaleString('en-US'));
    expect(text('.run-tags')).toContain('Boss beaten');
    expect(text('.run-stars')).toContain('+9 ★');
    expect(text('.run-card')).toContain('Ascension 1 unlocked');
    const [rec] = runRuns.all();
    expect(rec).toMatchObject({ cleared: 7, stars: 9, abandoned: false, ascension: 0, comfort: 6 });
    expect(runProgress.get()).toEqual({ stars: 9, ascension: 1 });
    // A song is not offered twice while two others are left: 7 songs, six floors of different ones
    expect(new Set(calls.slice(0, 6).map((c) => c.song.id)).size).toBe(6);
  });

  it('a death names the floor and the last pact taken, and keeps the stars', async () => {
    open();
    key('Enter');
    await playRoute();
    await finishFloor();
    take('Overdrive');
    await playRoute();
    expect(last().opts.rate).toBe(1.1);
    await finishFloor({ failed: true, finalLife: 0 });
    expect(phase()).toBe('end');
    expect(text('.run-tags')).toContain('Died on floor 2');
    expect(text('.run-hurt')).toContain('Overdrive');
    expect(runRuns.all()[0]).toMatchObject({ cleared: 1, stars: 1, cards: ['overdrive'], abandoned: false, multiplier: 1.25 });
    expect(runProgress.get().stars).toBe(1);
  });

  it('Esc on the pause menu abandons: a death on that floor', async () => {
    open();
    key('Enter');
    await playRoute();
    last().resolve({ kind: 'quit', life: 44 });
    await flush();
    expect(text('.run-tags')).toContain('Abandoned on floor 1');
    expect(runRuns.all()[0]).toMatchObject({ cleared: 0, abandoned: true, stars: 0 });
  });

  it('Esc between floors asks once, then abandons; any other key goes on', async () => {
    open();
    key('Enter');
    await playRoute();
    await finishFloor();
    key('Escape');
    expect(text('.run-armed')).toContain('a death on floor 2');
    key('KeyA');
    expect(parent.querySelector('.run-armed')).toBeNull();
    expect(phase()).toBe('cards');
    key('Escape');
    key('Escape');
    expect(phase()).toBe('end');
    expect(runRuns.all()[0]).toMatchObject({ cleared: 1, abandoned: true, stars: 1 });
    expect(exit).not.toHaveBeenCalled();
  });

  it('a floor keeps its life: the next floor starts with it, cards change it', async () => {
    open();
    key('Enter');
    await playRoute();
    await finishFloor({ finalLife: 41 });
    take('Shield');
    expect(text('.run-life em')).toBe('41');
    expect(parent.querySelectorAll('.run-shields i.on')).toHaveLength(1);
    await playRoute();
    expect(last().opts).toMatchObject({ initialLife: 41, rules: { shields: 1 } });
    // The pip breaks when the game reports the charge spent
    expect(parent.querySelectorAll('.run-hud-shields i.on')).toHaveLength(1);
    last().opts.onShield!(0);
    expect(parent.querySelectorAll('.run-hud-shields i.on')).toHaveLength(0);
    await finishFloor({ finalLife: 47, shieldsLeft: 0 });
    expect(text('.run-life em')).toBe('47');
    expect(parent.querySelectorAll('.run-shields i.on')).toHaveLength(0);
  });

  it('Steady Hands reaches the floor it was taken for, and only that one', async () => {
    open();
    key('Enter');
    await playRoute();
    await finishFloor();
    take('Steady Hands');
    await playRoute();
    expect(last().opts.rules).toEqual({ shields: 0, comboFrom: 'boo' });
    expect(text('.run-hud .run-chips')).toContain('Steady Hands');
    await finishFloor();
    take('Shield');
    await playRoute();
    expect(last().opts.rules).toEqual({ shields: 1 });
  });

  it('Sudden hides the far part of the field on its floor only; Glass stays for the rest of the run', async () => {
    // Offers are random: seeded runs until both have been offered, and taken
    const seen = { sudden: false, glass: false };
    for (let seed = 1; seed <= 40 && !(seen.sudden && seen.glass); seed++) {
      if (seed > 1) screen.close();
      localStorage.clear();
      open(seeded(seed));
      key('Enter');
      await playRoute();
      let glass = false;
      for (let floor = 2; floor <= 7; floor++) {
        await finishFloor();
        const offered = names('.run-pick.card');
        const pick = offered.find((n) => n === 'Sudden' || (n === 'Glass' && !glass)) ?? offered.find((n) => n !== 'Steady Hands')!;
        take(pick);
        await playRoute();
        const { opts } = last();
        expect(opts.visibility).toEqual(pick === 'Sudden' ? { appearAt: 0.55 } : undefined);
        if (pick === 'Sudden') seen.sudden = true;
        if (pick === 'Glass') glass = true;
        if (glass) expect(opts.rules?.comboFrom).toBe('perfect');
        if (glass && pick !== 'Glass') seen.glass = true;
      }
    }
    expect(seen).toEqual({ sudden: true, glass: true });
  });

  it('a chart that does not load is replaced by the other route', async () => {
    open();
    key('Enter');
    const [first, second] = names('.run-pick.route');
    broken.add(songs.find((s) => s.title === first)!.id);
    await playRoute();
    expect(last().song.title).toBe(second);
    expect(text('.run-board .arc-notice')).toContain(`${first} could not be loaded: playing ${second} instead`);
  });

  it('both routes failing: two other charts, the run goes on', async () => {
    open();
    key('Enter');
    for (const t of names('.run-pick.route')) broken.add(songs.find((s) => s.title === t)!.id);
    key('Enter');
    await flush();
    expect(phase()).toBe('route');
    expect(text('.run-board')).toContain('could not be loaded: two other charts');
    expect(names('.run-pick.route').every((t) => !broken.has(songs.find((s) => s.title === t)!.id))).toBe(true);
  });

  it('nothing at the target: the nearest charts, and the route screen says so', () => {
    songs = [entry('x', [['Hard', 12]], 'X'), entry('y', [['Hard', 11]], 'Y')];
    open();
    key('Enter');
    expect(text('.run-board')).toContain('Nothing at level 5 in your library');
    expect(names('.run-pick.route').sort()).toEqual(['X', 'Y']);
  });

  it('route cards show the level and the weak patterns', () => {
    songs = [entry('delta', [['Medium', 5]], 'Delta'), entry('echo', [['Medium', 5]], 'Echo')];
    personal = { 'echo::Medium': 5.3 };
    open();
    key('Enter');
    const board = text('.run-board');
    expect(board).toContain('Weak for you: jacks · hands');
    expect(board).toContain('my level 5.3');
  });

  it('an empty library cannot start a run', () => {
    songs = [];
    open();
    key('Enter');
    expect(phase()).toBe('intro');
    expect(text('.arc-notice')).toContain('no charts');
    expect(calls).toHaveLength(0);
  });

  it('Ascension: chosen with ← → once unlocked, it raises every target', async () => {
    runProgress.set({ stars: 9, ascension: 2 });
    open();
    expect(text('.arc-option')).toContain('Off');
    lane(3);
    lane(3);
    lane(3);
    expect(text('.arc-option')).toContain('2');
    key('Enter');
    expect(text('.run-kicker')).toContain('target level 7');
  });

  it('↑ confirms too, but not right after a screen comes up', async () => {
    open();
    key('Enter');
    lane(2);
    expect(phase()).toBe('route');
    frame(1000);
    lane(2);
    await flush();
    expect(phase()).toBe('play');
  });

  it('→ then Enter before the next frame: the choice moves first', async () => {
    open();
    key('Enter');
    await playRoute();
    await finishFloor();
    const offered = names('.run-pick.card');
    queue.push({ lane: 3, timestamp: clock, pressed: true, source: 'keyboard' });
    key('Enter');
    expect(phase()).toBe('route');
    await playRoute();
    await finishFloor({ failed: true, finalLife: 0 });
    // The death card lists the one card taken
    expect(text('.run-chips')).toBe(offered[1]);
  });

  it('↑ and Enter in the same frame confirm once', async () => {
    open();
    key('Enter');
    frame(1000);
    queue.push({ lane: 2, timestamp: clock, pressed: true, source: 'keyboard' });
    key('Enter');
    await flush();
    expect(calls).toHaveLength(1);
    await finishFloor();
    expect(phase()).toBe('cards');
  });

  it('the chosen route is the one played', async () => {
    open();
    key('Enter');
    const [, second] = names('.run-pick.route');
    lane(3);
    expect(parent.querySelector('.run-pick.route.on h4')!.textContent).toBe(second);
    await playRoute();
    expect(last().song.title).toBe(second);
  });

  it('close(): listeners and input gone, the layout given back', () => {
    open();
    key('Enter');
    screen.close();
    expect(lanes.stop).toHaveBeenCalled();
    expect(stage.setPerspective).toHaveBeenLastCalledWith('flat');
    key('Escape');
    key('Escape');
    expect(exit).not.toHaveBeenCalled();
    expect(runRuns.all()).toEqual([]);
    screen.close();
  });

  it('closed while a chart loads: nothing is played', async () => {
    open();
    key('Enter');
    key('Enter');
    screen.close();
    await flush();
    expect(calls).toHaveLength(0);
  });

  it('floors are played as written: the player\'s No hands / No mines never apply, Clean Sweep still removes mines', async () => {
    runProgress.set({ stars: 10, ascension: 0 });
    const player = { ...DEFAULT_SETTINGS, noHands: true, noMines: true };
    let swept = false;
    for (let seed = 1; seed <= 40 && !swept; seed++) {
      if (seed > 1) screen.close();
      localStorage.clear();
      runProgress.set({ stars: 10, ascension: 0 });
      open(seeded(seed));
      key('Enter');
      await playRoute();
      expect(last().opts).toMatchObject({ asWritten: true, removeMines: false });
      expect(chartModsFor(player, { multiplayer: false, ...last().opts })).toEqual({ noHands: false, noMines: false });
      await finishFloor();
      if (!names('.run-pick.card').includes('Clean Sweep')) continue;
      take('Clean Sweep');
      await playRoute();
      expect(last().opts).toMatchObject({ asWritten: true, removeMines: true });
      expect(chartModsFor(player, { multiplayer: false, ...last().opts })).toEqual({ noHands: false, noMines: true });
      swept = true;
    }
    expect(swept).toBe(true);
  });

  it('All In: life down to 30, never up, ×2; offered once a run', async () => {
    let done = false;
    for (let seed = 1; seed <= 60 && !done; seed++) {
      if (seed > 1) screen.close();
      localStorage.clear();
      runProgress.set({ stars: 40, ascension: 0 });
      open(seeded(seed));
      key('Enter');
      await playRoute();
      await finishFloor({ finalLife: 60 });
      if (!names('.run-pick.card').includes('All In')) continue;
      take('All In');
      expect(text('.run-life em')).toBe('30');
      expect(text('.run-mult b')).toBe('×2.00');
      for (let floor = 2; floor <= 6; floor++) {
        await playRoute();
        expect(last().opts.initialLife).toBe(floor === 2 ? 30 : 20);
        await finishFloor({ finalLife: 20 });
        expect(names('.run-pick.card')).not.toContain('All In');
        take(names('.run-pick.card').find((n) => n !== 'Second Wind'));
      }
      done = true;
    }
    expect(done).toBe(true);
  });

  it('a song that fails to load is out for the rest of the run, all its charts', async () => {
    songs = ['X', 'Y', 'Z'].map((t) => entry(t.toLowerCase(), [['Easy', 5], ['Medium', 5]], t));
    open();
    key('Enter');
    const [first, second] = names('.run-pick.route');
    broken.add(first!.toLowerCase());
    await playRoute();
    expect(last().song.title).toBe(second);
    await finishFloor();
    take();
    // Its other level-5 chart would be the nearest fresh route
    expect(names('.run-pick.route')).not.toContain(first);
    await playRoute();
    await finishFloor();
    take();
    expect(names('.run-pick.route')).not.toContain(first);
    expect(names('.run-pick.route')).toHaveLength(2);
  });

  it('two charts under one difficulty: the first is the one shown, counted for R, and played', async () => {
    // An Edit read as a second Medium: the 12 is never reached
    songs = [1, 2, 3, 4, 5].map((i) => entry(`d${i}`, [['Medium', 5], ['Medium', 12]], `D${i}`));
    clears = songs.map((e, i) => ({ songId: e.id, difficulty: 'Medium', grade: 'AA', date: i }));
    open();
    expect(text('.run-comfort b')).toBe('5');
    key('Enter');
    expect(text('.run-board')).toContain('Medium 5');
    expect(text('.run-board')).not.toContain('Medium 12');
    await playRoute();
    expect(last().chart.level).toBe(5);
  });

  it('the target only in songs already played: the route screen says so, not that the library has none', async () => {
    songs = [entry('a', [['Medium', 5], ['Hard', 6]], 'A'), entry('b', [['Medium', 5]], 'B'), entry('c', [['Medium', 3]], 'C'), entry('d', [['Medium', 3]], 'D')];
    open();
    key('Enter');
    for (let floor = 1; floor <= 2; floor++) {
      expect(parent.querySelector('.run-board .arc-notice')).toBeNull();
      await playRoute();
      await finishFloor();
      take();
    }
    expect(calls.map((c) => c.song.id).sort()).toEqual(['a', 'b']);
    // Floor 3 aims at 6: only A has one
    expect(text('.run-kicker')).toContain('target level 6');
    expect(text('.run-board')).toContain('Every level-6 chart left is in a song already played this run');
    expect(text('.run-board')).not.toContain('Nothing at level');
    expect(names('.run-pick.route').sort()).toEqual(['C', 'D']);
  });

  it('the target only in songs that failed to load: the route screen says that', async () => {
    songs = [entry('x', [['Medium', 5]], 'X'), entry('w', [['Medium', 5]], 'W'), entry('y', [['Medium', 8]], 'Y'), entry('z', [['Medium', 8]], 'Z')];
    open();
    key('Enter');
    for (const t of names('.run-pick.route')) broken.add(t.toLowerCase());
    key('Enter');
    await flush();
    expect(text('.run-board')).toContain('No level-5 chart left that loads');
    expect(names('.run-pick.route').sort()).toEqual(['Y', 'Z']);
  });

  it('while Esc asks, a keyboard ↑ or K (or a pad ↑) only takes the question back', async () => {
    open();
    key('Enter');
    frame(1000);
    for (const press of [() => laneKey('ArrowUp', 2), () => laneKey('KeyK', 2), () => lane(2), () => laneKey('ArrowRight', 3)]) {
      key('Escape');
      expect(armed()).toBe(true);
      press();
      expect(armed()).toBe(false);
      expect(phase()).toBe('route');
    }
    await flush();
    expect(calls).toHaveLength(0);
    expect(parent.querySelector('.run-pick.route.on h4')!.textContent).toBe(names('.run-pick.route')[0]);
    // The question gone, ↑ takes the route
    laneKey('ArrowUp', 2);
    await flush();
    expect(phase()).toBe('play');
    // And on the cards
    await finishFloor();
    frame(1000);
    key('Escape');
    laneKey('KeyK', 2);
    expect(armed()).toBe(false);
    expect(phase()).toBe('cards');
  });

  it('a → pressed just before Esc moves the choice first; the question stays', () => {
    open();
    key('Enter');
    queue.push({ lane: 3, timestamp: clock, pressed: true, source: 'keyboard' });
    key('Escape');
    expect(armed()).toBe(true);
    expect(parent.querySelector('.run-pick.route.on h4')!.textContent).toBe(names('.run-pick.route')[1]);
  });

  it('the intro says where floors aim: Ascension included, never under level 1', () => {
    open();
    expect(text('.run-comfort small')).toContain('Floors aim at 5 to 7.');
    screen.close();
    runProgress.set({ stars: 9, ascension: 2 });
    open();
    lane(3);
    lane(3);
    expect(text('.run-comfort small')).toContain('Floors aim at 7 to 9 at Ascension 2.');
    screen.close();
    localStorage.clear();
    songs = [1, 2, 3, 4, 5].map((i) => entry(`b${i}`, [['Beginner', 1]], `B${i}`));
    clears = songs.map((e, i) => ({ songId: e.id, difficulty: 'Beginner', grade: 'AAA', date: i }));
    open();
    expect(text('.run-comfort b')).toBe('1');
    expect(text('.run-comfort small')).toContain('Floors aim at 1 to 2.');
  });

  it('closed mid-floor: the shell aborts the chart (a quit), and no run is recorded', async () => {
    open();
    key('Enter');
    await playRoute();
    // closeGame: abort (the chart resolves as a quit), then close(), in one go
    last().resolve({ kind: 'quit', life: 44 });
    screen.close();
    await flush();
    expect(runRuns.all()).toEqual([]);
    expect(runProgress.get()).toEqual({ stars: 0, ascension: 0 });
    expect(lanes.stop).toHaveBeenCalled();
    expect(stage.setPerspective).toHaveBeenLastCalledWith('flat');
    // A quit that comes back later still records nothing
    open();
    key('Enter');
    await playRoute();
    const call = last();
    screen.close();
    await flush();
    call.resolve({ kind: 'quit', life: 10 });
    await flush();
    expect(runRuns.all()).toEqual([]);
  });

  it('Esc twice while a chart loads abandons; the load that comes back late plays nothing', async () => {
    slow = true;
    open();
    key('Enter');
    key('Enter');
    expect(phase()).toBe('loading');
    key('Escape');
    expect(armed()).toBe(true);
    key('Escape');
    expect(phase()).toBe('end');
    expect(runRuns.all()).toEqual([expect.objectContaining({ cleared: 0, abandoned: true, stars: 0 })]);
    loads[0]!.resolve(songOf(loads[0]!.entry, stream(0, 320, 1)));
    await flush();
    expect(calls).toHaveLength(0);
    expect(phase()).toBe('end');
    expect(runRuns.all()).toHaveLength(1);
  });

  it('a late load failure after an abandon changes nothing either', async () => {
    slow = true;
    open();
    key('Enter');
    key('Enter');
    key('Escape');
    key('Escape');
    loads[0]!.reject(new Error('404'));
    await flush();
    expect(phase()).toBe('end');
    expect(text('.run-tags')).toContain('Abandoned on floor 1');
    expect(loads).toHaveLength(1);
  });

  it('the history after a few runs: best per Ascension, the last runs, stars and the next card', async () => {
    runRuns.add({ date: 1, ascension: 0, comfort: 6, score: 3_000_000, cleared: 4, multiplier: 1.4, cards: ['glass'], stars: 4, abandoned: false });
    runProgress.set({ stars: 4, ascension: 0 });
    open();
    const side = text('.arc-side');
    expect(side).toContain('1 run · 4 ★');
    expect(text('.run-ladder li')).toBe('Ascension off3,000,000');
    expect(side).toContain('died on floor 5');
    expect(side).toContain('Clean Sweep unlocks in 6 ★');
  });
});
