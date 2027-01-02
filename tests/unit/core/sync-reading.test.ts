import { describe, expect, it } from 'vitest';
import { readSync, soundEnergy } from '../../../src/core/sync-reading';
import { DIRECTIONS, type Chart, type Note } from '../../../src/types';

// A song made of drums over noise, and a chart whose arrows are some ms off them: the reading gives that number back,
// or says it does not know.

const RATE = 24_000;
const BEAT = 400;

const chart = (beats: number, beat = BEAT): Chart => ({
  difficulty: 'Hard',
  level: 9,
  timing: { beat0Ms: 1000, bpms: [{ beat: 0, bpm: 60_000 / beat }], stops: [], delays: [] },
  notes: Array.from({ length: beats }, (_, i): Note => ({ id: i, time: 1000 + i * beat, beat: i, lane: i % 4, direction: DIRECTIONS[i % 4]!, type: 'tap', quant: 4 })),
});

/** One drum `off` ms after each beat, for each of `off`. The same noise every time */
function song(beats: number, off: readonly number[], noise = 0.02): AudioBuffer {
  let seed = 7;
  const random = () => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647 - 0.5;
  const data = Float32Array.from({ length: RATE * (2 + (beats * BEAT) / 1000) }, () => random() * noise);
  for (let b = 0; b < beats; b++) {
    for (const ms of off) {
      const from = Math.round(((1000 + b * BEAT + ms) / 1000) * RATE);
      for (let i = 0; i < 1200; i++) data[from + i]! += random() * Math.exp(-i / 250);
    }
  }
  return { length: data.length, sampleRate: RATE, numberOfChannels: 1, getChannelData: () => data } as unknown as AudioBuffer;
}

const read = async (buffer: AudioBuffer, c: Chart, silence = 0) => readSync(await soundEnergy(buffer), [c], silence);

describe('sync reading', () => {
  it.each([-51, -12, 0, 9, 27])('a song %i ms off its arrows is read within a millisecond', async (ms) => {
    const { ms: heard, sure } = await read(song(120, [ms]), chart(120));
    expect(sure).toBe(true);
    expect(Math.abs(heard - ms)).toBeLessThanOrEqual(1);
  });

  it('two sounds as strong, and it does not choose', async () => {
    expect(await read(song(120, [0, 40]), chart(120))).toEqual({ ms: 0, sure: false });
  });

  it('a tempo slightly off is not an offset', async () => {
    expect((await read(song(120, [0]), chart(120, BEAT + 0.3))).sure).toBe(false);
  });

  it('nor does it guess from noise, or from a handful of arrows', async () => {
    expect((await read(song(120, []), chart(120))).sure).toBe(false);
    expect((await read(song(30, [0]), chart(30))).sure).toBe(false);
  });

  it('a file with a silence Chrome leaves out: charts count it, unless the sound says otherwise', async () => {
    // Two sounds again, so nothing sure. Timed for StepMania, they are early by the silence; otherwise on the arrows
    expect(await read(song(120, [-51, -11]), chart(120), 51)).toEqual({ ms: -51, sure: false });
    expect(await read(song(120, [0, 40]), chart(120), 51)).toEqual({ ms: 0, sure: false });
    // Nothing to hear: what most charts do
    expect(await read(song(30, [0]), chart(30), 51)).toEqual({ ms: -51, sure: false });
  });

  it('a long song leaves the screen time to draw', async () => {
    let drawn = 0;
    const screen = setInterval(() => drawn++);
    await soundEnergy(song(120, [0]));
    clearInterval(screen);
    expect(drawn).toBeGreaterThan(1);
  });
});
