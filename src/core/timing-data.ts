import type { TimingSource } from '../types';

// ============================================================================
// Beat ↔ time mapping with BPM changes, stops and delays.
//
// StepMania semantics:
//   - beat 0 sits at -#OFFSET seconds on the audio timeline
//   - a STOP at beat b freezes the chart AFTER the notes on b
//   - a DELAY at beat b freezes the chart BEFORE the notes on b
// While frozen, timeToBeat() returns b, so beat-synced visuals stop like in
// StepMania. All events are compiled once into a single knot table with strictly
// increasing beat and enterTime, queried in O(log N) via binary search.
// ============================================================================

interface Knot {
  beat: number;
  /** Audio ms when scrolling reaches `beat` (before any delay on `beat`) */
  enterTime: number;
  /** Audio ms of notes sitting on `beat` (after delay, before stop) */
  noteTime: number;
  /** Audio ms when scrolling resumes past `beat` (after delay and stop) */
  leaveTime: number;
  /** Active BPM from `beat` onward */
  bpm: number;
}

export interface TimingData {
  readonly beat0Ms: number;
  /** Ms on the audio timeline at which notes on `beat` must be hit */
  beatToTime(beat: number): number;
  /** Chart beat displayed at audio time `ms` (constant during stops/delays) */
  timeToBeat(ms: number): number;
  bpmAt(beat: number): number;
  readonly minBpm: number;
  readonly maxBpm: number;
}

const DEFAULT_BPM = 120;

export function buildTimingData(source: TimingSource): TimingData {
  const bpms = [...source.bpms].filter((b) => b.bpm > 0).sort((a, b) => a.beat - b.beat);
  if (bpms.length === 0) bpms.push({ beat: 0, bpm: DEFAULT_BPM });

  type Ev =
    | { beat: number; order: 0; kind: 'delay'; duration: number }
    | { beat: number; order: 1; kind: 'bpm'; bpm: number }
    | { beat: number; order: 2; kind: 'stop'; duration: number };

  const events: Ev[] = [
    ...source.delays.filter((d) => d.duration > 0).map((d) => ({ beat: d.beat, order: 0 as const, kind: 'delay' as const, duration: d.duration * 1000 })),
    ...bpms.map((b) => ({ beat: b.beat, order: 1 as const, kind: 'bpm' as const, bpm: b.bpm })),
    ...source.stops.filter((s) => s.duration > 0).map((s) => ({ beat: s.beat, order: 2 as const, kind: 'stop' as const, duration: s.duration * 1000 })),
  ].sort((a, b) => a.beat - b.beat || a.order - b.order);

  // The first BPM applies from -infinity (notes before beat 0 are rare but legal)
  const initialBpm = bpms[0]!.bpm;
  const beat0 = source.beat0Ms || 0;
  const knots: Knot[] = [
    { beat: 0, enterTime: beat0, noteTime: beat0, leaveTime: beat0, bpm: initialBpm },
  ];

  for (const ev of events) {
    let last = knots[knots.length - 1]!;
    if (ev.beat > last.beat) {
      const enter = last.leaveTime + ((ev.beat - last.beat) * 60000) / last.bpm;
      last = { beat: ev.beat, enterTime: enter, noteTime: enter, leaveTime: enter, bpm: last.bpm };
      knots.push(last);
    }
    if (ev.kind === 'delay') {
      last.noteTime += ev.duration;
      last.leaveTime += ev.duration;
    } else if (ev.kind === 'bpm') {
      last.bpm = ev.bpm;
    } else if (ev.beat >= last.beat) {
      last.leaveTime += ev.duration;
    }
  }

  const beatToTime = (target: number): number => {
    const first = knots[0]!;
    if (target < first.beat) return first.enterTime + ((target - first.beat) * 60000) / initialBpm;
    let lo = 0;
    let hi = knots.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (knots[mid]!.beat <= target) lo = mid;
      else hi = mid - 1;
    }
    const k = knots[lo]!;
    return target === k.beat ? k.noteTime : k.leaveTime + ((target - k.beat) * 60000) / k.bpm;
  };

  const timeToBeat = (ms: number): number => {
    const first = knots[0]!;
    if (ms < first.enterTime) return first.beat + ((ms - first.enterTime) * initialBpm) / 60000;
    let lo = 0;
    let hi = knots.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (knots[mid]!.enterTime <= ms) lo = mid;
      else hi = mid - 1;
    }
    const k = knots[lo]!;
    return ms <= k.leaveTime ? k.beat : k.beat + ((ms - k.leaveTime) * k.bpm) / 60000;
  };

  const bpmAt = (target: number): number => {
    if (target < bpms[0]!.beat) return initialBpm;
    let lo = 0;
    let hi = bpms.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (bpms[mid]!.beat <= target) lo = mid;
      else hi = mid - 1;
    }
    return bpms[lo]!.bpm;
  };

  const values = bpms.map((b) => b.bpm);
  return {
    beat0Ms: source.beat0Ms,
    beatToTime,
    timeToBeat,
    bpmAt,
    minBpm: Math.min(...values),
    maxBpm: Math.max(...values),
  };
}

/** Rhythmic quantization of a beat position, the classic note-color rule */
export function quantizeBeat(beat: number): number {
  const QUANTS = [4, 8, 12, 16, 24, 32, 48, 64];
  const frac = beat - Math.floor(beat);
  for (const q of QUANTS) {
    const steps = frac * (q / 4);
    if (Math.abs(steps - Math.round(steps)) < 1e-3) return q;
  }
  return 192;
}
