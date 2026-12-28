import { audio } from '../audio';
import { keyLabel } from '../arcade/keys';
import { THEME } from '../render/theme';
import { KEY_TO_DIRECTION } from '../types';
import { fitCanvas } from './dom';

// ============================================================================
// Offset calibration: two-step audio calibration and visual verification.
//
// Step 1 (tap): audio-only metronome scheduled on the audio clock, eyes closed.
// No visual beat cue is shown while tapping, so display latency never biases
// the measurement. Taps use event timestamps mapped through the same output
// clock as gameplay, with IQR outlier rejection.
//
// Step 2 (verify): once 24 taps are collected (or when checking the current
// offset directly), the claps keep playing while arrows scroll up into a
// receptor row using the exact gameplay clock (`songTimeAt(now) - offset`).
// Open your eyes to confirm arrows land on each clap, nudge with [ / ] if
// needed, then press Enter to apply.
// ============================================================================

const BPM = 100;
const BEAT_MS = 60000 / BPM;
const WARMUP_BEATS = 4;
const TARGET_TAPS = 24;
/** Taps further than this from a clap are ignored. Bluetooth output can be 100–200 ms off: half a beat (300 ms) is the hard limit */
const MAX_DEVIATION_MS = 250;
/** The track spans ±this around the current offset */
const TRACK_RANGE_MS = 160;
const OFFSET_LIMIT_MS = 300;
const LANE_ROT = [-Math.PI / 2, Math.PI, 0, Math.PI / 2];

/** Arrow silhouette pointing up, in a unit box (matches render/playfield.ts) */
const ARROW_POINTS: readonly [number, number][] = [
  [0, -0.5],
  [0.5, -0.02],
  [0.5, 0.16],
  [0.36, 0.16],
  [0.15, -0.05],
  [0.15, 0.5],
  [-0.15, 0.5],
  [-0.15, -0.05],
  [-0.36, 0.16],
  [-0.5, 0.16],
  [-0.5, -0.02],
];

export interface CalibrationCallbacks {
  onDone: (offsetMs: number | null) => void;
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
const clampOffset = (ms: number): number => Math.max(-OFFSET_LIMIT_MS, Math.min(OFFSET_LIMIT_MS, Math.round(ms)));

function drawArrowPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, rot: number): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rot);
  ctx.beginPath();
  ARROW_POINTS.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x * size, y * size) : ctx.lineTo(x * size, y * size)));
  ctx.closePath();
  ctx.restore();
}

export class CalibrationScreen {
  private readonly root: HTMLElement;
  private deviations: number[] = [];
  private raf = 0;
  private scheduledBeats = 0;
  private visible = false;
  private phase: 'tap' | 'verify' = 'tap';
  private result: { offset: number; spread: number } | null = null;
  /** Offset currently being previewed in verify mode */
  private candidate = 0;
  /** Offset in the settings when the screen opened: the track's middle line */
  private current = 0;
  /** Player scroll speed for the visual check preview */
  private cmod = 500;

  constructor(
    parent: HTMLElement,
    private readonly cb: CalibrationCallbacks
  ) {
    this.root = document.createElement('div');
    this.root.className = 'calib hidden';
    parent.appendChild(this.root);
  }

  async show(currentOffset: number, cmod = 500): Promise<void> {
    this.visible = true;
    this.current = currentOffset;
    this.candidate = currentOffset;
    this.cmod = cmod;
    this.phase = 'tap';
    this.deviations = [];
    this.result = null;
    this.scheduledBeats = 0;
    const keys = (['KeyS', 'KeyD', 'KeyK', 'KeyL'] as const).map((k) => `<kbd>${keyLabel(k)}</kbd>`).join('');
    this.root.innerHTML = `
      <div class="calib-card glass">
        <h2>Offset calibration</h2>
        <p class="calib-lead">Close your eyes. Tap any arrow key, ${keys} or <kbd>Space</kbd> exactly on each clap.</p>
        <div class="calib-scale"><span>EARLY</span><div class="calib-track"><i class="calib-zero"></i></div><span>LATE</span></div>
        <div class="calib-progress"><div class="calib-progress-fill"></div></div>
        <div class="calib-verify hidden">
          <canvas class="calib-preview" aria-label="Visual sync check"></canvas>
          <div class="calib-nudge">
            <button class="btn" data-nudge="-5" title="Arrows arrive earlier (Shift+[ for −1 ms)"><kbd>[</kbd> −5 ms</button>
            <div class="calib-nudge-val"><span>Offset</span><b>${fmt(currentOffset)}</b></div>
            <button class="btn" data-nudge="5" title="Arrows arrive later (Shift+] for +1 ms)">+5 ms <kbd>]</kbd></button>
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

  private restart(): void {
    this.phase = 'tap';
    this.deviations = [];
    this.result = null;
    this.candidate = this.current;
    this.root.querySelectorAll('.calib-tap').forEach((t) => t.remove());
    this.syncPhaseView();
    this.updateReadout();
    audio.setSong(null);
    audio.play(-1200);
    this.scheduledBeats = 0;
    cancelAnimationFrame(this.raf);
    const tick = () => {
      if (!this.visible) return;
      audio.sync();
      const now = performance.now();
      // Keep ~1 s of claps scheduled ahead on the audio clock (ahead of output latency)
      const horizon = audio.scheduledSongTimeMs() + 1000;
      while (this.scheduledBeats * BEAT_MS < horizon) {
        audio.scheduleAt('assist-clap', this.scheduledBeats * BEAT_MS, 1);
        this.scheduledBeats++;
      }
      if (this.phase === 'verify') this.drawVerify(now);
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  /** Switch to the visual check with the claps still running */
  private enterVerify(offset: number, chime: boolean): void {
    this.phase = 'verify';
    this.candidate = clampOffset(offset);
    if (chime) audio.play1('ui-select');
    this.syncPhaseView();
    this.updateReadout();
  }

  private nudge(delta: number): void {
    const next = clampOffset(this.candidate + delta);
    if (next === this.candidate) return;
    this.candidate = next;
    audio.play1('ui-change', { gain: 0.6 });
    this.updateReadout();
  }

  private apply(): void {
    if (this.phase === 'verify') this.close(this.candidate);
    else if (this.result && this.deviations.length >= TARGET_TAPS / 2) this.close(this.result.offset);
  }

  private syncPhaseView(): void {
    const verify = this.phase === 'verify';
    this.root.querySelector('.calib-scale')!.classList.toggle('hidden', verify);
    this.root.querySelector('.calib-progress')!.classList.toggle('hidden', verify);
    this.root.querySelector('.calib-verify')!.classList.toggle('hidden', !verify);
    this.root.querySelector('[data-act="verify"]')!.classList.toggle('hidden', verify);
    const lead = this.root.querySelector('.calib-lead') as HTMLElement;
    if (verify) {
      lead.innerHTML = 'Open your eyes. Each arrow should hit the receptor right on the clap — the exact timing used in gameplay.';
    } else {
      const keys = (['KeyS', 'KeyD', 'KeyK', 'KeyL'] as const).map((k) => `<kbd>${keyLabel(k)}</kbd>`).join('');
      lead.innerHTML = `Close your eyes. Tap any arrow key, ${keys} or <kbd>Space</kbd> exactly on each clap.`;
    }
  }

  private onKey = (e: KeyboardEvent) => {
    if (!this.visible) return;
    e.preventDefault();
    if (e.code === 'Escape') return !e.repeat && this.close(null);
    if (e.code === 'KeyR') return !e.repeat && this.restart();
    if (this.phase === 'verify') {
      if (e.code === 'BracketLeft') return this.nudge(e.shiftKey ? -1 : -5);
      if (e.code === 'BracketRight') return this.nudge(e.shiftKey ? 1 : 5);
      if (e.code === 'Enter' && !e.repeat) return this.apply();
      return;
    }
    if (e.repeat) return;
    if (e.code === 'Enter') return this.apply();
    if (e.code === 'KeyV') return this.enterVerify(this.result?.offset ?? this.current, false);
    if (!KEY_TO_DIRECTION[e.code] && e.code !== 'Space') return;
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

  /** Draw approaching arrows against the receptor line using the exact gameplay offset formula */
  private drawVerify(now: number): void {
    const canvas = this.root.querySelector('.calib-preview') as HTMLCanvasElement | null;
    if (!canvas) return;
    const { ctx, w, h } = fitCanvas(canvas);
    const songNow = audio.songTimeAt(now) - this.candidate;
    const receptorY = Math.round(h * 0.24);
    const arrowSize = Math.min(40, Math.max(28, h * 0.19));
    const spacing = arrowSize * 1.32;
    const cx = w / 2;
    const laneX = (l: number) => cx + (l - 1.5) * spacing;
    const pxPerSec = Math.max(220, Math.min(460, this.cmod * 0.45));

    // Subtle lane backdrop
    const panelW = spacing * 4 + 22;
    ctx.fillStyle = 'rgba(8, 6, 26, 0.72)';
    ctx.fillRect(cx - panelW / 2, 0, panelW, h);
    ctx.strokeStyle = 'rgba(160, 140, 255, 0.28)';
    ctx.lineWidth = 1;
    ctx.strokeRect(cx - panelW / 2 + 0.5, 0.5, panelW - 1, h - 1);

    // Receptor centerline
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.beginPath();
    ctx.moveTo(cx - panelW / 2, receptorY);
    ctx.lineTo(cx + panelW / 2, receptorY);
    ctx.stroke();

    // Receptors (pulse on their beat)
    const curBeat = Math.floor(songNow / BEAT_MS);
    const activeLane = ((curBeat % 4) + 4) % 4;
    const sinceBeat = songNow - curBeat * BEAT_MS;
    const flash = curBeat >= 0 && sinceBeat >= 0 ? Math.exp(-sinceBeat / 90) : 0;
    for (let l = 0; l < 4; l++) {
      const f = l === activeLane ? flash : 0;
      const x = laneX(l);
      if (f > 0.05) {
        ctx.save();
        ctx.globalAlpha = f * 0.45;
        ctx.fillStyle = THEME.lane[l]!;
        ctx.beginPath();
        ctx.arc(x, receptorY, arrowSize * (0.55 + (1 - f) * 0.35), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      drawArrowPath(ctx, x, receptorY, arrowSize * (1 - 0.06 * f), LANE_ROT[l]!);
      ctx.fillStyle = `rgba(255, 255, 255, ${0.04 + f * 0.22})`;
      ctx.fill();
      ctx.strokeStyle = f > 0.2 ? '#ffffff' : THEME.lane[l]!;
      ctx.lineWidth = 2 + f * 1.5;
      ctx.stroke();
    }

    // Approaching arrows (one per beat, cycling ← ↓ ↑ →)
    const firstBeat = Math.max(0, Math.floor((songNow - 220) / BEAT_MS));
    const lastBeat = Math.ceil((songNow + ((h - receptorY + arrowSize) / pxPerSec) * 1000) / BEAT_MS);
    for (let b = firstBeat; b <= lastBeat; b++) {
      const dtMs = b * BEAT_MS - songNow;
      const y = receptorY + (dtMs / 1000) * pxPerSec;
      if (y > h + arrowSize || y < -arrowSize) continue;
      const lane = ((b % 4) + 4) % 4;
      const alpha = dtMs < 0 ? Math.max(0, 1 + dtMs / 150) : 1;
      if (alpha <= 0.02) continue;
      ctx.save();
      ctx.globalAlpha = alpha;
      drawArrowPath(ctx, laneX(lane), y, arrowSize * 0.94, LANE_ROT[lane]!);
      ctx.fillStyle = THEME.quant[4]!;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }
  }

  private updateReadout(): void {
    const n = Math.min(this.deviations.length, TARGET_TAPS);
    (this.root.querySelector('.calib-progress-fill') as HTMLElement).style.transform = `scaleX(${n / TARGET_TAPS})`;
    const readout = this.root.querySelector('.calib-readout') as HTMLElement;
    const apply = this.root.querySelector('[data-act="apply"]') as HTMLButtonElement;
    if (this.phase === 'verify') {
      (this.root.querySelector('.calib-nudge-val b') as HTMLElement).textContent = fmt(this.candidate);
      apply.disabled = false;
      if (this.result) {
        const { offset, spread } = this.result;
        const quality = spread < 12 ? 'very consistent' : spread < 25 ? 'consistent' : 'noisy';
        const nudged = this.candidate !== offset ? ` · measured ${fmt(offset)}` : '';
        readout.innerHTML = `Sync check at <b>${fmt(this.candidate)}</b>${nudged} · spread ${spread.toFixed(0)} ms (${quality}) · <kbd>Enter</kbd> to apply, <kbd>${keyLabel('KeyR')}</kbd> to re-tap`;
      } else {
        const vsCurrent = this.candidate === this.current ? 'your current offset' : `was ${fmt(this.current)}`;
        readout.innerHTML = `Sync check at <b>${fmt(this.candidate)}</b> (${vsCurrent}) · <kbd>Enter</kbd> to apply, <kbd>${keyLabel('KeyR')}</kbd> to tap test`;
      }
      return;
    }
    if (!this.result) {
      const middle = `the middle line is your current offset (${fmt(this.current)})`;
      readout.innerHTML = n === 0 ? `Listening… the first 4 claps are a warm-up · ${middle}` : `${n} taps · keep going · ${middle}`;
      apply.disabled = true;
      return;
    }
    const { offset, spread } = this.result;
    const quality = spread < 12 ? 'very consistent' : spread < 25 ? 'consistent' : 'noisy — try a few more';
    const vsCurrent = Math.abs(offset - this.current) <= 5 ? 'matches your current offset' : `current ${fmt(this.current)}`;
    readout.innerHTML = `Measured offset <b>${fmt(offset)}</b> (${vsCurrent}) · spread ${spread.toFixed(0)} ms (${quality})`;
    apply.disabled = n < TARGET_TAPS / 2;
  }

  private close(offset: number | null): void {
    this.visible = false;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKey);
    audio.stopSong();
    this.root.classList.add('hidden');
    audio.play1(offset === null ? 'ui-back' : 'ui-select');
    this.cb.onDone(offset);
  }
}
