// ============================================================================
// Output clock: maps performance.now() to the AudioContext timeline *as heard*.
//
// AudioContext.currentTime is quantized (render quanta, 3–10 ms steps, worse on
// Safari) and is ahead of the speakers by the output latency. getOutputTimestamp()
// gives a (contextTime, performanceTime) pair for the sample leaving the device,
// so ctx = perf + k. We low-pass k to remove jitter while still tracking the
// slow drift between the audio and system crystals, and snap on large jumps
// (device change, resume after suspend).
// ============================================================================

const SNAP_THRESHOLD_MS = 25;
/** Physical time constant (ms) of the low-pass filter on `k`, independent of display refresh rate */
const SMOOTHING_TAU_MS = 400;

export class OutputClock {
  /** ctxMs - perfMs */
  private k: number | null = null;
  private lastPerfMs: number | null = null;
  /** True while `k` comes from the currentTime-latency estimate rather than a hardware output timestamp */
  private fromFallback = false;

  constructor(private readonly ctx: AudioContext) {}

  private sample(): { ctxMs: number; perfMs: number; fallback: boolean } {
    const ts = this.ctx.getOutputTimestamp?.();
    if (ts && ts.contextTime !== undefined && ts.performanceTime !== undefined && ts.performanceTime > 0 && ts.contextTime > 0) {
      return { ctxMs: ts.contextTime * 1000, perfMs: ts.performanceTime, fallback: false };
    }
    // Fallback: currentTime minus what we know about the pipeline latency
    const latency = (this.ctx.outputLatency || 0) + (this.ctx.baseLatency || 0);
    return { ctxMs: (this.ctx.currentTime - latency) * 1000, perfMs: performance.now(), fallback: true };
  }

  /** Idempotent within an audio callback quantum; dt-scaled across 60–240 Hz displays */
  update(): void {
    if (this.ctx.state !== 'running') return;
    const { ctxMs, perfMs, fallback } = this.sample();
    const raw = ctxMs - perfMs;
    // Snap on first sample, as soon as the real hardware timestamp replaces the fallback estimate, or on device jumps
    if (this.k === null || (this.fromFallback && !fallback) || Math.abs(raw - this.k) > SNAP_THRESHOLD_MS) {
      this.k = raw;
      this.lastPerfMs = perfMs;
      this.fromFallback = fallback;
      return;
    }
    const dt = perfMs - (this.lastPerfMs ?? perfMs);
    // Ignore duplicate reads within the same OS audio render quantum or double sync() calls in one frame
    if (dt < 0.5) return;
    this.lastPerfMs = perfMs;
    this.fromFallback = fallback;
    const alpha = Math.min(1, 1 - Math.exp(-dt / SMOOTHING_TAU_MS));
    this.k += (raw - this.k) * alpha;
  }

  /** AudioContext seconds being heard at `perfMs` */
  ctxTimeAt(perfMs: number): number {
    if (this.k === null) this.update();
    return (perfMs + (this.k ?? this.ctx.currentTime * 1000 - performance.now())) / 1000;
  }

  reset(): void {
    this.k = null;
    this.lastPerfMs = null;
    this.fromFallback = false;
  }
}
