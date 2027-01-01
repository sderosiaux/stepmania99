import { describe, expect, it } from 'vitest';
import { Mood } from '../../../src/audio/mood';

// What the run does to the music, on a small fake graph. That it adds no delay and is transparent at rest
// was measured in Chrome (docs/decisions.md): a fake cannot prove it.

function setup() {
  const made: { type: string; params: Param[] }[] = [];
  class Param {
    value = 0;
    events: [number, number][] = [];
    cancelScheduledValues(t: number) {
      this.events = this.events.filter(([at]) => at < t);
    }
    setTargetAtTime(v: number, t: number) {
      this.events.push([t, v]);
    }
    setValueAtTime(v: number, t: number) {
      this.events.push([t, v]);
    }
    /** Where it ends up */
    get last() {
      return this.events.at(-1)?.[1] ?? this.value;
    }
  }
  const node = (type: string, names: string[]) => {
    const params = names.map(() => new Param());
    const n: Record<string, unknown> = { connect: (to: unknown) => to, type: '' };
    names.forEach((k, i) => (n[k] = params[i]));
    made.push({ type, params });
    return n;
  };
  const ctx = {
    currentTime: 1,
    sampleRate: 48_000,
    createBiquadFilter: () => node('filter', ['frequency', 'gain']),
  };
  const mood = new Mood(ctx as unknown as BaseAudioContext);
  return { mood, ctx, low: made[0]!.params[1]!, air: made[1]!.params[1]!, top: made[2]!.params[0]!, made };
}
const state = (over = {}) => ({ heat: 1, danger: 0, ...over });

describe('mood', () => {
  it('holds back the lows and the air of a cold run, and is the plain recording once hot', () => {
    const { mood, low, air } = setup();
    mood.set(state({ heat: 0 }));
    expect(low.last).toBeLessThan(-1);
    expect(air.last).toBeLessThan(-1);
    mood.set(state({ heat: 0.9 }));
    expect([low.last + 0, air.last + 0]).toEqual([0, 0]);
  });

  it('closes the top as the life bar empties, never under 4 kHz, and never touches the lows for it', () => {
    const { mood, top, low } = setup();
    mood.set(state({ danger: 0.3 }));
    const some = top.last;
    mood.set(state({ danger: 1 }));
    expect(top.last).toBeLessThan(some);
    expect(top.last).toBeGreaterThan(4000);
    expect(low.last + 0).toBe(0);
    mood.set(state());
    expect(top.last).toBe(24_000);
  });

  it('a stun shuts the top at once, deeper for a harder blow, and always opens again', () => {
    const depth = (d: number) => {
      const { mood, top } = setup();
      mood.set(state());
      mood.stun(d);
      expect(top.events[0]![0]).toBe(1);
      expect(top.last).toBe(24_000);
      return top.events[0]![1];
    };
    expect(depth(0.9)).toBeLessThan(depth(0.2));
  });

  it('the run goes on under a stun without cutting it short', () => {
    const { mood, ctx, top } = setup();
    mood.set(state());
    mood.stun(1);
    const planned = top.events.length;
    ctx.currentTime = 1.05;
    mood.set(state({ danger: 0.5 }));
    expect(top.events.length).toBe(planned);
    ctx.currentTime = 3;
    mood.set(state({ danger: 0.5 }));
    expect(top.last).toBeLessThan(20_000);
  });

  it('leaving the run in the middle of a stun gives the recording back at once', () => {
    const { mood, ctx, top } = setup();
    mood.set(state({ danger: 0.8 }));
    mood.stun(1);
    ctx.currentTime = 1.1;
    mood.set(null);
    expect(top.last).toBe(24_000);
    expect(top.events.at(-2)![1]).toBe(24_000);
  });

  it('where the recording is left alone, a stun does nothing either', () => {
    const { mood, top } = setup();
    mood.set(null);
    mood.stun(1);
    expect(top.events).toEqual([]);
  });

  it('schedules nothing while nothing changes', () => {
    const { mood, made } = setup();
    const events = () => made.flatMap((m) => m.params).reduce((n, p) => n + p.events.length, 0);
    mood.set(state({ heat: 0.2 }));
    const before = events();
    for (let i = 0; i < 100; i++) mood.set(state({ heat: 0.2 + i * 1e-5 }));
    expect(events()).toBe(before);
  });
});
