import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The audio clock: song time runs with performance time from where play() put it, and stops on pause */
const clock = vi.hoisted(() => ({ perf: 0, startPerf: 0, startMs: 0, paused: null as number | null }));
const songAt = (perf: number) => clock.paused ?? perf - clock.startPerf + clock.startMs;

vi.mock('../../../../src/audio', () => ({
  audio: {
    unlock: vi.fn(async () => {}),
    stopPreview: vi.fn(),
    stopMenuMusic: vi.fn(),
    setVolumes: vi.fn(),
    loadSfx: vi.fn(async () => {}),
    loadMusic: vi.fn(async () => {
      throw new Error('no music in tests');
    }),
    setSong: vi.fn(() => (clock.paused = null)),
    play: vi.fn((fromMs: number) => {
      clock.paused = null;
      clock.startPerf = clock.perf;
      clock.startMs = fromMs;
    }),
    pause: vi.fn((at: number) => (clock.paused = at)),
    stopSong: vi.fn(() => (clock.paused = null)),
    sync: vi.fn(),
    songTimeAt: (perf: number) => songAt(perf),
    scheduledSongTimeMs: () => songAt(clock.perf),
    tone: vi.fn(),
    play1: vi.fn(),
    fadeOut: vi.fn(),
    tapeStop: vi.fn(),
  },
}));

import * as THREE from 'three';
import { audio } from '../../../../src/audio';
import { SplitScreen, type SplitInput, type SplitStage } from '../../../../src/arcade/split/screen';
import { split } from '../../../../src/arcade/split';
import { splitLadder, splitRuns, type LadderTrack } from '../../../../src/arcade/split/progress';
import { BEATS_PER_BAR, endTimeOf, halfOf, type SplitTrack } from '../../../../src/arcade/split/rules';
import { DEFAULT_SETTINGS, type Difficulty, type Settings, type Song } from '../../../../src/types';
import type { LaneInput } from '../../../../src/input';
import type { SongEntry } from '../../../../src/core/manifest';
import { measure, perfectPresses, sm, songOf } from './fixtures';

const entry = (id: string, charts: [Difficulty, number][]): SongEntry => ({
  id,
  pack: 'P',
  path: `P/${id}`,
  file: `${id}.sm`,
  title: `Song ${id}`,
  artist: 'A',
  musicFile: '',
  silent: true,
  previewStart: 0,
  previewLength: 10,
  bpmMin: 120,
  bpmMax: 120,
  timing: { beat0Ms: 0, bpms: [{ beat: 0, bpm: 120 }], stops: [], delays: [] },
  charts: charts.map(([difficulty, level]) => ({ difficulty, level, steps: 64 })),
});

/** One song per level 1..12 (levels as track numbers), each chart `bars` bars of quarter notes over both halves */
const LEVELS = Array.from({ length: 12 }, (_, i) => i + 1);
const DIFFS: Difficulty[] = ['Beginner', 'Easy', 'Medium', 'Hard', 'Challenge'];
function library(bars: number): { entries: SongEntry[]; songs: Map<string, Song> } {
  const entries = LEVELS.map((level) => entry(`s${level}`, [[DIFFS[level % 5]!, level]]));
  const songs = new Map(
    entries.map((e) => {
      const [c] = e.charts;
      const song = songOf(sm(Array.from({ length: bars }, () => measure(4, (i) => ['1000', '0001', '0100', '0010'][i]!)), { difficulty: c!.difficulty, level: c!.level }), e.id);
      return [e.id, song];
    })
  );
  return { entries, songs };
}

const cleared = (level: number): LadderTrack => ({ level, songId: `s${level}`, difficulty: DIFFS[level % 5]!, best: { stars: 3, gems: 10, total: 10, sharp: 0 } });

describe('Split screen', () => {
  let parent: HTMLElement;
  let queue: LaneInput[];
  let onClose: ReturnType<typeof vi.fn>;
  let screen: SplitScreen;
  let settings: Settings;
  let lib: ReturnType<typeof library>;
  const load = vi.fn(async (e: SongEntry) => lib.songs.get(e.id)!);

  const playfield = { hitAt: vi.fn(), flashAt: vi.fn(), explodeAt: vi.fn(), updateFree: vi.fn() };
  const stage = {
    playfield,
    background: { update: vi.fn(), hit: vi.fn(), setImage: vi.fn() },
    overlay: new THREE.Group(),
    size: { width: 1600, height: 900 },
    render: vi.fn(),
    setPerspective: vi.fn(),
    setFocus: vi.fn(),
    shake: vi.fn(),
    freeArea: () => ({ width: 16, height: 9 }),
  } as unknown as SplitStage;
  const lanes: SplitInput = {
    start: vi.fn(),
    stop: vi.fn(),
    pollGamepads: vi.fn(),
    drain: () => queue.splice(0).sort((a, b) => a.timestamp - b.timestamp),
  };

  const key = (code: string) => window.dispatchEvent(new KeyboardEvent('keydown', { code }));
  const text = (sel: string) => parent.querySelector(sel)?.textContent ?? '';
  const frame = (t: number) => {
    clock.perf = t;
    screen.frame(t);
  };
  const tick = (ms: number) => frame(clock.perf + ms);
  /** Performance time at which a song time is heard (playing, not paused) */
  const perfOf = (songMs: number) => songMs - clock.startMs + clock.startPerf;
  const press = (lane: number, timestamp: number) => queue.push({ lane, timestamp, pressed: true, source: 'keyboard' });

  /** Enter, then the song loads (promises) and the first frame runs */
  async function startTrack(): Promise<SplitTrack> {
    key('Enter');
    await vi.waitFor(() => expect(screen.state).toBe('playing'));
    tick(16);
    return screen.track!;
  }

  /** Frames every 16 ms, presses (song ms, offset included) queued as their time comes, until `until` */
  function playOut(presses: { lane: number; t: number }[], until: (s: SplitScreen) => boolean, maxMs = 200000) {
    let i = 0;
    for (let n = 0; n < maxMs / 16; n++) {
      const next = clock.perf + 16;
      while (i < presses.length && perfOf(presses[i]!.t + settings.offsetMs) <= next) {
        press(presses[i]!.lane, perfOf(presses[i]!.t + settings.offsetMs));
        i++;
      }
      frame(next);
      if (until(screen)) return;
    }
    throw new Error(`never reached the end (state ${screen.state})`);
  }

  function open(s: Partial<Settings> = {}) {
    // The shell gives each opening a fresh layer
    parent.innerHTML = '';
    settings = { ...DEFAULT_SETTINGS, ...s };
    screen = new SplitScreen(parent, { stage, settings: () => settings, songs: () => lib.entries, onClose, lanes, load, now: () => clock.perf, random: () => 0 });
    screen.show();
  }

  /** jsdom's document has no focus until an element takes it: a player's window has it */
  let focused = true;

  beforeEach(() => {
    localStorage.clear();
    focused = true;
    vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.clearAllMocks();
    Object.assign(clock, { perf: 10000, startPerf: 0, startMs: 0, paused: null });
    queue = [];
    lib = library(8);
    stage.overlay.clear();
    parent = document.createElement('div');
    document.body.appendChild(parent);
    onClose = vi.fn();
    open();
  });

  afterEach(() => {
    screen.close();
    parent.remove();
    vi.unstubAllGlobals();
    vi.mocked(document.hasFocus).mockRestore();
  });

  it('opens on track 1, the lowest level of the library, with its rule; the history says what it will show', () => {
    expect(text('.arc-card h2')).toBe('Split');
    expect(text('.arc-option b')).toBe('1');
    expect(text('.split-pick-song')).toContain('Song s1');
    expect(text('.split-rule')).toContain('Gems only');
    expect(text('.arc-empty')).toContain('Every attempt is kept');
    expect(stage.setPerspective).toHaveBeenCalledWith(DEFAULT_SETTINGS.perspective, true);
    expect(split.status()).toBeNull();
  });

  it('a clean track: every gem caught, 3 stars saved, the next track opens and the tile says so', async () => {
    const track = await startTrack();
    expect(audio.setSong).toHaveBeenCalledWith(null, 1);
    expect(track.objects.every((o) => o.kind === 'gem')).toBe(true);
    playOut(perfectPresses(track), (s) => s.state === 'card');
    const [run] = splitRuns.all();
    expect(run).toMatchObject({ track: 1, level: 1, songId: 's1', stars: 3, gems: track.objects.length, total: track.objects.length, hits: 0, finished: true, source: 'keyboard' });
    expect(splitLadder.get().tracks.map((t) => t.level)).toEqual([1, 2]);
    expect(parent.querySelectorAll('.arc-big .split-stars i.on')).toHaveLength(3);
    expect(text('.arc-tag')).toBe('Cleared · track 2 is open');
    // The card now offers track 2
    expect(text('.arc-option b')).toBe('2');
    expect(text('.arc-card .arc-actions')).toContain('Next track');
    expect(split.status()).toBe('Track 2 · 3 ★');
    expect(stage.overlay.children).toHaveLength(1);
  });

  it('position, not taps: presses are placed on the audio clock with the player’s offset', async () => {
    screen.close();
    open({ offsetMs: 40 });
    const track = await startTrack();
    const gem = track.objects.find((o) => o.kind === 'gem' && o.column === 1)!;
    // Heard 20 ms after the gem lands: 20 ms before it once the 40 ms offset is taken off, a sharp catch
    playOut([{ lane: 1, t: gem.time - 20 }], () => songAt(clock.perf) - 40 > gem.time + 100);
    // Before it: a gem on each orb's starting column, caught without a move
    expect(screen.run!.gems).toBe(3);
    expect(screen.run!.sharp).toBe(1);
    expect(playfield.hitAt).toHaveBeenCalledWith(expect.any(Number), expect.any(Number), 'marvelous');
    expect(audio.tone).toHaveBeenCalled();
  });

  it('a gem landing in an orb’s column sparkles without a ring unless the move was sharp', async () => {
    const track = await startTrack();
    const gem = track.objects.find((o) => o.kind === 'gem' && o.column === 1)!;
    playOut([{ lane: 1, t: gem.time - 300 }], () => songAt(clock.perf) > gem.time + 100);
    expect(screen.run!.gems).toBe(3);
    expect(screen.run!.sharp).toBe(0);
    expect(playfield.hitAt).not.toHaveBeenCalled();
    expect(text('.split-gems b')).toBe('3');
  });

  it('three walls hit: out of lives, saved with no star, the track’s best kept', async () => {
    lib = library(24);
    splitLadder.set({ tracks: [cleared(1), cleared(2), cleared(3), { ...cleared(4), best: { stars: 2, gems: 9, total: 10, sharp: 0 } }] });
    screen.close();
    open();
    // Track 4 is cleared: the card offers track 5, ← goes back to 4
    expect(text('.arc-option b')).toBe('5');
    queue.push({ lane: 0, timestamp: clock.perf, pressed: true, source: 'keyboard' });
    tick(16);
    expect(text('.arc-option b')).toBe('4');
    expect(text('.split-rule')).toContain('Walls');
    const track = await startTrack();
    const walls = track.objects.filter((o) => o.kind === 'wall');
    expect(walls.length).toBeGreaterThanOrEqual(3);
    // Walk into each wall
    const presses = walls.map((w) => ({ lane: w.column, t: w.time - 60 })).filter((p, i, all) => !all.some((q, j) => j < i && Math.abs(q.t - p.t) < 1));
    playOut(presses, (s) => s.state === 'outro');
    expect(screen.run!.hits).toBe(3);
    expect(stage.shake).toHaveBeenCalledTimes(3);
    expect(audio.play1).toHaveBeenCalledWith('mine-explode', expect.anything());
    expect(audio.tapeStop).toHaveBeenCalled();
    expect(parent.querySelectorAll('.split-lives i.lost')).toHaveLength(3);
    playOut([], (s) => s.state === 'card');
    expect(splitRuns.all()[0]).toMatchObject({ track: 4, stars: 0, finished: false, hits: 3 });
    expect(splitLadder.get().tracks[3]!.best!.stars).toBe(2);
    expect(splitLadder.get().tracks).toHaveLength(5);
    expect(text('.arc-tag')).toBe('Out of lives · best kept: ★★');
    expect(text('.arc-card .arc-actions')).toContain('Retry');
  });

  it('Esc pauses on the exact song time; Enter resumes after 3-2-1 from there; nothing moves meanwhile', async () => {
    await startTrack();
    tick(2000);
    const before = songAt(clock.perf);
    key('Escape');
    expect(screen.state).toBe('paused');
    expect(audio.pause).toHaveBeenCalledWith(before);
    expect(parent.querySelector('.split')!.classList.contains('paused')).toBe(true);
    press(1, clock.perf + 5);
    tick(5000);
    expect(screen.run!.column(0)).toBe(0);
    key('Enter');
    expect(screen.state).toBe('resuming');
    tick(16);
    expect(text('.split-msgs')).toContain('3');
    tick(500);
    tick(500);
    expect(screen.state).toBe('resuming');
    tick(520);
    expect(screen.state).toBe('playing');
    expect(audio.play).toHaveBeenLastCalledWith(before, 120);
    expect([...parent.querySelectorAll('.split-msg')].map((m) => m.textContent)).toEqual(expect.arrayContaining(['3', '2', '1']));
  });

  it('Esc during the countdown pauses again; Esc on the pause leaves the track, not saved', async () => {
    await startTrack();
    key('Escape');
    key('Enter');
    tick(100);
    key('Escape');
    expect(screen.state).toBe('paused');
    key('Escape');
    expect(screen.state).toBe('card');
    expect(audio.stopSong).toHaveBeenCalled();
    expect(text('.arc-notice')).toContain('not saved');
    expect(splitRuns.all()).toEqual([]);
    key('Escape');
    expect(onClose).toHaveBeenCalled();
  });

  it('losing focus pauses', async () => {
    await startTrack();
    focused = false;
    window.dispatchEvent(new Event('blur'));
    expect(screen.state).toBe('paused');
  });

  it('a track that starts in a window shown but not focused starts paused, then resumes on Enter', async () => {
    focused = false;
    key('Enter');
    await vi.waitFor(() => expect(screen.state).toBe('paused'));
    expect(audio.pause).toHaveBeenCalled();
    expect(parent.querySelector('.split')!.classList.contains('paused')).toBe(true);
    // The clock waits at the lead-in: the gem on beat 0, under the left orb, has not landed 5 s later
    const at = songAt(clock.perf);
    tick(5000);
    expect(songAt(clock.perf)).toBe(at);
    expect(screen.run!.gems).toBe(0);
    focused = true;
    key('Enter');
    expect(screen.state).toBe('resuming');
  });

  it('a song with two charts of one difficulty plays the chart of the track’s level, and saves that level', async () => {
    // An Edit reads as Medium: level 5 (← only) and level 12 (← → jumps) share the difficulty
    const easyBars = Array.from({ length: 8 }, () => measure(4, () => '1000'));
    const hardBars = Array.from({ length: 8 }, () => measure(4, () => '1001'));
    lib.entries = [entry('dual', [['Medium', 5], ['Medium', 12]])];
    lib.songs.set('dual', songOf(sm(easyBars, { difficulty: 'Medium', level: 5, more: [{ measures: hardBars, difficulty: 'Edit', level: 12 }] }), 'dual'));
    expect(lib.songs.get('dual')!.charts.map((c) => [c.difficulty, c.level])).toEqual([
      ['Medium', 5],
      ['Medium', 12],
    ]);
    splitLadder.set({ tracks: [{ level: 5, songId: 'dual', difficulty: 'Medium', best: { stars: 3, gems: 32, total: 32, sharp: 0 } }, { level: 12, songId: 'dual', difficulty: 'Medium', best: null }] });
    screen.close();
    open();
    expect(text('.arc-option b')).toBe('2');
    expect(text('.split-pick-song small')).toBe('Medium 12');
    const track = await startTrack();
    expect(track.objects.filter((o) => o.kind === 'gem')).toHaveLength(64);
    playOut(perfectPresses(track), (s) => s.state === 'card');
    expect(splitRuns.all()[0]).toMatchObject({ track: 2, level: 12, difficulty: 'Medium', total: 64 });
  });

  it('on the card ← → pick an unlocked track, ↑ plays it after the card’s first second', async () => {
    splitLadder.set({ tracks: [cleared(1), cleared(2), { ...cleared(3), best: null }] });
    screen.close();
    open();
    expect(text('.arc-option b')).toBe('3');
    queue.push({ lane: 3, timestamp: clock.perf, pressed: true, source: 'keyboard' });
    tick(16);
    expect(text('.arc-option b')).toBe('3');
    queue.push({ lane: 0, timestamp: clock.perf, pressed: true, source: 'gamepad' });
    tick(16);
    expect(text('.arc-option b')).toBe('2');
    expect(text('.split-pick-best')).toContain('best 10 / 10');
    queue.push({ lane: 2, timestamp: clock.perf, pressed: true, source: 'gamepad' });
    tick(16);
    expect(screen.state).toBe('card');
    tick(1000);
    queue.push({ lane: 2, timestamp: clock.perf, pressed: true, source: 'gamepad' });
    tick(16);
    await vi.waitFor(() => expect(screen.state).toBe('playing'));
    expect(load).toHaveBeenCalledWith(expect.objectContaining({ id: 's2' }));
  });

  it('a song that fails to load: back on the card, said so', async () => {
    load.mockRejectedValueOnce(new Error('HTTP 404'));
    key('Enter');
    await vi.waitFor(() => expect(screen.state).toBe('card'));
    expect(text('.arc-notice')).toContain('HTTP 404');
  });

  it('track 10: Swap announced by a rising tone a bar ahead, then ← moves the right orb', async () => {
    lib = library(24);
    // Both hands busy, but for ← → jumps over bars 7-8 and 15-16: the planned edges (bars 8 and 16) are quiet
    const lulls = Array.from({ length: 24 }, (_, bar) => measure(4, (i) => ([7, 8, 15, 16].includes(bar) ? '1001' : ['1000', '0001', '0100', '0010'][i]!)));
    lib.songs.set('s10', songOf(sm(lulls, { difficulty: DIFFS[0]!, level: 10 }), 's10'));
    splitLadder.set({ tracks: [...LEVELS.slice(0, 9).map(cleared), { ...cleared(10), best: null }] });
    screen.close();
    open();
    expect(text('.split-rule')).toContain('Swap');
    const track = await startTrack();
    const w = track.swaps[0]!;
    // 120 BPM, first object on beat 0: the window opens at bar 8
    expect(w.fromBeat).toBe(8 * BEATS_PER_BAR);
    const careful = perfectPresses(track).filter((p) => p.t < w.from - 600);
    playOut(careful, (s) => songAt(clock.perf) >= w.from - 500 || s.state !== 'playing');
    expect(screen.state).toBe('playing');
    const rising = vi.mocked(audio.tone).mock.calls.filter(([, o]) => o?.at !== undefined && o.at < w.from);
    expect(rising.map(([lane, o]) => [lane, o!.at])).toEqual([0, 1, 2, 3].map((i) => [i, (w.fromBeat - BEATS_PER_BAR + i) * 500]));
    expect(text('.split-side')).toContain('SWAP');
    playOut([], () => songAt(clock.perf) >= w.from + 100);
    expect(screen.state).toBe('playing');
    const left = screen.run!.column(0);
    press(0, clock.perf);
    tick(16);
    expect(screen.run!.column(1)).toBe(2);
    expect(screen.run!.column(0)).toBe(left);
    // The key arrows under the line follow: ← now stands under the right half
    const arrows = playfield.updateFree.mock.calls.at(-1)![0].arrows as { lane: number; x: number }[];
    expect(arrows).toHaveLength(4);
    for (let n = 0; n < 30; n++) tick(16);
    const settled = playfield.updateFree.mock.calls.at(-1)![0].arrows as { lane: number; x: number }[];
    expect(settled.find((a) => a.lane === 0)!.x).toBeGreaterThan(0);
    expect(settled.find((a) => a.lane === 2)!.x).toBeLessThan(0);
  });

  it('every gem of a long-wall track lands where the generator put it, and long walls are dodged by a careful player', async () => {
    lib = library(8);
    // Holds on ← every other bar: long walls from track 7
    const holds = songOf(
      sm(Array.from({ length: 8 }, (_, bar) => (bar % 2 ? measure(4, (i) => ['0010', '0001', '0010', '0001'][i]!) : measure(4, (i) => ['2001', '0000', '3010', '0000'][i]!))), { difficulty: 'Hard', level: 7 }),
      's7'
    );
    lib.songs.set('s7', holds);
    splitLadder.set({ tracks: [...LEVELS.slice(0, 6).map(cleared), { level: 7, songId: 's7', difficulty: 'Hard', best: null }] });
    lib.entries[6] = entry('s7', [['Hard', 7]]);
    screen.close();
    open();
    const track = await startTrack();
    expect(track.objects.some((o) => o.endTime !== undefined && halfOf(o.column) === 0)).toBe(true);
    playOut(perfectPresses(track), (s) => s.state === 'card');
    expect(splitRuns.all()[0]).toMatchObject({ track: 7, stars: 3, hits: 0 });
    expect(Math.max(...track.objects.map(endTimeOf))).toBeGreaterThan(0);
  });

  it('close() leaves nothing: no stage objects, no listeners, input stopped, song stopped, layout back', async () => {
    await startTrack();
    expect(stage.overlay.children).toHaveLength(1);
    screen.close();
    expect(stage.overlay.children).toHaveLength(0);
    expect(lanes.stop).toHaveBeenCalled();
    expect(audio.stopSong).toHaveBeenCalled();
    expect(stage.setPerspective).toHaveBeenLastCalledWith(DEFAULT_SETTINGS.perspective);
    key('Escape');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.state).toBe('card');
    screen.close();
  });

  it('Esc while loading cancels: the song never starts', async () => {
    let release: (s: Song) => void = () => {};
    load.mockImplementationOnce((e) => new Promise<Song>((r) => (release = () => r(lib.songs.get(e.id)!))));
    key('Enter');
    expect(screen.state).toBe('loading');
    expect(text('.arc-lead')).toContain('Loading track 1');
    key('Escape');
    expect(screen.state).toBe('card');
    release(lib.songs.get('s1')!);
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.state).toBe('card');
    expect(audio.play).not.toHaveBeenCalled();
  });
});
