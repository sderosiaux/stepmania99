// ============================================================================
// Levels: what the music is doing right now, for the line of light on the rail
// (render/background.ts). One number per band, low notes first, evenly spaced
// in pitch.
//
// It listens on a branch of its own, so nothing it does can delay the music, and
// that branch waits for the output: what moves is what is being heard, on a
// Bluetooth headset too.
//
// Levels are relative to the loudest band of the last seconds. Every song then
// fills the same height, whatever its mastering and the volume of the music.
// ============================================================================

export const BANDS = 64;
const LOW_HZ = 45;
const HIGH_HZ = 11_000;
/** dB under the loudest band that still show */
const RANGE_DB = 34;
/** Recordings lose about this much per octave: made up for, or the high bands would never move */
const SLOPE_DB = 3.5;
/** How fast the reference follows a song that gets quieter, dB per second */
const FORGET_DB = 5;
/** Below this there is no music, only noise and fades */
const SILENCE_DB = -95;

export class Levels {
  readonly input: DelayNode;
  private readonly analyser: AnalyserNode;
  private readonly bins: Float32Array<ArrayBuffer>;
  /** First bin of each band, and the end of the last */
  private readonly edges: number[];
  private peak = SILENCE_DB;
  private readAt = 0;

  constructor(private readonly ctx: BaseAudioContext) {
    this.input = ctx.createDelay(1);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 4096;
    this.analyser.smoothingTimeConstant = 0;
    this.input.connect(this.analyser);
    this.bins = new Float32Array(this.analyser.frequencyBinCount);
    const hz = ctx.sampleRate / this.analyser.fftSize;
    this.edges = Array.from({ length: BANDS + 1 }, (_, i) => (LOW_HZ * (HIGH_HZ / LOW_HZ) ** (i / BANDS)) / hz);
  }

  /** 0..1 for each band, into `out`. False when there is nothing to hear */
  read(out: Float32Array): boolean {
    const { outputLatency = 0, baseLatency = 0 } = this.ctx as Partial<AudioContext>;
    const late = outputLatency + baseLatency;
    if (Math.abs(this.input.delayTime.value - late) > 0.01) this.input.delayTime.value = Math.min(1, late);
    this.analyser.getFloatFrequencyData(this.bins);
    let loudest = -Infinity;
    for (let b = 0; b < BANDS; b++) {
      const from = this.edges[b]!;
      const to = this.edges[b + 1]!;
      // Low bands are narrower than a bin: read between two. High ones hold several: the loudest speaks for them
      let db: number;
      if (to - from < 1) {
        const at = (from + to) / 2;
        const i = Math.floor(at);
        db = this.bins[i]! + (this.bins[i + 1]! - this.bins[i]!) * (at - i);
      } else {
        db = -Infinity;
        for (let i = Math.round(from); i < Math.round(to); i++) db = Math.max(db, this.bins[i]!);
      }
      // A silent bin is -Infinity, and the step between two of them is not a number
      db = Number.isFinite(db) ? db + (SLOPE_DB * b * Math.log2(HIGH_HZ / LOW_HZ)) / BANDS : -Infinity;
      out[b] = db;
      if (db > loudest) loudest = db;
    }
    const t = this.ctx.currentTime;
    this.peak = Math.max(loudest, this.peak - FORGET_DB * Math.min(1, t - this.readAt));
    this.readAt = t;
    if (this.peak < SILENCE_DB) this.peak = SILENCE_DB;
    for (let b = 0; b < BANDS; b++) out[b] = Math.min(1, Math.max(0, 1 + (out[b]! - this.peak) / RANGE_DB)) ** 2.4;
    return loudest > SILENCE_DB;
  }
}
