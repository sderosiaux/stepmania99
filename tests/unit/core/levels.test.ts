import { describe, expect, it } from 'vitest';
import { BANDS, Levels } from '../../../src/audio/levels';

// What the line on the rail hears. The analyser itself is the browser's: these check what is made of its numbers.

const RATE = 48_000;
function setup(spectrum: (hz: number) => number, latency = {}) {
  const delay = { delayTime: { value: 0 }, connect: () => {} };
  const state = { spectrum };
  const ctx = {
    sampleRate: RATE,
    currentTime: 0,
    ...latency,
    createDelay: () => delay,
    createAnalyser: () => ({
      fftSize: 2048,
      smoothingTimeConstant: 0.8,
      get frequencyBinCount() {
        return this.fftSize / 2;
      },
      getFloatFrequencyData(out: Float32Array) {
        out.forEach((_, i) => (out[i] = state.spectrum((i * RATE) / (out.length * 2))));
      },
    }),
  };
  const levels = new Levels(ctx as unknown as BaseAudioContext);
  const out = new Float32Array(BANDS);
  return { state, ctx, delay, out, read: (dt = 1 / 60) => ((ctx.currentTime += dt), levels.read(out)) };
}
/** One loud note at `hz`, in a quiet room */
const tone = (hz: number, db = -20) => (f: number) => (Math.abs(f - hz) < 15 ? db : -90);
const loudest = (out: Float32Array) => out.indexOf(Math.max(...out));

describe('Levels', () => {
  it('puts low notes first, and an octave is the same distance everywhere', () => {
    const at = (hz: number) => {
      const s = setup(tone(hz));
      s.read();
      return loudest(s.out);
    };
    const [a, b, c, d] = [at(220), at(440), at(1760), at(3520)];
    expect(a).toBeLessThan(b);
    expect(Math.abs(b - a - (d - c))).toBeLessThanOrEqual(2);
  });

  it('a quiet master and a loud one draw the same line, and the volume of the music changes nothing', () => {
    const shape = (gain: number) => {
      const s = setup((hz) => -30 - 12 * Math.sin(hz / 700) ** 2 + gain);
      s.read();
      return [...s.out];
    };
    const [loud, soft] = [shape(0), shape(-24)];
    loud.forEach((v, i) => expect(v).toBeCloseTo(soft[i]!, 5));
    expect(Math.max(...loud)).toBe(1);
  });

  it('stays in 0..1 and never NaN, with silent bins as with loud ones', () => {
    const s = setup((hz) => (hz > 3000 ? -Infinity : -10));
    expect(s.read()).toBe(true);
    for (const v of s.out) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('silence is silence, not a flat line at full height', () => {
    const s = setup(() => -Infinity);
    expect(s.read()).toBe(false);
    expect(Math.max(...s.out)).toBe(0);
  });

  it('after a loud passage, a quiet one comes back up within seconds', () => {
    const s = setup(tone(440, -10));
    s.read();
    s.state.spectrum = tone(440, -40);
    s.read();
    const low = Math.max(...s.out);
    for (let i = 0; i < 60 * 8; i++) s.read();
    expect(low).toBeLessThan(0.2);
    expect(Math.max(...s.out)).toBe(1);
  });

  it('waits for the output on its own branch: what moves is what is heard, headset or not', () => {
    const s = setup(tone(440), { outputLatency: 0.18, baseLatency: 0.01 });
    s.read();
    expect(s.delay.delayTime.value).toBeCloseTo(0.19, 6);
  });
});
