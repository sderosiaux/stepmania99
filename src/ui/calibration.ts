import { audio } from '../audio';
import { keyLabel } from '../arcade/keys';
import { gradeForOffset } from '../core/judge';
import { JUDGMENT_LABEL, THEME } from '../render/theme';
import { KEY_TO_DIRECTION, TIMING_WINDOWS, type JudgmentGrade } from '../types';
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
// offset directly via V), a single centered arrow approaches one fixed receptor
// every 1.2 s with a sharp flash right on each clap, driven by the exact
// gameplay clock (`songTimeAt(now) - offset`). Open your eyes to confirm sync,
// optionally tap along to see live hit ms, nudge with [ / ], then press Enter.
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
const OFFSET_LIMIT_MS = 300;
const MAX_TEST_TAPS = 8;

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

function drawUpArrow(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number): void {
  ctx.save();
  ctx.translate(cx, cy);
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
  /** Live test taps made during visual verification (recent errors in ms) */
  private testTaps: { offset: number; grade: JudgmentGrade; at: number }[] = [];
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
    this.testTaps = [];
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
    this.candidate = clampOffset(offset);
    this.testTaps = [];
    this.syncPhaseView();
    this.renderTestTap();
    this.updateReadout();
    this.startLoop(900);
    if (chime) audio.play1('ui-select');
  }

  private nudge(delta: number): void {
    const next = clampOffset(this.candidate + delta);
    if (next === this.candidate) return;
    this.candidate = next;
    this.testTaps = [];
    audio.play1('ui-change', { gain: 0.6 });
    this.renderTestTap();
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
      lead.innerHTML = 'Keep your eyes fixed on the receptor. The arrow and flash should hit right on each clap — tap along to test live hit ms.';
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
      if (!e.repeat && (KEY_TO_DIRECTION[e.code] || e.code === 'Space')) this.recordTestTap(e.timeStamp);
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

  /** Draw a single fixed receptor, ±22.5 ms Marvelous band, sharp on-beat flash, and one approaching arrow */
  private drawVerify(now: number): void {
    const canvas = this.root.querySelector('.calib-preview') as HTMLCanvasElement | null;
    if (!canvas) return;
    const { ctx, w, h } = fitCanvas(canvas);
    const songNow = audio.songTimeAt(now) - this.candidate;
    const receptorY = Math.round(h * 0.28);
    const arrowSize = Math.min(48, Math.max(34, h * 0.2));
    const cx = Math.round(w / 2);
    const laneW = Math.min(w - 12, arrowSize * 3.1);
    // Crisp speed (~340–440 px/s) so 22.5 ms is ~8–10 px and easy to read on a single fixed lane
    const pxPerSec = Math.max(280, Math.min(440, this.cmod * 0.5));
    const marvHalfPx = (TIMING_WINDOWS.marvelous / 1000) * pxPerSec;

    // Single-lane backdrop
    const left = cx - laneW / 2;
    ctx.fillStyle = 'rgba(8, 6, 26, 0.78)';
    ctx.fillRect(left, 0, laneW, h);
    ctx.strokeStyle = 'rgba(160, 140, 255, 0.3)';
    ctx.lineWidth = 1;
    ctx.strokeRect(left + 0.5, 0.5, laneW - 1, h - 1);

    // ±22.5 ms Marvelous zone around the receptor line
    ctx.fillStyle = 'rgba(34, 231, 255, 0.1)';
    ctx.fillRect(left + 1, receptorY - marvHalfPx, laneW - 2, marvHalfPx * 2);
    ctx.font = '600 10px "Chakra Petch", system-ui, sans-serif';
    ctx.fillStyle = 'rgba(159, 245, 255, 0.55)';
    ctx.textAlign = 'right';
    ctx.fillText('±22.5 ms', left + laneW - 6, receptorY - marvHalfPx - 4);

    // Sharp on-beat flash (32 ms decay so flash ↔ clap simultaneity is crisp)
    const curBeat = Math.floor(songNow / VERIFY_BEAT_MS);
    const sinceBeat = songNow - curBeat * VERIFY_BEAT_MS;
    const flash = curBeat >= 0 && sinceBeat >= 0 ? Math.exp(-sinceBeat / 32) : 0;

    if (flash > 0.04) {
      ctx.save();
      ctx.fillStyle = `rgba(220, 252, 255, ${flash * 0.32})`;
      ctx.fillRect(left + 1, receptorY - marvHalfPx, laneW - 2, marvHalfPx * 2);
      ctx.fillStyle = `rgba(255, 255, 255, ${flash * 0.85})`;
      ctx.fillRect(left + 1, receptorY - 1.5, laneW - 2, 3);
      ctx.restore();
    }

    // Center target hairline
    ctx.strokeStyle = flash > 0.15 ? '#ffffff' : 'rgba(255, 255, 255, 0.38)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(left, receptorY);
    ctx.lineTo(left + laneW, receptorY);
    ctx.stroke();

    // Fixed center UP receptor
    if (flash > 0.05) {
      ctx.save();
      ctx.globalAlpha = flash * 0.55;
      ctx.fillStyle = THEME.accent.cyan;
      ctx.beginPath();
      ctx.arc(cx, receptorY, arrowSize * (0.52 + (1 - flash) * 0.4), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    drawUpArrow(ctx, cx, receptorY, arrowSize * (1 - 0.05 * flash));
    ctx.fillStyle = `rgba(255, 255, 255, ${0.05 + flash * 0.35})`;
    ctx.fill();
    ctx.strokeStyle = flash > 0.25 ? '#ffffff' : THEME.accent.cyan;
    ctx.lineWidth = 2 + flash * 2;
    ctx.stroke();

    // Approaching single arrow + sharp horizontal center tick
    const firstBeat = Math.max(0, Math.floor((songNow - 220) / VERIFY_BEAT_MS));
    const lastBeat = Math.ceil((songNow + ((h - receptorY + arrowSize) / pxPerSec) * 1000) / VERIFY_BEAT_MS);
    for (let b = firstBeat; b <= lastBeat; b++) {
      const dtMs = b * VERIFY_BEAT_MS - songNow;
      const y = receptorY + (dtMs / 1000) * pxPerSec;
      if (y > h + arrowSize || y < -arrowSize) continue;
      const alpha = dtMs < 0 ? Math.max(0, 1 + dtMs / 160) : 1;
      if (alpha <= 0.02) continue;
      ctx.save();
      ctx.globalAlpha = alpha;
      // Fine alignment tick extending slightly past the arrow so center-vs-line error is obvious
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx - arrowSize * 0.82, y);
      ctx.lineTo(cx + arrowSize * 0.82, y);
      ctx.stroke();
      drawUpArrow(ctx, cx, y, arrowSize * 0.94);
      ctx.fillStyle = THEME.quant[4]!;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }

    // Recent test-tap marker on the lane so the player sees where their press landed vs the receptor
    const lastTap = this.testTaps[this.testTaps.length - 1];
    if (lastTap && now - lastTap.at < 900) {
      const fade = 1 - (now - lastTap.at) / 900;
      const tapY = receptorY - (lastTap.offset / 1000) * pxPerSec;
      if (tapY >= 4 && tapY <= h - 4) {
        ctx.save();
        ctx.globalAlpha = fade;
        ctx.strokeStyle = THEME.judgment[lastTap.grade];
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(left + 6, tapY);
        ctx.lineTo(left + laneW - 6, tapY);
        ctx.stroke();
        ctx.restore();
      }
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
