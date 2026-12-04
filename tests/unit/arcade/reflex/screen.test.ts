import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../src/audio', () => ({ audio: { play1: vi.fn(), stopPreview: vi.fn(), stopMenuMusic: vi.fn() } }));

import { ReflexScreen, type ReflexInput, type ReflexStage } from '../../../../src/arcade/reflex/screen';
import { REFLEX_TRIALS, WARMUP_TRIALS, WAIT_MAX_MS, reflexRuns, type ReflexRun } from '../../../../src/arcade/reflex/rules';
import { DEFAULT_SETTINGS, type InputSource } from '../../../../src/types';
import type { LaneInput } from '../../../../src/input';
import type { FreeArrow } from '../../../../src/render/playfield';

const KEY = 'sm99.reflex.v3';
const run = (date: number, ms = 300): ReflexRun => ({
  date,
  source: 'keyboard',
  trials: Array.from({ length: REFLEX_TRIALS }, (_, i) => [i % 4, ms]),
  falseStarts: 0,
});

describe('reflex runs in storage', () => {
  beforeEach(() => localStorage.clear());

  it('round trip, oldest first', () => {
    reflexRuns.add(run(2000));
    reflexRuns.add(run(1000, 250));
    expect(reflexRuns.all().map((r) => r.date)).toEqual([1000, 2000]);
    expect(reflexRuns.all()[0]).toEqual(run(1000, 250));
  });

  it('drops malformed runs, keeps the others', () => {
    localStorage.setItem(KEY, JSON.stringify([run(1000), { date: 5 }, { ...run(3000), trials: [] }, run(2000)]));
    expect(reflexRuns.all().map((r) => r.date)).toEqual([1000, 2000]);
  });

  it('unreadable or not a list reads as no runs', () => {
    localStorage.setItem(KEY, '{broken');
    expect(reflexRuns.all()).toEqual([]);
    localStorage.setItem(KEY, '{"date":1}');
    expect(reflexRuns.all()).toEqual([]);
  });

  it('keeps the latest 2000', () => {
    localStorage.setItem(KEY, JSON.stringify(Array.from({ length: 2000 }, (_, i) => run(i + 1))));
    reflexRuns.add(run(5000));
    const runs = reflexRuns.all();
    expect(runs).toHaveLength(2000);
    expect(runs[0]!.date).toBe(2);
    expect(runs.at(-1)!.date).toBe(5000);
  });
});

describe('Reflex screen', () => {
  let parent: HTMLElement;
  let queue: LaneInput[];
  let lit: number | null;
  let onClose: ReturnType<typeof vi.fn>;
  let screen: ReflexScreen;
  let clock: number;

  let arrows: FreeArrow[];
  const playfield = {
    hitAt: vi.fn(),
    explodeAt: vi.fn(),
    flashAt: vi.fn(),
    updateFree: vi.fn((f: { arrows: readonly FreeArrow[] }) => {
      arrows = [...f.arrows];
      lit = f.arrows[0]?.lane ?? null;
    }),
  };
  /** World area 16 × 9, centered on 0; screen = world mapped linearly */
  const stage = {
    playfield,
    background: { update: vi.fn() },
    size: { width: 1600, height: 900 },
    render: vi.fn(),
    setPerspective: vi.fn(),
    setFocus: vi.fn(),
    freeArea: () => ({ width: 16, height: 9 }),
    worldToScreen: (x: number, y: number): [number, number] => [x / 16 + 0.5, 0.5 - y / 9],
  } as unknown as ReflexStage;
  const lanes: ReflexInput = {
    start: vi.fn(),
    stop: vi.fn(),
    pollGamepads: vi.fn(),
    drain: () => queue.splice(0),
  };

  const press = (lane: number, timestamp: number, source: InputSource = 'keyboard') => queue.push({ lane, timestamp, pressed: true, source });
  const frame = (t: number) => {
    clock = t;
    screen.frame(t);
  };
  /** Frames every 10 ms until an arrow is lit */
  const nextArrow = (): number => {
    for (let i = 0; i < (WAIT_MAX_MS + 200) / 10; i++) {
      frame(clock + 10);
      if (lit !== null) return lit;
    }
    throw new Error('no arrow');
  };
  const key = (code: string) => window.dispatchEvent(new KeyboardEvent('keydown', { code }));
  const text = (sel: string) => parent.querySelector(sel)?.textContent ?? '';

  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    queue = [];
    lit = null;
    arrows = [];
    vi.clearAllMocks();
    clock = 0;
    parent = document.createElement('div');
    document.body.appendChild(parent);
    onClose = vi.fn();
    screen = new ReflexScreen(parent, stage, { onClose }, lanes, () => clock);
    screen.show({ ...DEFAULT_SETTINGS });
  });

  afterEach(() => {
    screen.close();
    parent.remove();
    vi.unstubAllGlobals();
  });

  /** The warm-up arrows, each answered right in 300 ms */
  const warmUp = (source: InputSource = 'keyboard') => {
    for (let i = 0; i < WARMUP_TRIALS; i++) {
      const lane = nextArrow();
      press(lane, clock + 300, source);
      frame(clock + 305);
    }
  };
  const playRun = (reaction: (i: number) => number) => {
    warmUp();
    for (let i = 0; i < REFLEX_TRIALS; i++) {
      const lane = nextArrow();
      press(lane, clock + reaction(i));
      frame(clock + reaction(i) + 5);
    }
  };

  it('opens on the intro with an empty history that says what it will show', () => {
    expect(text('.arc-card h2')).toBe('Reflex');
    expect(text('.arc-empty')).toContain('date and time');
    expect(stage.setPerspective).toHaveBeenCalledWith(DEFAULT_SETTINGS.perspective, true);
  });

  it('a run the browser refuses to store still ends on its results, marked not saved', () => {
    key('Enter');
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    playRun(() => 300);
    spy.mockRestore();
    warn.mockRestore();
    expect(screen.running).toBe(false);
    expect(text('.arc-big b')).toBe('300');
    expect(text('.arc-notice')).toContain('Not saved');
  });

  it('Enter starts; 24 arrows later the run is saved and summed up', () => {
    key('Enter');
    expect(screen.running).toBe(true);
    playRun((i) => 250 + i);
    expect(screen.running).toBe(false);
    const runs = reflexRuns.all();
    expect(runs).toHaveLength(1);
    expect(runs[0]!.trials.map(([, o]) => o)).toEqual(Array.from({ length: REFLEX_TRIALS }, (_, i) => 250 + i));
    expect(text('.arc-big b')).toBe('262');
    expect(text('.arc-tag')).toBe('First run on keyboard');
    expect(text('.arc-side h3')).toContain('1 run');
  });

  it('a faster run than every earlier one on that input says so', () => {
    reflexRuns.add(run(1000, 300));
    key('Enter');
    playRun(() => 280);
    expect(text('.arc-tag')).toBe('New best · 20 ms faster');
  });

  it('a pad run is compared with pad runs only', () => {
    reflexRuns.add(run(1000, 200));
    key('Enter');
    warmUp('gamepad');
    for (let i = 0; i < REFLEX_TRIALS; i++) {
      const lane = nextArrow();
      press(lane, clock + 400, 'gamepad');
      frame(clock + 405);
    }
    expect(reflexRuns.all().at(-1)!.source).toBe('gamepad');
    expect(text('.arc-tag')).toBe('First run on pad');
  });

  it('each run opens with the warm-up, said on screen; GO when the counted arrows start', () => {
    key('Enter');
    expect(text('.reflex-phase')).toBe('WARM-UP');
    expect(text('.reflex-line')).toBe('Warm-up 0 / 4 · not counted');
    expect(parent.querySelector('.reflex')!.classList.contains('warming')).toBe(true);
    for (let i = 0; i < WARMUP_TRIALS; i++) {
      const lane = nextArrow();
      press(i === 0 ? (lane + 1) % 4 : lane, clock + 500);
      frame(clock + 505);
      if (i < WARMUP_TRIALS - 1) expect(text('.reflex-line')).toBe(`Warm-up ${i + 1} / 4 · not counted`);
    }
    expect(text('.reflex-phase')).toBe('GO!');
    expect(parent.querySelector('.reflex')!.classList.contains('warming')).toBe(false);
    expect(text('.reflex-line')).toBe('0 / 24 · median —');
    for (let i = 0; i < REFLEX_TRIALS; i++) {
      const lane = nextArrow();
      press(lane, clock + 300);
      frame(clock + 305);
    }
    // The warm-up's wrong arrow and 500 ms answers are nowhere in the saved run
    expect(reflexRuns.all()[0]!.trials.every(([, o]) => o === 300)).toBe(true);
  });

  it('a press before any arrow is a false start, called out mid-screen; counted once the warm-up is over', () => {
    key('Enter');
    press(1, clock + 50);
    frame(clock + 60);
    const pop = parent.querySelector<HTMLElement>('.reflex-pop')!;
    expect(pop.textContent).toBe('FALSE START');
    expect([pop.style.left, pop.style.top]).toEqual(['50%', '50%']);
    expect(playfield.explodeAt).not.toHaveBeenCalled();
    expect(text('.reflex-line')).toBe('Warm-up 0 / 4 · not counted');
    warmUp();
    press(1, clock + 50);
    frame(clock + 60);
    expect(text('.reflex-line')).toContain('false starts 1');
  });

  it('each arrow shows in its own quarter, ← ↓ ↑ → from left to right, anywhere under the progress bar', () => {
    key('Enter');
    const seen: FreeArrow[] = [];
    for (let i = 0; i < REFLEX_TRIALS; i++) {
      const lane = nextArrow();
      seen.push(arrows[0]!);
      expect(arrows[0]!.lane).toBe(lane);
      press(lane, clock + 300);
      frame(clock + 305);
    }
    // 16 × 9 area, top 14% kept, 0.9 margin: a 5.94 high box, twice as wide (11.88), y within [-3.6, 2.34]
    const column = 11.88 / 4;
    for (const a of seen) {
      const left = -11.88 / 2 + column * a.lane;
      expect(a.x).toBeGreaterThanOrEqual(left);
      expect(a.x).toBeLessThanOrEqual(left + column);
      expect(a.y).toBeGreaterThanOrEqual(-3.61);
      expect(a.y).toBeLessThanOrEqual(2.35);
    }
    expect(new Set(seen.map((a) => `${a.x.toFixed(2)},${a.y.toFixed(2)}`)).size).toBeGreaterThan(4);
  });

  it('three faint lines split the box in four while a run is on', () => {
    const lines = [...parent.querySelectorAll<HTMLElement>('.reflex-zones i')].map((l) => parseFloat(l.style.left));
    // Box edges at x = ±5.94 on a 16-wide screen: columns every 2.97
    expect(lines.map((x) => Math.round(x * 100) / 100)).toEqual([31.44, 50, 68.56]);
  });

  it('feedback shows where the arrow was: the time on a hit, WRONG on a wrong arrow', () => {
    key('Enter');
    warmUp();
    vi.clearAllMocks();
    let lane = nextArrow();
    const a = arrows[0]!;
    press(lane, clock + 300);
    frame(clock + 305);
    const pop = parent.querySelector<HTMLElement>('.reflex-pop')!;
    expect(pop.textContent).toBe('300');
    expect(pop.dataset.kind).toBe('hit');
    expect(pop.style.left).toBe(`${(a.x / 16 + 0.5) * 100}%`);
    expect(playfield.hitAt).toHaveBeenCalledWith(a.x, a.y, 'great');
    expect(lit).toBeNull();
    lane = nextArrow();
    const b = arrows[0]!;
    press((lane + 1) % 4, clock + 300);
    frame(clock + 305);
    expect(pop.textContent).toBe('WRONG');
    expect(playfield.explodeAt).toHaveBeenCalledWith(b.x, b.y);
    expect(text('.reflex-line')).toBe('2 / 24 · median — · missed 1');
  });

  it('Esc mid-run stops without saving; Esc again leaves', () => {
    key('Enter');
    nextArrow();
    key('Escape');
    expect(screen.running).toBe(false);
    expect(reflexRuns.all()).toEqual([]);
    expect(text('.arc-notice')).toContain('not saved');
    key('Escape');
    expect(onClose).toHaveBeenCalled();
  });

  it('losing focus mid-run drops the run', () => {
    key('Enter');
    nextArrow();
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    window.dispatchEvent(new Event('blur'));
    focus.mockRestore();
    expect(screen.running).toBe(false);
    expect(text('.arc-notice')).toContain('lost focus');
    expect(reflexRuns.all()).toEqual([]);
  });

  it('↑ starts from a pad, but not in the second after a run ends', () => {
    press(2, clock);
    frame(clock + 1000);
    expect(screen.running).toBe(true);
    playRun(() => 300);
    expect(screen.running).toBe(false);
    press(2, clock + 10);
    frame(clock + 20);
    expect(screen.running).toBe(false);
    frame(clock + 1000);
    press(2, clock);
    frame(clock + 10);
    expect(screen.running).toBe(true);
  });
});
