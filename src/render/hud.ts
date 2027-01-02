import type { JudgmentGrade, HoldGrade, Song, Chart, Held, HeldGrade, LetterGrade } from '../types';
import { JUDGMENT_GRADES, TIMING_WINDOWS } from '../types';
import { JUDGMENT_LABEL, THEME } from './theme';
import { escapeHtml, fitCanvas } from '../ui/dom';
import { HELD_GRADES, heldClock, heldUntil, outlasts } from '../core/held';
import { DRILL_JUDGMENT, type DrillGrade, type Slip } from '../core/drill';
import { assetUrl } from '../core/loader';

// ============================================================================
// DOM HUD over the WebGL stage: crisp text, animated with WAAPI (compositor
// only: transform/opacity). Updates touch the DOM only when a value changes.
// ============================================================================

export interface OpponentView {
  id: string;
  name: string;
  health: number;
  combo: number;
  score: number;
  isAlive: boolean;
  placement?: number;
}

export type ComboLamp = 'marvelous' | 'perfect' | 'great' | null;

export interface HudFrame {
  life: number;
  score: number;
  percentage: number;
  combo: number;
  /** Highest full-combo tier still alive so far, or null once broken */
  lamp?: ComboLamp;
  progress: number;
  elapsedMs: number;
  totalMs: number;
  bpm: number;
  counts: Record<JudgmentGrade, number>;
  holds: Record<HoldGrade, number>;
  opponents: OpponentView[];
  /** Pacemaker: points ahead (+) or behind (−) the reference */
  pace: { label: string; delta: number } | null;
  /**
   * What the run can still end with, every arrow left a Marvelous. `lost`: where each better grade went; `heldTo`: the
   * last arrow judged, so how far `grade` has been held; `best`: how far it ever was; `end`: the last arrow of the chart
   */
  possible?: { grade: LetterGrade; score: number; lost: Held; heldTo: number; best: Held; end: number } | null;
  /**
   * Hold drill, in place of the score: how long the grade has been held, real ms, and the longest ever (0: none yet).
   * `passed`: the last checkpoint, 0..1 on the song meter
   */
  drill?: { grade: DrillGrade; ms: number; best: number; tries: number; passed: number } | null;
  /** Hidden practice, in place of the score too: how long before their time arrows vanish, real ms, and the longest ever (0: none yet) */
  hidden?: { ms: number; best: number; beaten: boolean } | null;
}

const ERROR_TICKS = 40;
/** A slip's number stays this long: over the stop and the way back, and off the lanes before the first arrow */
const SLIP_MS = 1300;
const ERROR_BANDS: readonly [number, string][] = [
  [TIMING_WINDOWS.good, THEME.judgment.good],
  [TIMING_WINDOWS.great, THEME.judgment.great],
  [TIMING_WINDOWS.perfect, THEME.judgment.perfect],
  [TIMING_WINDOWS.marvelous, THEME.judgment.marvelous],
];
const fmtClock = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

export class Hud {
  readonly root: HTMLElement;
  private el: Record<string, HTMLElement> = {};
  private last: Record<string, string | number> = {};
  private errorCanvas: HTMLCanvasElement;
  private errorCtx: CanvasRenderingContext2D;
  private errorSize = { w: 240, h: 18 };
  private errorTicks: { offset: number; grade: JudgmentGrade; at: number }[] = [];
  private errorDirty = true;
  private lastErrorDraw = 0;
  private judgmentAnim: Animation | null = null;
  private comboAnim: Animation | null = null;
  /** Fading animations hold their end state (fill: forwards): cancel before showing again */
  private comboFade: Animation | null = null;
  private fastslowFade: Animation | null = null;
  private readonly reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'hud hidden';
    this.root.innerHTML = `
      <div class="hud-top">
        <div class="hud-life"><div class="hud-life-ghost"></div><div class="hud-life-fill"></div><div class="hud-life-glint"></div><span class="hud-life-label">LIFE</span></div>
        <div class="hud-meter"><div class="hud-meter-fill"></div><i class="hud-meter-mark"></i><span class="hud-time"></span></div>
      </div>
      <aside class="hud-left">
        <div class="hud-song">
          <div class="hud-banner"></div>
          <div class="hud-song-meta">
            <div class="hud-title"></div>
            <div class="hud-artist"></div>
            <div class="hud-chart"><span class="hud-diff"></span><span class="hud-bpm"></span></div>
          </div>
        </div>
        <ul class="hud-counts">
          ${(['marvelous', 'perfect', 'great', 'good', 'boo', 'miss'] as JudgmentGrade[])
            .map((g) => `<li style="--c: var(--judge-${g})"><span>${JUDGMENT_LABEL[g]}</span><b data-count="${g}">0</b></li>`)
            .join('')}
          <li style="--c: var(--accent-success)"><span>OK</span><b data-count="ok">0</b></li>
        </ul>
      </aside>
      <aside class="hud-right">
        <div class="hud-score-label">SCORE</div>
        <div class="hud-score">0</div>
        <div class="hud-pct">0.00%</div>
        <div class="hud-pace"><span class="hud-pace-label"></span><b class="hud-pace-delta"></b></div>
        <div class="hud-possible hidden">
          <span class="hud-possible-label">STILL POSSIBLE</span>
          <div class="hud-possible-grade"><b></b><span></span></div>
          <div class="hud-held"><i class="hud-held-bar"><i></i></i><span class="hud-held-text"></span></div>
          <div class="hud-held-lost"></div>
        </div>
        <div class="hud-opponents"></div>
      </aside>
      <div class="hud-center">
        <div class="hud-judgment"><span class="hud-judgment-text"></span><span class="hud-fastslow"></span></div>
        <div class="hud-combo"><span class="hud-combo-num"></span><span class="hud-combo-label">COMBO</span></div>
        <canvas class="hud-error" width="360" height="28"></canvas>
      </div>
      <div class="hud-banner-msg"></div>
      <div class="hud-badge hidden"></div>
      <div class="hud-keys hidden"></div>
    `;
    parent.appendChild(this.root);
    const q = (s: string) => this.root.querySelector(s) as HTMLElement;
    this.el = {
      lifeFill: q('.hud-life-fill'),
      life: q('.hud-life'),
      banner: q('.hud-banner'),
      title: q('.hud-title'),
      artist: q('.hud-artist'),
      diff: q('.hud-diff'),
      bpm: q('.hud-bpm'),
      score: q('.hud-score'),
      pct: q('.hud-pct'),
      opponents: q('.hud-opponents'),
      center: q('.hud-center'),
      judgment: q('.hud-judgment'),
      judgmentText: q('.hud-judgment-text'),
      fastslow: q('.hud-fastslow'),
      combo: q('.hud-combo'),
      comboNum: q('.hud-combo-num'),
      progressFill: q('.hud-meter-fill'),
      meterMark: q('.hud-meter-mark'),
      time: q('.hud-time'),
      message: q('.hud-banner-msg'),
      badge: q('.hud-badge'),
      keys: q('.hud-keys'),
      pace: q('.hud-pace'),
      possible: q('.hud-possible'),
      possibleLabel: q('.hud-possible-label'),
      possibleGrade: q('.hud-possible-grade b'),
      possibleScore: q('.hud-possible-grade span'),
      held: q('.hud-held'),
      heldBar: q('.hud-held-bar i'),
      heldText: q('.hud-held-text'),
      heldLost: q('.hud-held-lost'),
      paceLabel: q('.hud-pace-label'),
      paceDelta: q('.hud-pace-delta'),
      lifeGhost: q('.hud-life-ghost'),
    };
    this.root.querySelectorAll<HTMLElement>('[data-count]').forEach((e) => (this.el[`count-${e.dataset.count}`] = e));
    this.errorCanvas = q('.hud-error') as unknown as HTMLCanvasElement;
    this.errorCtx = this.errorCanvas.getContext('2d')!;
  }

  /** `badge`: AUTOPLAY / PRACTICE / rate, empty for a normal run */
  show(song: Song, chart: Chart, badge: string): void {
    this.root.classList.remove('hidden');
    this.last = {};
    this.errorTicks = [];
    this.errorDirty = true;
    this.lastErrorDraw = 0;
    this.el.title!.textContent = song.title;
    this.el.artist!.textContent = song.artist;
    this.el.diff!.textContent = `${chart.difficulty.toUpperCase()} ${chart.level}`;
    this.el.diff!.dataset.diff = chart.difficulty;
    const banner = assetUrl(song.basePath, song.banner);
    this.el.banner!.style.backgroundImage = banner ? `url("${banner}")` : '';
    this.el.badge!.textContent = badge;
    this.el.badge!.classList.toggle('hidden', !badge);
    this.comboFade?.cancel();
    this.fastslowFade?.cancel();
    this.el.judgmentText!.textContent = '';
    this.el.fastslow!.textContent = '';
    this.el.combo!.style.opacity = '0';
    this.el.message!.innerHTML = '';
    requestAnimationFrame(() => {
      const { ctx, w, h } = fitCanvas(this.errorCanvas);
      this.errorCtx = ctx;
      this.errorSize = { w, h };
      this.errorDirty = true;
      this.drawErrorBar(performance.now());
    });
  }

  hide(): void {
    this.root.classList.add('hidden');
  }

  /** Jukebox or review controls, kept across songs. Null clears them. */
  setKeys(html: string | null): void {
    this.el.keys!.innerHTML = html ?? '';
    this.el.keys!.classList.toggle('hidden', !html);
  }

  /** Update the mode badge mid-run (e.g. Auto-sync live offset updates) */
  setBadge(badge: string, pulse = false): void {
    const el = this.el.badge!;
    el.textContent = badge;
    el.classList.toggle('hidden', !badge);
    if (pulse && badge) {
      el.animate?.(
        [{ transform: 'translateX(-50%) scale(1.12)', filter: 'brightness(1.6)' }, { transform: 'translateX(-50%) scale(1)', filter: 'brightness(1)' }],
        { duration: 280, easing: 'ease-out' }
      );
    }
  }

  setFocus(on: boolean): void {
    this.root.classList.toggle('focus', on);
  }

  /** Align the center column with the playfield */
  layout(receptorY: number, laneSpan: [number, number], tilted: boolean): void {
    const c = this.el.center!;
    c.style.left = `${((laneSpan[0] + laneSpan[1]) / 2) * 100}%`;
    // Receptors near the bottom (Highway or 2D Downscroll): keep judgment & combo in the upper-middle field
    c.style.top = tilted ? '24%' : receptorY > 0.5 ? '28%' : `${Math.min(0.62, receptorY + 0.3) * 100}%`;
    this.root.classList.toggle('tilted', tilted);
    this.root.style.setProperty('--lane-left', `${laneSpan[0] * 100}%`);
    this.root.style.setProperty('--lane-right', `${(1 - laneSpan[1]) * 100}%`);
  }

  private set(key: string, value: string | number, apply: (v: string | number) => void): void {
    if (this.last[key] === value) return;
    this.last[key] = value;
    apply(value);
  }

  /** No text that jumps about: Focus and Night, or the system's reduced motion */
  private get still(): boolean {
    return this.root.classList.contains('focus') || this.reducedMotion?.matches === true;
  }

  update(f: HudFrame): void {
    const life = Math.round(f.life * 2) / 2;
    const lost = Number(this.last.life ?? life) - life;
    this.set('life', life, () => {
      this.el.lifeFill!.style.transform = `scaleX(${life / 100})`;
      this.el.life!.dataset.state = life >= 100 ? 'full' : life < 25 ? 'danger' : 'normal';
      // What was just lost stays lit a moment, then drains: how much it cost, seen without reading the bar
      this.el.lifeGhost!.classList.toggle('draining', lost > 0);
      this.el.lifeGhost!.style.transform = `scaleX(${life / 100})`;
    });
    this.set('score', f.score, () => (this.el.score!.textContent = f.score.toLocaleString('en-US')));
    const pct100 = Math.round(f.percentage * 100);
    this.set('pct', pct100, () => (this.el.pct!.textContent = `${(pct100 / 100).toFixed(2)}%`));
    this.set('bpm', Math.round(f.bpm), (v) => (this.el.bpm!.textContent = `${v} BPM`));
    this.set('progress', Math.round(f.progress * 400), () => (this.el.progressFill!.style.transform = `scaleX(${Math.max(0, Math.min(1, f.progress))})`));
    const elapsedSec = Math.max(0, Math.floor(f.elapsedMs / 1000));
    const totalSec = Math.max(0, Math.floor(f.totalMs / 1000));
    this.set('time', elapsedSec * 65536 + totalSec, () => (this.el.time!.textContent = `${fmtClock(elapsedSec)} / ${fmtClock(totalSec)}`));
    for (let i = 0; i < JUDGMENT_GRADES.length; i++) {
      const g = JUDGMENT_GRADES[i]!;
      this.set(`c-${g}`, f.counts[g], (v) => (this.el[`count-${g}`]!.textContent = String(v)));
    }
    this.set('c-ok', f.holds.ok, (v) => (this.el['count-ok']!.textContent = String(v)));
    if (f.lamp !== undefined) {
      this.set('lamp', f.lamp ?? 'none', (v) => (this.el.combo!.dataset.lamp = String(v)));
    }

    const oppKey = f.opponents.length ? f.opponents.map((o) => `${o.id}:${Math.round(o.health)}:${o.combo}:${o.isAlive}`).join('|') : '';
    this.set('opp', oppKey, () => {
      if (f.opponents.length === 0) {
        this.el.opponents!.innerHTML = '';
        return;
      }
      this.el.opponents!.innerHTML = [...f.opponents]
        .sort((a, b) => Number(b.isAlive) - Number(a.isAlive) || b.score - a.score)
        .map(
          (o) => `<div class="hud-opp ${o.isAlive ? '' : 'out'}">
            <span class="hud-opp-name">${escapeHtml(o.name)}</span>
            <span class="hud-opp-combo">${o.isAlive ? `${o.combo}x` : `#${o.placement ?? '-'}`}</span>
            <div class="hud-opp-life"><i style="transform:scaleX(${Math.max(0, o.health) / 100})"></i></div>
          </div>`
        )
        .join('');
    });

    const pace = f.pace ? `${f.pace.label}|${Math.round(f.pace.delta / 10) * 10}` : '';
    this.set('pace', pace, () => {
      this.el.pace!.classList.toggle('hidden', !f.pace);
      if (!f.pace) return;
      const d = Math.round(f.pace.delta / 10) * 10;
      this.el.paceLabel!.textContent = `vs ${f.pace.label}`;
      this.el.paceDelta!.textContent = `${d >= 0 ? '+' : '−'}${Math.abs(d).toLocaleString('en-US')}`;
      this.el.pace!.dataset.side = d >= 0 ? 'ahead' : 'behind';
    });

    this.set('possible-on', f.drill ? 2 : f.hidden ? 3 : f.possible ? 1 : 0, (on) => {
      this.el.possible!.classList.toggle('hidden', on === 0);
      this.root.classList.toggle('drill', on === 2);
      this.root.classList.toggle('blind', on === 3);
      this.el.possibleLabel!.textContent = f.drill ? `HOLD ${JUDGMENT_LABEL[DRILL_JUDGMENT[f.drill.grade].keeps]}` : f.hidden ? 'HIDDEN FOR' : 'STILL POSSIBLE';
    });
    if (f.drill) this.updateDrill(f.drill);
    else if (f.hidden) this.updateHidden(f.hidden);
    else if (f.possible) this.updatePossible(f.possible);
    this.drawErrorBar(performance.now());
  }

  private updateDrill(d: NonNullable<HudFrame['drill']>): void {
    this.set('drill-grade', d.grade, () => {
      this.el.possibleGrade!.textContent = this.el.possibleGrade!.dataset.grade = this.el.held!.dataset.grade = d.grade;
      this.el.heldLost!.innerHTML = '';
    });
    this.set('drill-passed', d.passed, () => (this.el.meterMark!.style.left = `${Math.max(0, d.passed) * 100}%`));
    this.set('drill-tries', d.tries, () => (this.el.possibleScore!.textContent = `try ${d.tries}`));
    // Under a second there is no clock to show, nor much to beat
    const first = d.best < 1000;
    const beaten = !first && d.ms > d.best;
    this.set('drill-held', `${heldClock(d.ms)}|${heldClock(d.best)}|${beaten ? 1 : 0}`, () => {
      this.el.held!.dataset.state = beaten ? 'beaten' : first ? 'first' : 'chasing';
      this.el.heldText!.textContent = `held ${heldClock(d.ms)}${beaten ? ' · NEW BEST' : first ? '' : ` · best ${heldClock(d.best)}`}`;
    });
    const share = first ? 0 : Math.min(1, d.ms / d.best);
    this.set('drill-bar', Math.round(share * 200), () => (this.el.heldBar!.style.transform = `scaleX(${share})`));
  }

  private updateHidden(h: NonNullable<HudFrame['hidden']>): void {
    this.set('hidden-ms', h.ms, () => {
      const el = this.el.possibleGrade!;
      el.textContent = `${Math.round(h.ms)} ms`;
      delete el.dataset.grade;
      this.el.possibleScore!.textContent = '';
      this.el.heldLost!.innerHTML = '';
      el.animate?.([{ opacity: 0.15 }, { opacity: 1 }], { duration: 250, easing: 'ease-out' });
    });
    this.set('hidden-best', `${h.best}|${h.beaten ? 1 : 0}`, () => {
      delete this.el.held!.dataset.grade;
      // No bar: there is nothing to fill
      this.el.held!.dataset.state = h.beaten ? 'beaten' : 'first';
      this.el.heldText!.textContent = h.best ? `${h.beaten ? 'NEW BEST' : 'best'} ${Math.round(h.best)} ms` : '';
    });
  }

  /** Hold drill: by how much the arrow that cost the grade was off. Gone before the next one is due */
  slip(s: Slip): void {
    const what = { late: 'LATE', early: 'EARLY', missed: 'MISSED', freeze: 'LET GO', mine: 'MINE' }[s.kind];
    const el = document.createElement('div');
    el.className = 'hud-slip';
    el.dataset.kind = s.kind;
    el.innerHTML = s.ms ? `<b>${Math.round(s.ms)} ms</b><span>${what}</span>` : `<b>${what}</b>`;
    this.el.message!.appendChild(el);
    this.root.classList.add('slipped');
    const done = () => {
      el.remove();
      this.root.classList.remove('slipped');
    };
    el.animate([{ opacity: 1 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }], { duration: SLIP_MS, fill: 'forwards' }).finished.then(done, done);
  }

  /** Nothing here asks to be read in a stream: a grade, how far it has been held, and a bar that fills toward the best of it */
  private updatePossible(p: NonNullable<HudFrame['possible']>): void {
    this.set('possible', p.grade, () => {
      const g = this.el.possibleGrade!;
      g.textContent = g.dataset.grade = this.el.held!.dataset.grade = p.grade;
      g.animate?.([{ opacity: 0.15 }, { opacity: 1 }], { duration: 250, easing: 'ease-out' });
      this.el.heldLost!.innerHTML = HELD_GRADES.filter((l) => p.lost[l] !== undefined && l !== p.grade)
        .map((l) => `<span><b data-grade="${l}">${l}</b> ${heldUntil(p.lost[l]!)}</span>`)
        .join('');
    });
    this.set('possible-score', p.score, () => (this.el.possibleScore!.textContent = p.score.toLocaleString('en-US')));
    const best = p.best[p.grade as HeldGrade];
    const beaten = outlasts(p.heldTo, best);
    this.set('held', `${p.grade}|${heldClock(p.heldTo)}|${beaten ? 1 : 0}`, () => {
      this.el.held!.dataset.state = beaten ? 'beaten' : best === undefined ? 'first' : 'chasing';
      this.el.heldText!.textContent = `held ${heldClock(p.heldTo)}${beaten ? ' · NEW BEST' : best === undefined ? '' : ` · best ${best === Infinity ? 'to the end' : heldClock(best)}`}`;
    });
    const share = best === undefined ? 0 : Math.min(1, p.heldTo / Math.max(1, Math.min(best, p.end)));
    this.set('held-bar', Math.round(share * 200), () => (this.el.heldBar!.style.transform = `scaleX(${share})`));
  }

  judgment(grade: JudgmentGrade, offset: number, combo: number, showMs = false, lamp?: ComboLamp): void {
    const t = this.el.judgmentText!;
    t.textContent = JUDGMENT_LABEL[grade];
    t.dataset.grade = grade;
    const fs = this.el.fastslow!;
    this.fastslowFade?.cancel();
    this.fastslowFade = null;
    if (grade !== 'miss' && (grade !== 'marvelous' || showMs)) {
      const ms = Math.round(Math.abs(offset));
      fs.textContent = showMs ? `${offset < 0 ? '−' : '+'}${ms} ms` : offset < 0 ? `FAST ${ms}` : `SLOW ${ms}`;
      fs.dataset.side = ms === 0 ? 'center' : offset < 0 ? 'fast' : 'slow';
    } else {
      fs.textContent = '';
    }
    // Pure transform + opacity (compositor-only, no filter surface re-rasterization); reuse the single Animation instance
    if (!this.judgmentAnim) {
      this.judgmentAnim =
        this.el.judgment!.animate?.(
          [
            { transform: 'scale(1.36)', opacity: 1 },
            { transform: 'scale(1)', opacity: 1, offset: 0.12 },
            { transform: 'scale(1)', opacity: 1, offset: 0.75 },
            { transform: 'scale(0.96)', opacity: 0 },
          ],
          { duration: 900, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards' }
        ) ?? null;
    } else {
      this.judgmentAnim.currentTime = 0;
      this.judgmentAnim.play();
    }
    if (grade !== 'miss') {
      this.errorTicks.push({ offset, grade, at: performance.now() });
      if (this.errorTicks.length > ERROR_TICKS) this.errorTicks.shift();
      this.errorDirty = true;
    }
    this.combo(combo, lamp);
  }

  combo(combo: number, lamp?: ComboLamp): void {
    const c = this.el.combo!;
    if (lamp !== undefined) c.dataset.lamp = lamp ?? 'none';
    if (combo < 4) {
      // The number stays: after a break it is still falling
      c.style.opacity = '0';
      return;
    }
    this.comboFade?.cancel();
    this.comboFade = null;
    c.style.opacity = '1';
    this.el.comboNum!.textContent = String(combo);
    c.dataset.tier = combo >= 500 ? '3' : combo >= 200 ? '2' : combo >= 100 ? '1' : '0';
    if (!this.comboAnim) {
      this.comboAnim = this.el.comboNum!.animate?.([{ transform: 'scale(1.18)' }, { transform: 'scale(1)' }], { duration: 140, easing: 'ease-out' }) ?? null;
    } else {
      this.comboAnim.currentTime = 0;
      this.comboAnim.play();
    }
  }

  /** `lost`: how high the combo was; `weight` 0..1: a heavy one falls farther and longer, tumbling */
  comboBreak(lost: number, weight: number): void {
    const f = this.still ? 0 : weight;
    this.comboFade?.cancel();
    this.el.comboNum!.textContent = String(lost);
    this.comboFade = this.el.combo!.animate(
      [
        { transform: 'translateY(0)', opacity: 1 },
        { transform: `translateY(${30 + 110 * f}px) rotate(${(22 * f * (Math.random() * 2 - 1)).toFixed(1)}deg)`, opacity: 0 },
      ],
      { duration: 350 + 350 * f, easing: 'cubic-bezier(.5,0,1,.7)', fill: 'forwards' }
    );
  }

  holdResult(grade: HoldGrade): void {
    if (grade === 'ng') {
      this.el.fastslow!.textContent = 'N.G.';
      this.el.fastslow!.dataset.side = 'ng';
      this.fastslowFade?.cancel();
      this.fastslowFade = this.el.fastslow!.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 700, fill: 'forwards' });
    }
  }

  /** Big centered message: READY / GO / FULL COMBO / FAILED / CLEARED */
  message(text: string, variant: string, durationMs = 1100): void {
    const m = this.el.message!;
    const node = document.createElement('div');
    node.className = `hud-msg hud-msg-${variant}`;
    node.textContent = text;
    node.dataset.text = text;
    m.appendChild(node);
    node
      .animate(
        [
          { transform: 'scale(2.2) skewX(-8deg)', opacity: 0, letterSpacing: '0.6em' },
          { transform: 'scale(1) skewX(-8deg)', opacity: 1, letterSpacing: '0.08em', offset: 0.15 },
          { transform: 'scale(1.04) skewX(-8deg)', opacity: 1, offset: 0.8 },
          { transform: 'scale(1.1) skewX(-8deg)', opacity: 0 },
        ],
        { duration: durationMs, easing: 'cubic-bezier(.2,.9,.2,1)', fill: 'forwards' }
      )
      .finished.then(() => node.remove())
      .catch(() => node.remove());
  }

  /** `quit`: what Esc does from here (song select by default; an arcade game says where it leads, and has no restart) */
  showPause(visible: boolean, multiplayer: boolean, quit?: string): void {
    let p = this.root.querySelector('.hud-pause') as HTMLElement | null;
    if (!visible) {
      p?.remove();
      return;
    }
    if (p) return;
    p = document.createElement('div');
    p.className = 'hud-pause';
    p.innerHTML = `<div class="hud-pause-card">
      <h2>PAUSED</h2>
      <p><kbd>Enter</kbd> resume after a 3-2-1${multiplayer ? '' : ', right where you stopped'}</p>
      ${multiplayer || quit ? '' : '<p><kbd>R</kbd> restart from the top</p>'}
      <p><kbd>Esc</kbd> ${quit ?? 'quit to song select'}</p>
    </div>`;
    this.root.appendChild(p);
  }

  private drawErrorBar(now: number): void {
    const ctx = this.errorCtx;
    if (!ctx) return;
    while (this.errorTicks.length > 0 && now - this.errorTicks[0]!.at > 4000) {
      this.errorTicks.shift();
      this.errorDirty = true;
    }
    if (!this.errorDirty) {
      if (this.errorTicks.length === 0 || now - this.lastErrorDraw < 33) return;
    }
    this.errorDirty = false;
    this.lastErrorDraw = now;

    const { w, h } = this.errorSize;
    const range = TIMING_WINDOWS.good;
    const x = (ms: number) => w / 2 + (ms / range) * (w / 2 - 4);
    ctx.clearRect(0, 0, w, h);
    for (let i = 0; i < ERROR_BANDS.length; i++) {
      const [win, color] = ERROR_BANDS[i]!;
      ctx.globalAlpha = 0.18;
      ctx.fillStyle = color;
      ctx.fillRect(x(-win), h / 2 - 3, x(win) - x(-win), 6);
    }
    let recentSum = 0;
    let recentCount = 0;
    const recentFrom = Math.max(0, this.errorTicks.length - 15);
    for (let i = 0; i < this.errorTicks.length; i++) {
      const t = this.errorTicks[i]!;
      const age = (now - t.at) / 4000;
      if (age > 1) continue;
      ctx.globalAlpha = 1 - age;
      ctx.fillStyle = THEME.judgment[t.grade];
      ctx.fillRect(x(Math.max(-range, Math.min(range, t.offset))) - 1, 2, 2, h - 4);
      if (i >= recentFrom) {
        recentSum += t.offset;
        recentCount++;
      }
    }
    // running mean
    if (recentCount > 3) {
      const mean = recentSum / recentCount;
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#ffffff';
      const mx = x(mean);
      ctx.beginPath();
      ctx.moveTo(mx - 5, 0);
      ctx.lineTo(mx + 5, 0);
      ctx.lineTo(mx, 6);
      ctx.fill();
    }
    ctx.globalAlpha = 0.6;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(w / 2 - 0.5, 0, 1, h);
    ctx.globalAlpha = 1;
  }
}
