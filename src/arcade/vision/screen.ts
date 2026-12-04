import { audio } from '../../audio';
import type { Settings } from '../../types';
import type { Stage } from '../../render/stage';
import { NIGHT, THEME } from '../../render/theme';
import { input, type InputManager } from '../../input';
import { dayPartsHtml, emptyHistoryHtml, recentHtml } from '../history';
import { actionsHtml, bigNumberHtml, cardHtml, msText as ms, optionHtml, tagHtml } from '../ui';
import {
  END_REVERSALS,
  LEVELS,
  MAX_DISCARDED,
  MAX_TRIALS,
  MIN_HZ,
  THRESHOLD_REVERSALS,
  UNLOCK_MS,
  VisionAttempt,
  levelOf,
  type StairStep,
  type VisionAnswer,
  type VisionLevelId,
  type VisionView,
} from './rules';
import { bestRun, byDayPartOn, onLevel, round1, unlockedLevel, usual, visionRuns, visionState, type VisionRun } from './records';
import { VisionScene, type VisionColors } from './scene';

// ============================================================================
// Vision screen: the intro / results card, the attempt's loop, the keys.
//
// Each frame: key presses first, by their own event times, then the attempt
// advances to this frame's rAF time, then the scene draws what it says and the
// stage renders, all in the same callback: the frame time the attempt keeps
// for the stimulus is the time of the frame that draws it.
//
// The DOM (progress, question, last display time) only changes when a trial
// starts, when the question opens and after the answers, never on a stimulus
// or mask frame: a layout or paint there could be what makes the frame late.
//
// Keyboard only: answers are untimed, and a pad would add a foot to a test of
// the eye. Pad presses are ignored.
// ============================================================================

const RECENT_ROWS = 4;
/** The ring's star must fit on screen with room for its mask: this much past the radius, world units */
const RING_ROOM = 0.6;

export type VisionStage = Pick<Stage, 'playfield' | 'background' | 'overlay' | 'size' | 'render' | 'setPerspective' | 'setFocus' | 'freeArea'>;
export type VisionInput = Pick<InputManager, 'start' | 'stop' | 'drain'>;

export interface VisionCallbacks {
  /** Esc on the card: the arcade takes the player back to the mosaic (and calls close()) */
  onClose: () => void;
}

interface Result {
  run: VisionRun;
  steps: StairStep[];
  first: boolean;
  previousBest: number | null;
  usual: number | null;
  /** The level this attempt opened, if any */
  unlocked: VisionLevelId | null;
}

export function visionColors(settings: Settings): VisionColors {
  const p = settings.effects === 'night' ? NIGHT : THEME;
  return { stimulus: '#ffffff', lane: p.lane, success: p.accent.success, danger: p.accent.danger, dim: p.text.muted, dot: p.text.secondary, field: p.bg.void };
}

export class VisionScreen {
  private readonly root: HTMLElement;
  private visible = false;
  private raf = 0;
  private settings: Settings | null = null;
  private scene: VisionScene | null = null;
  private attempt: VisionAttempt | null = null;
  /** The attempt's ring radius, world units (null: level 1) */
  private ring: number | null = null;
  private level: VisionLevelId = 1;
  private result: Result | null = null;
  private notice = '';
  /** Last view drawn, to touch the DOM on changes only */
  private lastKey = '';
  private lastFrame = 0;

  constructor(
    parent: HTMLElement,
    private readonly stage: VisionStage,
    private readonly cb: VisionCallbacks,
    private readonly lanes: VisionInput = input,
    private readonly now: () => number = () => performance.now(),
    private readonly random: () => number = Math.random
  ) {
    this.root = document.createElement('div');
    this.root.className = 'vision hidden';
    this.root.innerHTML = `
      <header class="vision-hud"><b class="vision-level"></b><span class="vision-progress"></span></header>
      <div class="vision-prompt"></div>
      <div class="vision-time"></div>
      <div class="arc-card glass"></div>`;
    parent.appendChild(this.root);
  }

  get running(): boolean {
    return this.attempt !== null;
  }

  show(settings: Settings): void {
    this.settings = settings;
    this.visible = true;
    this.attempt = null;
    this.result = null;
    this.notice = '';
    const state = visionState.get();
    this.level = Math.min(state.level, unlockedLevel(visionRuns.all(), state)) as VisionLevelId;
    this.stage.setPerspective(settings.perspective, true);
    this.stage.setFocus(settings.effects !== 'full');
    this.scene?.dispose();
    this.scene = new VisionScene(visionColors(settings));
    this.stage.overlay.add(this.scene.group);
    audio.stopPreview(150);
    audio.stopMenuMusic(300);
    this.lanes.start();
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('resize', this.onResize);
    document.addEventListener('visibilitychange', this.onBlur);
    this.root.classList.remove('hidden');
    this.showCard();
    this.lastFrame = this.now();
    cancelAnimationFrame(this.raf);
    const loop = (t: number) => {
      if (!this.visible) return;
      // A bug in one frame must not freeze the game: the next frame still comes
      try {
        this.frame(t);
      } finally {
        if (this.visible) this.raf = requestAnimationFrame(loop);
      }
    };
    this.raf = requestAnimationFrame(loop);
  }

  /** One frame at `now` (its rAF time): presses, then the attempt, then the drawing */
  frame(now: number): void {
    const dt = Math.min(0.1, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    for (const e of this.lanes.drain()) {
      if (!e.pressed || e.source !== 'keyboard' || !this.attempt) continue;
      const answer = this.attempt.press(e.lane, e.timestamp);
      if (answer) this.onAnswer(answer);
    }
    let view: VisionView = { kind: 'end' };
    const a = this.attempt;
    if (a) {
      view = a.frame(now);
      if (a.end) {
        this.finish(a);
        view = { kind: 'end' };
      } else this.onView(view);
    }
    this.draw(view, now, dt);
  }

  private start(): void {
    const level = levelOf(this.level);
    const area = this.stage.freeArea();
    const ring = level.ring === null ? null : level.ring * area.height;
    if (ring !== null && ring + RING_ROOM > area.width / 2) {
      this.notice = `The window is too narrow for this level's ring: make it wider than it is tall.`;
      this.showCard();
      return;
    }
    this.ring = ring;
    this.scene?.setArea(area.width, area.height);
    this.attempt = new VisionAttempt(level, this.random);
    this.result = null;
    this.notice = '';
    this.lastKey = '';
    visionState.set({ ...visionState.get(), level: this.level });
    this.root.classList.add('running');
    this.root.classList.remove('carded');
    (this.root.querySelector('.vision-level') as HTMLElement).textContent = `Level ${level.id} · ${level.name}`;
    this.setText('.vision-time', '');
    audio.play1('ui-start', { gain: 0.6 });
  }

  /** DOM on view changes; nothing on stimulus and mask frames */
  private onView(view: VisionView): void {
    const key = view.kind === 'answer' ? `answer-${view.ask}` : view.kind;
    if (key === this.lastKey) return;
    this.lastKey = key;
    switch (view.kind) {
      case 'measure':
        this.setText('.vision-progress', 'Measuring the display…');
        this.setPrompt('');
        break;
      case 'fixation':
        this.setPrompt('');
        this.updateProgress();
        break;
      case 'answer':
        this.setPrompt(
          view.ask === 'center'
            ? `<b>Arrow?</b><small>Its direction: ← ↓ ↑ →</small>`
            : `<b>Star?</b><small>Its side: ← left · ↓ bottom · ↑ top · → right</small>`
        );
        break;
      default:
        break;
    }
  }

  private onAnswer(answer: VisionAnswer): void {
    if (answer.type === 'center') {
      audio.play1('ui-move', { gain: 0.4 });
      return;
    }
    audio.play1(answer.success ? 'assist-clap' : 'combo-break', { gain: answer.success ? 0.45 : 0.3 });
    this.setPrompt('');
    const frameMs = this.attempt?.frameMs ?? 0;
    const el = this.root.querySelector('.vision-time') as HTMLElement;
    el.textContent = `${ms(answer.frames * frameMs)} ms`;
    el.dataset.kind = answer.success ? 'ok' : 'miss';
    this.updateProgress();
  }

  private updateProgress(): void {
    const s = this.attempt?.stair;
    if (!s) return;
    this.setText('.vision-progress', `Trial ${Math.min(MAX_TRIALS, s.trials + 1)} · reversals ${s.reversals.length} / ${END_REVERSALS}`);
  }

  private finish(a: VisionAttempt): void {
    this.attempt = null;
    this.ring = null;
    if (a.end === 'refused') {
      this.notice = `This display shows ${Math.round(a.hz ?? 0)} frames a second (measured over 60 frames). Vision needs ${MIN_HZ} or more: a frame would last ${ms(a.frameMs)} ms, too coarse to time a flash. A background tab, battery saving or a busy GPU can cause this.`;
      audio.play1('ui-back', { gain: 0.6 });
      this.showCard();
      return;
    }
    if (a.end === 'dropped') {
      this.notice = `${MAX_DISCARDED} trials had a late frame, so their display time was not what it should have been. Attempt not saved: close other tabs or apps and try again.`;
      audio.play1('ui-back', { gain: 0.6 });
      this.showCard();
      return;
    }
    const stair = a.stair!;
    const frameMs = a.frameMs!;
    const before = visionRuns.all();
    const run: VisionRun = {
      date: Date.now(),
      level: a.level.id,
      refreshMs: frameMs,
      threshold: round1(a.threshold!),
      trials: stair.trials,
      discarded: a.discarded,
      reversals: [...stair.reversals],
      endFrames: stair.endFrames,
      effects: this.settings?.effects ?? 'full',
    };
    const best = bestRun(before, run.level);
    const state = visionState.get();
    const openBefore = unlockedLevel(before, state);
    visionRuns.add(run);
    const openNow = unlockedLevel([...before, run], state);
    visionState.set({ unlocked: openNow, level: this.level });
    this.result = {
      run,
      steps: [...stair.steps],
      first: !before.some((r) => r.level === run.level),
      previousBest: best?.threshold ?? null,
      usual: usual(before, run.level),
      unlocked: openNow > openBefore ? openNow : null,
    };
    const record = !this.result.first && (this.result.previousBest === null || run.threshold < this.result.previousBest);
    audio.play1(record || this.result.unlocked ? 'clear-fanfare' : 'ui-select', { gain: 0.7 });
    this.showCard();
  }

  /** Esc, focus lost or the window resized mid-attempt: nothing is saved */
  private abort(notice: string): void {
    this.attempt = null;
    this.ring = null;
    this.result = null;
    this.notice = notice;
    this.showCard();
  }

  // --------------------------------------------------------------------------
  // Keys and window
  // --------------------------------------------------------------------------

  private onKey = (e: KeyboardEvent) => {
    if (!this.visible) return;
    if (e.code === 'Escape') {
      e.preventDefault();
      if (this.attempt) {
        audio.play1('ui-back', { gain: 0.6 });
        this.abort('Attempt stopped, not saved.');
      } else this.cb.onClose();
      return;
    }
    // During an attempt, the four lane keys answer through the input manager; nothing else does anything
    if (this.attempt || e.repeat) return;
    if (e.code === 'Enter' || e.code === 'Space') {
      e.preventDefault();
      this.start();
    } else if (e.code === 'ArrowLeft' || e.code === 'KeyS') this.changeLevel(-1);
    else if (e.code === 'ArrowRight' || e.code === 'KeyL') this.changeLevel(1);
  };

  private changeLevel(by: number): void {
    const open = unlockedLevel(visionRuns.all(), visionState.get());
    const next = Math.min(open, Math.max(1, this.level + by)) as VisionLevelId;
    if (next === this.level) return;
    this.level = next;
    visionState.set({ ...visionState.get(), level: next });
    this.result = null;
    this.notice = '';
    audio.play1('ui-move', { gain: 0.6 });
    this.showCard();
  }

  private onBlur = () => {
    if (this.attempt && (document.hidden || !document.hasFocus())) this.abort('The window lost focus: attempt not saved.');
  };

  private onResize = () => {
    if (this.attempt) this.abort('The window changed size, which moves the ring: attempt not saved.');
  };

  /** Tear down: listeners, frames, input, objects, layout. Safe to call more than once */
  close(): void {
    if (!this.visible) return;
    this.visible = false;
    cancelAnimationFrame(this.raf);
    this.attempt = null;
    this.lanes.stop();
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('resize', this.onResize);
    document.removeEventListener('visibilitychange', this.onBlur);
    this.scene?.dispose();
    this.scene = null;
    this.root.classList.add('hidden');
    if (this.settings) this.stage.setPerspective(this.settings.perspective);
  }

  // --------------------------------------------------------------------------
  // Drawing
  // --------------------------------------------------------------------------

  private draw(view: VisionView, now: number, dt: number): void {
    const { width, height } = this.stage.size;
    // Beat -1: the grid stands still and nothing pulses; motion at the edge would compete with the star
    this.stage.background.update({ width, height, time: now / 1000, beat: -1, energy: 0.15, danger: 0, dt });
    const arrows = this.scene ? this.scene.draw(view, this.ring, now) : [];
    this.stage.playfield.updateFree({ time: now / 1000, dt, arrows });
    this.stage.render(dt);
  }

  private setText(sel: string, text: string): void {
    (this.root.querySelector(sel) as HTMLElement).textContent = text;
  }

  private setPrompt(html: string): void {
    (this.root.querySelector('.vision-prompt') as HTMLElement).innerHTML = html;
  }

  private showCard(): void {
    this.root.classList.remove('running');
    this.root.classList.add('carded');
    this.setPrompt('');
    const runs = visionRuns.all();
    const res = this.result;
    const level = res?.run.level ?? this.level;
    (this.root.querySelector('.arc-card') as HTMLElement).innerHTML = cardHtml(res ? this.resultHtml(res) : this.introHtml(runs), this.historyHtml(runs, level, res?.run ?? null));
  }

  private levelPicker(runs: readonly VisionRun[]): string {
    const open = unlockedLevel(runs, visionState.get());
    const lv = levelOf(this.level);
    const next = LEVELS[lv.id];
    const locked = next && next.id > open ? `<p class="arc-hint">Level ${next.id} · ${next.name} opens at ${UNLOCK_MS} ms or less on this level.</p>` : '';
    return `${optionHtml('Level', `${lv.id} · ${lv.name}`, lv.id > 1, lv.id < open)}<p class="vision-level-line">${lv.line}</p>${locked}`;
  }

  private introHtml(runs: readonly VisionRun[]): string {
    return `
      <h2>Vision</h2>
      <p class="arc-lead">A white arrow flashes at the center, from level 2 with a star at the edge, then a mask covers them. Press the arrow's direction, then the star's side: the flash gets shorter while you get both right.</p>
      ${this.levelPicker(runs)}
      <p class="arc-hint">No hurry to answer; keys pressed during the flash or the mask don't count. Keyboard only. The display's refresh rate is measured first, and display times are counted in its frames.</p>
      ${this.notice ? `<p class="arc-notice">${this.notice}</p>` : ''}
      ${actionsHtml([
        [['Enter'], 'Start'],
        [['←', '→'], 'Level'],
        [['Esc'], 'Back'],
      ])}`;
  }

  private resultHtml(res: Result): string {
    const r = res.run;
    const lv = levelOf(r.level);
    let tag = '';
    if (res.first) tag = tagHtml(`First attempt on level ${lv.id}`);
    else if (res.previousBest === null || r.threshold < res.previousBest) tag = tagHtml(`New best${res.previousBest === null ? '' : ` · ${ms(res.previousBest - r.threshold)} ms shorter`}`, 'best');
    else if (res.usual !== null) {
      const d = Math.round(r.threshold - res.usual);
      tag = tagHtml(d === 0 ? 'Your usual' : `${d < 0 ? '−' : '+'}${Math.abs(d)} ms vs your usual ${ms(res.usual)}`, d <= 0 ? 'good' : 'plain');
    }
    const opened = res.unlocked ? tagHtml(`Level ${res.unlocked} · ${levelOf(res.unlocked).name} is open`, 'best') : '';
    const hz = Math.round(1000 / r.refreshMs);
    const notes: string[] = [];
    if (r.reversals.length < THRESHOLD_REVERSALS)
      notes.push(
        r.reversals.length === 0
          ? `No reversal in ${MAX_TRIALS} trials: the threshold is the last display time tried.`
          : `Only ${r.reversals.length} reversal${r.reversals.length > 1 ? 's' : ''} in ${MAX_TRIALS} trials: the threshold averages ${r.reversals.length > 1 ? 'those' : 'that one'}, less sure than usual.`
      );
    if (r.discarded) notes.push(`${r.discarded} trial${r.discarded > 1 ? 's' : ''} replayed: a late frame changed ${r.discarded > 1 ? 'their' : 'its'} display time.`);
    return `
      ${bigNumberHtml('Threshold', ms(r.threshold), 'ms')}
      <div class="vision-tags">${tag}${opened}</div>
      <p class="arc-sub">Level ${lv.id} · ${lv.name} · ${r.trials} trials · ${r.reversals.length} reversals · ${hz} Hz</p>
      ${staircaseSvg(res.steps, r.refreshMs, r.threshold)}
      ${notes.map((n) => `<p class="arc-hint">${n}</p>`).join('')}
      ${this.notice ? `<p class="arc-notice">${this.notice}</p>` : ''}
      ${actionsHtml([
        [['Enter'], 'Again'],
        [['←', '→'], 'Level'],
        [['Esc'], 'Back'],
      ])}`;
  }

  private historyHtml(runs: readonly VisionRun[], level: VisionLevelId, current: VisionRun | null): string {
    const mine = onLevel(runs, level);
    const lv = levelOf(level);
    if (mine.length === 0)
      return emptyHistoryHtml(
        `Level ${lv.id} · ${lv.name}: every attempt is kept with its date and time. After a few, this shows when your eyes are quickest: morning, afternoon, late at night.`
      );
    const best = bestRun(mine, level);
    const recent = mine
      .slice(-RECENT_ROWS)
      .reverse()
      .map((r) => ({ date: r.date, value: ms(r.threshold), best: r === best, now: current !== null && r.date === current.date }));
    return `
      <h3>Level ${lv.id} · ${mine.length} attempt${mine.length === 1 ? '' : 's'} · best <b>${ms(best?.threshold ?? null)}</b> ms</h3>
      ${dayPartsHtml(byDayPartOn(runs, level), ms)}
      ${recentHtml(recent)}`;
  }
}

/**
 * The staircase just played: display time per trial (dots right / wrong, ringed at reversals)
 * and the threshold as a dashed line. It shows where the number comes from
 */
export function staircaseSvg(steps: readonly StairStep[], frameMs: number, threshold: number): string {
  if (steps.length === 0) return '';
  const W = 300;
  const H = 80;
  const PAD = 6;
  const top = Math.max(threshold, ...steps.map((s) => s.frames * frameMs)) * 1.08;
  const x = (i: number) => (PAD + (steps.length === 1 ? 0 : (i / (steps.length - 1)) * (W - 2 * PAD))).toFixed(1);
  const y = (v: number) => (H - PAD - (v / top) * (H - 2 * PAD)).toFixed(1);
  const line = steps.map((s, i) => `${x(i)},${y(s.frames * frameMs)}`).join(' ');
  const dots = steps
    .map((s, i) => `<circle class="${s.success ? 'ok' : 'miss'}${s.reversal ? ' rev' : ''}" cx="${x(i)}" cy="${y(s.frames * frameMs)}" r="${s.reversal ? 3.4 : 2.2}"/>`)
    .join('');
  return `<figure class="vision-stair"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Display time per trial">
    <line class="thr" x1="${PAD}" x2="${W - PAD}" y1="${y(threshold)}" y2="${y(threshold)}"/>
    <polyline points="${line}"/>${dots}</svg>
    <figcaption>Display time per trial · ringed: reversals · dashed: threshold</figcaption></figure>`;
}
