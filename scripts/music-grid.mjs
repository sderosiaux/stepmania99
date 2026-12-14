// Offline beat detection in frames of spectral flux. A single beat is often a
// fractional number of frames. Even a small rounding error accumulates over 48 bars.
export function beatPeriod(flux, from, to, hopSec) {
  const correlation = (lag) => {
    let sum = 0;
    for (let i = from; i + lag < to; i++) sum += flux[i] * flux[i + lag];
    return sum;
  };
  const peak = (lo, hi) => {
    let best = lo;
    let max = -Infinity;
    for (let lag = lo; lag <= hi; lag++) {
      const value = correlation(lag);
      if (value > max) [best, max] = [lag, value];
    }
    if (best === lo || best === hi) return best;
    return best + parabolic(correlation(best - 1), max, correlation(best + 1));
  };

  // Find a quarter note at 100–150 BPM, then refine over four bars.
  // Stay near that estimate to exclude adjacent sixteenth notes.
  const beat = peak(Math.floor(0.4 / hopSec), Math.ceil(0.6 / hopSec));
  return peak(Math.round(beat * (16 - 0.125)), Math.round(beat * (16 + 0.125))) / 16;
}

// Find the offset with the strongest attacks. After encoding we know roughly
// where beat one lies, so we can exclude the offbeat hi-hats from the search.
export function beatPhase(flux, from, to, period, max = period) {
  let phase = 0;
  let best = -Infinity;
  for (let p = 0; p < max; p += 0.25) {
    let sum = 0;
    for (let t = from + p; t < to; t += period) {
      const i = Math.floor(t);
      if (i >= 0 && i + 1 < flux.length) sum += flux[i] + (flux[i + 1] - flux[i]) * (t - i);
    }
    if (sum > best) [phase, best] = [p, sum];
  }
  return phase;
}

// Vertex of the parabola through (−1, a), (0, b), (1, c).
export const parabolic = (a, b, c) => (a - 2 * b + c === 0 ? 0 : (0.5 * (a - c)) / (a - 2 * b + c));
