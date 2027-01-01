// ============================================================================
// Mood: what the run does to the music.
//
// A song here is a finished recording, with no stems to bring in or take away.
// What can follow the player is how much of the recording gets through. Cold,
// the lows and the air are held back a little; the mix opens with the run and is
// whole once it is hot. Close to death the top end shuts; a mine stuns the ears
// for a moment, and they come back.
//
// Two rules hold whatever the run does:
//   - Nothing may delay the music, which the whole game is timed on: second-order
//     filters only. No compressor (6 ms of look-ahead in the spec), no convolver,
//     no oversampled shaper. At rest every node is an exact pass-through, sample
//     for sample.
//   - The kick always gets through: filters only ever take the top away from it,
//     because the player's timing lives on it.
// ============================================================================

export interface MoodState {
  /** 0..1, what the combo is worth */
  heat: number;
  /** 0..1, how close the life bar is to empty */
  danger: number;
}

/** What a cold run holds back, dB */
const COLD_LOW_DB = -2.5;
const COLD_AIR_DB = -3.5;
/** Heat at which the mix is whole */
const WHOLE_AT = 0.5;
/** Lowest the top end closes on its own: cymbals dull, every attack still there */
const DANGER_HZ = 4800;
const DANGER_FROM_HZ = 18_000;
const MUFFLE_HZ = 750;
const GLIDE_S = 0.12;

export class Mood {
  readonly input: AudioNode;
  readonly output: AudioNode;
  private readonly low: BiquadFilterNode;
  private readonly air: BiquadFilterNode;
  private readonly top: BiquadFilterNode;
  private readonly open: number;
  /** Values last asked for, so a quiet frame schedules nothing */
  private now: Record<'low' | 'air' | 'top', number>;
  private stunnedUntil = 0;
  private muffled = false;
  private state: MoodState | null = null;

  constructor(private readonly ctx: BaseAudioContext) {
    this.open = ctx.sampleRate / 2;
    this.now = { low: 0, air: 0, top: this.open };
    this.low = this.filter('lowshelf', 95);
    this.air = this.filter('highshelf', 6500);
    this.top = this.filter('lowpass', this.open);
    this.input = this.low;
    this.output = this.low.connect(this.air).connect(this.top);
  }

  private filter(type: BiquadFilterType, hz: number): BiquadFilterNode {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = hz;
    return f;
  }

  /** The run as it is now, once per frame; null leaves the recording alone (menus, Focus, Night, a review) */
  set(m: MoodState | null): void {
    this.state = m;
    const cold = m ? 1 - Math.min(1, m.heat / WHOLE_AT) : 0;
    this.glide('low', COLD_LOW_DB * cold, 0.15, this.low.gain);
    this.glide('air', COLD_AIR_DB * cold, 0.15, this.air.gain);
    // Leaving the run ends a stun too: nobody will call again to finish it
    if (!m) this.stunnedUntil = 0;
    if (this.ctx.currentTime >= this.stunnedUntil) this.glide('top', this.topHz, this.topHz * 0.04, this.top.frequency);
  }

  /** Where the top end belongs, out of a stun */
  private get topHz(): number {
    if (this.muffled) return MUFFLE_HZ;
    const d = this.state?.danger ?? 0;
    return d > 0 ? DANGER_FROM_HZ * (DANGER_HZ / DANGER_FROM_HZ) ** Math.min(1, d) : this.open;
  }

  /** Ears ringing: the top shuts at once and opens again. `depth` 0..1 decides how far and for how long */
  stun(depth: number): void {
    if (!this.state) return;
    const t = this.ctx.currentTime;
    const hz = 6000 * (600 / 6000) ** Math.min(1, Math.max(0, depth));
    const hold = 0.05 + 0.13 * depth;
    const back = 0.07 + 0.11 * depth;
    const f = this.top.frequency;
    f.cancelScheduledValues(t);
    f.setTargetAtTime(hz, t, 0.008);
    f.setTargetAtTime(this.topHz, t + hold, back);
    f.setValueAtTime(this.topHz, t + hold + 8 * back);
    this.now.top = this.topHz;
    this.stunnedUntil = t + hold + 4 * back;
  }

  /** A panel is over the menu: the music steps into the next room */
  muffle(on: boolean): void {
    if (on === this.muffled) return;
    this.muffled = on;
    this.stunnedUntil = 0;
    this.glide('top', this.topHz, 0, this.top.frequency);
  }

  /** To `value`, unless it is less than `step` away from where it is going already */
  private glide(key: 'low' | 'air' | 'top', value: number, step: number, p: AudioParam): void {
    const was = this.now[key];
    // The last step always goes through: back to rest means exactly at rest
    const rest = key === 'top' ? this.open : 0;
    if (value === was || (value !== rest && Math.abs(value - was) < step)) return;
    this.now[key] = value;
    const t = this.ctx.currentTime;
    p.cancelScheduledValues(t);
    p.setTargetAtTime(value, t, GLIDE_S);
    // An exponential approach alone never gets there
    p.setValueAtTime(value, t + 8 * GLIDE_S);
  }
}
