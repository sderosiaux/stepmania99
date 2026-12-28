// ============================================================================
// Live adaptive per-song sync (StepMania AutoSync Song).
//
// Collects non-miss tap offsets (in song ms) in fixed windows, rejects noisy
// windows where the player is flailing rather than holding a steady rhythm,
// and nudges the per-song chart offset smoothly toward 0 without overshoot.
// ============================================================================

/** Hits per adaptation window: fast enough to lock in ~10 s, stable enough to ignore stray taps */
export const AUTOSYNC_WINDOW = 16;
/** Ignore windows whose spread is wider than this (player lost the rhythm) */
export const AUTOSYNC_MAX_SD_MS = 55;
/** Inside ±this median error the chart is considered locked in */
export const AUTOSYNC_DEADBAND_MS = 4;
/** Fraction of the measured median applied per step (prevents oscillation) */
const GAIN = 0.75;
/** Maximum shift per step so arrows never jump violently mid-stream */
const MAX_STEP_MS = 45;

export interface AutoSyncAdjustment {
  /** Signed song-ms change applied */
  delta: number;
  /** New clamped per-song offset (song ms) */
  offset: number;
  /** Median error of the window that triggered the adjustment */
  median: number;
}

export class AutoSync {
  private samples: number[] = [];
  private offset: number;
  private readonly limit: number;

  constructor(initialOffsetMs: number, limitMs = 300) {
    this.limit = limitMs;
    this.offset = this.clamp(initialOffsetMs);
  }

  get currentOffset(): number {
    return this.offset;
  }

  /** Reset the pending hit window (e.g. after pause/resume or manual sync reset) */
  resetWindow(): void {
    this.samples = [];
  }

  /**
   * Feed one non-miss tap offset in song ms (+ = late, - = early).
   * Returns the adjustment when a full, consistent window shifts the offset; null otherwise.
   */
  record(songOffsetErrorMs: number): AutoSyncAdjustment | null {
    if (!Number.isFinite(songOffsetErrorMs)) return null;
    this.samples.push(songOffsetErrorMs);
    if (this.samples.length < AUTOSYNC_WINDOW) return null;

    const batch = this.samples;
    this.samples = [];

    const sorted = [...batch].sort((a, b) => a - b);
    const q1 = sorted[Math.floor(sorted.length * 0.25)]!;
    const q3 = sorted[Math.floor(sorted.length * 0.75)]!;
    const iqr = q3 - q1;
    const kept = sorted.filter((d) => d >= q1 - 1.5 * iqr && d <= q3 + 1.5 * iqr);
    if (kept.length < Math.ceil(AUTOSYNC_WINDOW * 0.6)) return null;

    const mean = kept.reduce((a, b) => a + b, 0) / kept.length;
    const sd = Math.sqrt(kept.reduce((a, b) => a + (b - mean) ** 2, 0) / kept.length);
    if (sd > AUTOSYNC_MAX_SD_MS) return null;

    const median = kept[Math.floor(kept.length / 2)]!;
    if (Math.abs(median) < AUTOSYNC_DEADBAND_MS) return null;

    const raw = Math.round(median * GAIN);
    const step = Math.max(-MAX_STEP_MS, Math.min(MAX_STEP_MS, raw));
    if (step === 0) return null;

    const next = this.clamp(this.offset + step);
    const delta = next - this.offset;
    if (delta === 0) return null;

    this.offset = next;
    return { delta, offset: next, median: Math.round(median) };
  }

  private clamp(ms: number): number {
    return Math.max(-this.limit, Math.min(this.limit, Math.round(ms)));
  }
}
