import type { Chart, Note } from '../types';

// ============================================================================
// Is a chart on its music? Read from the audio.
//
// Arrows are written on something one hears. Lay hundreds of them over one
// another, and the place where the sound jumps, on average, is where the music
// really is. A single arrow says little; half of a chart and the other half
// agree within a millisecond, or the reading is thrown away.
//
// What counts is an attack, not loudness: the energy of the 3 ms after each
// point over that of the 6 ms before, highs brought up, since the click of a
// drum is sharper than its body.
//
// Checked on a library of 877 songs: charts generated with their music read
// 0 ± 1 ms, packs timed for In The Groove read its known +9, and on the songs
// this file trusts, arrows left out of the reading (the 8ths) agreed with it
// 429 times out of 434.
// ============================================================================

/** The audio is read in half milliseconds */
const STEPS_PER_MS = 2;
/** How far from its arrows a sound is looked for, ms */
const REACH_MS = 100;
const AFTER = 3 * STEPS_PER_MS;
const BEFORE = 6 * STEPS_PER_MS;
/** Width of the smoothing over the average jump, in steps: 1.5 ms */
const BLUR = 3;

// When a reading can be trusted
const MIN_ROWS = 40;
/** The jump stands this many deviations above the rest */
const MIN_CLARITY = 12;
/** Under this many there is nothing to hear */
const FAINT = 5;
/** A second jump this tall, and there is no telling which one the chart was written on */
const MAX_RIVAL = 0.6;
/** A song this far from where its file says it should be needs to leave less doubt: moved by mistake, it is worse than left alone */
const FAR_MS = 30;
const MAX_RIVAL_FAR = 0.35;
/** Every other arrow, and the ones in between, against them all */
const HALVES_MS = 0.5;
/** Three quarters of the song out of four, so that a tempo slightly off does not pass for an offset */
const QUARTERS_MS = 4;

/** Energy of the sound from the start to each half millisecond */
export async function soundEnergy(buffer: AudioBuffer): Promise<Float64Array> {
  const left = buffer.getChannelData(0);
  const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
  const perStep = buffer.sampleRate / 1000 / STEPS_PER_MS;
  const steps = Math.floor(buffer.length / perStep);
  const energy = new Float64Array(steps + 1);
  let last = 0;
  for (let k = 0, i = 0; k < steps; k++) {
    let e = 0;
    for (const end = Math.round((k + 1) * perStep); i < end; i++) {
      const x = left[i]! + right[i]!;
      const d = x - 0.95 * last;
      last = x;
      e += d * d;
    }
    energy[k + 1] = energy[k]! + e;
    // 15 s of music take 2 ms. An hour-long mix would freeze the screen
    if (k % 30_000 === 29_999) await new Promise((done) => setTimeout(done));
  }
  return energy;
}

interface Jump {
  /** ms after the arrows, negative before */
  at: number;
  clarity: number;
  rival: number;
}

const median = (values: ArrayLike<number>): number => [...Array.from(values)].sort((a, b) => a - b)[values.length >> 1]!;

/** Where the sound jumps around `rows` (song ms), on average */
function averageJump(energy: Float64Array, rows: readonly number[]): Jump {
  const reach = REACH_MS * STEPS_PER_MS;
  const size = 2 * reach + 1;
  const floor = (energy[energy.length - 1]! / energy.length) * 0.01;
  const sum = new Float64Array(size);
  for (const t of rows) {
    const from = Math.round(t * STEPS_PER_MS) - reach;
    if (from < BEFORE || from + size + AFTER >= energy.length) continue;
    for (let i = 0; i < size; i++) {
      const k = from + i;
      const jump = Math.log(((energy[k + AFTER]! - energy[k]!) / AFTER + floor) / ((energy[k]! - energy[k - BEFORE]!) / BEFORE + floor));
      if (jump > 0) sum[i]! += jump;
    }
  }
  const smooth = sum.map((_, i) => {
    let weight = 0;
    let total = 0;
    for (let j = Math.max(0, i - 2 * BLUR); j <= Math.min(size - 1, i + 2 * BLUR); j++) {
      const w = Math.exp(-((j - i) ** 2) / (2 * BLUR * BLUR));
      weight += w;
      total += w * sum[j]!;
    }
    return total / weight;
  });
  const top = smooth.indexOf(Math.max(...smooth));
  const rest = median(smooth);
  const deviation = 1.4826 * median(smooth.map((v) => Math.abs(v - rest)));
  const height = smooth[top]! - rest;
  const second = Math.max(...smooth.filter((_, i) => Math.abs(i - top) > 5 * STEPS_PER_MS));
  return { at: top / STEPS_PER_MS - REACH_MS, clarity: deviation > 0 ? height / deviation : height > 0 ? Infinity : 0, rival: (second - rest) / (height || 1) };
}

/** The rows to listen around, song ms: quarter notes, which carry the beat, then shorter ones in a chart that has few */
function rowsToHear(notes: readonly Note[]): number[] {
  const rows = (finest: number) => [...new Set(notes.filter((n) => n.type !== 'mine' && n.quant <= finest).map((n) => n.time))].sort((a, b) => a - b);
  const quarters = rows(4);
  return quarters.length >= 60 ? quarters : rows(8).length >= MIN_ROWS ? rows(8) : rows(16);
}

export interface SyncReading {
  /** The offset the song calls for, ms: how long after its arrows the sound comes (before them: negative) */
  ms: number;
  /** Measured, within a millisecond. Otherwise `ms` is what the file alone lets one expect */
  sure: boolean;
}

/**
 * `silenceMs`: what StepMania plays before the music of this file and Chrome leaves out (audio/mp3.ts). Most charts
 * count it, those made with recent tools do not: the sound tells which, even when it is too blurred to be read closely
 */
export function readSync(energy: Float64Array, charts: readonly Chart[], silenceMs: number): SyncReading {
  const fullest = charts.reduce((a, b) => (b.notes.length > a.notes.length ? b : a));
  const rows = rowsToHear(fullest.notes);
  const counted = silenceMs ? -silenceMs : 0;
  if (rows.length < MIN_ROWS) return { ms: counted, sure: false };
  const { at, clarity, rival } = averageJump(energy, rows);
  const expected = clarity >= FAINT && Math.abs(at) <= Math.abs(at - counted) ? 0 : counted;
  const isOff = (part: readonly number[], by: number) => Math.abs(averageJump(energy, part).at - at) > by;
  const sure =
    clarity >= MIN_CLARITY &&
    rival <= (Math.abs(at - expected) > FAR_MS ? MAX_RIVAL_FAR : MAX_RIVAL) &&
    ![0, 1].some((side) => isOff(rows.filter((_, i) => i % 2 === side), HALVES_MS)) &&
    [0, 1, 2, 3].filter((q) => isOff(rows.slice((q * rows.length) / 4, ((q + 1) * rows.length) / 4), QUARTERS_MS)).length <= 1;
  return { ms: sure ? at : expected, sure };
}
