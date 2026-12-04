import { audio } from '../../audio';
import type { InputSource, JudgmentGrade, Settings } from '../../types';
import type { Stage } from '../../render/stage';
import { NIGHT, THEME, type Palette } from '../../render/theme';
import { input, type InputManager, type LaneInput } from '../../input';
import {
  BREAK_MS,
  CLEAR_BEATS,
  INTRO_BEATS,
  LATE_LIMIT_MS,
  TEMPO_TIERS,
  TempoSession,
  UNLOCK_BEATS,
  beatLabel,
  bestHeld,
  clearedTiers,
  driftText,
  endText,
  heldByDayPart,
  introSounds,
  runsOn,
  summarize,
  tempoRuns,
  tempoState,
  tendencyText,
  tierGrid,
  tierOf,
  twoHands,
  unlockedTier,
  usualHeld,
  type GridBeat,
  type IntroSound,
  type TempoEnd,
  type TempoEvent,
  type TempoRun,
  type TempoTier,
  type TierId,
} from './rules';
import { SilentRing, type RingHalf } from './ring';
import { dayPartsHtml, emptyHistoryHtml, recentHtml } from '../history';
import { actionsHtml, bigNumberHtml, cardHtml, optionHtml, tagHtml } from '../ui';

// ============================================================================
// Tempo screen: the silent ring in the stage, the silent-beat count inside it,
// an early / late track under it, and a card between attempts. Rules and
// numbers are in rules.ts; this screen runs the clock, draws, and keeps the
// attempts.
//
// The clock is the audio output clock, as in calibration: a silent song
// timeline (no music), the intro's clicks scheduled on it a little ahead, taps
// read at their event timestamps through it, minus the player's offset. A
// frame only decides when results are shown, never what a tap was worth.
//
// After the intro nothing plays and nothing on screen follows the beat: the
// ring lights up only for a tap's judgment, the count moves only when a tap
// holds a beat. Losing the beat has to be heard in your own head first, then
// seen on the track (late, late, later) before it breaks.
// ============================================================================

/** The silent clock starts this far before the first click */
const LEAD_IN_MS = 1200;
/** Clicks are scheduled this far ahead on the audio clock: a slow frame never drops one */
const LOOKAHEAD_MS = 1000;
/**
 * A silent beat with no tap breaks 90 ms after it, but is only declared once the clock is past
 * the late limit: a tap up to it is reported with how late it was, whichever frame handles it
 * (and a key event dispatched just after a frame still gets judged)
 */
const MISS_GRACE_MS = LATE_LIMIT_MS - BREAK_MS;
/** After a break, the crack plays before the card covers the ring */
const CARD_DELAY_MS = 900;
/** After the card comes up, lane presses (a pad's ↑ to start, ← → for the tier) wait this long: the last taps must not */
const START_LOCK_MS = 1000;
/** The early / late track spans ± this */
const TRACK_RANGE_MS = 150;
const TRACK_DOTS = 12;
const RECENT_ROWS = 4;
/** The ring, as shares of the free area's height: center above the middle, radius */
const RING_Y = 0.04;
const RING_RADIUS = 0.24;
const SOURCE_LABEL: Record<InputSource, string> = { keyboard: 'Keyboard', gamepad: 'Pad' };
const END_WORD: Record<TempoEnd['kind'], string> = { clear: 'clear', early: 'early', late: 'late', double: 'double', missed: 'missed' };

export type TempoStage = Pick<Stage, 'playfield' | 'background' | 'overlay' | 'size' | 'render' | 'setPerspective' | 'setFocus' | 'freeArea' | 'worldToScreen'>;
export type TempoInput = Pick<InputManager, 'start' | 'stop' | 'drain' | 'pollGamepads'>;

export interface TempoCallbacks {
  /** Esc on the card: the arcade takes the player back to the mosaic (and calls close()) */
  onClose: () => void;
}

interface Attempt {
  session: TempoSession;
  tier: TempoTier;
  /** The player's offset when the attempt started: a change applies from the next one */
  offset: number;
  sounds: IntroSound[];
  /** Next intro sound to schedule on the audio clock, next one to show on the ring */
  scheduled: number;
  shown: number;
}

interface Result {
  run: TempoRun;
  first: boolean;
  previousBest: number | null;
  usual: number | null;
  /** The tier this attempt opened, if it opened one */
  unlocked: TierId | null;
}

export class TempoScreen {
  private readonly root: HTMLElement;
  private visible = false;
  private raf = 0;
  private settings: () => Settings = () => {
    throw new Error('Tempo: not shown');
  };
  private palette: Palette = THEME;
  private ring: SilentRing | null = null;
  private attempt: Attempt | null = null;
  /** Frame time of the last break or clear, while the crack plays */
  private endingAt: number | null = null;
  private result: Result | null = null;
  private notice = '';
  private tier: TierId = 1;
  private lastFrame = 0;
  /** When the card came up: see START_LOCK_MS */
  private cardAt = 0;

  constructor(
    parent: HTMLElement,
    private readonly stage: TempoStage,
    private readonly cb: TempoCallbacks,
    private readonly lanes: TempoInput = input,
    private readonly now: () => number = () => performance.now()
  ) {
    this.root = document.createElement('div');
    this.root.className = 'tempo hidden';
    this.root.innerHTML = `
      <div class="tempo-play">
        <header class="tempo-head"><div class="tempo-tier"></div><div class="tempo-phase"></div><div class="tempo-line"></div></header>
        <div class="tempo-count"><b>0</b><small>silent beats</small></div>
        <div class="tempo-track"><span>EARLY</span><div class="tempo-rail"><i class="tempo-great"></i><i class="tempo-zero"></i></div><span>LATE</span></div>
      </div>
      <div class="arc-card glass"></div>`;
    parent.appendChild(this.root);
  }

  get running(): boolean {
    return this.attempt !== null;
  }

  show(settings: () => Settings): void {
    this.settings = settings;
    const s = settings();
    this.visible = true;
    this.attempt = null;
    this.endingAt = null;
    this.result = null;
    this.notice = '';
    this.palette = s.effects === 'night' ? NIGHT : THEME;
    this.stage.setPerspective(s.perspective, true);
    this.stage.setFocus(s.effects !== 'full');
    this.ring?.dispose();
    this.ring = new SilentRing({ idle: this.palette.accent.violet, danger: this.palette.accent.danger, core: this.palette.bg.void });
    this.stage.overlay.add(this.ring.group);
    audio.stopPreview(150);
    audio.stopMenuMusic(300);
    this.lanes.start();
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('resize', this.layout);
    document.addEventListener('visibilitychange', this.onBlur);
    this.tier = tempoState.get().tier;
    this.root.classList.remove('hidden');
    this.layout();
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

  /** One frame at `now` (rAF time): presses first, by their own timestamps, then what the frame shows */
  frame(now: number): void {
    const dt = Math.min(0.1, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this.lanes.pollGamepads();
    const presses = this.lanes.drain().filter((e) => e.pressed);
    const a = this.attempt;
    if (a) this.play(a, now, presses);
    else if (this.endingAt !== null) {
      if (now - this.endingAt >= CARD_DELAY_MS) this.showCard();
    } else for (const e of presses) this.cardPress(e, now);
    this.draw(now, dt);
  }

  private play(a: Attempt, now: number, presses: LaneInput[]): void {
    audio.sync();
    const songNow = audio.songTimeAt(now) - a.offset;
    this.scheduleIntro(a);
    this.showIntro(a, songNow);
    for (const e of presses) {
      // A key event is never later than the frame handling it
      const t = Math.min(songNow, audio.songTimeAt(e.timestamp) - a.offset);
      this.apply(a, a.session.tap(t, e.lane, e.source), now);
      if (this.attempt !== a) return;
    }
    this.apply(a, a.session.advance(songNow - MISS_GRACE_MS), now);
  }

  private start(source: InputSource): void {
    if (!audio.ready) {
      // A key press is a user gesture: wake a suspended context, then go
      void audio.unlock().then(() => {
        if (this.visible && !this.attempt && audio.ready) this.begin(source);
      });
      return;
    }
    this.begin(source);
  }

  private begin(source: InputSource): void {
    const tier = tierOf(this.tier);
    const state = tempoState.get();
    tempoState.set({ ...state, tier: tier.id });
    this.lanes.drain();
    audio.setSong(null);
    audio.play(-LEAD_IN_MS);
    this.attempt = { session: new TempoSession(tier, source), tier, offset: this.settings().offsetMs, sounds: introSounds(tier), scheduled: 0, shown: 0 };
    this.endingAt = null;
    this.result = null;
    this.notice = '';
    this.ring?.reset();
    this.root.querySelectorAll('.tempo-dot').forEach((d) => d.remove());
    this.setCount(0, true);
    (this.root.querySelector('.tempo-tier') as HTMLElement).textContent = `Tier ${tier.id} · ${tier.name}`;
    this.setPhase(`LISTEN · 0 / ${INTRO_BEATS}`, 'listen');
    this.setLine('Tap along if you like: the intro does not count');
    this.root.classList.add('running');
    this.root.classList.remove('has-result');
  }

  /** The intro's clicks (and tones) on the audio clock, a little ahead of what is heard */
  private scheduleIntro(a: Attempt): void {
    const until = audio.scheduledSongTimeMs() + LOOKAHEAD_MS;
    while (a.scheduled < a.sounds.length && a.sounds[a.scheduled]!.time <= until) {
      const s = a.sounds[a.scheduled++]!;
      if (s.kind === 'click') audio.scheduleAt('assist-clap', s.time, s.accent ? 1 : 0.5);
      else if (s.kind === 'ghost') audio.scheduleAt('assist-clap', s.time, 0.25);
      else audio.tone(s.lane, { at: s.time, gain: 0.8 });
    }
  }

  /** The ring pulses with each intro sound as it is heard; the last click hands over to silence */
  private showIntro(a: Attempt, songNow: number): void {
    const p = this.palette;
    while (a.shown < a.sounds.length && a.sounds[a.shown]!.time <= songNow) {
      const s = a.sounds[a.shown++]!;
      if (s.kind === 'ghost') this.ring?.flash(p.accent.cyan, 0.4);
      else if (s.kind === 'tone') this.ring?.flash(p.lane[s.lane]!, 0.9, s.stream);
      else {
        this.ring?.flash(p.accent.cyan, s.accent ? 1.25 : 0.75);
        if (s.beat < INTRO_BEATS - 1) this.setPhase(`LISTEN · ${s.beat + 1} / ${INTRO_BEATS}`, 'listen');
        else {
          const first = tierGrid(a.tier).find((b) => b.silent === 0)!;
          this.setPhase('SILENCE', 'silence');
          this.setLine(`Keep the beat · counting from beat ${beatLabel(first.pos)}`);
          this.setCount(0, false);
        }
      }
    }
  }

  private halfOf(a: Attempt, beat: GridBeat): RingHalf | undefined {
    return twoHands(a.tier) ? beat.stream : undefined;
  }

  private apply(a: Attempt, events: TempoEvent[], now: number): void {
    const p = this.palette;
    for (const e of events) {
      if (e.type === 'tap') {
        this.ring?.flash(p.judgment[e.grade], e.counted ? 1.1 : 0.7, this.halfOf(a, e.beat));
        this.dot(e.offset, e.grade, !e.counted);
        if (e.counted) this.setCount(a.session.count, false);
      } else if (e.type === 'break') {
        this.ring?.crack();
        if (e.offset !== null) this.dot(e.offset, 'miss', false);
        this.finish(a, now);
      } else {
        this.ring?.flash(p.accent.gold, 1.6);
        this.finish(a, now);
      }
    }
  }

  private finish(a: Attempt, now: number): void {
    audio.stopSong();
    const before = tempoRuns.all();
    const state = tempoState.get();
    const openBefore = unlockedTier(before, state);
    const run = a.session.run(Date.now());
    tempoRuns.add(run);
    const openNow = unlockedTier([run], { ...state, unlocked: openBefore });
    tempoState.set({ tier: a.tier.id, unlocked: openNow });
    const mine = runsOn(before, run.tier, run.source);
    this.result = {
      run,
      first: mine.length === 0,
      previousBest: bestHeld(mine)?.held ?? null,
      usual: usualHeld(mine),
      unlocked: openNow > openBefore ? openNow : null,
    };
    const clear = run.end.kind === 'clear';
    audio.play1(clear ? 'clear-fanfare' : 'combo-break', { gain: 0.6 });
    this.setPhase(clear ? 'CLEAR' : 'BREAK', clear ? 'clear' : 'break');
    this.setLine(endText(run.tier, run.end));
    this.attempt = null;
    this.endingAt = now;
  }

  /** Esc or focus lost mid-attempt: nothing is saved */
  private abort(notice: string): void {
    audio.stopSong();
    this.attempt = null;
    this.endingAt = null;
    this.result = null;
    this.notice = notice;
    this.ring?.reset();
    this.showCard();
  }

  // --------------------------------------------------------------------------
  // Input
  // --------------------------------------------------------------------------

  /** A lane on the card: ← → choose the tier, ↑ starts (a pad has no Enter) */
  private cardPress(e: LaneInput, now: number): void {
    // Two lanes in one frame (a pad's ↑ + →): once ↑ started an attempt, the rest of the frame's presses are not card keys
    if (this.attempt || now - this.cardAt < START_LOCK_MS) return;
    if (e.lane === 2) this.start(e.source);
    else if (e.lane === 0 || e.lane === 3) this.chooseTier(e.lane === 0 ? -1 : 1);
  }

  private chooseTier(step: number): void {
    const open = unlockedTier(tempoRuns.all(), tempoState.get());
    const next = Math.min(open, Math.max(1, this.tier + step)) as TierId;
    if (next === this.tier) return;
    this.tier = next;
    this.result = null;
    this.notice = '';
    audio.play1('ui-move', { gain: 0.6 });
    this.renderCard();
  }

  private onKey = (e: KeyboardEvent) => {
    if (!this.visible) return;
    if (e.code === 'Escape') {
      e.preventDefault();
      if (this.attempt) {
        audio.play1('ui-back', { gain: 0.6 });
        this.abort('Attempt stopped, not saved.');
      } else if (this.endingAt !== null) this.showCard();
      else this.cb.onClose();
    } else if (e.code === 'Enter' || e.code === 'Space') {
      e.preventDefault();
      // Retry is instant: Enter also skips the crack
      if (!e.repeat && !this.attempt) this.start('keyboard');
    }
  };

  /**
   * Gameplay pauses on focus loss; Tempo can't: resuming in silence would need a cue the
   * game never gives, and resuming with clicks would hold a second attempt inside the first
   */
  private onBlur = () => {
    if (this.attempt && (document.hidden || !document.hasFocus())) this.abort('The window lost focus: attempt stopped, not saved.');
  };

  /** Tear down: listeners, frames, input, audio, the ring, the layout. Safe to call more than once */
  close(): void {
    if (!this.visible) return;
    this.visible = false;
    cancelAnimationFrame(this.raf);
    if (this.attempt) audio.stopSong();
    this.attempt = null;
    this.endingAt = null;
    this.lanes.stop();
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('resize', this.layout);
    document.removeEventListener('visibilitychange', this.onBlur);
    this.ring?.dispose();
    this.ring = null;
    this.root.classList.add('hidden');
    this.stage.setPerspective(this.settings().perspective);
    this.stage.setFocus(false);
  }

  // --------------------------------------------------------------------------
  // Drawing
  // --------------------------------------------------------------------------

  private draw(now: number, dt: number): void {
    const { width, height } = this.stage.size;
    // Beat -1: the background never pulses. A steady beat would be a metronome in the silence
    this.stage.background.update({ width, height, time: now / 1000, beat: -1, energy: 0.2, danger: 0, dt });
    this.stage.playfield.updateFree({ time: now / 1000, dt, arrows: [] });
    this.ring?.update(dt);
    this.stage.render(dt);
  }

  /** The ring in the free area; the DOM pieces placed around it */
  private layout = (): void => {
    const { width, height } = this.stage.freeArea();
    const r = Math.min(height * RING_RADIUS, width * 0.3);
    const y = height * RING_Y;
    this.ring?.layout(0, y, r);
    const [x, cy] = this.stage.worldToScreen(0, y);
    const [, top] = this.stage.worldToScreen(0, y + r);
    const [, bottom] = this.stage.worldToScreen(0, y - r);
    const pct = (v: number) => `${v * 100}%`;
    this.root.style.setProperty('--ring-x', pct(x));
    this.root.style.setProperty('--ring-y', pct(cy));
    this.root.style.setProperty('--ring-top', pct(top));
    this.root.style.setProperty('--ring-bottom', pct(bottom));
  };

  private setPhase(text: string, kind: 'listen' | 'silence' | 'break' | 'clear'): void {
    const el = this.root.querySelector('.tempo-phase') as HTMLElement;
    el.textContent = text;
    el.dataset.kind = kind;
  }

  private setLine(text: string): void {
    (this.root.querySelector('.tempo-line') as HTMLElement).textContent = text;
  }

  private setCount(n: number, dim: boolean): void {
    const el = this.root.querySelector('.tempo-count') as HTMLElement;
    (el.querySelector('b') as HTMLElement).textContent = `${n}`;
    el.classList.toggle('dim', dim);
  }

  /** A tap on the early / late track; the last few stay, older ones fade */
  private dot(offset: number, grade: JudgmentGrade, intro: boolean): void {
    const rail = this.root.querySelector('.tempo-rail') as HTMLElement;
    const d = document.createElement('i');
    d.className = `tempo-dot${intro ? ' intro' : ''}`;
    d.dataset.grade = grade;
    d.style.left = `${50 + Math.max(-1, Math.min(1, offset / TRACK_RANGE_MS)) * 50}%`;
    rail.appendChild(d);
    d.animate?.([{ transform: 'translate(-50%, -50%) scale(2)' }, { transform: 'translate(-50%, -50%) scale(1)' }], { duration: 220, easing: 'ease-out' });
    const dots = [...rail.querySelectorAll<HTMLElement>('.tempo-dot')];
    while (dots.length > TRACK_DOTS) dots.shift()!.remove();
    dots.forEach((x, i) => (x.style.opacity = `${0.2 + (0.8 * (i + 1)) / dots.length}`));
  }

  // --------------------------------------------------------------------------
  // Card
  // --------------------------------------------------------------------------

  private showCard(): void {
    this.endingAt = null;
    this.cardAt = this.now();
    this.root.classList.remove('running');
    this.root.classList.toggle('has-result', this.result !== null);
    this.renderCard();
  }

  private renderCard(): void {
    const runs = tempoRuns.all();
    const open = unlockedTier(runs, tempoState.get());
    this.tier = Math.min(this.tier, open) as TierId;
    const tier = tierOf(this.tier);
    const res = this.result;
    const source = res?.run.source ?? runs.filter((r) => r.tier === tier.id).at(-1)?.source ?? runs.at(-1)?.source ?? 'keyboard';
    const main = (res ? this.runHtml(res) : this.introHtml()) + this.tierHtml(tier, open, clearedTiers(runs)) + this.actionsHtml(res !== null);
    (this.root.querySelector('.arc-card') as HTMLElement).innerHTML = cardHtml(main, this.historyHtml(runs, tier, source, res?.run ?? null));
  }

  private introHtml(): string {
    return `
      <h2>Tempo</h2>
      <p class="arc-lead">Eight clicks give the tempo, then silence: keep tapping any arrow on the beat that no longer plays. A tap more than ${BREAK_MS} ms off, a second tap on one beat or a missed beat ends it; ${CLEAR_BEATS} silent beats clear the tier.</p>
      ${this.notice ? `<p class="arc-notice">${this.notice}</p>` : ''}`;
  }

  private tierHtml(tier: TempoTier, open: TierId, cleared: Set<TierId>): string {
    const pips = TEMPO_TIERS.map((t) => {
      const kind = cleared.has(t.id) ? 'clear' : t.id <= open ? 'open' : 'locked';
      return `<li class="${kind}${t.id === tier.id ? ' on' : ''}" title="${t.id} ${t.name}"></li>`;
    }).join('');
    const next = TEMPO_TIERS[tier.id];
    const hint = next && tier.id === open ? `<p class="arc-hint">Hold ${UNLOCK_BEATS} silent beats to unlock ${next.id} ${next.name}.</p>` : '';
    return `
      ${optionHtml('Tier', `${tier.id} ${tier.name}`, tier.id > 1, tier.id < open)}
      <ol class="tempo-tiers">${pips}</ol>
      <p class="tempo-pattern"><b>${tier.pattern}</b> · ${tier.why}</p>
      ${hint}`;
  }

  private actionsHtml(again: boolean): string {
    return actionsHtml([
      [['Enter', '↑'], again ? 'Again' : 'Start'],
      [['←', '→'], 'Tier'],
      [['Esc'], 'Back'],
    ]);
  }

  private runHtml(res: Result): string {
    const { run } = res;
    const sum = summarize(run);
    const tags: string[] = [];
    if (run.end.kind === 'clear') tags.push(tagHtml('Tier cleared', 'best'));
    if (res.first) tags.push(tagHtml(`First run on ${SOURCE_LABEL[run.source].toLowerCase()}`));
    else if (res.previousBest !== null && run.held > res.previousBest) tags.push(tagHtml(`New best · +${run.held - res.previousBest}`, 'best'));
    else if (res.usual !== null) {
      const d = Math.round(run.held - res.usual);
      tags.push(tagHtml(d === 0 ? 'Your usual' : `${d > 0 ? '+' : '−'}${Math.abs(d)} vs your usual ${Math.round(res.usual)}`, d >= 0 ? 'good' : 'plain'));
    }
    if (res.unlocked) tags.push(tagHtml(`Unlocked ${res.unlocked} ${tierOf(res.unlocked).name}`, 'good'));
    return `
      ${bigNumberHtml('Held', `${run.held}`, `/ ${CLEAR_BEATS} silent beats`)}
      <div class="tempo-tags">${tags.join('')}</div>
      <p class="arc-sub">${endText(run.tier, run.end)} · ${SOURCE_LABEL[run.source]}</p>
      <ul class="tempo-stats">
        <li><span>Tendency</span><b>${tendencyText(sum.mean)}</b></li>
        <li><span>Drift${sum.drift === null ? '' : ` · last ${sum.driftTaps} taps`}</span><b>${driftText(sum.drift)}</b></li>
      </ul>`;
  }

  private historyHtml(runs: TempoRun[], tier: TempoTier, source: InputSource, current: TempoRun | null): string {
    const mine = runsOn(runs, tier.id, source);
    if (mine.length === 0) {
      return emptyHistoryHtml(
        `Every attempt is kept per tier and per input, with its date and time. After a few on ${tier.name}, this shows how many beats you hold by time of day: morning, afternoon, late at night.`
      );
    }
    const best = bestHeld(mine);
    const recent = mine
      .slice(-RECENT_ROWS)
      .reverse()
      .map((r) => ({ date: r.date, value: `${r.held}<small>${END_WORD[r.end.kind]}</small>`, best: r === best, now: current !== null && r.date === current.date }));
    return `
      <h3>${SOURCE_LABEL[source]} · ${tier.name} · ${mine.length} run${mine.length === 1 ? '' : 's'} · best <b>${best?.held ?? '—'}</b></h3>
      ${dayPartsHtml(heldByDayPart(mine), (v) => (v === null ? '—' : `${Math.round(v)}`))}
      ${recentHtml(recent)}`;
  }
}
