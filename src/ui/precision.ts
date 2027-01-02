import type { HitSample, JudgmentGrade } from '../types';
import { TIMING_WINDOWS } from '../types';

// ============================================================================
// Precision analysis: where the spread comes from, and what it costs.
// Hit offsets are modelled as a normal distribution N(mean, sd); the share of
// Marvelous a player can expect is P(|X| ≤ 22.5 ms).
// ============================================================================

export interface GroupStats {
  label: string;
  n: number;
  mean: number;
  sd: number;
  /** Share (0..1) of these hits inside the Marvelous window */
  marvelous: number;
}

function erf(x: number): number {
  // Abramowitz & Stegun 7.1.26, |error| < 1.5e-7
  const s = Math.sign(x);
  const a = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * a);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);
  return s * y;
}

const normalCdf = (x: number, mean: number, sd: number) => 0.5 * (1 + erf((x - mean) / (sd * Math.SQRT2)));

/** Expected share of hits within ±window for offsets ~ N(mean, sd) */
export function expectedWithin(mean: number, sd: number, window = TIMING_WINDOWS.marvelous): number {
  if (sd <= 0) return Math.abs(mean) <= window ? 1 : 0;
  return normalCdf(window, mean, sd) - normalCdf(-window, mean, sd);
}

/** Spread (centered) needed to land `share` of hits within ±window */
export function sdForShare(share: number, window = TIMING_WINDOWS.marvelous): number {
  let lo = 0.1;
  let hi = 200;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (expectedWithin(0, mid, window) > share) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** The arrows that were hit: a missed one says nothing of where the player lands */
export const landed = (offsets: Iterable<number>): number[] => [...offsets].filter(Number.isFinite);

/** `distance`: how far from the arrow they land, early or late alike (root mean square). Centered hits have it equal to their spread */
export function offsetStats(offsets: readonly number[]): { mean: number; sd: number; distance: number } {
  if (offsets.length === 0) return { mean: 0, sd: 0, distance: 0 };
  const mean = offsets.reduce((a, b) => a + b, 0) / offsets.length;
  const sd = Math.sqrt(offsets.reduce((a, b) => a + (b - mean) ** 2, 0) / offsets.length);
  return { mean, sd, distance: Math.hypot(mean, sd) };
}

/** How far the hits of each judgment land, ms: measured on 5,900 of them. Only one was a Boo, that one is a guess */
const LANDS = { perfect: 32, great: 59, good: 106, boo: 150 };

/** About how far from the arrow hits landed when only their judgments are known: 0.6 ms off on average over 18 passages, 1.3 at worst */
export function distanceFrom({ marvelous, perfect, great, good, boo }: Record<Exclude<JudgmentGrade, 'miss'>, number>): number {
  const hits = marvelous + perfect + great + good + boo;
  // Steadier hits sit closer to the middle of the Marvelous window: as the normal law that puts as many in it
  const sd = sdForShare(Math.min(marvelous / hits, 1 - 0.5 / hits));
  const z = TIMING_WINDOWS.marvelous / sd;
  const inside = sd ** 2 * (1 - (2 * z * Math.exp(-(z ** 2) / 2)) / Math.sqrt(2 * Math.PI) / expectedWithin(0, sd));
  return Math.sqrt((marvelous * inside + perfect * LANDS.perfect ** 2 + great * LANDS.great ** 2 + good * LANDS.good ** 2 + boo * LANDS.boo ** 2) / hits);
}

export function groupStats(label: string, hits: HitSample[]): GroupStats {
  const { mean, sd } = offsetStats(hits.map((h) => h.offset));
  const marvelous = hits.filter((h) => Math.abs(h.offset) <= TIMING_WINDOWS.marvelous).length / Math.max(1, hits.length);
  return { label, n: hits.length, mean, sd, marvelous };
}

/** Breakdown by pattern context; groups with too few hits are dropped */
export function breakdown(hits: HitSample[], minHits = 8): GroupStats[] {
  const groups: [string, (h: HitSample) => boolean][] = [
    ['Singles', (h) => !h.jump],
    ['Jumps', (h) => h.jump],
    ['4ths', (h) => h.quant === 4],
    ['8ths', (h) => h.quant === 8],
    ['16ths+', (h) => h.quant >= 12],
  ];
  return groups.map(([label, f]) => groupStats(label, hits.filter(f))).filter((g) => g.n >= minHits);
}

/** Plain-language diagnosis, most useful sentence first */
export function coach(hits: HitSample[]): string[] {
  if (hits.length < 30) return [];
  const all = groupStats('All', hits);
  const expected = expectedWithin(all.mean, all.sd);
  const centered = expectedWithin(0, all.sd);
  const lines: string[] = [];
  lines.push(
    `With a spread of σ ${all.sd.toFixed(1)} ms, about ${Math.round(expected * 100)}% of hits can land Marvelous` +
      (centered - expected > 0.03 ? `; ${Math.round(centered * 100)}% if they were centered.` : '.')
  );
  const target = all.marvelous < 0.85 ? 0.9 : 0.97;
  lines.push(`${Math.round(target * 100)}% Marvelous needs σ ≈ ${sdForShare(target).toFixed(1)} ms, however well they are centered.`);

  const groups = breakdown(hits, 15);
  const drift = groups.filter((g) => g.label !== 'Singles').sort((a, b) => Math.abs(b.mean - all.mean) - Math.abs(a.mean - all.mean))[0];
  if (drift && Math.abs(drift.mean - all.mean) >= 6) {
    lines.push(`${drift.label} land ${Math.abs(drift.mean - all.mean).toFixed(0)} ms ${drift.mean > all.mean ? 'later' : 'earlier'} than your average.`);
  }
  const loose = [...groups].sort((a, b) => b.sd - a.sd)[0];
  if (loose && loose.sd - all.sd >= 3) lines.push(`${loose.label} are your loosest (σ ${loose.sd.toFixed(1)} ms): drill them at a slower rate.`);
  return lines;
}
