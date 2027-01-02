import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';

/**
 * A fake audio clock: song time runs with the perf time the test sets, from where play() put it,
 * and stands still at pause() — what the real engine does on the output clock
 */
const clock = vi.hoisted(() => ({ perf: 0, origin: 0, paused: null as number | null }));

vi.mock('../../../../src/audio', () => ({
  audio: {
    play1: vi.fn(),
    stopPreview: vi.fn(),
    stopMenuMusic: vi.fn(),
    playMenuMusic: vi.fn(),
    menuBeatAt: vi.fn(() => null),
    sync: vi.fn(),
    unlock: vi.fn(async () => {}),
    setVolumes: vi.fn(),
    loadSfx: vi.fn(async () => {}),
    loadMusic: vi.fn(async () => ({})),
    setSong: vi.fn(),
    play: vi.fn((fromMs: number) => {
      clock.origin = clock.perf - fromMs;
      clock.paused = null;
    }),
    pause: vi.fn((atMs: number) => {
      clock.paused = atMs;
    }),
    stopSong: vi.fn(),
    fadeOut: vi.fn(),
    tapeStop: vi.fn(),
    scheduleAt: vi.fn(),
    scheduleCountdown: vi.fn(),
    scheduledSongTimeMs: vi.fn(() => 0),
    songTimeAt: (perf: number) => clock.paused ?? perf - clock.origin,
    songDurationMs: 0,
  },
}));

import { audio } from '../../../../src/audio';
import { SiegeScreen, type SiegeInput, type SiegeStage } from '../../../../src/arcade/siege/screen';
import { SiegeArena } from '../../../../src/arcade/siege/arena';
import { siegeAttempts, type SiegeAttempt } from '../../../../src/arcade/siege/rules';
import { siege } from '../../../../src/arcade/siege';
import { setSongOffset } from '../../../../src/ui/storage';
import type { SongEntry } from '../../../../src/core/manifest';
import type { LaneInput } from '../../../../src/input';
import { DEFAULT_SETTINGS, DIRECTIONS, type Chart, type Difficulty, type Note, type NoteType, type Settings, type Song } from '../../../../src/types';

const KEY = 'sm99.arcade.siege.v1';

let nextId = 0;
const note = (lane: number, time: number, type: NoteType = 'tap', endTime?: number): Note => ({
  id: nextId++,
  time,
  beat: time / 500,
  lane,
  direction: DIRECTIONS[lane]!,
  type,
  quant: 4,
  ...(endTime !== undefined ? { endTime, endBeat: endTime / 500 } : {}),
});

const timing = { beat0Ms: 0, bpms: [{ beat: 0, bpm: 120 }], stops: [], delays: [] };

const entry = (id: string, level = 4, difficulty: Difficulty = 'Easy'): SongEntry => ({
  id,
  pack: 'Test',
  path: id,
  file: 'x.sm',
  title: `Song ${id}`,
  artist: 'Artist',
  musicFile: 'm.ogg',
  silent: true,
  previewStart: 0,
  previewLength: 10,
  bpmMin: 120,
  bpmMax: 120,
  timing,
  charts: [{ difficulty, level, steps: 10 }],
});

const song = (e: SongEntry, notes: Note[]): Song => {
  const chart: Chart = { difficulty: e.charts[0]!.difficulty, level: e.charts[0]!.level, notes, timing };
  return { id: e.id, title: e.title, artist: e.artist, bpm: 120, musicFile: '', previewStart: 0, previewLength: 10, charts: [chart], timing, silent: true };
};

/** A side's stream: `count` taps every `gap` ms from 4 s */
const stream = (lane: number, count: number, gap = 300, from = 4000) => Array.from({ length: count }, (_, i) => note(lane, from + i * gap));

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('Siege screen', () => {
  let parent: HTMLElement;
  let queue: LaneInput[];
  let held: boolean[];
  let onClose: ReturnType<typeof vi.fn>;
  let screen: SiegeScreen;
  let library: SongEntry[];
  let charts: Map<string, Note[]>;
  let settings: Settings;
  let overlay: THREE.Group;

  const playfield = { hitAt: vi.fn(), explodeAt: vi.fn(), flashAt: vi.fn(), updateFree: vi.fn() };
  const background = { update: vi.fn(), hit: vi.fn(), setImage: vi.fn() };
  const lanes: SiegeInput = {
    start: vi.fn(),
    stop: vi.fn(),
    pollGamepads: vi.fn(),
    drain: () => queue.splice(0).sort((a, b) => a.timestamp - b.timestamp),
    releaseAll: vi.fn((timestamp: number) => {
      held.forEach((h, lane) => h && queue.push({ lane, timestamp, pressed: false, source: 'keyboard' }));
      held = [false, false, false, false];
    }),
    isLaneHeld: (lane: number) => held[lane]!,
  };

  const frame = (t: number) => {
    clock.perf = t;
    screen.frame(t);
  };
  /** Frames every 10 ms up to `t` */
  const runTo = (t: number) => {
    for (let x = clock.perf + 10; x < t; x += 10) frame(x);
    frame(t);
  };
  /** Perf time at which song time `ms` is heard (with the player's offset) */
  const perfAt = (ms: number) => clock.origin + ms + settings.offsetMs;
  const press = (lane: number, timestamp: number) => {
    held[lane] = true;
    queue.push({ lane, timestamp, pressed: true, source: 'keyboard' });
  };
  const release = (lane: number, timestamp: number) => {
    held[lane] = false;
    queue.push({ lane, timestamp, pressed: false, source: 'keyboard' });
  };
  /** Hit a note right on time (as heard), let go 40 ms later */
  const hit = (n: Note, lateMs = 0) => {
    runTo(perfAt(n.time) - 5);
    press(n.lane, perfAt(n.time + lateMs));
    frame(perfAt(n.time) + 5);
    release(n.lane, perfAt(n.time) + 40);
    frame(perfAt(n.time) + 45);
  };
  const key = (code: string, timeStamp?: number) => {
    const e = new KeyboardEvent('keydown', { code, cancelable: true });
    if (timeStamp !== undefined) Object.defineProperty(e, 'timeStamp', { value: timeStamp });
    window.dispatchEvent(e);
  };
  const text = (sel: string) => parent.querySelector(sel)?.textContent ?? '';
  const open = (s: Partial<Settings> = {}) => {
    settings = { ...DEFAULT_SETTINGS, ...s };
    screen = new SiegeScreen(parent, {
      stage,
      songs: () => library,
      onClose,
      lanes,
      now: () => clock.perf,
      random: () => 0.3,
      loadSong: async (e) => song(e, charts.get(e.id) ?? stream(0, 10)),
    });
    screen.show(settings);
  };
  /** Enter on the intro card, then the song loads */
  const play = async () => {
    key('Enter');
    await flush();
    expect(screen.state).toBe('play');
  };
  let stage: SiegeStage;
  /** What document.hasFocus() says (jsdom says false until an element is focused) */
  let focused: boolean;
  let focusSpy: { mockRestore: () => void };

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    focused = true;
    focusSpy = vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    clock.perf = 1000;
    clock.origin = 0;
    clock.paused = null;
    queue = [];
    held = [false, false, false, false];
    overlay = new THREE.Group();
    stage = {
      playfield,
      background,
      overlay,
      size: { width: 1600, height: 900 },
      render: vi.fn(),
      setPerspective: vi.fn(),
      setFocus: vi.fn(),
      shake: vi.fn(),
      freeArea: () => ({ width: 16, height: 9 }),
      worldToScreen: (x: number, y: number): [number, number] => [x / 16 + 0.5, 0.5 - y / 9],
    } as unknown as SiegeStage;
    library = [entry('a'), entry('b', 5), entry('c', 3), entry('far', 9)];
    charts = new Map();
    parent = document.createElement('div');
    document.body.appendChild(parent);
    onClose = vi.fn();
  });

  afterEach(() => {
    screen.close();
    parent.remove();
    vi.unstubAllGlobals();
    focusSpy.mockRestore();
  });

  it('opens on the intro card: three songs from the rank band, an empty history that says what it will show', () => {
    open();
    expect(text('.arc-card h2')).toBe('Siege');
    expect(text('.siege-rank')).toContain('Rank 1');
    const offers = [...parent.querySelectorAll('.siege-offers li')];
    expect(offers).toHaveLength(3);
    expect(offers.map((o) => o.querySelector('.siege-offer-title')!.textContent).sort()).toEqual(['Song a', 'Song b', 'Song c']);
    expect(text('.arc-empty')).toContain('stars');
    expect(stage.setPerspective).toHaveBeenCalledWith(DEFAULT_SETTINGS.perspective, true);
    // The arena is on the stage, hidden behind the card
    expect(overlay.children).toHaveLength(1);
    expect(overlay.children[0]!.visible).toBe(false);
  });

  it('an empty library: the card says so', () => {
    library = [];
    open();
    expect(text('.arc-notice')).toContain('no charts');
  });

  it('← → choose a song, Enter plays it at 1.0x whatever the rate setting', async () => {
    open({ rate: 1.5 });
    const second = screen.choices[1]!;
    press(3, clock.perf + 2000);
    frame(clock.perf + 2000);
    expect(parent.querySelectorAll('.siege-offers li')[1]!.classList.contains('on')).toBe(true);
    await play();
    expect(text('.siege-title')).toBe(second.entry.title);
    expect(audio.setSong).toHaveBeenCalledWith(null, 1);
    // Lead-in as in gameplay: 3.2 s before the first note, and never later than -1.5 s
    expect(audio.play).toHaveBeenCalledWith(-1500);
    frame(clock.perf + 16);
    expect(overlay.children[0]!.visible).toBe(true);
  });

  it('enemies come in on their side: ← from the left, at the gate on their note time', async () => {
    charts.set('a', [note(0, 4000), note(2, 4000)]);
    library = [entry('a')];
    open();
    await play();
    frame(perfAt(4000 - 800));
    const arrows = playfield.updateFree.mock.calls.at(-1)![0].arrows as { lane: number; x: number; y: number }[];
    expect(arrows).toHaveLength(2);
    const left = arrows.find((a) => a.lane === 0)!;
    const up = arrows.find((a) => a.lane === 2)!;
    expect(left.y).toBe(0);
    expect(left.x).toBeLessThan(0);
    expect(up.x).toBe(0);
    expect(up.y).toBeGreaterThan(0);
  });

  it('a press is judged at its own timestamp, through the audio clock and the player offset', async () => {
    charts.set('a', [note(0, 4000), note(1, 5000)]);
    library = [entry('a')];
    open({ offsetMs: 40 });
    await play();
    runTo(perfAt(4000) + 60);
    // Pressed on time (as heard), processed in a frame 60 ms later
    press(0, perfAt(4000) + 5);
    frame(perfAt(4000) + 70);
    expect(screen.session!.summary().counts.marvelous).toBe(1);
    // Burst at the left gate
    const [x, y, grade] = playfield.hitAt.mock.calls.at(-1)!;
    expect([Math.sign(x), y, grade]).toEqual([-1, 0, 'marvelous']);
    expect(text('.siege-judge')).toBe('MARVELOUS');
    // Ignored: the next note is missed, judged 180 ms after its time
    runTo(perfAt(5000) + 220);
    expect(screen.session!.summary().counts.miss).toBe(1);
  });

  it('a song plays with its own offset, as everywhere else: presses, enemies and claps follow the sound', async () => {
    setSongOffset('a', 100);
    charts.set('a', [note(0, 4000), note(1, 5000)]);
    library = [entry('a')];
    open({ offsetMs: 40, assistTick: true });
    await play();
    // Heard 100 ms after where the chart has it
    runTo(perfAt(4100));
    press(0, perfAt(4100));
    frame(perfAt(4100) + 5);
    expect(screen.session!.summary().counts.marvelous).toBe(1);
    vi.mocked(audio.scheduledSongTimeMs).mockReturnValue(5000);
    frame(perfAt(4100) + 10);
    expect(vi.mocked(audio.scheduleAt).mock.calls.map(([, at]) => at)).toEqual([4100, 5100]);
    localStorage.removeItem('sm99.song-offsets.v1');
  });

  it('level-up: the clock stops, three upgrades on ← ↑ →, a press in the first moment does not pick, a 3-2-1 brings the song back where it stopped', async () => {
    const notes = stream(0, 12);
    charts.set('a', notes);
    library = [entry('a')];
    open();
    await play();
    for (const n of notes.slice(0, 10)) hit(n);
    expect(screen.state).toBe('levelup');
    expect(audio.pause).toHaveBeenCalledTimes(1);
    const pausedAt = (audio.pause as ReturnType<typeof vi.fn>).mock.calls[0]![0] as number;
    const cards = [...parent.querySelectorAll<HTMLElement>('.siege-upgrade')];
    expect(cards.map((c) => c.querySelector('kbd')!.textContent)).toEqual(['←', '↑', '→']);
    // Each card on its key's side
    expect(parseFloat(cards[0]!.style.left)).toBeLessThan(50);
    expect(parseFloat(cards[1]!.style.top)).toBeLessThan(50);
    expect(parseFloat(cards[2]!.style.left)).toBeGreaterThan(50);
    expect(text('.siege-levelup-head b')).toBe('Level 2');
    const levelUpAt = clock.perf;
    // The song stands still
    frame(levelUpAt + 300);
    expect(audio.songTimeAt(clock.perf)).toBe(pausedAt);
    // A press meant for an enemy, right after the level-up: no pick
    press(0, levelUpAt + 100);
    frame(levelUpAt + 310);
    expect(screen.state).toBe('levelup');
    release(0, levelUpAt + 320);
    // ↓ is not a slot
    press(1, levelUpAt + 800);
    frame(levelUpAt + 810);
    expect(screen.state).toBe('levelup');
    const picked = cards[1]!.dataset.id;
    press(2, levelUpAt + 900);
    frame(levelUpAt + 910);
    expect(screen.state).toBe('resuming');
    expect(screen.session!.taken).toEqual([picked]);
    expect(text('.siege-perks')).not.toBe('');
    runTo(levelUpAt + 910 + 1400);
    expect(screen.state).toBe('resuming');
    expect(audio.play).toHaveBeenCalledTimes(1);
    runTo(levelUpAt + 910 + 1520);
    expect(screen.state).toBe('play');
    expect(audio.play).toHaveBeenLastCalledWith(pausedAt, 120);
  });

  it('Space fires a Shockwave at its own time', async () => {
    charts.set('a', [note(0, 4000), note(3, 4100), note(2, 6000)]);
    library = [entry('a')];
    open();
    await play();
    screen.session!.take('shockwave');
    screen.session!.charges = 1;
    runTo(perfAt(3800));
    expect(text('.siege-shock')).toContain('Shockwave');
    key('Space', perfAt(3700));
    frame(perfAt(3810));
    expect(screen.session!.charges).toBe(0);
    expect(screen.session!.summary().counts.great).toBe(2);
    expect(audio.play1).toHaveBeenCalledWith('whoosh', expect.anything());
  });

  it('Esc pauses the song; Enter brings it back after a 3-2-1; Esc twice stops it, not saved', async () => {
    open();
    await play();
    runTo(perfAt(3000));
    key('Escape');
    expect(screen.state).toBe('paused');
    expect(parent.querySelector('.siege-pause')!.classList.contains('on')).toBe(true);
    expect(audio.pause).toHaveBeenCalled();
    key('Enter');
    expect(screen.state).toBe('resuming');
    runTo(clock.perf + 1600);
    expect(screen.state).toBe('play');
    key('Escape');
    key('Escape');
    expect(screen.state).toBe('card');
    expect(text('.arc-notice')).toContain('not saved');
    expect(siegeAttempts.all()).toEqual([]);
    expect(audio.stopSong).toHaveBeenCalled();
    // Esc on the card leaves
    key('Escape');
    expect(onClose).toHaveBeenCalled();
  });

  it('focus lost: the song pauses; during a level-up the choice waits', async () => {
    const notes = stream(0, 12);
    charts.set('a', notes);
    library = [entry('a')];
    open();
    await play();
    runTo(perfAt(3000));
    focused = false;
    window.dispatchEvent(new Event('blur'));
    expect(screen.state).toBe('paused');
    focused = true;
    key('Enter');
    runTo(clock.perf + 1600);
    for (const n of notes.slice(0, 10)) hit(n);
    expect(screen.state).toBe('levelup');
    focused = false;
    window.dispatchEvent(new Event('blur'));
    focused = true;
    expect(screen.state).toBe('paused');
    key('Enter');
    expect(screen.state).toBe('levelup');
    expect(screen.session!.offer).toHaveLength(3);
  });

  it('an empty core is a defeat: kept in history, nothing gained', async () => {
    charts.set('a', stream(1, 12, 200));
    library = [entry('a')];
    open();
    await play();
    runTo(perfAt(5400));
    expect(screen.state).toBe('outro');
    expect(audio.tapeStop).toHaveBeenCalled();
    // The field empties: nothing more is judged
    expect(playfield.updateFree.mock.calls.at(-1)![0].arrows).toEqual([]);
    runTo(clock.perf + 3100);
    expect(screen.state).toBe('card');
    const saved = siegeAttempts.all();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ songId: 'a', cleared: false, fullCombo: false, upgrades: [] });
    expect(text('.arc-tag')).toContain('Core destroyed');
    expect(text('.arc-recent')).toContain('core down');
    expect(siege.status()).toBe('Rank 1 · 0 ★');
  });

  it('a cleared song is saved with its score and stars; Enter offers new songs, R replays this one', async () => {
    const notes = [note(0, 4000), note(1, 4500), note(2, 5000), note(3, 5500)];
    charts.set('a', notes);
    library = [entry('a')];
    expect(siege.status()).toBeNull();
    open();
    await play();
    for (const n of notes) hit(n);
    runTo(perfAt(5500 + 700));
    expect(screen.state).toBe('outro');
    runTo(clock.perf + 2900);
    expect(screen.state).toBe('card');
    const saved = siegeAttempts.all()[0]!;
    expect(saved).toMatchObject<Partial<SiegeAttempt>>({
      cleared: true,
      fullCombo: true,
      score: 4000,
      accuracy: 100,
      level: 1,
      title: 'Song a',
      chartLevel: 4,
    });
    expect(text('.arc-big b')).toBe('4,000');
    expect(text('.arc-tag')).toBe('First clear of this song');
    expect(parent.querySelectorAll('.siege-result-stars .on')).toHaveLength(3);
    expect(text('.arc-side h3')).toContain('3');
    expect(siege.status()).toBe('Rank 1 · 3 ★');
    // R: the same song again
    key('KeyR');
    await flush();
    expect(screen.state).toBe('play');
    expect(text('.siege-title')).toBe('Song a');
    key('Escape');
    key('Escape');
    // Enter on results draws new offers (none left after the stop: back on the intro)
    expect(text('.arc-card h2')).toBe('Siege');
  });

  it('a chart that fails to load: back on the card, with a word about it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    open();
    screen.close();
    screen = new SiegeScreen(parent, {
      stage,
      songs: () => library,
      onClose,
      lanes,
      now: () => clock.perf,
      random: () => 0.3,
      loadSong: async () => {
        throw new Error('404');
      },
    });
    screen.show(settings);
    key('Enter');
    await flush();
    expect(screen.state).toBe('card');
    expect(text('.arc-notice')).toContain('Could not load');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('close() leaves nothing behind: arena off the stage, input stopped, song stopped, keys ignored', async () => {
    open();
    await play();
    screen.close();
    expect(overlay.children).toHaveLength(0);
    expect(lanes.stop).toHaveBeenCalled();
    expect(audio.stopSong).toHaveBeenCalled();
    expect(stage.setPerspective).toHaveBeenLastCalledWith(DEFAULT_SETTINGS.perspective);
    expect(document.body.classList.contains('in-game')).toBe(false);
    key('Escape');
    expect(onClose).not.toHaveBeenCalled();
    screen.close();
  });

  it('a frame that throws does not end the frame loop', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    open();
    expect(frames).toHaveLength(1);
    (stage.render as ReturnType<typeof vi.fn>).mockImplementationOnce(() => {
      throw new Error('boom');
    });
    expect(() => frames[0]!(clock.perf + 16)).toThrow('boom');
    expect(frames).toHaveLength(2);
    frames[1]!(clock.perf + 32);
    expect(frames).toHaveLength(3);
    // Closed: the loop ends there
    screen.close();
    frames[2]!(clock.perf + 48);
    expect(frames).toHaveLength(3);
  });

  it('storage refusing the attempt: the results still show, and say it was not saved', async () => {
    const notes = [note(0, 4000)];
    charts.set('a', notes);
    library = [entry('a')];
    open();
    await play();
    hit(notes[0]!);
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      runTo(perfAt(4000 + 700));
      expect(screen.state).toBe('outro');
      runTo(clock.perf + 2900);
    } finally {
      setItem.mockRestore();
      warn.mockRestore();
    }
    expect(screen.state).toBe('card');
    expect(text('.arc-big b')).toBe('1,000');
    expect(text('.arc-notice')).toContain('Not saved');
    // No star claimed for an attempt that is not kept
    expect(text('.siege-result-stars')).not.toContain('+');
    expect(siegeAttempts.all()).toEqual([]);
  });

  it('the ring flashes hurt when a hit costs the core: a Good does (-2), a Great does not', async () => {
    const hurt = vi.spyOn(SiegeArena.prototype, 'hurt');
    const notes = [note(0, 4000), note(1, 5000)];
    charts.set('a', notes);
    library = [entry('a')];
    open();
    await play();
    const late = (n: Note, ms: number) => {
      runTo(perfAt(n.time + ms));
      press(n.lane, perfAt(n.time + ms));
      frame(perfAt(n.time + ms) + 5);
      release(n.lane, perfAt(n.time + ms) + 30);
    };
    late(notes[0]!, 60);
    expect(screen.session!.summary().counts.great).toBe(1);
    expect(hurt).not.toHaveBeenCalled();
    late(notes[1]!, 120);
    expect(screen.session!.summary().counts.good).toBe(1);
    expect(hurt).toHaveBeenCalledTimes(1);
    expect(screen.session!.core).toBe(50 + 0.5 - 2);
    hurt.mockRestore();
  });

  it('Space pressed just before a pause fires at its own time, not after the pause on a clock that moved', async () => {
    charts.set('a', [note(0, 4000), note(3, 4100), note(2, 6000)]);
    library = [entry('a')];
    open();
    await play();
    screen.session!.take('shockwave');
    screen.session!.charges = 1;
    runTo(perfAt(3700));
    // Space then Esc, no frame in between
    key('Space', perfAt(3700));
    key('Escape');
    expect(screen.state).toBe('paused');
    expect(screen.session!.charges).toBe(0);
    expect(screen.session!.summary().counts.great).toBe(2);
    key('Enter');
    runTo(clock.perf + 1600);
    expect(screen.state).toBe('play');
    runTo(clock.perf + 100);
    // Nothing fired again; the enemy at 6 s still comes
    expect(screen.session!.summary().counts.great).toBe(2);
    expect(screen.session!.enemiesLeft).toBe(1);
  });

  it('a defeat found while pausing still plays the tape-stop: the clock is not stopped under it', async () => {
    charts.set('a', [note(0, 4000), note(0, 6000)]);
    library = [entry('a')];
    open();
    await play();
    screen.session!.core = 5;
    runTo(perfAt(3000));
    // A lane held into the pause: it is released there
    press(1, perfAt(3000));
    // This frame judges up to 4165: the miss due at 4180 is not declared yet
    runTo(perfAt(4190));
    expect(screen.state).toBe('play');
    // The release at the pause instant reaches 4190: the miss empties the core
    key('Escape');
    expect(screen.state).toBe('outro');
    expect(audio.tapeStop).toHaveBeenCalled();
    expect(audio.pause).not.toHaveBeenCalled();
    expect(parent.querySelector('.siege-pause')!.classList.contains('on')).toBe(false);
  });

  it('a level reached while pausing (a turret kill) goes straight to its choice: one 3-2-1, after the pick', async () => {
    charts.set('a', [note(0, 4000), ...stream(0, 6, 300, 5000)]);
    library = [entry('a')];
    open();
    await play();
    runTo(perfAt(4300));
    const s = screen.session!;
    expect(s.misses[0]).toBe(1);
    s.take('turret');
    s.xp = 29;
    press(1, perfAt(4500));
    // Judged up to 4785: the turret's shot at 4800 is still to come
    runTo(perfAt(4810));
    expect(s.offer).toBeNull();
    key('Escape');
    expect(screen.state).toBe('paused');
    expect(s.offer).toHaveLength(3);
    key('Enter');
    expect(screen.state).toBe('levelup');
    expect(audio.play).toHaveBeenCalledTimes(1);
    const at = clock.perf;
    press(0, at + 800);
    frame(at + 810);
    expect(screen.state).toBe('resuming');
    runTo(clock.perf + 1600);
    expect(screen.state).toBe('play');
    expect(audio.play).toHaveBeenCalledTimes(2);
    expect(audio.pause).toHaveBeenCalledTimes(1);
  });

  it('a level reached on the last enemy offers nothing: the song ends, no upgrade recorded', async () => {
    const notes = stream(0, 10);
    charts.set('a', notes);
    library = [entry('a')];
    open();
    await play();
    for (const n of notes) hit(n);
    expect(screen.state).toBe('play');
    expect(screen.session!.level).toBe(2);
    expect(text('.siege-msg')).toContain('LEVEL 2');
    runTo(perfAt(notes.at(-1)!.time + 700));
    expect(screen.state).toBe('outro');
    runTo(clock.perf + 2900);
    expect(siegeAttempts.all()[0]).toMatchObject({ cleared: true, level: 2, upgrades: [] });
  });

  it('focus lost while the song loads: it starts paused', async () => {
    open();
    focused = false;
    key('Enter');
    await flush();
    expect(screen.state).toBe('paused');
    expect(audio.pause).toHaveBeenCalled();
    focused = true;
    key('Enter');
    expect(screen.state).toBe('resuming');
  });

  it('the pause card takes ↑ as the other cards do, after the same 1 s lock', async () => {
    open();
    await play();
    runTo(perfAt(3000));
    key('Escape');
    expect(text('.siege-pause-card')).toContain('↑');
    const at = clock.perf;
    press(2, at + 500);
    frame(at + 510);
    expect(screen.state).toBe('paused');
    release(2, at + 600);
    press(1, at + 1000);
    frame(at + 1010);
    expect(screen.state).toBe('paused');
    press(2, at + 1000);
    frame(at + 1020);
    expect(screen.state).toBe('resuming');
  });

  it('history: the rank, its progress, the unlocks and the last attempts', () => {
    const fc = (i: number): SiegeAttempt => ({
      date: 1000 + i,
      songId: `s${i}`,
      difficulty: 'Easy',
      title: `S${i}`,
      chartLevel: 4,
      score: 9000 + i,
      accuracy: 100,
      cleared: true,
      fullCombo: true,
      level: 2,
      upgrades: ['pierce'],
    });
    localStorage.setItem(KEY, JSON.stringify([fc(1), fc(2), fc(3)]));
    open();
    // 9 stars: rank 2, levels 5-7, Turret unlocked
    expect(text('.siege-rank')).toContain('Rank 2');
    expect(text('.siege-rank')).toContain('5-7');
    expect(text('.siege-ladder')).toContain('3 ★ to rank 3');
    expect([...parent.querySelectorAll('.siege-unlocks li.on')].map((l) => l.textContent)).toEqual(['Turret rank 2']);
    expect(parent.querySelectorAll('.arc-recent li')).toHaveLength(3);
    expect(siege.status()).toBe('Rank 2 · 9 ★');
  });
});
