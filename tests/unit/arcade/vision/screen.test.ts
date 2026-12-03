import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';

vi.mock('../../../../src/audio', () => ({ audio: { play1: vi.fn(), stopPreview: vi.fn(), stopMenuMusic: vi.fn() } }));

import { VisionScreen, staircaseSvg, visionColors, type VisionInput, type VisionStage } from '../../../../src/arcade/vision/screen';
import { ARROW_SCALE, sceneShows } from '../../../../src/arcade/vision/scene';
import { END_REVERSALS, MAX_DISCARDED, MEASURE_INTERVALS } from '../../../../src/arcade/vision/rules';
import { VISION_KEY, visionRuns, visionState } from '../../../../src/arcade/vision/records';
import { DEFAULT_SETTINGS, type InputSource } from '../../../../src/types';
import { NIGHT } from '../../../../src/render/theme';
import type { LaneInput } from '../../../../src/input';
import type { FreeArrow } from '../../../../src/render/playfield';

const F60 = 1000 / 60;

/** Deterministic random, so trials are the same from run to run */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a * 1664525 + 1013904223) >>> 0;
    return a / 4294967296;
  };
}

describe('Vision screen', () => {
  let parent: HTMLElement;
  let queue: LaneInput[];
  let arrows: FreeArrow[];
  let onClose: ReturnType<typeof vi.fn>;
  let screen: VisionScreen;
  let clock: number;
  let area: { width: number; height: number };
  let overlay: THREE.Group;
  let stage: VisionStage;
  let lanes: VisionInput & { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> };

  const press = (lane: number, timestamp: number, source: InputSource = 'keyboard') => queue.push({ lane, timestamp, pressed: true, source });
  const frame = (t: number) => {
    clock = t;
    screen.frame(t);
  };
  const tick = (ms = F60) => frame(clock + ms);
  const key = (code: string) => window.dispatchEvent(new KeyboardEvent('keydown', { code }));
  const text = (sel: string) => parent.querySelector(sel)?.textContent ?? '';
  const shows = () => sceneShows(overlay.getObjectByName('vision')!);
  /** The white center arrow, if this frame drew it */
  const stimulus = () => arrows.find((a) => a.scale === ARROW_SCALE && a.color === '#ffffff') ?? null;
  const masked = () => shows().fragments.length > 0;
  const until = (pred: () => boolean, max = 2000) => {
    for (let i = 0; i < max; i++) {
      tick();
      if (pred()) return;
    }
    throw new Error('never');
  };
  const asking = (what: 'Arrow?' | 'Star?') => () => text('.vision-prompt').startsWith(what);

  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    queue = [];
    arrows = [];
    clock = 1000;
    area = { width: 16, height: 9 };
    overlay = new THREE.Group();
    stage = {
      playfield: { updateFree: vi.fn((f: { arrows: readonly FreeArrow[] }) => (arrows = [...f.arrows])) },
      background: { update: vi.fn() },
      overlay,
      size: { width: 1600, height: 900 },
      render: vi.fn(),
      setPerspective: vi.fn(),
      setFocus: vi.fn(),
      freeArea: () => area,
    } as unknown as VisionStage;
    lanes = { start: vi.fn(), stop: vi.fn(), drain: () => queue.splice(0) } as never;
    parent = document.createElement('div');
    document.body.appendChild(parent);
    onClose = vi.fn();
    screen = new VisionScreen(parent, stage, { onClose }, lanes, () => clock, prng(5));
    screen.show({ ...DEFAULT_SETTINGS });
  });

  afterEach(() => {
    screen.close();
    parent.remove();
    vi.unstubAllGlobals();
  });

  /** Enter, then the 60 frame intervals of the measurement */
  const begin = () => {
    key('Enter');
    for (let i = 0; i <= MEASURE_INTERVALS; i++) tick();
  };

  /** Plays the current level-1 trial, answering right or wrong */
  const answer = (right: boolean) => {
    until(() => stimulus() !== null);
    const dir = stimulus()!.lane;
    until(asking('Arrow?'));
    press(right ? dir : (dir + 1) % 4, clock + 1);
    tick();
  };

  it('opens on its intro: level 1 open, what opens the next, an empty history that says what it will show', () => {
    expect(text('.arc-card h2')).toBe('Vision');
    expect(text('.arc-option b')).toBe('1 · Focus');
    expect(text('.arc-card')).toContain('Level 2 · Split opens at 120 ms or less on this level.');
    expect(text('.arc-empty')).toContain('date and time');
    expect(stage.setPerspective).toHaveBeenCalledWith(DEFAULT_SETTINGS.perspective, true);
    expect(overlay.getObjectByName('vision')).toBeDefined();
    expect(lanes.start).toHaveBeenCalled();
  });

  it('measures the display first, then a trial: the stimulus on exactly 16 frames at 60 Hz, then the mask, then the question', () => {
    key('Enter');
    expect(screen.running).toBe(true);
    tick();
    expect(text('.vision-progress')).toBe('Measuring the display…');
    for (let i = 0; i < MEASURE_INTERVALS; i++) tick();
    expect(text('.vision-progress')).toBe('Trial 1 · reversals 0 / 8');
    expect(shows().dot).toBe(true);
    until(() => stimulus() !== null);
    let frames = 0;
    while (stimulus()) {
      frames++;
      tick();
    }
    expect(frames).toBe(16);
    expect(masked()).toBe(true);
    until(asking('Arrow?'));
    expect(masked()).toBe(false);
  });

  it('the DOM does not change on a stimulus or mask frame', () => {
    begin();
    until(() => stimulus() !== null, 200);
    const before = parent.innerHTML;
    while (stimulus() || masked()) {
      expect(parent.innerHTML).toBe(before);
      tick();
    }
  });

  it('level 2: the arrow, then the side; both right lowers the display time after two trials', () => {
    visionState.set({ unlocked: 2, level: 2 });
    screen.close();
    screen.show({ ...DEFAULT_SETTINGS });
    expect(text('.arc-option b')).toBe('2 · Split');
    begin();
    for (let trial = 0; trial < 2; trial++) {
      until(() => stimulus() !== null);
      const dir = stimulus()!.lane;
      const star = shows().star!;
      // 30 % of a 9-high screen: 2.7 from the center, on the side its key points to
      expect(Math.hypot(star.x, star.y)).toBeCloseTo(2.7, 9);
      const side = star.x < 0 ? 0 : star.x > 0 ? 3 : star.y < 0 ? 1 : 2;
      until(asking('Arrow?'));
      press(dir, clock + 1);
      tick();
      expect(text('.vision-prompt')).toContain('Star?');
      expect(shows().markers).toBe(4);
      press(side, clock + 1);
      tick();
      expect(text('.vision-time')).toBe('267 ms');
      expect(parent.querySelector<HTMLElement>('.vision-time')!.dataset.kind).toBe('ok');
      expect(arrows[0]!.color).toBe(visionColors(DEFAULT_SETTINGS).success);
    }
    until(() => stimulus() !== null);
    expect(text('.vision-progress')).toBe('Trial 3 · reversals 0 / 8');
    let frames = 0;
    while (stimulus()) {
      frames++;
      tick();
    }
    expect(frames).toBe(13);
  });

  it('keys pressed during the flash or the mask are ignored; pad presses too', () => {
    begin();
    until(() => stimulus() !== null);
    const dir = stimulus()!.lane;
    press((dir + 1) % 4, clock + 2);
    tick();
    until(masked);
    press((dir + 2) % 4, clock + 2);
    tick();
    until(asking('Arrow?'));
    // Still asking: nothing was taken as an answer
    press((dir + 3) % 4, clock + 1, 'gamepad');
    tick();
    expect(text('.vision-prompt')).toContain('Arrow?');
    press(dir, clock + 1);
    tick();
    expect(text('.vision-time')).toBe('267 ms');
    expect(parent.querySelector<HTMLElement>('.vision-time')!.dataset.kind).toBe('ok');
  });

  it('refuses to start under 50 Hz and says why; nothing is saved', () => {
    key('Enter');
    for (let i = 0; i <= MEASURE_INTERVALS; i++) tick(1000 / 30);
    expect(screen.running).toBe(false);
    expect(text('.arc-notice')).toContain('30 frames a second');
    expect(text('.arc-notice')).toContain('needs 50 or more');
    expect(visionRuns.all()).toEqual([]);
  });

  it('a dropped frame where the mask was due: no question, the trial is shown again', () => {
    begin();
    until(() => stimulus() !== null);
    for (let i = 0; i < 15; i++) tick();
    expect(stimulus()).not.toBeNull();
    tick(2 * F60);
    expect(masked()).toBe(true);
    // The mask runs its course, then a new fixation, never the question
    for (let i = 0; i < 12; i++) {
      tick();
      expect(text('.vision-prompt')).toBe('');
    }
    expect(shows().dot).toBe(true);
    until(() => stimulus() !== null);
    expect(text('.vision-progress')).toBe('Trial 1 · reversals 0 / 8');
  });

  it('a whole attempt: saved with its numbers, summed up, level 2 opens under 120 ms', () => {
    begin();
    let guard = 0;
    while (screen.running && guard++ < 200) {
      until(() => stimulus() !== null || !screen.running);
      if (!screen.running) break;
      let frames = 0;
      const dir = stimulus()!.lane;
      while (stimulus()) {
        frames++;
        tick();
      }
      until(asking('Arrow?'));
      // An observer who reads 5 frames (83 ms) and more
      press(frames >= 5 ? dir : (dir + 1) % 4, clock + 1);
      tick();
      for (let i = 0; i < 60 && screen.running && !stimulus(); i++) tick();
    }
    expect(screen.running).toBe(false);
    const [run] = visionRuns.all();
    expect(run).toBeDefined();
    expect(run!.level).toBe(1);
    expect(run!.refreshMs).toBeCloseTo(F60, 6);
    expect(run!.reversals).toHaveLength(END_REVERSALS);
    expect(run!.discarded).toBe(0);
    expect(run!.effects).toBe('full');
    expect(run!.threshold).toBeGreaterThanOrEqual(66.6);
    expect(run!.threshold).toBeLessThanOrEqual(83.4);
    expect(text('.arc-big b')).toBe(`${Math.round(run!.threshold)}`);
    expect(text('.vision-tags')).toContain('First attempt on level 1');
    expect(text('.vision-tags')).toContain('Level 2 · Split is open');
    expect(text('.arc-sub')).toBe(`Level 1 · Focus · ${run!.trials} trials · 8 reversals · 60 Hz`);
    expect(parent.querySelectorAll('.vision-stair circle')).toHaveLength(run!.trials);
    expect(parent.querySelectorAll('.vision-stair circle.rev')).toHaveLength(END_REVERSALS);
    expect(visionState.get()).toEqual({ unlocked: 2, level: 1 });
    expect(text('.arc-side h3')).toContain('1 attempt');
    // → now reaches level 2, and its card
    key('ArrowRight');
    expect(text('.arc-option b')).toBe('2 · Split');
    expect(text('.arc-empty')).toContain('Level 2');
  });

  it(`${MAX_DISCARDED} late frames: the attempt stops, unsaved, and says why`, () => {
    begin();
    for (let i = 0; i < MAX_DISCARDED; i++) {
      until(() => stimulus() !== null);
      tick(3 * F60);
      for (let j = 0; j < 80 && screen.running && !shows().dot; j++) tick();
    }
    expect(screen.running).toBe(false);
    expect(text('.arc-notice')).toContain('late frame');
    expect(visionRuns.all()).toEqual([]);
  });

  it('← → choose among open levels only, and the choice is kept', () => {
    key('ArrowRight');
    expect(text('.arc-option b')).toBe('1 · Focus');
    visionState.set({ unlocked: 3, level: 1 });
    key('ArrowRight');
    key('KeyL');
    key('ArrowRight');
    expect(text('.arc-option b')).toBe('3 · Clutter');
    expect(visionState.get().level).toBe(3);
    key('KeyS');
    expect(text('.arc-option b')).toBe('2 · Split');
  });

  it('a window too narrow for the ring: not started, says why', () => {
    visionState.set({ unlocked: 4, level: 4 });
    screen.close();
    screen.show({ ...DEFAULT_SETTINGS });
    area = { width: 8, height: 9 };
    key('Enter');
    expect(screen.running).toBe(false);
    expect(text('.arc-notice')).toContain('too narrow');
  });

  it('Esc mid-attempt stops without saving; Esc on the card leaves', () => {
    begin();
    answer(true);
    key('Escape');
    expect(screen.running).toBe(false);
    expect(text('.arc-notice')).toContain('not saved');
    expect(visionRuns.all()).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
    key('Escape');
    expect(onClose).toHaveBeenCalled();
  });

  it('losing focus or resizing mid-attempt drops it', () => {
    begin();
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    window.dispatchEvent(new Event('blur'));
    focus.mockRestore();
    expect(screen.running).toBe(false);
    expect(text('.arc-notice')).toContain('lost focus');
    begin();
    window.dispatchEvent(new Event('resize'));
    expect(screen.running).toBe(false);
    expect(text('.arc-notice')).toContain('changed size');
    expect(visionRuns.all()).toEqual([]);
  });

  it('close leaves nothing: overlay empty, keys dead, input stopped, layout back; twice is fine', () => {
    screen.close();
    expect(overlay.children).toHaveLength(0);
    expect(lanes.stop).toHaveBeenCalled();
    expect(stage.setPerspective).toHaveBeenLastCalledWith(DEFAULT_SETTINGS.perspective);
    key('Enter');
    expect(screen.running).toBe(false);
    key('Escape');
    expect(onClose).not.toHaveBeenCalled();
    screen.close();
  });

  it('a saved attempt the protocol could not produce is not shown', () => {
    localStorage.setItem(VISION_KEY, JSON.stringify([{ date: 1, level: 1, refreshMs: F60, threshold: 10, trials: 3, discarded: 0, reversals: [1], endFrames: 1, effects: 'full' }]));
    screen.close();
    screen.show({ ...DEFAULT_SETTINGS });
    expect(text('.arc-empty')).toContain('date and time');
  });
});

describe('Vision colors', () => {
  it('the stimulus is white in every effects mode; the rest follows the palette', () => {
    const night = visionColors({ ...DEFAULT_SETTINGS, effects: 'night' });
    expect(night.stimulus).toBe('#ffffff');
    expect(night.lane).toEqual(NIGHT.lane);
    expect(visionColors({ ...DEFAULT_SETTINGS, effects: 'focus' }).stimulus).toBe('#ffffff');
  });
});

describe('staircase plot', () => {
  it('one dot per trial, reversals ringed, the threshold dashed', () => {
    const svg = staircaseSvg(
      [
        { frames: 16, success: true, reversal: false },
        { frames: 16, success: false, reversal: true },
        { frames: 19, success: true, reversal: false },
      ],
      F60,
      16 * F60
    );
    const box = document.createElement('div');
    box.innerHTML = svg;
    expect(box.querySelectorAll('circle')).toHaveLength(3);
    expect(box.querySelectorAll('circle.rev.miss')).toHaveLength(1);
    expect(box.querySelector('line.thr')).not.toBeNull();
    expect(staircaseSvg([], F60, 0)).toBe('');
  });
});
