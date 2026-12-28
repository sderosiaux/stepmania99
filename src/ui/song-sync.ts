import type { Difficulty } from '../types';
import type { SongEntry } from '../core/manifest';
import { assetUrl, loadSong, songDir } from '../core/loader';
import { buildTimingData } from '../core/timing-data';
import { audio } from '../audio';
import { escapeHtml, fitCanvas } from './dom';
import { SONG_OFFSET_LIMIT_MS } from './storage';

// ============================================================================
// Per-song ear sync: loops an 8-second section of the song with crisp 1-2-3-4
// quarter-note claps on the chart's beat grid (never dense 16th streams).
//
// Because the music and the claps travel through the exact same AudioContext
// pipeline to the speakers/AirPods, hardware output latency and display lag
// cancel out completely. Nudge [ / ] until the clap merges into the kick drum,
// click anywhere on the waveform (or ← / →) to pick a clear drum section, then
// press Enter to save the offset for this song alone.
// ============================================================================

const LOOP_MS = 8000;
const CLAP_LOOKAHEAD_MS = 350;
const WAVE_BINS = 220;

export interface SongSyncCallbacks {
  onDone: (offsetMs: number | null) => void;
}

interface BeatMark {
  time: number;
  downbeat: boolean;
}

const fmt = (ms: number): string => `${ms > 0 ? '+' : ''}${ms} ms`;
const clampOffset = (ms: number): number => Math.max(-SONG_OFFSET_LIMIT_MS, Math.min(SONG_OFFSET_LIMIT_MS, Math.round(ms)));
const fmtTime = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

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

export class SongSyncScreen {
  private readonly root: HTMLElement;
  private visible = false;
  private token = 0;
  private raf = 0;
  private offset = 0;
  private initial = 0;
  private muted = false;
  private durationMs = 0;
  private loopStartMs = 0;
  private loopEndMs = LOOP_MS;
  private beats: BeatMark[] = [];
  private nextBeat = 0;
  private wave: number[] = [];

  constructor(
    parent: HTMLElement,
    private readonly cb: SongSyncCallbacks
  ) {
    this.root = document.createElement('div');
    this.root.className = 'calib hidden';
    parent.appendChild(this.root);
  }

  async show(entry: SongEntry, difficulty: Difficulty, currentOffset: number): Promise<void> {
    const tok = ++this.token;
    this.visible = true;
    this.offset = clampOffset(currentOffset);
    this.initial = this.offset;
    this.muted = false;
    this.beats = [];
    this.wave = [];
    this.durationMs = 0;

    this.root.innerHTML = `
      <div class="calib-card sync-card glass">
        <div class="sync-head">
          <h2>Sync song</h2>
          <div class="sync-song"><b>${escapeHtml(entry.title)}</b><span>${escapeHtml(entry.artist)} · ${Math.round(entry.bpmMin)} BPM</span></div>
        </div>
        <p class="calib-lead">Listen to the quarter-note claps against the drums. Click the waveform or press <kbd>←</kbd><kbd>→</kbd> to pick a clear beat section.</p>
        <div class="sync-wave-wrap" title="Click anywhere to move the 8-second loop">
          <canvas class="sync-wave" aria-label="Song waveform and loop region"></canvas>
          <div class="sync-wave-meta"><span class="sync-range">Loading audio…</span><span class="sync-clap-state"></span></div>
        </div>
        <div class="calib-nudge">
          <button class="btn" data-nudge="-5" title="Move claps earlier (Shift+[ for −1 ms)"><kbd>[</kbd> −5 ms</button>
          <div class="calib-nudge-val"><span>Song offset</span><b>${fmt(this.offset)}</b></div>
          <button class="btn" data-nudge="5" title="Move claps later (Shift+] for +1 ms)">+5 ms <kbd>]</kbd></button>
        </div>
        <p class="calib-verify-hint">Clap sounds <b>late</b> (after the beat) → <kbd>[</kbd> · <b>early</b> (before the beat) → <kbd>]</kbd></p>
        <div class="calib-readout"></div>
        <div class="calib-actions">
          <button class="btn" data-act="cancel"><kbd>Esc</kbd> Cancel</button>
          <button class="btn" data-act="mute"><kbd>Space</kbd> Mute claps</button>
          <button class="btn" data-act="reset"><kbd>0</kbd> Reset 0 ms</button>
          <button class="btn btn-primary" data-act="apply"><kbd>Enter</kbd> Save</button>
        </div>
      </div>`;
    this.root.classList.remove('hidden');
    this.root.querySelector('[data-act="cancel"]')!.addEventListener('click', () => this.close(null));
    this.root.querySelector('[data-act="apply"]')!.addEventListener('click', () => this.close(this.offset));
    this.root.querySelector('[data-act="mute"]')!.addEventListener('click', () => this.toggleMute());
    this.root.querySelector('[data-act="reset"]')!.addEventListener('click', () => this.setOffset(0));
    this.root.querySelectorAll<HTMLButtonElement>('[data-nudge]').forEach((b) =>
      b.addEventListener('click', (e) => this.nudge(Math.sign(Number(b.dataset.nudge)) * (e.shiftKey ? 1 : 5)))
    );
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
      if (!this.visible || tok !== this.token) return;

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
    const len = Math.min(LOOP_MS, Math.max(2000, this.durationMs));
    this.loopStartMs = Math.max(0, Math.min(Math.max(0, this.durationMs - len), startMs));
    this.loopEndMs = Math.min(this.durationMs, this.loopStartMs + len);
    this.startLoop();
    this.updateUi();
  }

  private startLoop(): void {
    audio.play(this.loopStartMs, 40);
    this.resetClapCursor(this.loopStartMs);
    cancelAnimationFrame(this.raf);
    const tick = () => {
      if (!this.visible) return;
      audio.sync();
      const nowMs = audio.songTimeAt(performance.now());
      if (nowMs >= this.loopEndMs) {
        audio.play(this.loopStartMs, 40);
        this.resetClapCursor(this.loopStartMs);
      } else if (!this.muted) {
        const horizon = Math.min(this.loopEndMs, audio.scheduledSongTimeMs() + CLAP_LOOKAHEAD_MS);
        while (this.nextBeat < this.beats.length) {
          const b = this.beats[this.nextBeat]!;
          const t = b.time + this.offset;
          if (t > horizon) break;
          if (t >= this.loopStartMs) audio.scheduleAt('assist-clap', t, b.downbeat ? 1 : 0.62);
          this.nextBeat++;
        }
      }
      this.drawWave(nowMs);
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  private resetClapCursor(fromMs: number): void {
    let i = 0;
    while (i < this.beats.length && this.beats[i]!.time + this.offset < fromMs) i++;
    this.nextBeat = i;
  }

  private nudge(delta: number): void {
    this.setOffset(this.offset + delta);
  }

  private setOffset(value: number): void {
    const next = clampOffset(value);
    if (next === this.offset) return;
    this.offset = next;
    // Cancel pending future claps without interrupting the music, then reschedule from the audio clock
    audio.clearScheduled();
    this.resetClapCursor(Math.max(this.loopStartMs, audio.scheduledSongTimeMs() + 15));
    this.updateUi();
  }

  private toggleMute(): void {
    this.muted = !this.muted;
    if (this.muted) audio.clearScheduled();
    else this.resetClapCursor(Math.max(this.loopStartMs, audio.scheduledSongTimeMs() + 15));
    this.updateUi();
  }

  private onKey = (e: KeyboardEvent) => {
    if (!this.visible) return;
    e.preventDefault();
    if (e.code === 'Escape') return !e.repeat && this.close(null);
    if (e.code === 'Enter') return !e.repeat && this.close(this.offset);
    if (e.code === 'BracketLeft') return this.nudge(e.shiftKey ? -1 : -5);
    if (e.code === 'BracketRight') return this.nudge(e.shiftKey ? 1 : 5);
    if (e.code === 'Space' && !e.repeat) return this.toggleMute();
    if ((e.code === 'Digit0' || e.code === 'Numpad0') && !e.repeat) return this.setOffset(0);
    if (e.code === 'ArrowLeft' && this.durationMs > 0) return this.jumpTo(this.loopStartMs - LOOP_MS);
    if (e.code === 'ArrowRight' && this.durationMs > 0) return this.jumpTo(this.loopStartMs + LOOP_MS);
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

  private updateUi(): void {
    (this.root.querySelector('.calib-nudge-val b') as HTMLElement).textContent = fmt(this.offset);
    const range = this.root.querySelector('.sync-range') as HTMLElement;
    if (this.durationMs > 0) {
      range.textContent = `Loop ${fmtTime(this.loopStartMs)} – ${fmtTime(this.loopEndMs)} of ${fmtTime(this.durationMs)}`;
    }
    const muteBtn = this.root.querySelector('[data-act="mute"]') as HTMLElement;
    muteBtn.innerHTML = this.muted ? '<kbd>Space</kbd> Unmute claps' : '<kbd>Space</kbd> Mute claps';
    (this.root.querySelector('.sync-clap-state') as HTMLElement).textContent = this.muted ? 'CLAPS MUTED' : '1-2-3-4 BEAT CLAPS';
    const readout = this.root.querySelector('.calib-readout') as HTMLElement;
    const diff = this.offset === this.initial ? 'unchanged' : `was ${fmt(this.initial)}`;
    readout.innerHTML = `This song’s offset <b>${fmt(this.offset)}</b> (${diff}) · global hardware offset stays untouched`;
  }

  private close(offset: number | null): void {
    this.token++;
    this.visible = false;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKey);
    audio.stopSong();
    this.root.classList.add('hidden');
    audio.play1(offset === null ? 'ui-back' : 'ui-select');
    this.cb.onDone(offset);
  }
}
