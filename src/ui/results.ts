import type { ResultsData, JudgmentGrade, LetterGrade } from '../types';
import { DIRECTIONS, JUDGE_LIMIT_MS, TIMING_WINDOWS } from '../types';
import { median } from '../arcade/history';
import { audio, type SfxId } from '../audio';
import { activeAudioOutputName } from '../audio/output-device';
import { GRADE_COLOR, JUDGMENT_LABEL, THEME } from '../render/theme';
import { escapeHtml, fitCanvas } from './dom';
import { burst } from './burst';
import { breakdown, coach } from './precision';
import { drawHeld } from './held-marks';
import { heldClock, heldStory, heldUntil } from '../core/held';
import { chartStats } from './chart-stats';
import { lastRuns } from './hit-log';
import { getFavorites, getSongOffset, offsetFrom, toggleFavorite } from './storage';

// ============================================================================
// Results: staged reveal (judgments → score → grade slam → badges), then the
// timing breakdown that tells the player what to fix.
//
// A few ms early or late run after run is a habit, and habits are worked on: the
// screen says it and leaves it there. Far more is a screen, a keyboard or a
// headset, and it offers to center the judge, then to bring it back once that is
// gone. Nothing the player sees or hears moves, so they have nothing to follow.
// ============================================================================

/**
 * Why a run is not a record, for the results screen and for saving. Autoplay and other rates only:
 * No hands and No mines are comfort options, their runs count. A failed run is never a record either,
 * and says so on its own.
 */
export function unsavedReasons(r: Pick<ResultsData, 'autoplay' | 'rate'>): string[] {
  if (r.autoplay) return ['AUTOPLAY'];
  return r.rate !== 1 ? [`RATE ${r.rate}×`] : [];
}

export interface ResultsCallbacks {
  onContinue: () => void;
  onRetry: () => void;
  /** The grade lands, 0..1, in its color: the skyline behind takes it too */
  onSlam?: (weight: number, color: string) => void;
  /** Save a new per-song sync offset (song ms) without changing the global one. Null: back to the one its audio calls for */
  onApplySongOffset: (songId: string, offsetMs: number | null) => void;
  /** Center the judge on where the player hits (Settings.judgeMs) */
  onCenterJudge: (judgeMs: number) => void;
}

const GRADE_VO: Record<LetterGrade, SfxId | null> = {
  AAAA: 'vo-grade-aaaa',
  AAA: 'vo-grade-aaa',
  AA: 'vo-grade-aa',
  A: 'vo-grade-a',
  B: 'vo-grade-b',
  C: 'vo-grade-c',
  D: 'vo-grade-d',
  E: null,
};

/** How hard each grade lands on the screen, 0..1: the shock, its sparks, its sound and the city behind it */
const WEIGHT: Record<LetterGrade, number> = { AAAA: 1, AAA: 0.88, AA: 0.72, A: 0.56, B: 0.42, C: 0.3, D: 0.22, E: 0.45 };

export function offsetStats(offsets: number[]): { mean: number; sd: number } {
  if (offsets.length === 0) return { mean: 0, sd: 0 };
  const mean = offsets.reduce((a, b) => a + b, 0) / offsets.length;
  return { mean, sd: Math.sqrt(offsets.reduce((a, b) => a + (b - mean) ** 2, 0) / offsets.length) };
}

/** Fewer arrows than this say little of a player */
const MIN_ARROWS = 100;
/** Runs the usual spread rests on, and how many it takes to speak of one */
const USUAL_RUNS = 20;
const MIN_USUAL_RUNS = 5;
/** Runs the center of the judge rests on, and how many it takes: a player gets used to a screen, and one song may be off */
const CENTER_RUNS = 5;
const MIN_CENTER_RUNS = 3;
/** Closer to the arrows than this it is the player's own habit. A judge that followed it would keep it for good */
const HABIT_MS = 20;

/** The arrows that were hit: a missed one says nothing of where the player lands */
const landed = (offsets: Iterable<number>): number[] => [...offsets].filter(Number.isFinite);

/** The player's spread in the middle one of their last whole songs, ms. Null when there are too few */
async function usualSpread(): Promise<number | null> {
  const runs = await lastRuns(USUAL_RUNS, (r) => r.mode === 'song' && r.rate === 1 && landed(r.offsets).length >= MIN_ARROWS);
  if (runs.length < MIN_USUAL_RUNS) return null;
  return median(runs.map((r) => offsetStats(landed(r.offsets)).sd));
}

/** Where the player hits against the arrows on this output, ms: the middle one of the last runs, this one included. Null when there are too few */
async function usualCenter(): Promise<number | null> {
  const output = activeAudioOutputName();
  const runs = await lastRuns(CENTER_RUNS, (r) => r.judgeMs !== undefined && r.mode !== 'hidden' && r.output === output && landed(r.offsets).length >= MIN_ARROWS);
  if (runs.length < MIN_CENTER_RUNS) return null;
  return Math.round(median(runs.map((r) => r.judgeMs + median(landed(r.offsets))!))!);
}

const fmtOffset = (ms: number): string => `${ms > 0 ? '+' : ''}${ms} ms`;

/** Where each grade went in this run, and whether that is farther than ever */
function heldChips({ run, best }: NonNullable<ResultsData['held']>): string {
  return heldStory(run)
    .map(({ grade, until }) => {
      const before = best[grade];
      const against = before === undefined || before === until ? '' : until > before ? '<em>NEW BEST</em>' : `<small>best ${before === Infinity ? 'to the end' : heldClock(before)}</small>`;
      return `<u><b data-grade="${grade}">${grade}</b> ${heldUntil(until)} ${against}</u>`;
    })
    .join('');
}

export class ResultsScreen {
  private readonly root: HTMLElement;
  private timers: number[] = [];
  private visible = false;
  /** Where the last runs put the center of the judge, when it is not there already */
  private center: number | null = null;
  private judgeMs = 0;
  private songId = '';
  private songOffset = 0;
  private globalOffset: number | undefined = undefined;

  constructor(
    parent: HTMLElement,
    private readonly cb: ResultsCallbacks
  ) {
    this.root = document.createElement('div');
    this.root.className = 'results hidden';
    parent.appendChild(this.root);
  }

  show(r: ResultsData, newRecord: boolean, multiplayer: boolean): void {
    this.visible = true;
    this.clearTimers();
    this.songId = r.song.id;
    this.songOffset = r.songOffsetMs ?? getSongOffset(r.song.id);
    this.globalOffset = r.globalOffsetMs;
    this.judgeMs = r.judgeMs ?? 0;
    this.center = null;
    const stats = offsetStats(r.offsets);
    const grades: JudgmentGrade[] = ['marvelous', 'perfect', 'great', 'good', 'boo', 'miss'];
    const fcLabel = r.isFullCombo
      ? r.judgmentCounts.great > 0
        ? 'FULL COMBO'
        : r.judgmentCounts.perfect > 0
          ? 'PERFECT FULL COMBO'
          : 'MARVELOUS FULL COMBO'
      : '';
    const unsaved = unsavedReasons(r);

    this.root.innerHTML = `
      <div class="results-inner">
        <header class="res-head">
          <div class="res-song">
            <div class="res-title">${escapeHtml(r.song.title)}</div>
            <div class="res-artist">${escapeHtml(r.song.artist)}</div>
          </div>
          <div class="res-chart" data-diff="${r.chart.difficulty}">${r.chart.difficulty.toUpperCase()} <b>${r.chart.level}</b></div>
          ${unsaved.length ? `<div class="res-auto">${unsaved.join(' · ')} · not saved</div>` : ''}
        </header>
        <section class="res-main">
          <div class="res-grade-wrap">
            <div class="res-grade" data-grade="${r.grade}"><span>${r.grade}</span></div>
            <div class="res-fc">${fcLabel}</div>
            <div class="res-record ${newRecord ? '' : 'hidden'}">NEW RECORD</div>
          </div>
          <div class="res-numbers">
            <div class="res-score-label">SCORE</div>
            <div class="res-score">0</div>
            <div class="res-pct">${r.percentage.toFixed(2)}%</div>
            <div class="res-sub"><span>EX <b>${r.exScore}</b> / ${r.maxExScore}</span><span>MAX COMBO <b>${r.maxCombo}</b></span></div>
            <ul class="res-judgments">
              ${grades
                .map((g) => `<li style="--c: var(--judge-${g})"><span>${JUDGMENT_LABEL[g]}</span><b>${r.judgmentCounts[g]}</b></li>`)
                .join('')}
              <li style="--c: var(--accent-success)"><span>OK</span><b>${r.holdCounts.ok}</b></li>
              <li style="--c: var(--accent-danger)"><span>N.G.</span><b>${r.holdCounts.ng}</b></li>
              ${r.minesHit ? `<li style="--c: var(--accent-danger)"><span>MINES HIT</span><b>${r.minesHit}</b></li>` : ''}
            </ul>
          </div>
        </section>
        <section class="res-timing glass">
          <div class="res-timing-head">
            <h3>Timing</h3>
            <span>mean <b>${stats.mean >= 0 ? '+' : ''}${stats.mean.toFixed(1)} ms</b></span>
            <span>σ <b>${stats.sd.toFixed(1)} ms</b><span class="res-usual"></span></span>
            <span class="res-offset-meta"></span>
            <span class="res-early-late">${stats.mean < -2 ? 'You tend to hit <b>early</b>' : stats.mean > 2 ? 'You tend to hit <b>late</b>' : 'Centered'}</span>
          </div>
          <div class="res-timing-body">
          <div class="res-timing-left">
          <canvas class="res-hist"></canvas>
          <div class="res-dirs">${DIRECTIONS.map((d, i) => {
            const s = r.directionStats[d];
            const pos = Math.max(-1, Math.min(1, s.avgTiming / TIMING_WINDOWS.great));
            return `<div class="res-dir"><span class="res-dir-arrow" style="color:${THEME.lane[i]}">${['←', '↓', '↑', '→'][i]}</span>
              <div class="res-dir-bar"><i style="left:${50 + pos * 50}%"></i></div><b>${s.count ? `${s.avgTiming >= 0 ? '+' : ''}${s.avgTiming.toFixed(0)}` : '–'}</b></div>`;
          }).join('')}</div>
          </div>
          <div class="res-precision">
            <table>
              <thead><tr><th></th><th>hits</th><th>mean</th><th>σ</th><th>marv</th></tr></thead>
              <tbody>${breakdown(r.hits)
                .map((g) => `<tr><th>${g.label}</th><td>${g.n}</td><td>${g.mean >= 0 ? '+' : ''}${g.mean.toFixed(0)}</td><td>${g.sd.toFixed(1)}</td><td>${Math.round(g.marvelous * 100)}%</td></tr>`)
                .join('')}</tbody>
            </table>
            <ul class="res-coach">${coach(r.hits).map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>
          </div>
          </div>
          <div class="res-suggest hidden"></div>
          <div class="res-map-head"><span>Run map</span>${r.held ? `<div class="res-held" title="AAAA is only Marvelous, AAA is Perfect or better. Each one lasts until the first arrow that costs it">${heldChips(r.held)}</div>` : ''}<i style="--c:var(--judge-miss)">miss / N.G.</i><i style="--c:var(--judge-boo)">boo</i><i style="--c:var(--judge-good)">good</i><i style="--c:var(--accent-success)">life</i></div>
          <canvas class="res-life"></canvas>
        </section>
        <footer class="res-actions">
          <button class="btn btn-ghost fav-toggle" data-act="fav" title="Mark the song to find it again: the wheel lists them by Favorites (G)"><kbd>F</kbd> <span class="fav-star"></span> Favorite</button>
          ${multiplayer ? '' : '<button class="btn" data-act="retry"><kbd>R</kbd> Retry</button>'}
          <button class="btn btn-play" data-act="continue"><kbd>Enter</kbd> Continue</button>
        </footer>
      </div>`;
    this.root.classList.remove('hidden');
    this.root.classList.toggle('failed', r.failed);

    this.root.querySelector('[data-act="continue"]')!.addEventListener('click', () => this.leave('continue'));
    this.root.querySelector('[data-act="retry"]')?.addEventListener('click', () => this.leave('retry'));
    this.root.querySelector('[data-act="fav"]')!.addEventListener('click', () => this.markFavorite());
    this.renderOffsetMeta();
    this.renderFavorite();
    window.addEventListener('keydown', this.onKey);

    if (!r.autoplay) {
      void usualSpread().then((ms) => {
        if (ms !== null) this.root.querySelector('.res-usual')!.textContent = ` usually ${ms.toFixed(1)}`;
      });
      void usualCenter().then((ms) => ms !== null && this.offerCenter(ms));
    }
    this.drawHistogram(r.offsets);
    this.drawLife(r);
    this.stage(r, newRecord);
  }

  hide(): void {
    if (this.visible) audio.stopVoice();
    this.visible = false;
    this.clearTimers();
    window.removeEventListener('keydown', this.onKey);
    this.root.classList.add('hidden');
  }

  private onKey = (e: KeyboardEvent) => {
    if (!this.visible || e.repeat) return;
    if (e.code === 'Enter' || e.code === 'Escape') this.leave('continue');
    else if (e.code === 'KeyR' && this.root.querySelector('[data-act="retry"]')) this.leave('retry');
    else if (e.code === 'KeyO') this.centerJudge();
    else if (e.code === 'KeyF' && !e.ctrlKey && !e.metaKey) this.markFavorite();
    else return;
    e.preventDefault();
  };

  /** `ms`: where the player lately hits, from the arrows */
  private offerCenter(ms: number): void {
    const to = Math.abs(ms) < HABIT_MS ? 0 : Math.max(-JUDGE_LIMIT_MS, Math.min(JUDGE_LIMIT_MS, ms));
    const off = ms - this.judgeMs;
    if (!this.visible || Math.abs(to - this.judgeMs) < HABIT_MS) return;
    this.center = to;
    this.tell(`Lately you hit <b>${Math.abs(off)} ms ${off > 0 ? 'late' : 'early'}</b> <button class="btn" data-act="center"><kbd>O</kbd> ${to ? 'Center the judge there' : 'Put the judge back on the arrows'}</button><span class="res-suggest-note">arrows and music stay where they are</span>`);
    this.root.querySelector('[data-act="center"]')!.addEventListener('click', () => this.centerJudge());
  }

  private centerJudge(): void {
    if (this.center === null) return;
    this.judgeMs = this.center;
    this.center = null;
    this.cb.onCenterJudge(this.judgeMs);
    this.tell(`Judge centered ${this.judgeMs ? `at <b>${fmtOffset(this.judgeMs)}</b>` : 'on the arrows'}. Retry to feel the difference.`);
    this.renderOffsetMeta();
    audio.play1('ui-select');
  }

  private resetSongOffset(): void {
    this.cb.onApplySongOffset(this.songId, null);
    this.songOffset = getSongOffset(this.songId);
    this.tell(`Song offset back to <b>${fmtOffset(this.songOffset)}</b>. Retry to test.`);
    this.renderOffsetMeta();
    audio.play1('ui-back', { gain: 0.6 });
  }

  private tell(html: string): void {
    const s = this.root.querySelector('.res-suggest')!;
    s.innerHTML = html;
    s.classList.remove('hidden');
  }

  private renderOffsetMeta(): void {
    const el = this.root.querySelector('.res-offset-meta') as HTMLElement | null;
    if (!el) return;
    const from = offsetFrom(this.songId);
    const judge = this.judgeMs ? ` · judge <b>${fmtOffset(this.judgeMs)}</b>` : '';
    if (from || this.songOffset !== 0) {
      const globalPart = this.globalOffset !== undefined ? `global <b>${fmtOffset(this.globalOffset)}</b> · ` : '';
      const mark = from === 'heard' ? ' ✓ synced' : from === 'player' ? ' <button class="chip" data-act="reset-song-offset" title="Back to the offset its audio calls for">Reset</button>' : '';
      el.innerHTML = `${globalPart}song <b class="res-song-off">${fmtOffset(this.songOffset)}</b>${mark}${judge}`;
      el.querySelector('[data-act="reset-song-offset"]')?.addEventListener('click', () => this.resetSongOffset());
    } else if (this.globalOffset !== undefined) {
      el.innerHTML = `offset <b>${fmtOffset(this.globalOffset)}</b>${judge}`;
    } else {
      el.innerHTML = '';
    }
  }

  /** F: the song turned out worth finding again, or not */
  private markFavorite(): void {
    const on = toggleFavorite(this.songId);
    audio.play1(on ? 'ui-select' : 'ui-back', { gain: 0.6 });
    this.renderFavorite();
  }

  private renderFavorite(): void {
    const b = this.root.querySelector('[data-act="fav"]') as HTMLElement;
    const on = getFavorites().has(this.songId);
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
    b.querySelector('.fav-star')!.textContent = on ? '★' : '☆';
  }

  private leave(to: 'continue' | 'retry'): void {
    audio.play1(to === 'retry' ? 'ui-start' : 'ui-back');
    this.hide();
    if (to === 'retry') this.cb.onRetry();
    else this.cb.onContinue();
  }

  private clearTimers(): void {
    this.timers.forEach(clearTimeout);
    this.timers = [];
  }

  private at(ms: number, fn: () => void): void {
    this.timers.push(window.setTimeout(() => this.visible && fn(), ms));
  }

  /** Staged reveal, mirrored by sound */
  private stage(r: ResultsData, newRecord: boolean): void {
    const q = (s: string) => this.root.querySelector(s) as HTMLElement;
    // CSS motion preferences don't reach Web Animations. Keep the cue order
    // but let each mark appear in place without the zoom, flash or shake.
    const still = document.body.classList.contains('night') || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const reveal = (el: HTMLElement, frames: Keyframe[], options: KeyframeAnimationOptions) => {
      if (still) el.style.opacity = '1';
      else el.animate(frames, { ...options, fill: 'forwards' });
    };
    audio.play1('whoosh');
    this.root.querySelectorAll<HTMLElement>('.res-judgments li').forEach((li, i) => {
      li.style.opacity = '0';
      this.at(250 + i * 90, () => {
        reveal(li, [{ transform: 'translateX(40px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.2,.9,.2,1)' });
        audio.play1('score-tick', { gain: 0.5, rate: 1 + i * 0.06 });
      });
    });

    const scoreEl = q('.res-score');
    const countStart = 700;
    const countMs = 900;
    this.at(countStart, () => {
      const t0 = performance.now();
      let lastTick = 0;
      const step = () => {
        if (!this.visible) return;
        const k = Math.min(1, (performance.now() - t0) / countMs);
        const eased = 1 - Math.pow(1 - k, 3);
        scoreEl.textContent = Math.round(r.score * eased).toLocaleString('en-US');
        if (performance.now() - lastTick > 55 && k < 1) {
          lastTick = performance.now();
          audio.play1('score-tick', { gain: 0.35, rate: 0.9 + eased * 0.8 });
        }
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });

    // Failure was announced over the tape stop. Leave room for the grade
    // before calling a new record, even on a fast non-FC reveal.
    const vo = r.failed ? null : GRADE_VO[r.grade];
    const gradeAt = countStart + countMs + 150;
    const voiceAt = gradeAt + 450;
    const grade = q('.res-grade');
    grade.style.opacity = '0';
    this.at(gradeAt, () => {
      reveal(
        grade,
        [
          { transform: 'scale(3.2) rotate(-8deg)', opacity: 0, filter: 'blur(12px) brightness(3)' },
          { transform: 'scale(0.92) rotate(0deg)', opacity: 1, filter: 'blur(0) brightness(1.6)', offset: 0.55 },
          { transform: 'scale(1)', opacity: 1, filter: 'blur(0) brightness(1)' },
        ],
        { duration: 520, easing: 'cubic-bezier(.3,1.4,.4,1)' }
      );
      const weight = WEIGHT[r.grade];
      audio.play1('grade-slam', { gain: 0.6 + 0.5 * weight, rate: 1.12 - 0.2 * weight });
      if (still) return;
      // The mark touches down 55 % of the way in: everything it shakes waits for that
      const shock = 3 + 9 * weight;
      this.root.animate(
        [{ transform: `translate(${shock}px,${-shock * 0.7}px)` }, { transform: `translate(${-shock * 0.8}px,${shock * 0.5}px)` }, { transform: `translate(${shock * 0.35}px,${-shock * 0.2}px)` }, { transform: 'none' }],
        { duration: 180 + 160 * weight, delay: 270, easing: 'ease-out' }
      );
      this.at(280, () => {
        burst(this.root, grade, 14 + Math.round(56 * weight), 200 + 340 * weight, [GRADE_COLOR[r.grade], '#ffffff', THEME.accent.magenta]);
        this.cb.onSlam?.(weight, GRADE_COLOR[r.grade]);
      });
    });
    if (vo) this.at(voiceAt, () => audio.play1(vo));

    const fc = q('.res-fc');
    fc.style.opacity = '0';
    if (r.isFullCombo) {
      this.at(countStart + countMs + 1000, () => {
        reveal(fc, [{ transform: 'scaleX(0)', opacity: 0 }, { transform: 'scaleX(1)', opacity: 1 }], { duration: 380, easing: 'cubic-bezier(.2,.9,.2,1)' });
        audio.play1('milestone');
      });
    }
    if (newRecord) {
      const rec = q('.res-record');
      rec.style.opacity = '0';
      const revealAt = countStart + countMs + (r.isFullCombo ? 2400 : 1500);
      const afterGrade = vo ? voiceAt + audio.speechMs(vo) + 160 : 0;
      this.at(Math.max(revealAt, afterGrade), () => {
        reveal(rec, [{ transform: 'scale(1.7)', opacity: 0 }, { transform: 'scale(.94)', opacity: 1, offset: 0.6 }, { transform: 'none', opacity: 1 }], { duration: 340, easing: 'ease-out' });
        if (!still) burst(this.root, rec, 40, 340, [THEME.accent.gold, '#fff6c2', THEME.accent.magenta]);
        audio.play1('vo-new-record');
      });
    }
  }

  private drawHistogram(offsets: number[]): void {
    const { ctx, w, h } = fitCanvas(this.root.querySelector('.res-hist') as HTMLCanvasElement);
    const range = TIMING_WINDOWS.good;
    const binMs = 3;
    const bins = new Array<number>(Math.ceil((range * 2) / binMs)).fill(0);
    for (const o of offsets) {
      const i = Math.floor((Math.max(-range, Math.min(range - 0.001, o)) + range) / binMs);
      bins[i]!++;
    }
    const max = Math.max(1, ...bins);
    const x = (ms: number) => ((ms + range) / (range * 2)) * w;
    const bands: [number, string][] = [
      [TIMING_WINDOWS.good, THEME.judgment.good],
      [TIMING_WINDOWS.great, THEME.judgment.great],
      [TIMING_WINDOWS.perfect, THEME.judgment.perfect],
      [TIMING_WINDOWS.marvelous, THEME.judgment.marvelous],
    ];
    for (const [win, color] of bands) {
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.07;
      ctx.fillRect(x(-win), 0, x(win) - x(-win), h);
    }
    ctx.globalAlpha = 1;
    bins.forEach((c, i) => {
      const ms = i * binMs - range + binMs / 2;
      const abs = Math.abs(ms);
      const color = abs <= TIMING_WINDOWS.marvelous ? THEME.judgment.marvelous : abs <= TIMING_WINDOWS.perfect ? THEME.judgment.perfect : abs <= TIMING_WINDOWS.great ? THEME.judgment.great : THEME.judgment.good;
      const bh = (c / max) * (h - 18);
      ctx.fillStyle = color;
      ctx.fillRect(x(i * binMs - range) + 1, h - 14 - bh, (w / bins.length) - 2, bh);
    });
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillRect(x(0) - 0.5, 0, 1, h - 14);
    ctx.font = '600 11px "Chakra Petch", system-ui, sans-serif';
    ctx.fillStyle = THEME.text.muted;
    ctx.textAlign = 'center';
    for (const ms of [-135, -90, -45, 0, 45, 90, 135]) ctx.fillText(`${ms > 0 ? '+' : ''}${ms}`, Math.min(w - 14, Math.max(14, x(ms))), h - 2);
    ctx.textAlign = 'left';
    ctx.fillText('EARLY', 6, 12);
    ctx.textAlign = 'right';
    ctx.fillText('LATE', w - 6, 12);
  }

  /** Run map: chart density, where each error happened, and the life line on the same time axis */
  private drawLife(r: ResultsData): void {
    const { ctx, w, h } = fitCanvas(this.root.querySelector('.res-life') as HTMLCanvasElement);
    const st = chartStats(r.chart);
    const span = Math.max(1, st.endMs - st.startMs);
    const x = (t: number) => Math.max(0, Math.min(w, ((t - st.startMs) / span) * w));

    const max = Math.max(8, ...st.density);
    ctx.beginPath();
    ctx.moveTo(0, h);
    st.density.forEach((d, i) => ctx.lineTo((i / Math.max(1, st.density.length - 1)) * w, h - (d / max) * (h - 4)));
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fillStyle = 'rgba(160, 140, 255, 0.16)';
    ctx.fill();

    const COLORS: Record<string, string> = { miss: THEME.judgment.miss, ng: THEME.judgment.miss, mine: THEME.mine, boo: THEME.judgment.boo, good: THEME.judgment.good };
    for (const e of r.errors) {
      const tall = e.kind === 'miss' || e.kind === 'ng' || e.kind === 'mine';
      ctx.fillStyle = COLORS[e.kind]!;
      ctx.globalAlpha = tall ? 0.95 : 0.6;
      ctx.fillRect(Math.round(x(e.time)) - 1, tall ? 0 : h * 0.4, 2, tall ? h : h * 0.6);
    }
    ctx.globalAlpha = 1;
    if (r.held) drawHeld(ctx, r.held.run, x, w);

    const pts = r.lifeHistory;
    if (pts.length < 2) return;
    ctx.beginPath();
    pts.forEach((p, i) => {
      const y = h - (p.life / 100) * (h - 4) - 2;
      if (i) ctx.lineTo(x(p.time), y);
      else ctx.moveTo(x(p.time), y);
    });
    ctx.strokeStyle = THEME.accent.success;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
}
