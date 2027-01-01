import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Hud, type HudFrame } from '../../../src/render/hud';
import type { Chart, Song } from '../../../src/types';

// What sits on the lanes and against the receptors is read while playing: little of it, and none of it moves.

const counts = { marvelous: 0, perfect: 0, great: 0, good: 0, boo: 0, miss: 0 };
const frame = (over: Partial<HudFrame> = {}): HudFrame => ({
  life: 50, score: 0, percentage: 0, combo: 0, lamp: null, progress: 0, elapsedMs: 0, totalMs: 1000, bpm: 120, counts, holds: { ok: 0, ng: 0 }, opponents: [], pace: null, ...over,
});

describe('HUD', () => {
  let parent: HTMLElement;
  let hud: Hud;
  const q = (s: string) => parent.querySelector<HTMLElement>(s)!;

  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.stubGlobal('requestAnimationFrame', () => 1);
    parent = document.createElement('div');
    hud = new Hud(parent);
    hud.show({ title: 'S', artist: 'A' } as Song, { difficulty: 'Hard', level: 9 } as Chart, '');
  });

  it('between the lanes there is the judgment, the combo and the precision bar, and nothing else', () => {
    expect([...q('.hud-center').querySelectorAll('*')].map((e) => e.className)).toEqual(['hud-judgment', 'hud-judgment-text', 'hud-fastslow', 'hud-combo', 'hud-combo-num', 'hud-combo-label', 'hud-error']);
  });

  it('a loss never shakes the life bar, which sits on the receptors, and every judgment has the same pop', () => {
    const moved: string[] = [];
    HTMLElement.prototype.animate = function (this: HTMLElement) {
      moved.push(this.className);
      return { cancel() {}, play() {}, finished: Promise.resolve() } as unknown as Animation;
    };
    try {
      hud.update(frame({ life: 90 }));
      hud.update(frame({ life: 20 }));
      expect(moved).toEqual([]);
      for (const [grade, offset] of [['marvelous', 0], ['boo', 150], ['miss', 0]] as const) {
        hud.judgment(grade, offset, 30);
        expect(q('.hud-judgment-text').getAttribute('style')).toBeNull();
      }
      expect(moved.filter((c) => c === 'hud-judgment')).toHaveLength(1);
    } finally {
      delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
    }
  });

  it('what a mistake cost stays lit before it drains; a gain never does', () => {
    hud.update(frame({ life: 50 }));
    hud.update(frame({ life: 40 }));
    expect(q('.hud-life-ghost').classList.contains('draining')).toBe(true);
    expect(q('.hud-life-fill').style.transform).toBe('scaleX(0.4)');
    hud.update(frame({ life: 41 }));
    expect(q('.hud-life-ghost').classList.contains('draining')).toBe(false);
  });

  describe('the best grade still possible', () => {
    const possible = (over: Partial<NonNullable<HudFrame['possible']>> = {}) => ({ possible: { grade: 'AAA', score: 999_570, lost: { AAAA: 18_000 }, heldTo: 31_000, best: { AAA: 62_000 }, end: 120_000, ...over } as NonNullable<HudFrame['possible']> });

    it('a grade, the score that goes with it, how far it has been held against the best, and where the better one went', () => {
      hud.update(frame(possible()));
      expect(q('.hud-possible').classList.contains('hidden')).toBe(false);
      expect(q('.hud-possible-grade b').textContent).toBe('AAA');
      expect(q('.hud-possible-grade span').textContent).toBe('999,570');
      expect(q('.hud-held-text').textContent).toBe('held 0:31 · best 1:02');
      expect(q('.hud-held-bar i').style.transform).toBe('scaleX(0.5)');
      expect(q('.hud-held-lost').textContent).toBe('AAAA until 0:18');
    });

    it('past the best it says so; with none yet there is no bar to fill', () => {
      // Not at once: the arrow that ended the best one may just have been missed, which is not known yet
      hud.update(frame(possible({ heldTo: 62_200 })));
      expect(q('.hud-held-text').textContent).toBe('held 1:02 · best 1:02');
      hud.update(frame(possible({ heldTo: 62_300 })));
      expect(q('.hud-held-text').textContent).toBe('held 1:02 · NEW BEST');
      hud.update(frame(possible({ grade: 'AA', best: {} })));
      expect(q('.hud-held-text').textContent).toBe('held 0:31');
      expect(q('.hud-held').dataset.state).toBe('first');
    });

    it('a best held to the end is chased over the length of the chart', () => {
      hud.update(frame(possible({ best: { AAA: Infinity }, heldTo: 30_000 })));
      expect(q('.hud-held-text').textContent).toBe('held 0:30 · best to the end');
      expect(q('.hud-held-bar i').style.transform).toBe('scaleX(0.25)');
    });

    it('gone where a run has none, and from one song to the next', () => {
      hud.update(frame(possible()));
      hud.show({ title: 'S', artist: 'A' } as Song, { difficulty: 'Hard', level: 9 } as Chart, '');
      hud.update(frame());
      expect(q('.hud-possible').classList.contains('hidden')).toBe(true);
    });
  });
});
