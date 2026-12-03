import { describe, it, expect, vi } from 'vitest';
import { AudioEngine } from '../../../src/audio';

// Lane tones on a fake AudioContext: what gets scheduled, and when

function engine() {
  const freq = { value: 0, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() };
  const param = () => ({ setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() });
  const gain = { gain: param(), connect: vi.fn() };
  const osc = { type: '', frequency: freq, connect: vi.fn(() => gain), start: vi.fn(), stop: vi.fn(), onended: null };
  const ctx = { state: 'running', currentTime: 1, createOscillator: () => osc, createGain: () => gain };
  const e = new AudioEngine();
  Object.assign(e as unknown as Record<string, unknown>, { ctx, buses: { sfx: {} }, songStartCtx: 0 });
  return { e, osc, freq };
}

describe('lane tones', () => {
  it('play the lane note, steady by default', () => {
    const { e, osc, freq } = engine();
    e.tone(0);
    expect(freq.value).toBeCloseTo(261.63);
    expect(freq.exponentialRampToValueAtTime).not.toHaveBeenCalled();
    expect(osc.start).toHaveBeenCalledWith(1);
  });

  it('bend: the pitch glides by that many semitones over the note, on the song timeline when asked', () => {
    const { e, osc, freq } = engine();
    e.tone(3, { at: 2000, durationMs: 900, bend: -12 });
    expect(osc.start).toHaveBeenCalledWith(2);
    expect(freq.setValueAtTime).toHaveBeenCalledWith(493.88, 2);
    const [hz, at] = freq.exponentialRampToValueAtTime.mock.calls[0]!;
    expect(hz).toBeCloseTo(246.94);
    expect(at).toBeCloseTo(2.9);
  });
});
