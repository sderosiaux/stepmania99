import { TIMING_WINDOWS, type Difficulty, type JudgmentGrade, type Settings } from '../types';
import type { SongEntry } from '../core/manifest';
import { assetUrl, loadSong, songDir } from '../core/loader';
import { gradeForOffset } from '../core/judge';
import { buildTimingData } from '../core/timing-data';
import { audio } from '../audio';
import { input } from '../input';
import { activeKeyMapping, DEFAULT_KEY_MAPPING, type KeyMapping } from '../input/key-mapping';
import { keyLabel } from '../arcade/keys';
import { arrowLead, waiting } from '../render/display-delay';
import { JUDGMENT_LABEL, THEME } from '../render/theme';
import { robustOffset } from './calibration';
import { escapeHtml, fitCanvas } from './dom';
import { clampSongOffset, getHand, getSongOffset, getSongSync, learnHand } from './storage';
import { syncedSongs } from './synced-songs';
import { LANE_AHEAD_MS, LANE_PAST_MS, drawSyncLane, lanePxPerSec } from './sync-lane';

// ============================================================================
// Per-song sync, in three steps over one looping section of the song.
//
// 1 Listen: quarter-note claps on the chart's beat grid, over the music. Both
//   leave through the same AudioContext, so output latency and display lag
//   cancel out. Good to 20-30 ms: closer than that, two attacks fuse and the
//   ear no longer tells which one leads. That is the width of the Marvelous
//   window, so the ear cannot finish the job.
//
// 2 Tap: the player taps the beat they hear, 24 times. One tap is noisy, the
//   median of 24 is good to a few ms. Nothing on screen follows the grid while
//   they tap, not even where each tap landed. A player who sees the grid taps
//   partly to it: the gap reads as a fraction of the real one, and a constant
//   personal bias is added again on every pass. That is how the live Auto-sync
//   ran away. The correction is proposed, never applied on its own.
//   The hand has a lag of its own on music, which the claps of the calibration
//   do not show: 18 ms for the player it was measured on, the same on six songs.
//   A song known to be in sync gives it away, and it comes off the other ones.
//
// 3 Check: red quarter notes scroll on the gameplay clock at the new offset
//   and are judged like in a song. This step confirms, it does not measure:
//   its figure reads low, for the reason above.
//
// Steps 2 and 3 read taps from the gameplay input queue: same keys, same pad,
// same timestamps as a song. The loop spans whole measures and restarts on
// the scheduling clock, so the pulse carries across the seam and the tapping
// hand is not thrown on every lap.
// ============================================================================

const LOOP_MS = 8000;
const CLAP_LOOKAHEAD_MS = 350;
const WAVE_BINS = 220;
/** Taps in a pass. The median of 24 taps spread 15 ms apart is good to about ±4 ms */
export const PASS_TAPS = 24;
/** A pass this close to the grid is in sync: the median itself is no finer */
const CENTERED_MS = 5;
/** Same band as calibration: past this spread the median is not worth applying */
const NOISY_MS = 25;
/** Taps this soon into a lap stay out of the pass: the restart can be a frame late and fades in */
const SEAM_GUARD_MS = 600;
/** Further than this from every beat, a press is not an attempt at one */
const MAX_TAP_DEV_MS = 250;
/** The tap scale spans ±this */
const TRACK_RANGE_MS = 120;
const MAX_PASSES = 5;
const HIT_FLASH_MS = 160;

export interface SongSyncCallbacks {
  onDone: (offsetMs: number | null) => void;
}

export type SyncMode = 'listen' | 'tap' | 'check';

export interface SyncPass {
  mode: 'tap' | 'check';
  /** Song offset the taps were measured against */
  at: number;
  /** Median tap, ms off the grid (late > 0) */
  median: number;
  spread: number;
  taps: readonly number[];
}

export type PassVerdict = 'centered' | 'off' | 'noisy';

interface BeatMark {
  time: number;
  downbeat: boolean;
}

const MODES: readonly SyncMode[] = ['listen', 'tap', 'check'];
const STEPS: Record<SyncMode, { label: string; sub: string }> = {
  listen: { label: 'Listen', sub: 'claps on the drums' },
  tap: { label: 'Tap', sub: 'measure, eyes off' },
  check: { label: 'Check', sub: 'play the reds' },
};

const fmt = (ms: number): string => `${ms > 0 ? '+' : ''}${ms} ms`;
const fmtTime = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const side = (ms: number): string => `${Math.abs(ms)} ms ${ms < 0 ? 'early' : 'late'}`;

/** Peak-normalized RMS bins across the song so loud drum sections stand out at a glance */
export function waveformEnvelope(buffer: AudioBuffer, bins = WAVE_BINS): number[] {
  const len = buffer.length;
  if (len === 0 || bins <= 0) return [];
  const data = buffer.getChannelData(0);
  const step = Math.max(1, Math.floor(len / bins));
  // Subsample stride inside each bin so a 4-minute track builds in ~1 ms
  const stride = Math.max(1, Math.floor(step / 256));
  const out = new Array<number>(bins).fill(0);
  let max = 0;
  for (let b = 0; b < bins; b++) {
    const start = b * step;
    const end = Math.min(len, start + step);
    let sum = 0;
    let count = 0;
    for (let i = start; i < end; i += stride) {
      const v = data[i]!;
      sum += v * v;
      count++;
    }
    const rms = count ? Math.sqrt(sum / count) : 0;
    out[b] = rms;
    if (rms > max) max = rms;
  }
  return max > 0 ? out.map((v) => v / max) : out;
}

/** Index of the first beat at or after `t`, `beats.length` when there is none. `beats` is sorted by time */
function firstBeatFrom(beats: readonly { time: number }[], t: number): number {
  let lo = 0;
  let hi = beats.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (beats[mid]!.time < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The beat closest to `t`, and how far `t` is from it (ms, late > 0) */
export function nearestBeat(beats: readonly { time: number }[], t: number): { index: number; dev: number } | null {
  if (beats.length === 0) return null;
  const next = Math.min(firstBeatFrom(beats, t), beats.length - 1);
  const index = next > 0 && t - beats[next - 1]!.time <= beats[next]!.time - t ? next - 1 : next;
  return { index, dev: t - beats[index]!.time };
}

/**
 * Loop length closest to `targetMs` that spans whole measures, counted from the first beat at or after
 * `fromMs`. The loop may start anywhere: a length in whole measures is what keeps the pulse and the
 * downbeat in place across the seam. `targetMs` when the grid runs out.
 */
export function measureLoopMs(beats: readonly { time: number }[], fromMs: number, targetMs: number): number {
  const first = firstBeatFrom(beats, fromMs);
  let best = targetMs;
  let bestGap = Infinity;
  for (let i = first + 4; i < beats.length; i += 4) {
    const len = beats[i]!.time - beats[first]!.time;
    const gap = Math.abs(len - targetMs);
    if (gap >= bestGap) break;
    best = len;
    bestGap = gap;
  }
  return best;
}

export function passVerdict(pass: Pick<SyncPass, 'median' | 'spread'>): PassVerdict {
  if (pass.spread >= NOISY_MS) return 'noisy';
  return Math.abs(pass.median) <= CENTERED_MS ? 'centered' : 'off';
}

export class SongSyncScreen {
  private readonly root: HTMLElement;
  private visible = false;
  private token = 0;
  private raf = 0;
  private mode: SyncMode = 'listen';
  private offset = 0;
  private initial = 0;
  /** What the song's own audio calls for (ui/synced-songs.ts), and whether it was measured */
  private heard = { ms: 0, sure: false };
  /** Global hardware offset (real ms): taps and arrows are read through it, as in a song */
  private globalOffset = 0;
  /** Where the judge is centered (Settings.judgeMs): the Check step judges like a song */
  private judgeMs = 0;
  /** How late this hand taps music (ui/storage.ts). Null until a pass on a song in sync has told */
  private hand: number | null = null;
  private cmod = 500;
  private arrows: Pick<Settings, 'arrowsAhead' | 'eyeMs'> = { arrowsAhead: false, eyeMs: 0 };
  private laneKeys: KeyMapping = DEFAULT_KEY_MAPPING;
  private muted = false;
  private durationMs = 0;
  private loopStartMs = 0;
  private loopEndMs = LOOP_MS;
  private beats: BeatMark[] = [];
  private nextBeat = 0;
  private wave: number[] = [];
  /** Taps of the pass being made, ms off their beat */
  private devs: number[] = [];
  private passes: SyncPass[] = [];
  /** Check step: the last press, and the beats already hit this lap (their arrows are gone) */
  private lastHit: { offset: number; grade: JudgmentGrade; at: number } | null = null;
  private hitBeats = new Set<number>();

  constructor(
    parent: HTMLElement,
    private readonly cb: SongSyncCallbacks
  ) {
    this.root = document.createElement('div');
    this.root.className = 'calib hidden';
    parent.appendChild(this.root);
    this.root.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button');
      if (!btn) return;
      // Every key here is a hotkey: a button left focused would fire again on Space or Enter
      btn.blur();
      if (btn.dataset.act === 'propose') this.applyProposal();
    });
  }

  async show(
    entry: SongEntry,
    difficulty: Difficulty,
    { offsetMs, judgeMs, cmod, keyMapping, arrowsAhead, eyeMs }: Settings
  ): Promise<void> {
    const tok = ++this.token;
    this.visible = true;
    this.mode = 'listen';
    this.offset = this.initial = getSongOffset(entry.id);
    this.heard = getSongSync(entry.id) ?? { ms: 0, sure: false };
    this.globalOffset = offsetMs;
    this.judgeMs = judgeMs;
    this.hand = getHand(offsetMs);
    this.cmod = cmod;
    this.arrows = { arrowsAhead, eyeMs };
    this.laneKeys = activeKeyMapping(keyMapping);
    this.muted = false;
    this.beats = [];
    this.wave = [];
    this.durationMs = 0;
    this.passes = [];
    this.resetPass();

    const marv = (TIMING_WINDOWS.marvelous / TRACK_RANGE_MS) * 50;
    this.root.innerHTML = `
      <div class="calib-card sync-card glass">
        <div class="sync-head">
          <h2>Sync song</h2>
          <div class="sync-song"><b>${escapeHtml(entry.title)}</b><span>${escapeHtml(entry.artist)} · ${Math.round(entry.bpmMin)} BPM</span></div>
        </div>
        <div class="sync-steps" role="tablist" aria-label="Sync steps">
          ${MODES.map((m, i) => `<button class="sync-step" role="tab" data-mode="${m}"><kbd>${i + 1}</kbd><span><b>${STEPS[m].label}</b><em>${STEPS[m].sub}</em></span></button>`).join('')}
        </div>
        <p class="calib-lead"></p>
        <div class="sync-wave-wrap" title="Click anywhere to move the loop">
          <canvas class="sync-wave" aria-label="Song waveform and loop region"></canvas>
          <div class="sync-wave-meta"><span class="sync-range">Loading audio…</span><span class="sync-clap-state"></span></div>
        </div>
        <div class="sync-work">
          <div class="sync-tap">
            <div class="calib-scale">
              <span>EARLY</span>
              <div class="calib-track sync-track">
                <i class="sync-marv" style="left:${50 - marv}%;width:${marv * 2}%" title="Marvelous, ±${TIMING_WINDOWS.marvelous} ms"></i>
                <i class="calib-zero"></i>
                <span class="sync-track-note"></span>
              </div>
              <span>LATE</span>
            </div>
            <div class="calib-progress"><div class="calib-progress-fill"></div></div>
          </div>
          <canvas class="calib-preview" aria-label="Red quarter notes on this song’s beat grid"></canvas>
          <div class="sync-side">
            <div class="calib-test-tap">
              <span class="calib-tap-label">Check pass</span>
              <b class="calib-tap-ms">—</b>
              <span class="calib-tap-grade"></span>
              <span class="calib-tap-avg"></span>
            </div>
            <div class="calib-nudge">
              <button class="btn" data-nudge="-5" title="Grid earlier: claps and arrows come sooner (Shift+[ for −1 ms)"><kbd>[</kbd> −5 ms</button>
              <div class="calib-nudge-val"><span>Song offset</span><b>${fmt(this.offset)}</b><small class="sync-was"></small></div>
              <button class="btn" data-nudge="5" title="Grid later: claps and arrows come later (Shift+] for +1 ms)">+5 ms <kbd>]</kbd></button>
            </div>
          </div>
        </div>
        <p class="calib-verify-hint">Clap sounds <b>late</b> (after the beat) → <kbd>[</kbd> · <b>early</b> (before the beat) → <kbd>]</kbd></p>
        <div class="sync-passes" aria-live="polite"></div>
        <div class="calib-readout"></div>
        <div class="calib-actions">
          <button class="btn" data-act="cancel"><kbd>Esc</kbd> Cancel</button>
          <button class="btn" data-act="mute"><kbd>Space</kbd> Mute claps</button>
          <button class="btn" data-act="reset"><kbd>0</kbd> Reset ${fmt(this.heard.ms)}</button>
          <button class="btn btn-primary" data-act="apply"><kbd>Enter</kbd> Save</button>
        </div>
      </div>`;
    this.root.classList.remove('hidden');
    this.root.querySelector('[data-act="cancel"]')!.addEventListener('click', () => this.close(null));
    this.root.querySelector('[data-act="apply"]')!.addEventListener('click', () => this.close(this.offset));
    this.root.querySelector('[data-act="mute"]')!.addEventListener('click', () => this.toggleMute());
    this.root.querySelector('[data-act="reset"]')!.addEventListener('click', () => this.setOffset(this.heard.ms));
    this.root.querySelectorAll<HTMLButtonElement>('[data-nudge]').forEach((b) =>
      b.addEventListener('click', (e) => this.nudge(Math.sign(Number(b.dataset.nudge)) * (e.shiftKey ? 1 : 5)))
    );
    this.root.querySelectorAll<HTMLButtonElement>('.sync-step').forEach((b) => b.addEventListener('click', () => this.setMode(b.dataset.mode as SyncMode)));
    const waveWrap = this.root.querySelector('.sync-wave-wrap') as HTMLElement;
    waveWrap.addEventListener('pointerdown', (e) => {
      if (this.durationMs <= 0) return;
      const r = waveWrap.getBoundingClientRect();
      const k = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      this.jumpTo(k * this.durationMs - LOOP_MS * 0.25);
    });
    window.addEventListener('keydown', this.onKey);
    this.updateUi();

    try {
      await audio.unlock();
      await audio.loadSfx();
      const url = assetUrl(songDir(entry), entry.musicFile);
      if (!url) throw new Error('No audio file for this song');
      const [buffer, song] = await Promise.all([audio.loadMusic(url), loadSong(entry).catch(() => null)]);
      // What its audio calls for comes first: taps would be read as an error of the song when they are the hand
      if (song) await syncedSongs.read(song);
      if (!this.visible || tok !== this.token) return;
      this.heard = getSongSync(entry.id) ?? this.heard;
      if (this.offset === this.initial) this.offset = this.initial = getSongOffset(entry.id);
      (this.root.querySelector('[data-act="reset"]') as HTMLElement).innerHTML = `<kbd>0</kbd> Reset ${fmt(this.heard.ms)}`;

      const chart = song?.charts.find((c) => c.difficulty === difficulty) ?? song?.charts[0];
      const timing = buildTimingData(chart?.timing ?? entry.timing);
      this.durationMs = buffer.duration * 1000;
      this.wave = waveformEnvelope(buffer, WAVE_BINS);

      const beats: BeatMark[] = [];
      for (let b = 0; ; b++) {
        const time = timing.beatToTime(b);
        if (time > this.durationMs + 500) break;
        beats.push({ time, downbeat: b % 4 === 0 });
      }
      this.beats = beats;

      audio.stopPreview(100);
      audio.stopMenuMusic(200);
      audio.setSong(buffer, 1);

      const defaultStart = entry.previewStart > 0 ? entry.previewStart * 1000 : this.durationMs * 0.25;
      this.jumpTo(defaultStart);
    } catch (e) {
      if (!this.visible || tok !== this.token) return;
      console.warn('Song sync failed to load audio', e);
      (this.root.querySelector('.sync-range') as HTMLElement).textContent = 'Audio unavailable for this song.';
    }
  }

  private jumpTo(startMs: number): void {
    const start = Math.max(0, startMs);
    const len = measureLoopMs(this.beats, start - this.offset, LOOP_MS);
    this.loopStartMs = Math.max(0, Math.min(start, this.durationMs - len));
    this.loopEndMs = Math.min(this.durationMs, this.loopStartMs + len);
    this.resetPass();
    this.startLoop();
    this.updateUi();
  }

  private startLoop(): void {
    this.restartLap();
    cancelAnimationFrame(this.raf);
    const tick = () => {
      if (!this.visible) return;
      audio.sync();
      const now = performance.now();
      // Before the restart below: a press belongs to the lap it was made in
      if (this.mode !== 'listen') {
        input.pollGamepads();
        for (const ev of input.drain()) if (ev.pressed) this.onTap(ev.timestamp);
      }
      // On the scheduling clock and one play() lead early, so the next lap starts where this one ends
      if (audio.scheduledSongTimeMs() >= this.loopEndMs - audio.scheduleLeadMs) {
        this.restartLap();
      } else if (this.mode === 'listen' && !this.muted) {
        const horizon = Math.min(this.loopEndMs, audio.scheduledSongTimeMs() + CLAP_LOOKAHEAD_MS);
        while (this.nextBeat < this.beats.length) {
          const b = this.beats[this.nextBeat]!;
          const t = b.time + this.offset;
          if (t > horizon) break;
          if (t >= this.loopStartMs) audio.scheduleAt('assist-clap', t, b.downbeat ? 1 : 0.62);
          this.nextBeat++;
        }
      }
      this.drawWave(audio.songTimeAt(now));
      if (this.mode === 'check') this.drawLane(now);
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  private restartLap(): void {
    audio.play(this.loopStartMs, 40);
    this.resetClapCursor(this.loopStartMs);
    this.hitBeats.clear();
  }

  private resetClapCursor(fromMs: number): void {
    this.nextBeat = firstBeatFrom(this.beats, fromMs - this.offset);
  }

  /** Claps play in the Listen step only: anywhere else they would be one more grid to tap to */
  private resumeClaps(): void {
    audio.clearScheduled();
    this.resetClapCursor(Math.max(this.loopStartMs, audio.scheduledSongTimeMs() + 15));
  }

  private setMode(mode: SyncMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.resetPass();
    this.resumeClaps();
    if (mode === 'listen') input.stop();
    else input.start();
    audio.play1('ui-change', { gain: 0.6 });
    this.updateUi();
  }

  private resetPass(): void {
    this.devs = [];
    this.lastHit = null;
    this.hitBeats.clear();
  }

  /** A press from the gameplay input queue, at its own timestamp */
  private onTap(timestamp: number): void {
    const heard = audio.songTimeAt(timestamp);
    const hit = nearestBeat(this.beats, heard - this.globalOffset - this.offset - (this.mode === 'check' ? this.judgeMs : 0));
    if (!hit || Math.abs(hit.dev) > MAX_TAP_DEV_MS) return;
    if (this.mode === 'check') {
      const grade = gradeForOffset(hit.dev);
      this.lastHit = { offset: hit.dev, grade, at: performance.now() };
      if (grade !== 'miss') this.hitBeats.add(hit.index);
    } else if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      // The press was seen. Says nothing of where it landed
      const pulse = [{ boxShadow: 'inset 0 0 0 2px rgba(255, 255, 255, 0.7)' }, { boxShadow: 'inset 0 0 0 2px rgba(255, 255, 255, 0)' }];
      (this.root.querySelector('.sync-track') as HTMLElement).animate?.(pulse, { duration: 160 });
    }
    if (heard >= this.loopStartMs + SEAM_GUARD_MS) this.devs.push(hit.dev);
    if (this.devs.length >= PASS_TAPS) this.finishPass();
    else this.renderProgress();
  }

  private finishPass(): void {
    const stats = robustOffset(this.devs);
    let taps = this.devs;
    this.devs = [];
    if (!stats || this.mode === 'listen') return;
    let median = stats.offset;
    if (this.mode === 'tap') {
      // On a song in sync, counted from its beat: what is left is the hand. On another, the hand comes off
      const off = this.heard.sure ? this.heard.ms - this.offset : Math.round(this.hand ?? 0);
      median -= off;
      taps = taps.map((ms) => ms - off);
      if (this.heard.sure && stats.spread < NOISY_MS) this.hand = learnHand(this.globalOffset, median);
    }
    this.passes.push({ mode: this.mode, at: this.offset, median, spread: stats.spread, taps });
    if (this.passes.length > MAX_PASSES) this.passes.shift();
    // The player is looking away: the pass ends on a sound
    audio.play1('ui-select');
    this.updateUi();
  }

  /** The last pass of the step on screen, while the offset it was measured at still stands */
  private get freshPass(): SyncPass | null {
    const last = this.passes[this.passes.length - 1];
    return last && last.mode === this.mode && last.at === this.offset ? last : null;
  }

  /** The offset the last blind pass calls for. A pass with arrows never proposes one: it reads low. Nor does one on a song in sync: it reads the hand */
  private get proposal(): number | null {
    const pass = this.freshPass;
    if (!pass || pass.mode !== 'tap' || this.heard.sure || passVerdict(pass) !== 'off') return null;
    const target = clampSongOffset(this.offset + pass.median);
    return target === this.offset ? null : target;
  }

  private applyProposal(): void {
    const target = this.proposal;
    if (target === null) return;
    this.setOffset(target);
    this.setMode('check');
  }

  private nudge(delta: number): void {
    this.setOffset(this.offset + delta);
  }

  private setOffset(value: number): void {
    const next = clampSongOffset(value);
    if (next === this.offset) return;
    this.offset = next;
    // The grid moved: taps made against the old one cannot be mixed with the next ones
    this.resetPass();
    // Cancel pending future claps without interrupting the music, then reschedule from the audio clock
    this.resumeClaps();
    this.updateUi();
  }

  private toggleMute(): void {
    this.muted = !this.muted;
    this.resumeClaps();
    this.updateUi();
  }

  private onKey = (e: KeyboardEvent) => {
    if (!this.visible) return;
    e.preventDefault();
    if (e.code === 'Escape') return !e.repeat && this.close(null);
    if (e.code === 'Enter') return !e.repeat && this.close(this.offset);
    if (e.code === 'BracketLeft') return this.nudge(e.shiftKey ? -1 : -5);
    if (e.code === 'BracketRight') return this.nudge(e.shiftKey ? 1 : 5);
    if (e.repeat) return;
    if (e.code === 'Digit0' || e.code === 'Numpad0') return this.setOffset(this.heard.ms);
    if (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3') return this.setMode(MODES[Number(e.code.slice(5)) - 1]!);
    if (e.code === 'KeyO') return this.applyProposal();
    // Past the Listen step the arrows are taps, and they come through the input queue
    if (this.mode !== 'listen') return;
    if (e.code === 'Space') return this.toggleMute();
    const len = this.loopEndMs - this.loopStartMs;
    if (e.code === 'ArrowLeft' && this.durationMs > 0) return this.jumpTo(this.loopStartMs - len);
    if (e.code === 'ArrowRight' && this.durationMs > 0) return this.jumpTo(this.loopStartMs + len);
  };

  private drawWave(playheadMs: number): void {
    const canvas = this.root.querySelector('.sync-wave') as HTMLCanvasElement | null;
    if (!canvas || this.durationMs <= 0) return;
    const { ctx, w, h } = fitCanvas(canvas);
    const xOf = (ms: number) => Math.max(0, Math.min(w, (ms / this.durationMs) * w));

    // Loop highlight
    const lx0 = xOf(this.loopStartMs);
    const lx1 = xOf(this.loopEndMs);
    ctx.fillStyle = 'rgba(34, 231, 255, 0.14)';
    ctx.fillRect(lx0, 0, Math.max(2, lx1 - lx0), h);

    // Waveform bars
    const n = this.wave.length;
    const barW = w / Math.max(1, n);
    for (let i = 0; i < n; i++) {
      const x = i * barW;
      const inside = x + barW >= lx0 && x <= lx1;
      const bh = Math.max(2, this.wave[i]! * (h - 10));
      ctx.fillStyle = inside ? 'rgba(34, 231, 255, 0.85)' : 'rgba(170, 165, 220, 0.3)';
      ctx.fillRect(x, (h - bh) / 2, Math.max(1, barW - 1), bh);
    }

    // Loop boundary lines
    ctx.fillStyle = 'rgba(34, 231, 255, 0.85)';
    ctx.fillRect(lx0, 0, 1.5, h);
    ctx.fillRect(lx1 - 1.5, 0, 1.5, h);

    // Playhead
    const px = xOf(Math.max(this.loopStartMs, Math.min(this.loopEndMs, playheadMs)));
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(px - 1, 0, 2, h);
  }

  /** Check step: one red arrow per beat of the chart's grid, on the gameplay clock */
  private drawLane(now: number): void {
    const canvas = this.root.querySelector('.calib-preview') as HTMLCanvasElement | null;
    if (!canvas) return;
    const lead = arrowLead(this.arrows);
    const songNow = audio.songTimeAt(now) - this.globalOffset - this.offset + lead;
    const arrows: number[] = [];
    for (let i = firstBeatFrom(this.beats, songNow - LANE_PAST_MS); i < this.beats.length && this.beats[i]!.time <= songNow + LANE_AHEAD_MS; i++) {
      if (!this.hitBeats.has(i)) arrows.push(waiting(this.beats[i]!.time - songNow, lead));
    }
    const hit = this.lastHit;
    const age = hit ? now - hit.at : Infinity;
    drawSyncLane(canvas, {
      arrows,
      pxPerSec: lanePxPerSec(this.cmod),
      flash: age < HIT_FLASH_MS ? 1 - age / HIT_FLASH_MS : 0,
      glow: hit ? THEME.judgment[hit.grade] : null,
      tap: hit && age < 900 ? { offset: hit.offset, color: THEME.judgment[hit.grade], alpha: 1 - age / 900 } : null,
    });
  }

  private leadHtml(): string {
    if (this.mode === 'listen') return 'Listen to the quarter-note claps against the drums. Click the waveform or press <kbd>←</kbd><kbd>→</kbd> to pick a section with a clear beat.';
    const keys = this.laneKeys.map((k) => `<kbd>${keyLabel(k)}</kbd>`).join('');
    if (this.mode === 'tap') return `Look away and tap every beat you hear: any arrow key, ${keys} or your pad. Nothing here follows the beat, on purpose. A chime ends the pass after ${PASS_TAPS} taps.`;
    return `Play the red quarter notes by ear: any arrow key, ${keys} or your pad.`;
  }

  private readoutHtml(): string {
    if (this.mode === 'listen') {
      return this.heard.sure
        ? `Measured in its own audio, this song calls for <b>${fmt(this.heard.ms)}</b>, give or take 1 ms. <kbd>0</kbd> goes back to it.`
        : 'Only this song moves: the global hardware offset stays untouched.';
    }
    const pass = this.freshPass;
    if (!pass) {
      // Before the first pass the row above already says what to do
      if (this.passes.length === 0) return this.mode === 'tap' && !this.heard.sure && this.hand === null ? 'Hands tap music a little late. One pass on a ✓ song first, and yours is taken off this one.' : '';
      return this.mode === 'tap' ? 'No reading at this offset yet. Tap the beat until the chime.' : 'No reading at this offset yet. Play the reds until the chime.';
    }
    const spread = `spread ${pass.spread.toFixed(0)} ms`;
    const verdict = passVerdict(pass);
    if (verdict === 'noisy') return `Too scattered to trust (${spread}). Pick a section with a clear kick, or tap every other beat.`;
    if (pass.mode === 'tap' && this.heard.sure) {
      const back = this.offset === this.heard.ms ? '' : ` <kbd>0</kbd> puts the arrows back on its beat (${fmt(this.heard.ms)}).`;
      return `This song is in sync with its own audio: what you tapped is your hand, <b>${side(pass.median)}</b> on music (${spread}). It is taken off when you tap other songs.${back}`;
    }
    if (pass.mode === 'tap') {
      const own = this.hand === null ? '' : `, your own ${fmt(Math.round(this.hand))} taken off`;
      if (verdict === 'centered') return `In sync by ear: your taps sit <b>${fmt(pass.median)}</b> off the grid (${spread}${own}). <kbd>3</kbd> to check it with arrows.`;
      const target = this.proposal;
      if (target === null) return `Your taps sit <b>${side(pass.median)}</b> (${spread}), but the offset is at its limit.`;
      return `<span class="sync-proposal"><span>Your taps sit <b>${side(pass.median)}</b> (${spread}${own})</span><button class="btn" data-act="propose"><kbd>${keyLabel('KeyO')}</kbd> Set offset to ${fmt(target)}</button></span>`;
    }
    if (verdict === 'centered') return `Locked in: <b>${fmt(pass.median)}</b> with arrows (${spread}). <kbd>Enter</kbd> to save.`;
    const inSync = this.heard.sure
      ? this.offset === this.heard.ms
      : this.passes.some((p) => p.mode === 'tap' && p.at === this.offset && passVerdict(p) === 'centered');
    if (inSync) {
      return `With arrows you hit <b>${side(pass.median)}</b> (${spread}), and the song is in sync: that is you, not the song.`;
    }
    return `With arrows you hit <b>${side(pass.median)}</b> (${spread}). Arrows pull taps toward the grid, so the real gap may be larger: measure it in step <kbd>2</kbd>, or nudge with <kbd>[</kbd><kbd>]</kbd>.`;
  }

  private passesHtml(): string {
    if (this.passes.length === 0) return `<span class="sync-pass-none">No pass yet: ${PASS_TAPS} taps make one, a chime ends it</span>`;
    return this.passes
      .map((p) => {
        const own = p.mode === 'tap' && this.heard.sure;
        const verdict = own && passVerdict(p) === 'off' ? 'centered' : passVerdict(p);
        const word = verdict === 'noisy' ? '~ scattered' : own ? 'your hand' : verdict === 'centered' ? '✓ centered' : p.median < 0 ? '◂ early' : 'late ▸';
        const title = `${p.mode === 'tap' ? 'Blind pass' : 'Pass with arrows'} at song offset ${fmt(p.at)}, spread ${p.spread.toFixed(0)} ms`;
        return `<span class="sync-pass" data-verdict="${verdict}" title="${title}"><i>${p.mode === 'tap' ? 'Tap' : 'Check'}</i><b>${fmt(p.median)}</b><em>${word}</em></span>`;
      })
      .join('<span class="sync-pass-sep" aria-hidden="true">→</span>');
  }

  /** Blind step: the taps of the last pass, shown once it is over and never while one is being made */
  private renderTrack(): void {
    const track = this.root.querySelector('.sync-track') as HTMLElement;
    track.querySelectorAll('.sync-dot, .sync-median').forEach((el) => el.remove());
    const pass = this.mode === 'tap' ? this.freshPass : null;
    (track.querySelector('.sync-track-note') as HTMLElement).textContent = pass ? '' : 'Taps stay hidden until the pass ends';
    if (!pass) return;
    const leftOf = (ms: number) => `${50 + Math.max(-1, Math.min(1, ms / TRACK_RANGE_MS)) * 50}%`;
    for (const dev of pass.taps) {
      const dot = document.createElement('i');
      dot.className = 'sync-dot';
      dot.style.left = leftOf(dev);
      track.appendChild(dot);
    }
    const median = document.createElement('i');
    median.className = 'sync-median';
    median.style.left = leftOf(pass.median);
    median.title = `Median ${fmt(pass.median)}`;
    track.appendChild(median);
  }

  private renderProgress(): void {
    const n = this.devs.length;
    (this.root.querySelector('.calib-progress-fill') as HTMLElement).style.transform = `scaleX(${n / PASS_TAPS})`;
    const msEl = this.root.querySelector('.calib-tap-ms') as HTMLElement;
    const gradeEl = this.root.querySelector('.calib-tap-grade') as HTMLElement;
    (this.root.querySelector('.calib-tap-avg') as HTMLElement).textContent = `${n} / ${PASS_TAPS} taps`;
    const hit = this.lastHit;
    msEl.textContent = hit ? fmt(Math.round(hit.offset)) : '—';
    gradeEl.textContent = hit ? JUDGMENT_LABEL[hit.grade] : 'Hit the reds';
    msEl.style.color = gradeEl.style.color = hit ? THEME.judgment[hit.grade] : '';
  }

  private updateUi(): void {
    const q = (sel: string) => this.root.querySelector(sel) as HTMLElement;
    const mode = this.mode;
    this.root.querySelectorAll<HTMLElement>('.sync-step').forEach((b) => {
      const on = b.dataset.mode === mode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
    });
    q('.calib-lead').innerHTML = this.leadHtml();
    q('.sync-card').dataset.mode = mode;
    q('.sync-tap').classList.toggle('hidden', mode !== 'tap');
    q('.calib-preview').classList.toggle('hidden', mode !== 'check');
    q('.calib-test-tap').classList.toggle('hidden', mode !== 'check');
    q('.calib-verify-hint').classList.toggle('hidden', mode !== 'listen');
    q('.calib-nudge-val b').textContent = fmt(this.offset);
    q('.sync-was').textContent = this.offset === this.initial ? 'unchanged' : `was ${fmt(this.initial)}`;
    if (this.durationMs > 0) q('.sync-range').textContent = `Loop ${fmtTime(this.loopStartMs)} – ${fmtTime(this.loopEndMs)} of ${fmtTime(this.durationMs)}`;
    const muteBtn = q('[data-act="mute"]');
    muteBtn.classList.toggle('hidden', mode !== 'listen');
    muteBtn.innerHTML = this.muted ? '<kbd>Space</kbd> Unmute claps' : '<kbd>Space</kbd> Mute claps';
    q('.sync-clap-state').textContent = mode !== 'listen' ? 'CLAPS OFF' : this.muted ? 'CLAPS MUTED' : '1-2-3-4 BEAT CLAPS';
    const passes = q('.sync-passes');
    passes.innerHTML = this.passesHtml();
    // Kept in place while empty past the Listen step: the card is centered and would jump when the first pass lands
    passes.classList.toggle('hidden', this.passes.length === 0 && mode === 'listen');
    q('.calib-readout').innerHTML = this.readoutHtml();
    this.renderTrack();
    this.renderProgress();
  }

  private close(offset: number | null): void {
    this.token++;
    this.visible = false;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKey);
    input.stop();
    audio.stopSong();
    this.root.classList.add('hidden');
    audio.play1(offset === null ? 'ui-back' : 'ui-select');
    // Untouched is not a choice: saved, it would outrank what the audio says from then on
    this.cb.onDone(offset === this.initial ? null : offset);
  }
}
