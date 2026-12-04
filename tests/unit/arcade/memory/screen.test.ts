import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The silent song clock: song time = perf time − when play(0) was called; tones only recorded */
const fake = vi.hoisted(() => {
  const state = { perf: 0, base: 0, playing: false };
  const audio = {
    play1: vi.fn(),
    stopPreview: vi.fn(),
    stopMenuMusic: vi.fn(),
    sync: vi.fn(),
    setSong: vi.fn(),
    play: vi.fn((from: number) => {
      state.base = state.perf - from;
      state.playing = true;
    }),
    stopSong: vi.fn(() => {
      state.playing = false;
    }),
    songTimeAt: (p: number) => p - state.base,
    scheduledSongTimeMs: () => state.perf - state.base,
    tone: vi.fn(),
    /** The title screen unlocked it; a test flips it to see the start wait for unlock() */
    ready: true,
    unlock: vi.fn(async () => {
      audio.ready = true;
    }),
  };
  return { state, audio };
});
vi.mock('../../../../src/audio', () => ({ audio: fake.audio }));

import { MemoryScreen, type MemoryInput, type MemoryStage } from '../../../../src/arcade/memory/screen';
import { memory } from '../../../../src/arcade/memory';
import { ANNOUNCE_MS, END_PAUSE_MS, MISTAKE_PAUSE_MS, memoryRuns, type MemoryRun } from '../../../../src/arcade/memory/rules';
import { DEFAULT_SETTINGS } from '../../../../src/types';
import { NIGHT, THEME } from '../../../../src/render/theme';
import type { LaneInput } from '../../../../src/input';
import type { FreeArrow } from '../../../../src/render/playfield';

const KEY = 'sm99.arcade.memory.v1';
const saved = (best: number, start = 3, date = 1000): MemoryRun => ({ date, start, best, mistakes: [[best + 1, 'wrong'], [best + 1, 'wrong'], [best + 1, 'late']] });

describe('Memory screen', () => {
  let parent: HTMLElement;
  let queue: LaneInput[];
  let arrows: FreeArrow[];
  let onClose: ReturnType<typeof vi.fn>;
  let screen: MemoryScreen;

  const playfield = {
    hitAt: vi.fn(),
    explodeAt: vi.fn(),
    flashAt: vi.fn(),
    updateFree: vi.fn((f: { arrows: readonly FreeArrow[] }) => {
      arrows = [...f.arrows];
    }),
  };
  const stage = {
    playfield,
    background: { update: vi.fn() },
    size: { width: 1600, height: 900 },
    render: vi.fn(),
    setPerspective: vi.fn(),
    setFocus: vi.fn(),
    freeArea: () => ({ width: 16, height: 9 }),
  } as unknown as MemoryStage;
  const lanes: MemoryInput = { start: vi.fn(), stop: vi.fn(), pollGamepads: vi.fn(), drain: () => queue.splice(0) };

  const frame = (t: number) => {
    fake.state.perf = t;
    screen.frame(t);
  };
  const now = () => fake.state.perf;
  /** Song time → perf time on the fake clock */
  const perf = (song: number) => song + fake.state.base;
  const press = (lane: number, at: number) => queue.push({ lane, timestamp: at, pressed: true, source: 'keyboard' });
  const key = (code: string) => window.dispatchEvent(new KeyboardEvent('keydown', { code }));
  const text = (sel: string) => parent.querySelector(sel)?.textContent ?? '';
  const attempt = () => screen.current!;
  /** Frames every 10 ms until `song` (song time) */
  const runTo = (song: number) => {
    while (now() < perf(song)) frame(Math.min(perf(song), now() + 10));
  };
  /** The current round, answered right, keys 300 ms apart */
  const answerRound = () => {
    const r = attempt().round;
    runTo(r.call.end + 50);
    for (const step of r.expected) {
      const t = now() + 300;
      for (const l of step) press(l, t);
      frame(t + 5);
    }
  };
  /** A wrong key as soon as the answer opens */
  const miss = () => {
    const r = attempt().round;
    runTo(r.call.end + 50);
    press((r.expected[0]![0]! + 2) % 4, now() + 10);
    frame(now() + 15);
  };

  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.clearAllMocks();
    queue = [];
    arrows = [];
    fake.state.perf = 5000;
    fake.state.base = 0;
    fake.state.playing = false;
    parent = document.createElement('div');
    document.body.appendChild(parent);
    onClose = vi.fn();
  });

  const open = () => {
    screen = new MemoryScreen(parent, stage, { onClose }, lanes, now);
    screen.show({ ...DEFAULT_SETTINGS });
  };

  afterEach(() => {
    screen.close();
    parent.remove();
    vi.unstubAllGlobals();
  });

  it('opens on the intro: the rule, start at 3 (locked), an empty history that says what it will show', () => {
    open();
    expect(text('.arc-card h2')).toBe('Memory');
    expect(text('.arc-option b')).toBe('3');
    expect(parent.querySelectorAll('.arc-option i.off')).toHaveLength(2);
    expect(text('.arc-empty')).toContain('best length');
    expect(stage.setPerspective).toHaveBeenCalledWith(DEFAULT_SETTINGS.perspective, true);
    frame(now() + 16);
    expect(arrows).toEqual([]);
  });

  it('with the audio asleep, Enter wakes it first and the round starts once it runs (never on a frozen clock)', async () => {
    open();
    fake.audio.ready = false;
    key('Enter');
    expect(fake.audio.unlock).toHaveBeenCalled();
    expect(fake.audio.play).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(fake.audio.play).toHaveBeenCalledWith(0);
  });

  it('Enter starts a silent clock; four dim sockets in lane order, left to right, that never move', () => {
    open();
    key('Enter');
    expect(fake.audio.setSong).toHaveBeenCalledWith(null);
    expect(fake.audio.play).toHaveBeenCalledWith(0);
    frame(now() + 16);
    expect(arrows.map((a) => a.lane)).toEqual([0, 1, 2, 3]);
    const xs = arrows.map((a) => a.x);
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
    expect(arrows.every((a) => a.fade! < 0.5 && a.y === arrows[0]!.y)).toBe(true);
    answerRound();
    frame(now() + 16);
    expect(arrows.map((a) => a.x)).toEqual(xs);
  });

  it('the call: each tone goes on the clock ahead of its step, and its socket lights in the frame the song time reaches it', () => {
    open();
    key('Enter');
    const r = attempt().round;
    for (const step of r.call.steps) {
      runTo(step.at - 1);
      // Already scheduled, at the step's own song time
      expect(fake.audio.tone).toHaveBeenCalledWith(step.lanes[0], expect.objectContaining({ at: step.at }));
      const lit = arrows.filter((a) => a.fade === 1);
      expect(lit.map((a) => a.lane)).not.toContain(step.lanes[0]);
      frame(perf(step.at));
      expect(arrows.filter((a) => a.fade === 1).map((a) => a.lane)).toEqual([...step.lanes]);
      expect(playfield.flashAt).toHaveBeenCalledWith(expect.any(Number), expect.any(Number), step.lanes[0]);
      runTo(step.at + r.call.litMs + 1);
      expect(arrows.every((a) => a.fade! < 1)).toBe(true);
    }
    expect(text('.mem-phase')).toBe('Your turn');
  });

  it('a key during the call is ignored; in the answer it lights its socket with its tone', () => {
    open();
    key('Enter');
    const r = attempt().round;
    runTo(r.call.steps[1]!.at);
    vi.mocked(fake.audio.tone).mockClear();
    press(r.expected[0]![0]!, now());
    frame(now() + 5);
    // Only call tones (on the clock), no key tone
    expect(vi.mocked(fake.audio.tone).mock.calls.every(([, o]) => o?.at !== undefined)).toBe(true);
    expect(parent.querySelectorAll('.mem-dots i.on')).toHaveLength(0);
    expect(attempt().lives).toBe(3);
    runTo(r.call.end + 100);
    const lane = r.expected[0]![0]!;
    press(lane, now());
    frame(now() + 5);
    expect(fake.audio.tone).toHaveBeenCalledWith(lane, { durationMs: expect.any(Number) });
    expect(arrows[lane]!.fade).toBe(1);
    expect(parent.querySelectorAll('.mem-dots i.on')).toHaveLength(1);
  });

  it('a round answered right grows the sequence by one, shown as the big number', () => {
    open();
    key('Enter');
    expect(text('.mem-length b')).toBe('3');
    answerRound();
    expect(text('.mem-length b')).toBe('4');
    expect(attempt().best).toBe(3);
    expect(fake.audio.play1).toHaveBeenCalledWith('ui-select', expect.anything());
  });

  it('a wrong key buzzes, turns red, the due socket blinks, a life goes; the same round plays again', () => {
    open();
    key('Enter');
    const r = attempt().round;
    const due = r.expected[0]![0]!;
    const wrong = (due + 2) % 4;
    runTo(r.call.end + 50);
    press(wrong, now());
    frame(now() + 5);
    expect(fake.audio.play1).toHaveBeenCalledWith('combo-break', expect.anything());
    expect(arrows[wrong]!.color).toBe(THEME.accent.danger);
    expect(arrows[due]!.fade).toBe(1);
    expect(arrows[due]!.color).toBeUndefined();
    expect(text('.mem-phase')).toBe('wrong arrow');
    expect(parent.querySelectorAll('.mem-lives i.lost')).toHaveLength(1);
    expect(attempt().round.expected).toEqual(r.expected);
    expect(attempt().round.at).toBeCloseTo(now() - 5 - fake.state.base + MISTAKE_PAUSE_MS, 0);
  });

  it('a reverse round: the board turns white with a falling tone before the call, and stays white until it is over', () => {
    memoryRuns.add(saved(14));
    open();
    expect(text('.arc-option b')).toBe('3');
    for (let i = 0; i < 7; i++) {
      press(3, now());
      frame(now() + 16);
    }
    expect(text('.arc-option b')).toBe('10');
    key('Enter');
    const r = attempt().round;
    expect(r.reverse).toBe(true);
    runTo(r.at - 1);
    expect(arrows.every((a) => a.color === undefined)).toBe(true);
    // The falling tone is on the clock at the round's start, before any call tone
    const calls = vi.mocked(fake.audio.tone).mock.calls;
    expect(calls[0]).toEqual([3, expect.objectContaining({ at: r.at, bend: -12 })]);
    frame(perf(r.at));
    expect(arrows.every((a) => a.color === THEME.text.primary && a.fade === 1)).toBe(true);
    runTo(r.at + ANNOUNCE_MS - 10);
    expect(arrows.every((a) => a.color === THEME.text.primary && a.fade! < 1)).toBe(true);
    answerRound();
    expect(attempt().round.reverse).toBe(false);
    frame(now() + 16);
    expect(arrows.every((a) => a.color === undefined)).toBe(true);
  });

  it('Night: a dim socket keeps its grey at full fade; a lit one turns to the text color and grows', () => {
    screen = new MemoryScreen(parent, stage, { onClose }, lanes, now);
    screen.show({ ...DEFAULT_SETTINGS, effects: 'night' });
    key('Enter');
    const step = attempt().round.call.steps[0]!;
    runTo(step.at);
    const lane = step.lanes[0]!;
    const other = arrows.find((a) => a.lane !== lane)!;
    expect(other.fade).toBe(1);
    expect(other.color).toBeUndefined();
    expect(arrows[lane]!.color).toBe(NIGHT.text.primary);
    expect(arrows[lane]!.scale).toBeGreaterThan(other.scale);
  });

  it('three mistakes: the results card, the run saved, the tile status', () => {
    open();
    expect(memory.status()).toBeNull();
    key('Enter');
    answerRound();
    answerRound();
    for (let i = 0; i < 3; i++) miss();
    expect(screen.running).toBe(true);
    runTo(now() - fake.state.base + END_PAUSE_MS + 20);
    expect(screen.running).toBe(false);
    expect(fake.audio.stopSong).toHaveBeenCalled();
    const runs = memoryRuns.all();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ start: 3, best: 4, mistakes: [[5, 'wrong'], [5, 'wrong'], [5, 'wrong']] });
    expect(text('.arc-big b')).toBe('4');
    expect(text('.arc-tag')).toBe('First attempt');
    expect(text('.mem-lost')).toContain('5 wrong arrow ×3');
    expect(text('.arc-side h3')).toContain('1 attempt');
    expect(memory.status()).toMatch(/^Best 4 · /);
  });

  it('a longer sequence than ever says so, and says what it unlocked', () => {
    memoryRuns.add(saved(5));
    open();
    key('Enter');
    for (let i = 0; i < 6; i++) answerRound();
    for (let i = 0; i < 3; i++) miss();
    runTo(now() - fake.state.base + END_PAUSE_MS + 20);
    expect(memoryRuns.all().at(-1)!.best).toBe(8);
    const tags = [...parent.querySelectorAll('.arc-tag')].map((t) => t.textContent);
    expect(tags).toEqual(['New best · +3', 'Start at 4 unlocked']);
    expect(fake.audio.play1).toHaveBeenCalledWith('clear-fanfare', expect.anything());
  });

  it('the start length: ← → within what is unlocked, and the attempt starts there', () => {
    memoryRuns.add(saved(12));
    open();
    press(0, now());
    frame(now() + 16);
    expect(text('.arc-option b')).toBe('3');
    for (let i = 0; i < 9; i++) {
      press(3, now());
      frame(now() + 16);
    }
    expect(text('.arc-option b')).toBe('8');
    key('Enter');
    expect(attempt().start).toBe(8);
    expect(attempt().round.length).toBe(8);
  });

  it('Esc mid-attempt stops it without saving; Esc again leaves', () => {
    open();
    key('Enter');
    answerRound();
    key('Escape');
    expect(screen.running).toBe(false);
    expect(fake.audio.stopSong).toHaveBeenCalled();
    expect(memoryRuns.all()).toEqual([]);
    expect(text('.arc-notice')).toContain('not saved');
    key('Escape');
    expect(onClose).toHaveBeenCalled();
  });

  it('losing focus mid-attempt drops it', () => {
    open();
    key('Enter');
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    window.dispatchEvent(new Event('blur'));
    focus.mockRestore();
    expect(screen.running).toBe(false);
    expect(text('.arc-notice')).toContain('lost focus');
    expect(memoryRuns.all()).toEqual([]);
  });

  it('↑ starts from a pad, not in the second after the card comes up', () => {
    open();
    press(2, now());
    frame(now() + 10);
    expect(screen.running).toBe(false);
    frame(now() + 1000);
    press(2, now());
    frame(now() + 10);
    expect(screen.running).toBe(true);
  });

  it('close leaves nothing running: input, clock, keys, layout', () => {
    open();
    key('Enter');
    screen.close();
    expect(lanes.stop).toHaveBeenCalled();
    expect(fake.audio.stopSong).toHaveBeenCalled();
    expect(stage.setPerspective).toHaveBeenLastCalledWith(DEFAULT_SETTINGS.perspective);
    key('Enter');
    expect(screen.running).toBe(false);
    screen.close();
  });

  it('saved data that is malformed is not read', () => {
    localStorage.setItem(KEY, JSON.stringify([saved(9), { date: 5, start: 3, best: 2, mistakes: [] }]));
    expect(memoryRuns.all()).toEqual([saved(9)]);
    open();
    expect(text('.arc-side h3')).toContain('1 attempt');
  });
});
