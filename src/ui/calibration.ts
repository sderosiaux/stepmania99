import { audio } from '../audio';
import { activeAudioOutputName } from '../audio/output-device';
import { keyLabel } from '../arcade/keys';
import { gradeForOffset } from '../core/judge';
import { JUDGMENT_LABEL, THEME } from '../render/theme';
import { activeKeyMapping, DEFAULT_KEY_MAPPING, laneForKeyCode, type KeyMapping } from '../input/key-mapping';
import { arrowLead, displayDelay } from '../render/display-delay';
import type { JudgmentGrade, Settings } from '../types';
import { LANE_AHEAD_MS, LANE_PAST_MS, drawSyncLane, lanePxPerSec } from './sync-lane';

// ============================================================================
// Offset calibration: two-step audio calibration and visual verification.
//
// Step 1 (tap): audio-only metronome scheduled on the audio clock, eyes closed.
// No visual beat cue is shown while tapping, so display latency never biases
// the measurement. Taps use event timestamps mapped through the same output
// clock as gameplay, with IQR outlier rejection.
//
// Step 2 (verify): once 24 taps are collected (or directly via V), a single
// centered arrow approaches one fixed receptor every 1.2 s with a sharp flash
// right on each clap, on the exact gameplay clock. [ and ] move the arrow until
// the eyes agree with the ears. They do not touch the offset: the hands were
// measured with the eyes closed, and the screen is late for the eyes only.
// ============================================================================

const BPM = 100;
const BEAT_MS = 60000 / BPM;
/** Slower cadence for visual verification so each arrival is easy to judge without eye movement */
const VERIFY_BEAT_MS = 1200;
const WARMUP_BEATS = 4;
const TARGET_TAPS = 24;
/** Taps further than this from a clap are ignored. Bluetooth output can be 100–200 ms off: half a beat (300 ms) is the hard limit */
const MAX_DEVIATION_MS = 250;
/** The track spans ±this around the current offset */
const TRACK_RANGE_MS = 160;
const EYE_LIMIT_MS = 100;
const MAX_TEST_TAPS = 8;

/** What this screen measures: the hands by ear, then the eyes */
export type Calibration = Pick<Settings, 'offsetMs' | 'arrowsAhead' | 'eyeMs'>;

export interface CalibrationCallbacks {
  onDone: (result: Calibration | null) => void;
}

export function robustOffset(deviations: number[]): { offset: number; spread: number } | null {
  if (deviations.length < 8) return null;
  const sorted = [...deviations].sort((a, b) => a - b);
  const q1 = sorted[Math.floor(sorted.length * 0.25)]!;
  const q3 = sorted[Math.floor(sorted.length * 0.75)]!;
  const iqr = q3 - q1;
  const kept = sorted.filter((d) => d >= q1 - 1.5 * iqr && d <= q3 + 1.5 * iqr);
  const median = kept[Math.floor(kept.length / 2)]!;
  const mean = kept.reduce((a, b) => a + b, 0) / kept.length;
  const spread = Math.sqrt(kept.reduce((a, b) => a + (b - mean) ** 2, 0) / kept.length);
  return { offset: Math.round(median), spread };
}

const fmt = (ms: number): string => `${ms > 0 ? '+' : ''}${ms} ms`;

export class CalibrationScreen {
  private readonly root: HTMLElement;
  private deviations: number[] = [];
  private raf = 0;
  private scheduledBeats = 0;
  private visible = false;
  private phase: 'tap' | 'verify' = 'tap';
  private result: { offset: number; spread: number } | null = null;
  /** Offset the visual check runs at */
  private candidate = 0;
  private arrows: Pick<Settings, 'arrowsAhead' | 'eyeMs'> = { arrowsAhead: true, eyeMs: 0 };
  /** Live test taps made during visual verification (recent errors in ms) */
  private testTaps: { offset: number; grade: JudgmentGrade; at: number }[] = [];
  /** Offset in the settings when the screen opened: the track's middle line */
  private current = 0;
  /** Player scroll speed for the visual check preview */
  private cmod = 500;
  private laneKeys: KeyMapping = DEFAULT_KEY_MAPPING;

  constructor(
    parent: HTMLElement,
    private readonly cb: CalibrationCallbacks
  ) {
    this.root = document.createElement('div');
    this.root.className = 'calib hidden';
    parent.appendChild(this.root);
  }

  async show({ offsetMs: currentOffset, arrowsAhead, eyeMs }: Calibration, cmod = 500, keyMapping: KeyMapping | null = null): Promise<void> {
    this.visible = true;
    this.current = currentOffset;
    this.candidate = currentOffset;
    this.arrows = { arrowsAhead, eyeMs };
    this.cmod = cmod;
    this.laneKeys = activeKeyMapping(keyMapping);
    this.phase = 'tap';
    this.deviations = [];
    this.testTaps = [];
    this.result = null;
    this.scheduledBeats = 0;
    const keys = this.laneKeys.map((k) => `<kbd>${keyLabel(k)}</kbd>`).join('');
    this.root.innerHTML = `
      <div class="calib-card glass">
        <h2>Offset calibration</h2>
        <p class="calib-lead">Close your eyes. Tap any arrow key, ${keys} or <kbd>Space</kbd> exactly on each clap.</p>
        <div class="calib-scale"><span>EARLY</span><div class="calib-track"><i class="calib-zero"></i></div><span>LATE</span></div>
        <div class="calib-progress"><div class="calib-progress-fill"></div></div>
        <div class="calib-verify hidden">
          <div class="calib-stage">
            <canvas class="calib-preview" aria-label="Visual sync check"></canvas>
            <div class="calib-test-tap">
              <span class="calib-tap-label">Live test tap</span>
              <b class="calib-tap-ms">—</b>
              <span class="calib-tap-grade">Tap <kbd>Space</kbd> or any arrow</span>
              <span class="calib-tap-avg"></span>
            </div>
          </div>
          <div class="calib-nudge">
            <button class="btn" data-nudge="5" title="Shift+[ for 1 ms"><kbd>[</kbd> 5 ms sooner</button>
            <div class="calib-nudge-val"><span>Arrows drawn ahead</span><b></b></div>
            <button class="btn" data-nudge="-5" title="Shift+] for 1 ms">5 ms later <kbd>]</kbd></button>
          </div>
          <p class="calib-verify-hint">Arrow still <b>below</b> the receptor on the clap → <kbd>[</kbd> · already <b>above</b> → <kbd>]</kbd></p>
        </div>
        <div class="calib-readout">Current offset <b>${fmt(currentOffset)}</b> · listening…</div>
        <div class="calib-actions">
          <button class="btn" data-act="cancel"><kbd>Esc</kbd> Cancel</button>
          <button class="btn" data-act="verify"><kbd>${keyLabel('KeyV')}</kbd> Visual check</button>
          <button class="btn" data-act="restart"><kbd>${keyLabel('KeyR')}</kbd> Restart</button>
          <button class="btn btn-primary" data-act="apply" disabled><kbd>Enter</kbd> Apply</button>
        </div>
      </div>`;
    this.root.classList.remove('hidden');
    this.root.querySelector('[data-act="cancel"]')!.addEventListener('click', () => this.close(null));
    this.root.querySelector('[data-act="restart"]')!.addEventListener('click', () => this.restart());
    this.root.querySelector('[data-act="verify"]')!.addEventListener('click', () => this.enterVerify(this.result?.offset ?? this.current, false));
    this.root.querySelector('[data-act="apply"]')!.addEventListener('click', () => this.apply());
    this.root.querySelectorAll<HTMLButtonElement>('[data-nudge]').forEach((b) =>
      b.addEventListener('click', (e) => this.nudge(Math.sign(Number(b.dataset.nudge)) * (e.shiftKey ? 1 : 5)))
    );
    window.addEventListener('keydown', this.onKey);

    await audio.unlock();
    await audio.loadSfx();
    audio.stopPreview();
    this.restart();
  }

  private startLoop(leadInMs: number): void {
    audio.setSong(null);
    audio.play(-leadInMs);
    this.scheduledBeats = 0;
    cancelAnimationFrame(this.raf);
    const tick = () => {
      if (!this.visible) return;
      audio.sync();
      const now = performance.now();
      const stepMs = this.phase === 'verify' ? VERIFY_BEAT_MS : BEAT_MS;
      // Keep ~1.2 s of claps scheduled ahead on the audio clock (ahead of output latency)
      const horizon = audio.scheduledSongTimeMs() + 1200;
      while (this.scheduledBeats * stepMs < horizon) {
        audio.scheduleAt('assist-clap', this.scheduledBeats * stepMs, 1);
        this.scheduledBeats++;
      }
      if (this.phase === 'verify') this.drawVerify(now);
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  private restart(): void {
    this.phase = 'tap';
    this.deviations = [];
    this.testTaps = [];
    this.result = null;
    this.candidate = this.current;
    this.root.querySelectorAll('.calib-tap').forEach((t) => t.remove());
    this.syncPhaseView();
    this.updateReadout();
    this.startLoop(1200);
  }

  /** Switch to the single-lane visual sync check on a calm 1.2 s clap cadence */
  private enterVerify(offset: number, chime: boolean): void {
    this.phase = 'verify';
    this.candidate = offset;
    this.testTaps = [];
    this.syncPhaseView();
    this.renderTestTap();
    this.updateReadout();
    this.startLoop(900);
    if (chime) audio.play1('ui-select');
  }

  /** Arrows `ms` sooner */
  private nudge(ms: number): void {
    const eyeMs = Math.max(-EYE_LIMIT_MS, Math.min(EYE_LIMIT_MS, this.arrows.eyeMs + ms));
    if (eyeMs === this.arrows.eyeMs) return;
    this.arrows.eyeMs = eyeMs;
    audio.play1('ui-change', { gain: 0.6 });
    this.updateReadout();
  }

  private recordTestTap(timestamp: number): void {
    const t = audio.songTimeAt(timestamp) - this.candidate;
    const beat = Math.round(t / VERIFY_BEAT_MS);
    if (beat < 0) return;
    const offset = t - beat * VERIFY_BEAT_MS;
    if (Math.abs(offset) > 300) return;
    const grade = gradeForOffset(offset);
    this.testTaps.push({ offset, grade, at: performance.now() });
    if (this.testTaps.length > MAX_TEST_TAPS) this.testTaps.shift();
    this.renderTestTap();
  }

  private renderTestTap(): void {
    const msEl = this.root.querySelector('.calib-tap-ms') as HTMLElement | null;
    const gradeEl = this.root.querySelector('.calib-tap-grade') as HTMLElement | null;
    const avgEl = this.root.querySelector('.calib-tap-avg') as HTMLElement | null;
    if (!msEl || !gradeEl || !avgEl) return;
    const last = this.testTaps[this.testTaps.length - 1];
    if (!last) {
      msEl.textContent = '—';
      msEl.style.color = '';
      gradeEl.innerHTML = 'Tap <kbd>Space</kbd> or any arrow';
      gradeEl.style.color = '';
      avgEl.textContent = '';
      return;
    }
    const rounded = Math.round(last.offset);
    msEl.textContent = fmt(rounded);
    msEl.style.color = THEME.judgment[last.grade];
    gradeEl.textContent = JUDGMENT_LABEL[last.grade];
    gradeEl.style.color = THEME.judgment[last.grade];
    if (this.testTaps.length >= 2) {
      const avg = Math.round(this.testTaps.reduce((a, x) => a + x.offset, 0) / this.testTaps.length);
      avgEl.textContent = `avg ${fmt(avg)} (${this.testTaps.length} taps)`;
    } else {
      avgEl.textContent = '';
    }
  }

  private apply(): void {
    if (this.phase === 'verify') this.close({ offsetMs: this.candidate, ...this.arrows });
    else if (this.result && this.deviations.length >= TARGET_TAPS / 2) this.close({ offsetMs: this.result.offset, ...this.arrows });
  }

  private syncPhaseView(): void {
    const verify = this.phase === 'verify';
    this.root.querySelector('.calib-scale')!.classList.toggle('hidden', verify);
    this.root.querySelector('.calib-progress')!.classList.toggle('hidden', verify);
    this.root.querySelector('.calib-verify')!.classList.toggle('hidden', !verify);
    this.root.querySelector('[data-act="verify"]')!.classList.toggle('hidden', verify);
    const lead = this.root.querySelector('.calib-lead') as HTMLElement;
    if (verify) {
      lead.innerHTML = 'Keep your eyes fixed on the receptor. The arrow and flash should hit right on each clap — tap along to test live hit ms.';
    } else {
      const keys = this.laneKeys.map((k) => `<kbd>${keyLabel(k)}</kbd>`).join('');
      lead.innerHTML = `Close your eyes. Tap any arrow key, ${keys} or <kbd>Space</kbd> exactly on each clap.`;
    }
  }

  private onKey = (e: KeyboardEvent) => {
    if (!this.visible) return;
    e.preventDefault();
    if (e.code === 'Escape') return !e.repeat && this.close(null);
    if (e.code === 'KeyR') return !e.repeat && this.restart();
    if (this.phase === 'verify') {
      if (e.code === 'BracketLeft') return this.nudge(e.shiftKey ? 1 : 5);
      if (e.code === 'BracketRight') return this.nudge(e.shiftKey ? -1 : -5);
      if (e.code === 'Enter' && !e.repeat) return this.apply();
      if (!e.repeat && (laneForKeyCode(e.code, this.laneKeys) !== undefined || e.code === 'Space')) this.recordTestTap(e.timeStamp);
      return;
    }
    if (e.repeat) return;
    if (e.code === 'Enter') return this.apply();
    if (e.code === 'KeyV') return this.enterVerify(this.result?.offset ?? this.current, false);
    if (laneForKeyCode(e.code, this.laneKeys) === undefined && e.code !== 'Space') return;
    if (this.deviations.length >= TARGET_TAPS) return;
    const t = audio.songTimeAt(e.timeStamp);
    const beat = Math.round(t / BEAT_MS);
    if (beat < WARMUP_BEATS) return;
    const dev = t - beat * BEAT_MS;
    if (Math.abs(dev) > MAX_DEVIATION_MS) return;
    this.deviations.push(dev);
    this.plotTap(dev);
    this.result = robustOffset(this.deviations.slice(-TARGET_TAPS));
    if (this.deviations.length >= TARGET_TAPS && this.result) this.enterVerify(this.result.offset, true);
    else this.updateReadout();
  };

  private plotTap(dev: number): void {
    const track = this.root.querySelector('.calib-track') as HTMLElement;
    const dot = document.createElement('i');
    dot.className = 'calib-tap';
    dot.style.left = `${50 + Math.max(-1, Math.min(1, (dev - this.current) / TRACK_RANGE_MS)) * 50}%`;
    track.appendChild(dot);
    dot.animate?.([{ transform: 'translate(-50%,-50%) scale(2.2)', opacity: 1 }, { transform: 'translate(-50%,-50%) scale(1)', opacity: 0.85 }], { duration: 300, fill: 'forwards' });
    const taps = track.querySelectorAll('.calib-tap');
    if (taps.length > TARGET_TAPS) taps[0]!.remove();
  }

  /** One arrow per clap on the gameplay clock, with a sharp flash right on the beat */
  private drawVerify(now: number): void {
    const canvas = this.root.querySelector('.calib-preview') as HTMLCanvasElement | null;
    if (!canvas) return;
    // As it will be when this frame is seen
    const songNow = audio.songTimeAt(now) - this.candidate + arrowLead(this.arrows);
    const curBeat = Math.floor(songNow / VERIFY_BEAT_MS);
    const arrows: number[] = [];
    for (let b = Math.max(0, Math.floor((songNow - LANE_PAST_MS) / VERIFY_BEAT_MS)); b * VERIFY_BEAT_MS <= songNow + LANE_AHEAD_MS; b++) {
      arrows.push(b * VERIFY_BEAT_MS - songNow);
    }
    const lastTap = this.testTaps[this.testTaps.length - 1];
    drawSyncLane(canvas, {
      arrows,
      pxPerSec: lanePxPerSec(this.cmod),
      // 32 ms decay so flash ↔ clap simultaneity is crisp
      flash: curBeat >= 0 ? Math.exp(-(songNow - curBeat * VERIFY_BEAT_MS) / 32) : 0,
      glow: null,
      // Where the press landed vs the receptor
      tap: lastTap && now - lastTap.at < 900 ? { offset: lastTap.offset, color: THEME.judgment[lastTap.grade], alpha: 1 - (now - lastTap.at) / 900 } : null,
    });
  }

  private updateReadout(): void {
    const n = Math.min(this.deviations.length, TARGET_TAPS);
    (this.root.querySelector('.calib-progress-fill') as HTMLElement).style.transform = `scaleX(${n / TARGET_TAPS})`;
    const readout = this.root.querySelector('.calib-readout') as HTMLElement;
    const apply = this.root.querySelector('[data-act="apply"]') as HTMLButtonElement;
    const dev = activeAudioOutputName();
    const devPrefix = dev ? `Output <b>${dev.replace(/[&<>]/g, '')}</b> · ` : '';
    if (this.phase === 'verify') {
      const { arrowsAhead, eyeMs } = this.arrows;
      (this.root.querySelector('.calib-nudge-val b') as HTMLElement).textContent = `${Math.round(arrowLead(this.arrows))} ms`;
      apply.disabled = false;
      const hands = this.result ? `${fmt(this.candidate)}</b>, spread ${this.result.spread.toFixed(0)} ms` : `${fmt(this.candidate)}</b>`;
      const screen = arrowsAhead ? `${Math.round(displayDelay.ms)} ms` : 'not counted';
      readout.innerHTML = `${devPrefix}Hands <b>${hands} · screen <b>${screen}</b> · eyes <b>${fmt(eyeMs)}</b> · <kbd>Enter</kbd> to apply, <kbd>${keyLabel('KeyR')}</kbd> to tap again`;
      return;
    }
    if (!this.result) {
      const middle = `the middle line is your current offset (${fmt(this.current)})`;
      readout.innerHTML = n === 0 ? `${devPrefix}Listening… the first 4 claps are a warm-up · ${middle}` : `${devPrefix}${n} taps · keep going · ${middle}`;
      apply.disabled = true;
      return;
    }
    const { offset, spread } = this.result;
    const quality = spread < 12 ? 'very consistent' : spread < 25 ? 'consistent' : 'noisy — try a few more';
    const vsCurrent = Math.abs(offset - this.current) <= 5 ? 'matches your current offset' : `current ${fmt(this.current)}`;
    readout.innerHTML = `${devPrefix}Measured offset <b>${fmt(offset)}</b> (${vsCurrent}) · spread ${spread.toFixed(0)} ms (${quality})`;
    apply.disabled = n < TARGET_TAPS / 2;
  }

  private close(result: Calibration | null): void {
    this.visible = false;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKey);
    audio.stopSong();
    this.root.classList.add('hidden');
    audio.play1(result === null ? 'ui-back' : 'ui-select');
    this.cb.onDone(result);
  }
}
