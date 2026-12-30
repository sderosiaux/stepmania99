import { describe, expect, it } from 'vitest';
import { OutputClock } from '../../../src/audio/clock';

describe('OutputClock', () => {
  const makeFakeCtx = () => {
    let state: AudioContextState = 'running';
    let currentTime = 1.0;
    let ts: AudioTimestamp = { contextTime: 0, performanceTime: 0 };
    const ctx = {
      get state() {
        return state;
      },
      get currentTime() {
        return currentTime;
      },
      baseLatency: 0.005,
      outputLatency: 0.025,
      getOutputTimestamp: () => ts,
      setState: (s: AudioContextState) => (state = s),
      setNow: (c: number) => (currentTime = c),
      setTs: (contextTime: number, performanceTime: number) => (ts = { contextTime, performanceTime }),
    };
    return ctx as unknown as AudioContext & {
      setState: (s: AudioContextState) => void;
      setNow: (c: number) => void;
      setTs: (c: number, p: number) => void;
    };
  };

  it('snaps immediately when getOutputTimestamp leaves the 0-timestamp fallback, even under 25 ms', () => {
    const ctx = makeFakeCtx();
    const clock = new OutputClock(ctx);
    // Cold resume: getOutputTimestamp() is still 0, fallback estimates ctxTime = 1.0 - 0.03 = 0.97 s
    clock.update();
    const fallbackEst = clock.ctxTimeAt(1000);
    // First real hardware timestamp arrives 14 ms away from the fallback (< 25 ms snap threshold)
    ctx.setTs(0.984, 1000);
    clock.update();
    expect(clock.ctxTimeAt(1000)).toBeCloseTo(0.984, 6);
    expect(Math.abs(clock.ctxTimeAt(1000) - fallbackEst)).toBeGreaterThan(0.001);
  });

  it('ignores duplicate update() calls within the same audio render quantum', () => {
    const ctx = makeFakeCtx();
    const clock = new OutputClock(ctx);
    ctx.setTs(1.0, 1000);
    clock.update();
    // Next quantum has +4 ms jitter at perfMs = 1010
    ctx.setTs(1.014, 1010);
    clock.update();
    const afterOne = clock.ctxTimeAt(1010);
    // Calling update() 5 more times in the same quantum (e.g. second loop or 240 Hz frame) must not move k
    for (let i = 0; i < 5; i++) clock.update();
    expect(clock.ctxTimeAt(1010)).toBe(afterOne);
  });

  it('filters jitter consistently across 60 Hz and 240 Hz update rates and snaps on >25 ms device jumps', () => {
    const runAt = (stepMs: number) => {
      const ctx = makeFakeCtx();
      const clock = new OutputClock(ctx);
      ctx.setTs(1.0, 1000);
      clock.update();
      // Step +10 ms constant offset over 400 ms (one time constant)
      for (let t = stepMs; t <= 400; t += stepMs) {
        ctx.setTs(1.0 + (t + 10) / 1000, 1000 + t);
        clock.update();
      }
      return (clock.ctxTimeAt(1400) - 1.4) * 1000;
    };
    // Both 60 Hz (~16 ms) and 250 Hz (4 ms) reach ~1 - 1/e ≈ 6.3 ms after 400 ms
    expect(Math.abs(runAt(16) - runAt(4))).toBeLessThan(0.4);

    // Device switch (+60 ms) snaps in one step
    const ctx = makeFakeCtx();
    const clock = new OutputClock(ctx);
    ctx.setTs(1.0, 1000);
    clock.update();
    ctx.setTs(1.08, 1020);
    clock.update();
    expect(clock.ctxTimeAt(1020)).toBeCloseTo(1.08, 6);
  });
});
