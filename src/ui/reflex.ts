import { audio } from '../audio';
import type { JudgmentGrade, Settings, InputSource } from '../types';
import type { Stage } from '../render/stage';
import type { FreeArrow } from '../render/playfield';
import { input, type InputManager } from '../input';
import {
  ReflexSession,
  REFLEX_TRIALS,
  WARMUP_TRIALS,
  DAY_PARTS,
  bestRun,
  byDayPart,
  summarize,
  targetBox,
  targetIn,
  usual,
  type ReflexEvent,
  type ReflexRun,
} from '../core/reflex';
import { getReflexRuns, saveReflexRun } from './storage';

// ============================================================================
// Reflex drill screen (Q on song select, or ?reflex). No lanes, no receptors:
// one neon arrow at a time pops up somewhere in its quarter of the screen
// (← ↓ ↑ →, the lane order), the player presses its direction. Each run opens
// with warm-up arrows, announced on screen as such: they count for nothing.
// Rules and numbers are in core/reflex.ts; this screen draws them (the
// stage's playfield in free mode) and keeps the runs.
//
// The arrow counts as shown from the rAF timestamp of the frame that draws it,
// the press at its event timestamp. The gap between the two also holds the
// display and input latency of this setup: tens of ms that stay the same from
// one run to the next on the same screen and controller, so runs compare with
// each other, per input, and not with anyone else's numbers.
// ============================================================================

/** After a run, ↑ starts the next one only after this long: the last stomp on a pad must not */
const START_LOCK_MS = 1000;
/** A bar reaches full height at this time: reactions sit around 200-400 ms */
const BAR_FULL_MS = 500;
const RECENT_ROWS = 4;
/** Arrow size, in lane units (a note is 1) */
const ARROW_SCALE = 1.25;
/** Its width on screen, bevel and pop included: kept inside its column */
const ARROW_WIDTH = 1.2 * ARROW_SCALE;
/** Kept clear around the box: half an arrow and its pop */
const EDGE_MARGIN = 0.9;
/** Top of the screen kept for the progress bar */
const HUD_SHARE = 0.14;
const LANE_ARROWS = ['←', '↓', '↑', '→'];
const SOURCE_LABEL: Record<InputSource, string> = { keyboard: 'Keyboard', gamepad: 'Pad' };
const when = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export type ReflexStage = Pick<Stage, 'playfield' | 'background' | 'size' | 'render' | 'setPerspective' | 'setFocus' | 'freeArea' | 'worldToScreen'>;
export type ReflexInput = Pick<InputManager, 'start' | 'stop' | 'drain' | 'pollGamepads'>;

export interface ReflexCallbacks {
  onClose: () => void;
}

const ms = (v: number | null): string => (v === null || !Number.isFinite(v) ? '—' : `${Math.round(v)}`);

export class ReflexScreen {
  private readonly root: HTMLElement;
  private visible = false;
  private raf = 0;
  private settings: Settings | null = null;
  private session: ReflexSession | null = null;
  /** The lit arrow and the frame it appeared on */
  private target: { lane: number; x: number; y: number; at: number } | null = null;
  private lastFrame = 0;
  /** When the card came up: see START_LOCK_MS */
  private cardAt = 0;
  /** Usual median on the last run's input: a hit under it bursts brighter */
  private reference: number | null = null;
  private result: { run: ReflexRun; first: boolean; previousBest: number | null; usual: number | null } | null = null;
  private notice = '';

  constructor(
    parent: HTMLElement,
    private readonly stage: ReflexStage,
    private readonly cb: ReflexCallbacks,
    private readonly lanes: ReflexInput = input,
    private readonly now: () => number = () => performance.now(),
    private readonly random: () => number = Math.random
  ) {
    this.root = document.createElement('div');
    this.root.className = 'reflex hidden';
    this.root.innerHTML = `
      <header class="reflex-hud">
        <div class="reflex-phase"></div>
        <div class="reflex-bars">${'<i></i>'.repeat(REFLEX_TRIALS)}</div>
        <div class="reflex-line"></div>
      </header>
      <div class="reflex-zones">${'<i></i>'.repeat(3)}</div>
      <div class="reflex-pop"></div>
      <div class="reflex-card glass"></div>`;
    parent.appendChild(this.root);
  }

  get running(): boolean {
    return this.session !== null;
  }

  show(settings: Settings): void {
    this.settings = settings;
    this.visible = true;
    this.session = null;
    this.target = null;
    this.result = null;
    this.notice = '';
    this.stage.setPerspective(settings.perspective, true);
    this.stage.setFocus(settings.effects !== 'full');
    audio.stopPreview(150);
    audio.stopMenuMusic(300);
    this.lanes.start();
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('resize', this.layout);
    document.addEventListener('visibilitychange', this.onBlur);
    this.root.classList.remove('hidden');
    this.layout();
    this.showCard();
    this.lastFrame = this.now();
    cancelAnimationFrame(this.raf);
    const loop = (t: number) => {
      if (!this.visible) return;
      this.frame(t);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  /** One frame at `now` (rAF time): presses first, by their own timestamps, then what the frame shows */
  frame(now: number): void {
    const dt = Math.min(0.1, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this.lanes.pollGamepads();
    for (const e of this.lanes.drain()) {
      if (!e.pressed) continue;
      if (this.session) this.session.press(e.lane, e.timestamp, e.source).forEach((ev) => this.apply(ev, now));
      else if (e.lane === 2 && now - this.cardAt >= START_LOCK_MS) this.start(now);
    }
    const s = this.session;
    if (s) {
      const e = s.tick(now);
      if (e) this.apply(e, now);
      if (s.done) this.finish(s);
    }
    this.draw(now, dt);
  }

  private start(now: number): void {
    const runs = getReflexRuns();
    const last = runs.at(-1);
    this.reference = last ? usual(runs, last.source) : null;
    this.session = new ReflexSession(now);
    this.target = null;
    this.result = null;
    this.notice = '';
    this.root.classList.add('running', 'warming');
    this.root.classList.remove('carded', 'has-result');
    this.setPhase('WARM-UP', 'warm');
    this.resetBars();
    this.updateLine();
    this.pop('', 'idle', null);
    audio.play1('ui-start', { gain: 0.6 });
  }

  /** The box arrows show in: below the progress bar, clear of the edges */
  private box() {
    const { width, height } = this.stage.freeArea();
    const top = height / 2 - height * HUD_SHARE;
    const bottom = -height / 2;
    return targetBox(0, (top + bottom) / 2, width - 2 * EDGE_MARGIN, top - bottom - 2 * EDGE_MARGIN);
  }

  private apply(e: ReflexEvent, now: number): void {
    const pf = this.stage.playfield;
    const t = this.target;
    switch (e.type) {
      case 'onset': {
        const { x, y } = targetIn(this.box(), e.lane, ARROW_WIDTH, this.random);
        this.target = { lane: e.lane, x, y, at: now };
        pf.flashAt(x, y, e.lane);
        return;
      }
      case 'hit': {
        const grade: JudgmentGrade = this.reference !== null && e.ms <= this.reference ? 'marvelous' : 'great';
        if (t) pf.hitAt(t.x, t.y, grade);
        audio.play1('assist-clap', { gain: 0.45 });
        this.pop(`${e.ms}`, 'hit', t);
        break;
      }
      case 'wrong':
        if (t) pf.explodeAt(t.x, t.y);
        audio.play1('combo-break', { gain: 0.5 });
        this.pop('WRONG', 'bad', t);
        break;
      case 'late':
        this.pop('TOO SLOW', 'bad', t);
        break;
      case 'false-start':
        if (t) pf.explodeAt(t.x, t.y);
        audio.play1('mine-explode', { gain: 0.35 });
        this.pop('FALSE START', 'bad', t);
        break;
    }
    this.target = null;
    // The last warm-up arrow is answered: the counted run starts with the next one
    if (e.warmup && e.type !== 'false-start' && this.session && !this.session.warmingUp) {
      this.root.classList.remove('warming');
      this.setPhase('GO!', 'go');
    }
    this.updateBars();
    this.updateLine();
  }

  private setPhase(text: string, kind: 'warm' | 'go'): void {
    const el = this.root.querySelector('.reflex-phase') as HTMLElement;
    el.textContent = text;
    el.dataset.kind = kind;
    el.getAnimations?.().forEach((a) => a.cancel());
    if (kind === 'go')
      el.animate?.(
        [
          { transform: 'scale(1.5)', opacity: 1 },
          { transform: 'scale(1)', opacity: 1, offset: 0.3 },
          { transform: 'scale(1)', opacity: 0 },
        ],
        { duration: 1100, easing: 'ease-out', fill: 'forwards' }
      );
  }

  private finish(s: ReflexSession): void {
    const before = getReflexRuns();
    const run = s.run(Date.now());
    const best = bestRun(before, run.source);
    this.result = {
      run,
      first: !before.some((r) => r.source === run.source),
      previousBest: best ? summarize(best).median : null,
      usual: usual(before, run.source),
    };
    saveReflexRun(run);
    this.session = null;
    this.target = null;
    const m = summarize(run).median;
    const record = !this.result.first && (this.result.previousBest === null || m < this.result.previousBest);
    audio.play1(record ? 'clear-fanfare' : 'ui-select', { gain: 0.7 });
    this.showCard();
  }

  /** Esc or focus lost mid-run: nothing is saved */
  private abort(notice: string): void {
    this.session = null;
    this.target = null;
    this.result = null;
    this.notice = notice;
    this.showCard();
  }

  // --------------------------------------------------------------------------
  // Input
  // --------------------------------------------------------------------------

  private onKey = (e: KeyboardEvent) => {
    if (!this.visible) return;
    if (e.code === 'Escape') {
      e.preventDefault();
      if (this.session) {
        audio.play1('ui-back', { gain: 0.6 });
        this.abort('Run stopped, not saved.');
      } else this.close();
    } else if ((e.code === 'Enter' || e.code === 'Space') && !e.repeat && !this.session) {
      e.preventDefault();
      this.start(this.now());
    }
  };

  private onBlur = () => {
    if (this.session && (document.hidden || !document.hasFocus())) this.abort('The window lost focus: run not saved.');
  };

  close(): void {
    this.visible = false;
    cancelAnimationFrame(this.raf);
    this.session = null;
    this.target = null;
    this.lanes.stop();
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('resize', this.layout);
    document.removeEventListener('visibilitychange', this.onBlur);
    this.root.classList.add('hidden');
    if (this.settings) this.stage.setPerspective(this.settings.perspective);
    audio.play1('ui-back');
    this.cb.onClose();
  }

  // --------------------------------------------------------------------------
  // Drawing
  // --------------------------------------------------------------------------

  private draw(now: number, dt: number): void {
    const { width, height } = this.stage.size;
    // Beat -1: no pulse anywhere. A steady beat would be a rhythm to lean on
    this.stage.background.update({ width, height, time: now / 1000, beat: -1, energy: 0.2, danger: 0, dt });
    const t = this.target;
    // Visible in full from its first frame; it only settles from a slight overshoot
    const arrows: FreeArrow[] = t ? [{ lane: t.lane, x: t.x, y: t.y, scale: ARROW_SCALE * (1 + 0.18 * Math.exp(-(now - t.at) / 45)) }] : [];
    this.stage.playfield.updateFree({ time: now / 1000, dt, arrows });
    this.stage.render(dt);
  }

  /** Faint lines between the four columns, over the box's height */
  private layout = (): void => {
    const b = this.box();
    const [, top] = this.stage.worldToScreen(0, b.cy + b.height / 2);
    const [, bottom] = this.stage.worldToScreen(0, b.cy - b.height / 2);
    this.root.querySelectorAll<HTMLElement>('.reflex-zones i').forEach((line, i) => {
      const [x] = this.stage.worldToScreen(b.cx - b.width / 2 + (b.width / 4) * (i + 1), 0);
      line.style.left = `${x * 100}%`;
      line.style.top = `${top * 100}%`;
      line.style.height = `${(bottom - top) * 100}%`;
    });
  };

  /** Feedback where the arrow was (or mid-screen for a false start before any arrow) */
  private pop(text: string, kind: 'hit' | 'bad' | 'idle', at: { x: number; y: number } | null): void {
    const el = this.root.querySelector('.reflex-pop') as HTMLElement;
    el.textContent = text;
    el.dataset.kind = kind;
    const [sx, sy] = at ? this.stage.worldToScreen(at.x, at.y) : [0.5, 0.5];
    el.style.left = `${sx * 100}%`;
    el.style.top = `${sy * 100}%`;
    el.getAnimations?.().forEach((a) => a.cancel());
    if (kind !== 'idle')
      el.animate?.(
        [
          { transform: 'translate(-50%, -50%) scale(1.25)', opacity: 1 },
          { transform: 'translate(-50%, -90%) scale(1)', opacity: 1, offset: 0.35 },
          { transform: 'translate(-50%, -130%) scale(1)', opacity: 0 },
        ],
        { duration: 650, easing: 'ease-out', fill: 'forwards' }
      );
  }

  private resetBars(): void {
    this.root.querySelectorAll<HTMLElement>('.reflex-bars i').forEach((b) => {
      b.className = '';
      b.style.removeProperty('--h');
    });
  }

  private updateBars(): void {
    const trials = this.session?.trials ?? this.result?.run.trials ?? [];
    const bars = this.root.querySelectorAll<HTMLElement>('.reflex-bars i');
    trials.forEach(([, o], i) => {
      const b = bars[i];
      if (!b) return;
      b.className = typeof o === 'number' ? 'hit' : o;
      b.style.setProperty('--h', `${typeof o === 'number' ? Math.min(1, o / BAR_FULL_MS) : 1}`);
    });
  }

  private updateLine(): void {
    const s = this.session;
    if (!s) return;
    const line = this.root.querySelector('.reflex-line') as HTMLElement;
    if (s.warmingUp) {
      line.innerHTML = `Warm-up <b>${s.warmup.length} / ${WARMUP_TRIALS}</b> · not counted`;
      return;
    }
    const sum = summarize({ trials: s.trials, falseStarts: s.falseStarts });
    const parts = [`${s.trials.length} / ${REFLEX_TRIALS}`, `median <b>${ms(s.trials.length ? sum.median : null)}</b>`];
    if (sum.wrong + sum.late) parts.push(`missed ${sum.wrong + sum.late}`);
    if (sum.falseStarts) parts.push(`false starts ${sum.falseStarts}`);
    line.innerHTML = parts.join(' · ');
  }

  private showCard(): void {
    this.cardAt = this.now();
    this.root.classList.remove('running');
    this.root.classList.add('carded');
    this.root.classList.toggle('has-result', this.result !== null);
    const runs = getReflexRuns();
    const res = this.result;
    const source = res?.run.source ?? runs.at(-1)?.source ?? 'keyboard';
    if (res) this.updateBars();
    else this.resetBars();
    (this.root.querySelector('.reflex-card') as HTMLElement).innerHTML = `
      <section class="reflex-run">${res ? this.runHtml(res) : this.introHtml()}</section>
      <section class="reflex-history">${this.historyHtml(runs, source, res?.run ?? null)}</section>`;
  }

  private introHtml(): string {
    return `
      <h2>Reflex</h2>
      <p class="reflex-lead">One arrow at a time pops up after a random wait, somewhere in its quarter of the screen: ← ↓ ↑ →, left to right, as on the playfield. Press its direction, as fast as you can. ${WARMUP_TRIALS} warm-up arrows to get in the zone, not counted, then ${REFLEX_TRIALS} that count: about a minute. Pressing before it shows is a false start.</p>
      ${this.notice ? `<p class="reflex-notice">${this.notice}</p>` : ''}
      <div class="reflex-actions"><span><kbd>Enter</kbd> or <kbd>↑</kbd> Start</span><span><kbd>Esc</kbd> Back</span></div>`;
  }

  private runHtml(res: NonNullable<ReflexScreen['result']>): string {
    const sum = summarize(res.run);
    const m = sum.median;
    let tag = '';
    if (!Number.isFinite(m)) tag = '<b class="reflex-tag bad">More than half missed: no time</b>';
    else if (res.first) tag = `<b class="reflex-tag">First run on ${SOURCE_LABEL[res.run.source].toLowerCase()}</b>`;
    else if (res.previousBest === null || m < res.previousBest)
      tag = `<b class="reflex-tag best">New best${res.previousBest === null ? '' : ` · ${ms(res.previousBest - m)} ms faster`}</b>`;
    else if (res.usual !== null) {
      const d = Math.round(m - res.usual);
      tag = `<b class="reflex-tag ${d <= 0 ? 'good' : ''}">${d === 0 ? 'Your usual' : `${d < 0 ? '−' : '+'}${Math.abs(d)} ms vs your usual ${ms(res.usual)}`}</b>`;
    }
    return `
      <div class="reflex-median"><span>Median</span><b>${ms(m)}</b><small>ms</small></div>
      ${tag}
      <p class="reflex-sub">Fastest ${ms(sum.fastest)} ms · ${sum.right}/${REFLEX_TRIALS} right${sum.falseStarts ? ` · ${sum.falseStarts} false start${sum.falseStarts > 1 ? 's' : ''}` : ''} · ${SOURCE_LABEL[res.run.source]}</p>
      <ul class="reflex-lanes" title="Median per direction">${sum.perLane.map((v, i) => `<li><small>${LANE_ARROWS[i]}</small>${ms(v)}</li>`).join('')}</ul>
      <p class="reflex-hint">A wrong arrow or a miss counts as the slowest time.</p>
      <div class="reflex-actions"><span><kbd>Enter</kbd> or <kbd>↑</kbd> Again</span><span><kbd>Esc</kbd> Back</span></div>`;
  }

  private historyHtml(runs: ReflexRun[], source: InputSource, current: ReflexRun | null): string {
    const mine = runs.filter((r) => r.source === source);
    if (mine.length === 0) {
      return `<h3>History</h3><p class="reflex-empty">Every run is kept with its date and time, per input. After a few, this shows when you are fastest: morning, afternoon, late at night.</p>`;
    }
    const best = bestRun(mine, source);
    const parts = byDayPart(mine, source);
    const rows = DAY_PARTS.map((p) => {
      const d = parts[p.id];
      return `<li class="${d.runs ? '' : 'none'}" title="${p.from}–${p.to}h"><span>${p.label}</span><b>${ms(d.median)}</b><small>${d.runs} run${d.runs === 1 ? '' : 's'}</small></li>`;
    }).join('');
    const recent = mine
      .slice(-RECENT_ROWS)
      .reverse()
      .map((r) => {
        const cls = [r === best ? 'best' : '', current && r.date === current.date ? 'now' : ''].filter(Boolean).join(' ');
        return `<li class="${cls}"><span>${when.format(r.date)}</span><b>${ms(summarize(r).median)}</b></li>`;
      })
      .join('');
    return `
      <h3>${SOURCE_LABEL[source]} · ${mine.length} run${mine.length === 1 ? '' : 's'} · best <b>${ms(best ? summarize(best).median : null)}</b> ms</h3>
      <ul class="reflex-parts">${rows}</ul>
      <ul class="reflex-recent">${recent}</ul>`;
  }
}
