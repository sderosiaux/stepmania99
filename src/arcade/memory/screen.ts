import { audio } from '../../audio';
import type { Settings } from '../../types';
import type { Stage } from '../../render/stage';
import type { FreeArrow } from '../../render/playfield';
import { NIGHT, THEME } from '../../render/theme';
import { input, type InputManager } from '../../input';
import {
  GROUP,
  LIVES,
  MISTAKE_LABEL,
  MemoryAttempt,
  START_LENGTH,
  UNLOCK_BACK,
  bestRun,
  maxStart,
  memoryRuns,
  reversesPassed,
  type MemoryEvent,
  type MemoryRun,
  type MistakeKind,
  type Round,
  type Step,
} from './rules';
import { emptyHistoryHtml, recentHtml, when } from '../history';
import { actionsHtml, bigNumberHtml, cardHtml, optionHtml, tagHtml } from '../ui';

// ============================================================================
// Memory screen: four arrow sockets in a row, lane order, that never move.
// The call lights them one step at a time with their lane tones; the player
// answers with the lane keys, and each right key lights its socket with the
// same tone. Rules are in rules.ts; this screen draws them and keeps the runs.
//
// Sight and sound stay together because both come from one clock: a silent
// song timeline (audio.setSong(null) + play) on the audio output. Tones are
// scheduled on it ahead of time, and a socket lights in the frame where the
// heard song time reaches its step, so the light and the note it goes with
// land in the same frame however late the frame or the output is. Keys are
// read on that clock too, from their own event timestamps.
//
// A reverse round (play it backwards) turns the board white, with a falling
// tone, before its call, and the board stays white until the round is over.
// In Night the note faces stay dark whatever their fade, so there a socket
// lights by color and size instead: shape and position still say which.
// ============================================================================

/** After an attempt, ↑ starts the next one only after this long: the last stomp on a pad must not */
const START_LOCK_MS = 1000;
/** Tones are put on the audio clock this far ahead of the scheduling time */
const LOOKAHEAD_MS = 250;
/** A dim socket's light; a lit one is 1. A white board's dim sockets a little brighter, or white reads as grey */
const DIM = 0.12;
const DIM_WHITE = 0.3;
/** A reverse round's board flashes white, then settles as its tone falls */
const WHITE_SETTLE_MS = 700;
/** Sockets: spacing in world units (at most), arrow size as a share of it */
const SOCKET_SPACING = 2.2;
const SOCKET_SHARE = 0.62;
/** A lit socket is also a little larger: a cue that holds in every effects mode, Night included */
const LIT_SCALE = 1.1;
/** A key's light and tone */
const PRESS_LIT_MS = 240;
/** The wrong key's socket turns red this long */
const WRONG_LIT_MS = 420;
/** After a mistake the socket that was due blinks this long, at this period */
const DUE_FLASH_MS = 1300;
const DUE_BLINK_MS = 160;
/** The falling tone: B4 gliding down an octave */
const FALL_LANE = 3;
const FALL_BEND = -12;
const FALL_MS = 900;
const RECENT_ROWS = 4;

export type MemoryStage = Pick<Stage, 'playfield' | 'background' | 'size' | 'render' | 'setPerspective' | 'setFocus' | 'freeArea'>;
export type MemoryInput = Pick<InputManager, 'start' | 'stop' | 'drain' | 'pollGamepads'>;

export interface MemoryCallbacks {
  /** Esc on the card: the arcade takes the player back to the mosaic (and calls close()) */
  onClose: () => void;
}

interface Result {
  run: MemoryRun;
  first: boolean;
  previousBest: number | null;
  /** A higher start this attempt unlocked */
  unlocked: number | null;
}

export class MemoryScreen {
  private readonly root: HTMLElement;
  private visible = false;
  private raf = 0;
  private settings: Settings | null = null;
  private attempt: MemoryAttempt | null = null;
  /** The silent clock runs (from the first attempt until close) */
  private clockOn = false;
  /** Song time of the frame being drawn */
  private songNow = 0;
  private lastFrame = 0;
  private cardAt = 0;
  /** Start length chosen on the card */
  private choice = START_LENGTH;
  private result: Result | null = null;
  private notice = '';
  /** What is already on the audio clock for the current round */
  private sched: { round: Round; next: number; announced: boolean } | null = null;
  /** Call steps whose ring has been drawn */
  private rings: { round: Round; next: number } | null = null;
  /** Song time until which each socket is lit by a key, or red from a wrong one */
  private pressLit = [-Infinity, -Infinity, -Infinity, -Infinity];
  private wrongLit = [-Infinity, -Infinity, -Infinity, -Infinity];
  private dueFlash: { lanes: Step; from: number } | null = null;
  private lastMistake: { kind: MistakeKind; at: number } | null = null;
  private hud = { length: -1, lives: -1, dots: '', phase: '' };

  constructor(
    parent: HTMLElement,
    private readonly stage: MemoryStage,
    private readonly cb: MemoryCallbacks,
    private readonly lanes: MemoryInput = input,
    private readonly now: () => number = () => performance.now(),
    private readonly random: () => number = Math.random
  ) {
    this.root = document.createElement('div');
    this.root.className = 'memory hidden';
    this.root.innerHTML = `
      <header class="mem-hud">
        <div class="mem-length"><span>Length</span><b></b></div>
        <div class="mem-lives">${'<i></i>'.repeat(LIVES)}</div>
      </header>
      <footer class="mem-hud mem-under">
        <div class="mem-phase"></div>
        <div class="mem-dots"></div>
      </footer>
      <div class="arc-card glass"></div>`;
    parent.appendChild(this.root);
  }

  get running(): boolean {
    return this.attempt !== null;
  }

  /** The attempt being played (tests) */
  get current(): MemoryAttempt | null {
    return this.attempt;
  }

  show(settings: Settings): void {
    this.settings = settings;
    this.visible = true;
    this.attempt = null;
    this.result = null;
    this.notice = '';
    const runs = memoryRuns.all();
    this.choice = Math.min(maxStart(runs), runs.at(-1)?.start ?? START_LENGTH);
    this.stage.setPerspective(settings.perspective, true);
    this.stage.setFocus(settings.effects !== 'full');
    audio.stopPreview(150);
    audio.stopMenuMusic(300);
    this.lanes.start();
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('blur', this.onBlur);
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

  /** One frame at `now` (rAF time): keys first, at their own times on the song clock, then the frame's time, then the drawing */
  frame(now: number): void {
    const dt = Math.min(0.1, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this.lanes.pollGamepads();
    audio.sync();
    for (const e of this.lanes.drain()) {
      if (!e.pressed) continue;
      if (this.attempt) this.apply(this.attempt.press(e.lane, audio.songTimeAt(e.timestamp)));
      else this.cardLane(e.lane, now);
    }
    const a = this.attempt;
    if (a) {
      this.songNow = audio.songTimeAt(now);
      this.apply(a.tick(this.songNow));
      if (this.attempt) this.schedule(this.attempt);
    }
    this.draw(now, dt);
  }

  private start(): void {
    if (!audio.ready) {
      // A suspended context has a frozen clock (the call would never play) and no context throws: wake it from this key press, then go
      void audio.unlock().then(() => {
        if (this.visible && !this.attempt && audio.ready) this.begin();
      });
      return;
    }
    this.begin();
  }

  private begin(): void {
    audio.setSong(null);
    audio.play(0);
    this.clockOn = true;
    this.attempt = new MemoryAttempt(this.choice, 0, this.random);
    this.songNow = 0;
    this.result = null;
    this.notice = '';
    this.sched = null;
    this.rings = null;
    this.pressLit.fill(-Infinity);
    this.wrongLit.fill(-Infinity);
    this.dueFlash = null;
    this.lastMistake = null;
    this.root.classList.add('running');
    this.root.classList.remove('carded');
    this.updateHud();
    audio.play1('ui-start', { gain: 0.6 });
  }

  private apply(events: MemoryEvent[]): void {
    const pf = this.stage.playfield;
    for (const e of events) {
      switch (e.type) {
        case 'press':
          this.pressLit[e.lane] = e.at + PRESS_LIT_MS;
          audio.tone(e.lane, { durationMs: PRESS_LIT_MS });
          break;
        case 'mistake':
          audio.play1('combo-break', { gain: 0.6 });
          this.dueFlash = { lanes: e.due, from: e.at };
          this.lastMistake = { kind: e.kind, at: e.at };
          if (e.pressed !== null) this.wrongLit[e.pressed] = e.at + WRONG_LIT_MS;
          break;
        case 'clear': {
          this.lastMistake = null;
          audio.play1('ui-select', { gain: 0.4 });
          const { xs, y } = this.board();
          xs.forEach((x) => pf.hitAt(x, y, 'great'));
          break;
        }
        case 'end':
          this.finish();
          return;
        case 'answer':
        case 'round':
          break;
      }
    }
    this.updateHud();
  }

  private finish(): void {
    const a = this.attempt;
    if (!a) return;
    const before = memoryRuns.all();
    const run = a.run(Date.now());
    const prev = bestRun(before);
    memoryRuns.add(run);
    const unlockedTo = maxStart([...before, run]);
    this.result = { run, first: before.length === 0, previousBest: prev?.best ?? null, unlocked: unlockedTo > maxStart(before) ? unlockedTo : null };
    this.attempt = null;
    this.stopClock();
    const record = !this.result.first && run.best > (prev?.best ?? 0);
    audio.play1(record ? 'clear-fanfare' : 'ui-select', { gain: 0.7 });
    this.showCard();
  }

  /** Esc or focus lost mid-attempt: nothing is saved */
  private abort(notice: string): void {
    this.attempt = null;
    this.stopClock();
    this.result = null;
    this.notice = notice;
    this.showCard();
  }

  private stopClock(): void {
    if (!this.clockOn) return;
    this.clockOn = false;
    audio.stopSong();
  }

  /** Puts the round's falling tone and call tones on the audio clock, a little ahead */
  private schedule(a: MemoryAttempt): void {
    const r = a.round;
    if (this.sched?.round !== r) this.sched = { round: r, next: 0, announced: !r.reverse };
    const s = this.sched;
    const horizon = audio.scheduledSongTimeMs() + LOOKAHEAD_MS;
    if (!s.announced && r.at <= horizon) {
      audio.tone(FALL_LANE, { at: r.at, durationMs: FALL_MS, bend: FALL_BEND });
      s.announced = true;
    }
    const steps = r.call.steps;
    while (s.next < steps.length && steps[s.next]!.at <= horizon) {
      const step = steps[s.next++]!;
      // A jump is two notes at once: each a little softer, so the chord is not louder than a step
      for (const lane of step.lanes) audio.tone(lane, { at: step.at, durationMs: r.call.litMs, gain: step.lanes.length > 1 ? 0.7 : 1 });
    }
  }

  // --------------------------------------------------------------------------
  // Input
  // --------------------------------------------------------------------------

  /** Lane keys on the card: ← → choose the start, ↑ starts (a pad has no Enter) */
  private cardLane(lane: number, now: number): void {
    if (lane === 2 && now - this.cardAt >= START_LOCK_MS) this.start();
    else if (lane === 0 || lane === 3) this.moveChoice(lane === 0 ? -1 : 1);
  }

  private moveChoice(d: number): void {
    const next = Math.max(START_LENGTH, Math.min(maxStart(memoryRuns.all()), this.choice + d));
    if (next === this.choice) return;
    this.choice = next;
    audio.play1('ui-move', { gain: 0.6 });
    this.showCard(false);
  }

  private onKey = (e: KeyboardEvent) => {
    if (!this.visible) return;
    if (e.code === 'Escape') {
      e.preventDefault();
      if (this.attempt) {
        audio.play1('ui-back', { gain: 0.6 });
        this.abort('Attempt stopped, not saved.');
      } else this.cb.onClose();
    } else if ((e.code === 'Enter' || e.code === 'Space') && !e.repeat && !this.attempt) {
      e.preventDefault();
      this.start();
    }
  };

  private onBlur = () => {
    if (this.attempt && (document.hidden || !document.hasFocus())) this.abort('The window lost focus: attempt not saved.');
  };

  /** Tear down: listeners, frames, input, the clock, the layout. Safe to call more than once */
  close(): void {
    if (!this.visible) return;
    this.visible = false;
    cancelAnimationFrame(this.raf);
    this.attempt = null;
    this.stopClock();
    this.lanes.stop();
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('blur', this.onBlur);
    document.removeEventListener('visibilitychange', this.onBlur);
    this.root.classList.add('hidden');
    if (this.settings) this.stage.setPerspective(this.settings.perspective);
  }

  // --------------------------------------------------------------------------
  // Drawing
  // --------------------------------------------------------------------------

  /** Four sockets centered a little under the middle, as wide as the screen allows */
  private board(): { xs: number[]; y: number; scale: number } {
    const { width, height } = this.stage.freeArea();
    const spacing = Math.min(SOCKET_SPACING, width / 4.8, height / 2.8);
    return { xs: [-1.5, -0.5, 0.5, 1.5].map((k) => k * spacing), y: -0.05 * height, scale: spacing * SOCKET_SHARE };
  }

  private draw(now: number, dt: number): void {
    const { width, height } = this.stage.size;
    // Beat -1: no pulse anywhere. A steady beat would be a rhythm to lean on
    this.stage.background.update({ width, height, time: now / 1000, beat: -1, energy: 0.2, danger: 0, dt });
    this.stage.playfield.updateFree({ time: now / 1000, dt, arrows: this.attempt ? this.sockets(this.attempt) : [] });
    this.stage.render(dt);
    if (this.attempt) this.updateHud();
  }

  /** The four sockets as this frame shows them */
  private sockets(a: MemoryAttempt): FreeArrow[] {
    const t = this.songNow;
    const r = a.round;
    const { xs, y, scale } = this.board();
    const pal = this.settings?.effects === 'night' ? NIGHT : THEME;
    const started = t >= r.at && !a.over;
    const white = started && r.reverse;
    // Light: the call's step (popping as it comes on), a key, a wrong key, the due socket blinking
    const pop = [0, 0, 0, 0];
    const lit = [false, false, false, false];
    if (started) {
      for (const s of r.call.steps) {
        if (t < s.at || t >= s.at + r.call.litMs) continue;
        for (const l of s.lanes) {
          lit[l] = true;
          pop[l] = Math.exp(-(t - s.at) / 70);
        }
      }
      this.ring(r, t, xs, y);
    }
    const blink = this.dueFlash && t >= this.dueFlash.from && t < this.dueFlash.from + DUE_FLASH_MS ? Math.floor((t - this.dueFlash.from) / DUE_BLINK_MS) % 2 === 0 : null;
    // A white board flashes in full as it turns, then settles a little above the usual dim
    const dim = white ? DIM_WHITE + (1 - DIM_WHITE) * Math.max(0, 1 - (t - r.at) / WHITE_SETTLE_MS) : DIM;
    // Night faces stay dark whatever their fade (theme.ts): there a dim socket is its lane's grey at full
    // fade, and light is a color (the text's) and a size. A white board stays pale either way
    const night = this.settings?.effects === 'night';
    return xs.map((x, lane): FreeArrow => {
      const wrong = t < this.wrongLit[lane]!;
      let on = wrong || lit[lane]! || t < this.pressLit[lane]!;
      if (!wrong && blink !== null && this.dueFlash!.lanes.includes(lane)) on = blink;
      const color = wrong ? pal.accent.danger : white || (on && night) ? pal.text.primary : undefined;
      const fade = on || (night && !white) ? 1 : dim;
      const size = on ? LIT_SCALE + 0.12 * pop[lane]! : 1;
      return { lane, x, y, scale: scale * size, fade, ...(color ? { color } : {}) };
    });
  }

  /** A ring where a call step lights up, in the frame it does (a late frame past its light skips it) */
  private ring(r: Round, t: number, xs: number[], y: number): void {
    if (this.rings?.round !== r) this.rings = { round: r, next: 0 };
    const steps = r.call.steps;
    while (this.rings.next < steps.length && steps[this.rings.next]!.at <= t) {
      const s = steps[this.rings.next++]!;
      if (t < s.at + r.call.litMs) for (const l of s.lanes) this.stage.playfield.flashAt(xs[l]!, y, l);
    }
  }

  /** Length, lives, the dots of the answer, what to do now: DOM, rewritten only when it changes */
  private updateHud(): void {
    const a = this.attempt;
    if (!a) return;
    const r = a.round;
    const t = this.songNow;
    if (this.hud.length !== r.length) {
      this.hud.length = r.length;
      (this.root.querySelector('.mem-length b') as HTMLElement).textContent = `${r.length}`;
    }
    if (this.hud.lives !== a.lives) {
      this.hud.lives = a.lives;
      this.root.querySelectorAll('.mem-lives i').forEach((pip, i) => pip.classList.toggle('lost', i >= a.lives));
    }
    const done = a.answering ? a.progress : 0;
    const dots = Array.from({ length: r.length }, (_, i) => `<i class="${i < done ? 'on' : ''}${i % GROUP === 0 && i > 0 ? ' gap' : ''}"></i>`).join('');
    if (this.hud.dots !== dots) {
      this.hud.dots = dots;
      (this.root.querySelector('.mem-dots') as HTMLElement).innerHTML = dots;
    }
    let phase = '';
    let kind = '';
    const m = this.lastMistake;
    if (m && (a.over || t < r.at)) [phase, kind] = [MISTAKE_LABEL[m.kind], 'bad'];
    else if (t >= r.at && t < r.call.end) [phase, kind] = ['Watch', 'watch'];
    else if (a.answering) [phase, kind] = ['Your turn', 'turn'];
    if (this.hud.phase !== phase + kind) {
      this.hud.phase = phase + kind;
      const el = this.root.querySelector('.mem-phase') as HTMLElement;
      el.textContent = phase;
      el.dataset.kind = kind;
    }
  }

  // --------------------------------------------------------------------------
  // Cards
  // --------------------------------------------------------------------------

  /** `fresh`: the card just came up (an arrow key changing the start only redraws it) */
  private showCard(fresh = true): void {
    if (fresh) this.cardAt = this.now();
    this.hud = { length: -1, lives: -1, dots: '', phase: '' };
    this.root.classList.remove('running');
    this.root.classList.add('carded');
    const runs = memoryRuns.all();
    const max = maxStart(runs);
    this.choice = Math.max(START_LENGTH, Math.min(max, this.choice));
    const res = this.result;
    (this.root.querySelector('.arc-card') as HTMLElement).innerHTML = cardHtml(res ? this.resultHtml(res, max) : this.introHtml(max), this.historyHtml(runs, res?.run ?? null));
  }

  private startOptionHtml(max: number): string {
    const hint =
      max > START_LENGTH
        ? `Reaching length L unlocks starting at L − ${UNLOCK_BACK}: up to ${max} for now.`
        : `Reaching length L unlocks starting at L − ${UNLOCK_BACK}: repeat ${START_LENGTH + 1 + UNLOCK_BACK} arrows to start at ${START_LENGTH + 1}.`;
    return `${optionHtml('Start at', `${this.choice}`, this.choice > START_LENGTH, this.choice < max)}<p class="arc-hint">${hint}</p>`;
  }

  private actions(start: string, max: number): string {
    return actionsHtml([
      [['Enter', '↑'], start],
      ...(max > START_LENGTH ? [[['←', '→'], 'Start length'] as const] : []),
      [['Esc'], 'Back'],
    ]);
  }

  private introHtml(max: number): string {
    return `
      <h2>Memory</h2>
      <p class="arc-lead">The board plays a sequence of arrows with their tones: play it back with the arrow keys, in the same order. Each round adds one arrow, and three mistakes end the attempt.</p>
      ${this.startOptionHtml(max)}
      ${this.notice ? `<p class="arc-notice">${this.notice}</p>` : ''}
      ${this.actions('Start', max)}`;
  }

  private resultHtml(res: Result, max: number): string {
    const { run } = res;
    let tag: string;
    if (res.first) tag = tagHtml('First attempt');
    else if (res.previousBest === null || run.best > res.previousBest) tag = tagHtml(`New best${res.previousBest ? ` · +${run.best - res.previousBest}` : ''}`, 'best');
    else if (run.best === res.previousBest) tag = tagHtml('Equals your best', 'good');
    else tag = tagHtml(`Your best: ${res.previousBest}`);
    const reverses = reversesPassed(run.start, run.best);
    const lost = lostLives(run.mistakes)
      .map(([l, k, n]) => `${l} <span>${MISTAKE_LABEL[k]}${n > 1 ? ` ×${n}` : ''}</span>`)
      .join(' · ');
    return `
      ${bigNumberHtml('Length', lengthText(run.best))}
      <div class="mem-tags">${tag}${res.unlocked ? tagHtml(`Start at ${res.unlocked} unlocked`, 'good') : ''}</div>
      <p class="arc-sub">${reverses} reverse round${reverses === 1 ? '' : 's'} passed · started at ${run.start}</p>
      <p class="arc-hint mem-lost">Lives lost at ${lost}</p>
      ${this.startOptionHtml(max)}
      ${this.actions('Again', max)}`;
  }

  private historyHtml(runs: MemoryRun[], current: MemoryRun | null): string {
    if (runs.length === 0) {
      return emptyHistoryHtml('Every attempt is kept with its date. Your best length and your last four attempts will show here, with how far in a new attempt can start.');
    }
    const best = bestRun(runs);
    const recent = runs
      .slice(-RECENT_ROWS)
      .reverse()
      .map((r) => ({
        date: r.date,
        value: `${r.start > START_LENGTH ? `<small>from ${r.start}</small> ` : ''}${lengthText(r.best)}`,
        best: r === best,
        now: current !== null && r.date === current.date,
      }));
    return `
      <h3>${runs.length} attempt${runs.length === 1 ? '' : 's'} · best <b>${lengthText(best?.best ?? 0)}</b></h3>
      ${best ? `<p class="arc-hint">Best set ${when(best.date)}</p>` : ''}
      ${recentHtml(recent)}
      <p class="arc-hint">Starts unlocked: ${START_LENGTH}${maxStart(runs) > START_LENGTH ? ` to ${maxStart(runs)}` : ' only'}</p>`;
  }
}

/** Lives lost, the same length and reason in a row told once: [length, kind, times] */
export function lostLives(mistakes: MemoryRun['mistakes']): [number, MistakeKind, number][] {
  const out: [number, MistakeKind, number][] = [];
  for (const [l, k] of mistakes) {
    const last = out.at(-1);
    if (last && last[0] === l && last[1] === k) last[2]++;
    else out.push([l, k, 1]);
  }
  return out;
}

/** The number: the longest sequence repeated, "—" when none was */
export const lengthText = (best: number): string => (best > 0 ? `${best}` : '—');
