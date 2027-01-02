import { audio } from '../../audio';
import type { Chart, JudgmentGrade, Note, Settings, Song } from '../../types';
import { input, type InputManager, type LaneInput } from '../../input';
import type { Stage } from '../../render/stage';
import type { FreeArrow } from '../../render/playfield';
import { JUDGMENT_LABEL, NIGHT, THEME } from '../../render/theme';
import { assetUrl, loadSong } from '../../core/loader';
import type { SongEntry } from '../../core/manifest';
import { buildTimingData, type TimingData } from '../../core/timing-data';
import { escapeHtml } from '../../ui/dom';
import { getSongOffset } from '../../ui/storage';
import { syncedSongs } from '../../ui/synced-songs';
import { emptyHistoryHtml, recentHtml } from '../history';
import { actionsHtml, bigNumberHtml, cardHtml, tagHtml } from '../ui';
import { SiegeArena, type ArenaTail } from './arena';
import { SiegeSession, type SiegeEvent } from './session';
import {
  MAX_RANK,
  SHOCKWAVE_MAX_CHARGES,
  STARS_PER_RANK,
  TRAVEL_MS,
  UPGRADES,
  UPGRADE_IDS,
  arenaFor,
  bandLabel,
  chartKey,
  drawOffers,
  enemyAt,
  pathFraction,
  radiusAt,
  siegeAttempts,
  siegeProgress,
  starsFor,
  upgradeLine,
  xpProgress,
  type Arena,
  type SiegeAttempt,
  type SongOffer,
} from './rules';

// ============================================================================
// Siege screen: the intro card with three songs to choose from, the song
// itself (its own loop, not playChart: the field is a cross, not lanes), the
// level-up choice, and the results card.
//
// Time: song time as heard (audio output clock) minus the player's offset, as
// in gameplay. Presses are judged at their own event timestamps mapped
// through that clock; Space (Shockwave) too. A level-up pauses the audio
// clock exactly as the pause menu does, and the song comes back after the
// same 3-2-1 from the exact point it stopped. Inputs and Space presses not
// processed yet are judged before the clock stops, never after it moves on.
// Focus lost: the song pauses (checked again once a song has loaded, since
// no blur comes for focus lost during the load).
//
// Esc during a song opens the pause card (as in gameplay and Run); Esc again
// stops the song, which is not saved. Enter, or ↑ after the cards' 1 s lock
// (a pad has no Enter), resumes. A defeat is saved: it earns nothing.
// ============================================================================

/** Real ms before the first enemy leaves its edge (as gameplay's lead-in) */
const LEAD_IN_MS = 3200;
/** Misses are declared this late, so an input dispatched after a frame still gets judged */
const INPUT_GRACE_MS = 25;
const RESUME_COUNTDOWN_MS = 1500;
/** A press this soon after a level-up shows does not pick: it was meant for an enemy */
const CHOICE_LOCK_MS = 700;
/** After a song, a pad stomp this soon does not start the next one */
const START_LOCK_MS = 1000;
const ASSIST_LOOKAHEAD_MS = 250;
const OUTRO_CLEAR_MS = 2800;
const OUTRO_DEFEAT_MS = 3000;
/** Enemy arrow size, in lane units */
const ENEMY_SCALE = 0.8;
const RECENT_ROWS = 4;
const ARROWS = ['←', '↓', '↑', '→'];
/** Lane of each level-up slot: ← ↑ → */
const SLOT_LANES = [0, 2, 3] as const;
const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

export type SiegeStage = Pick<
  Stage,
  'playfield' | 'background' | 'overlay' | 'size' | 'render' | 'setPerspective' | 'setFocus' | 'freeArea' | 'worldToScreen' | 'shake'
>;
export type SiegeInput = Pick<InputManager, 'start' | 'stop' | 'drain' | 'pollGamepads' | 'releaseAll' | 'isLaneHeld'>;

export interface SiegeDeps {
  stage: SiegeStage;
  songs: () => readonly SongEntry[];
  /** Esc on a card: the arcade takes the player back to the mosaic (and calls close()) */
  onClose: () => void;
  lanes?: SiegeInput;
  now?: () => number;
  random?: () => number;
  loadSong?: (entry: SongEntry) => Promise<Song>;
}

type Phase = 'card' | 'loading' | 'play' | 'levelup' | 'paused' | 'resuming' | 'outro';

interface Attempt {
  offer: SongOffer;
  song: Song;
  chart: Chart;
  notes: readonly Note[];
  timing: TimingData;
  session: SiegeSession;
  rank: number;
  first: number;
  lastEnd: number;
  startMs: number;
  endMs: number;
  /** This song's sync offset, ms */
  songOffset: number;
  cues: { at: number; run: () => void }[];
  assistRows: number[];
  assistIdx: number;
  /** Raw song time the clock stopped at (level-up, pause) */
  pausedAt: number;
  resumeAt: number;
  countdownShown: number;
  /** When the level-up choice showed (performance.now() timeline) */
  levelUpAt: number;
  /** Where Enter on the pause card goes back to */
  pausedFrom: 'play' | 'levelup';
  /** When the pause card showed (performance.now() timeline) */
  pauseAt: number;
  outroAt: number;
  cleared: boolean;
  /** First note that may still be drawn */
  cursor: number;
  /** Space presses not processed yet: their event timestamps */
  shocks: number[];
  lastCombo: number;
}

interface Result {
  attempt: SiegeAttempt;
  offer: SongOffer;
  stars: number;
  previousBest: number | null;
  previousStars: number;
  rankBefore: number;
  rankAfter: number;
  maxCombo: number;
  /** False when the browser refused to store it */
  saved: boolean;
}

const isLong = (n: Note): boolean => n.type === 'hold' || n.type === 'roll';
const fmt = (n: number): string => Math.round(n).toLocaleString('en-US');
const starsHtml = (n: number): string =>
  `<span class="siege-stars" title="${n} of 3 stars">${'<i class="on">★</i>'.repeat(n)}${'<i>★</i>'.repeat(Math.max(0, 3 - n))}</span>`;

export class SiegeScreen {
  private readonly root: HTMLElement;
  private readonly el: Record<string, HTMLElement>;
  private readonly stage: SiegeStage;
  private readonly lanes: SiegeInput;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly load: (entry: SongEntry) => Promise<Song>;
  private visible = false;
  private raf = 0;
  private lastFrame = 0;
  private settings: Settings | null = null;
  private phase: Phase = 'card';
  private offers: SongOffer[] = [];
  private selected = 0;
  private attempt: Attempt | null = null;
  private result: Result | null = null;
  private notice = '';
  private cardAt = 0;
  /** Bumped when a load must be forgotten (Esc, close) */
  private token = 0;
  private arena: SiegeArena | null = null;
  private backgroundSet = false;
  /** HUD values last written, so the DOM is touched only on change */
  private shown: Record<string, string> = {};

  constructor(
    parent: HTMLElement,
    private readonly deps: SiegeDeps
  ) {
    this.stage = deps.stage;
    this.lanes = deps.lanes ?? input;
    this.now = deps.now ?? (() => performance.now());
    this.random = deps.random ?? Math.random;
    this.load = deps.loadSong ?? loadSong;
    this.root = document.createElement('div');
    this.root.className = 'siege hidden';
    this.root.innerHTML = `
      <div class="siege-hud">
        <div class="siege-song"><b class="siege-title"></b><span class="siege-chart"></span><i class="siege-progress"><i></i></i></div>
        <div class="siege-score"><span>Score</span><b class="siege-points">0</b><small class="siege-acc"></small></div>
        <div class="siege-core"><span class="siege-judge"></span><b class="siege-combo"></b><small class="siege-level"></small></div>
        <ul class="siege-perks"></ul>
        <div class="siege-side"><div class="siege-shock"></div><div class="siege-turrets"></div></div>
      </div>
      <div class="siege-msg"></div>
      <div class="siege-levelup"><div class="siege-levelup-head"><b></b><span><kbd>←</kbd><kbd>↑</kbd><kbd>→</kbd> pick an upgrade</span></div></div>
      <div class="siege-pause"><div class="siege-pause-card glass">
        <h2>Paused</h2>
        <p><kbd>Enter</kbd> or <kbd>↑</kbd> resume after a 3-2-1, right where you stopped</p>
        <p><kbd>Esc</kbd> stop the song: it is not saved</p>
      </div></div>
      <div class="arc-card glass"></div>`;
    const q = (s: string) => this.root.querySelector(s) as HTMLElement;
    this.el = {
      title: q('.siege-title'),
      chart: q('.siege-chart'),
      progress: q('.siege-progress > i'),
      points: q('.siege-points'),
      acc: q('.siege-acc'),
      core: q('.siege-core'),
      judge: q('.siege-judge'),
      combo: q('.siege-combo'),
      level: q('.siege-level'),
      perks: q('.siege-perks'),
      shock: q('.siege-shock'),
      turrets: q('.siege-turrets'),
      msg: q('.siege-msg'),
      levelup: q('.siege-levelup'),
      levelHead: q('.siege-levelup-head b'),
      pause: q('.siege-pause'),
      card: q('.arc-card'),
    };
    parent.appendChild(this.root);
  }

  /** Where the screen is: tests and the dev console read it */
  get state(): Phase {
    return this.phase;
  }

  get session(): SiegeSession | null {
    return this.attempt?.session ?? null;
  }

  get choices(): readonly SongOffer[] {
    return this.offers;
  }

  // --------------------------------------------------------------------------
  // Lifecycle
  // --------------------------------------------------------------------------

  show(settings: Settings): void {
    this.settings = settings;
    this.visible = true;
    this.phase = 'card';
    this.attempt = null;
    this.result = null;
    this.notice = '';
    this.stage.setPerspective(settings.perspective, true);
    this.stage.setFocus(settings.effects !== 'full');
    audio.stopPreview(150);
    this.arena?.dispose();
    this.arena = new SiegeArena(this.stage.overlay, settings.effects === 'night' ? NIGHT : THEME, settings.effects !== 'full');
    this.arena.setVisible(false);
    this.lanes.start();
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('resize', this.layout);
    document.addEventListener('visibilitychange', this.onBlur);
    this.root.classList.remove('hidden');
    this.drawOffers();
    this.showCard();
    this.lastFrame = this.now();
    cancelAnimationFrame(this.raf);
    const loop = (t: number) => {
      if (!this.visible) return;
      try {
        this.frame(t);
      } finally {
        // One frame that throws must not end the loop: the screen would freeze, Esc with it
        if (this.visible) this.raf = requestAnimationFrame(loop);
      }
    };
    this.raf = requestAnimationFrame(loop);
  }

  /** Tear down: listeners, frames, input, audio, the arena. Safe to call more than once */
  close(): void {
    if (!this.visible) return;
    this.visible = false;
    this.token++;
    cancelAnimationFrame(this.raf);
    if (this.attempt) audio.stopSong();
    this.attempt = null;
    this.lanes.stop();
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('resize', this.layout);
    document.removeEventListener('visibilitychange', this.onBlur);
    document.body.classList.remove('in-game');
    this.arena?.dispose();
    this.arena = null;
    if (this.backgroundSet) this.stage.background.setImage(null);
    this.backgroundSet = false;
    this.root.classList.add('hidden');
    this.stage.setFocus(false);
    if (this.settings) this.stage.setPerspective(this.settings.perspective);
  }

  // --------------------------------------------------------------------------
  // Frames
  // --------------------------------------------------------------------------

  /** One frame at `now` (rAF time): inputs by their own timestamps first, then what the frame shows */
  frame(now: number): void {
    const dt = Math.min(0.1, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    audio.sync();
    this.lanes.pollGamepads();
    const inputs = this.lanes.drain();
    switch (this.phase) {
      case 'card':
        this.cardInput(inputs, now);
        break;
      case 'play':
        this.playFrame(inputs, now);
        break;
      case 'levelup':
        this.levelUpInput(inputs, now);
        break;
      case 'resuming':
        this.tickResume(now);
        break;
      case 'paused':
        this.pauseInput(inputs, now);
        break;
      case 'outro':
        if (now >= this.attempt!.outroAt) this.finish();
        break;
      default:
        break;
    }
    this.draw(now, dt);
  }

  /** The global offset and the song's own, as in any other song */
  private get offset(): number {
    return (this.settings?.offsetMs ?? 0) + (this.attempt?.songOffset ?? 0);
  }

  private songNow(perf: number): number {
    return audio.songTimeAt(perf) - this.offset;
  }

  /**
   * Lane inputs and the Space presses not processed yet, in the order they happened, each judged
   * at its own time and never later than `rawNow` (song time as heard, before the offset)
   */
  private feed(inputs: readonly LaneInput[], rawNow: number): void {
    const a = this.attempt!;
    const s = a.session;
    const { offset } = this;
    const events: (LaneInput | { shock: number })[] = [...inputs, ...a.shocks.splice(0).map((shock) => ({ shock }))];
    const at = (e: LaneInput | { shock: number }) => ('shock' in e ? e.shock : e.timestamp);
    events.sort((x, y) => at(x) - at(y));
    for (const e of events) {
      if (s.defeated) break;
      const t = Math.min(rawNow, audio.songTimeAt(at(e))) - offset;
      if ('shock' in e) this.apply(s.shockwave(t));
      else if (e.pressed) {
        this.arena?.press(e.lane);
        this.apply(s.press(e.lane, t));
      } else this.apply(s.release(e.lane, t));
    }
  }

  private playFrame(inputs: LaneInput[], now: number): void {
    const a = this.attempt!;
    const s = a.session;
    const songNow = this.songNow(now);
    this.feed(inputs, audio.songTimeAt(now));
    if (!s.defeated) this.apply(s.advance(songNow - INPUT_GRACE_MS));
    while (a.cues.length && a.cues[0]!.at <= songNow) a.cues.shift()!.run();
    this.scheduleAssist(a);
    if (s.defeated) this.defeat(now);
    else if (s.offer) this.openLevelUp(now);
    else if ((s.complete && songNow >= a.lastEnd + 600) || songNow >= a.endMs) this.clear(now);
  }

  private scheduleAssist(a: Attempt): void {
    if (!this.settings?.assistTick) return;
    // Horizon from the audio clock itself (see GameController.scheduleAssist)
    const until = audio.scheduledSongTimeMs() + ASSIST_LOOKAHEAD_MS;
    while (a.assistIdx < a.assistRows.length && a.assistRows[a.assistIdx]! + a.songOffset <= until) audio.scheduleAt('assist-clap', a.assistRows[a.assistIdx++]! + a.songOffset, 0.8);
  }

  /** What the session's events look like and sound like */
  private apply(events: readonly SiegeEvent[]): void {
    const a = this.attempt;
    if (!a || events.length === 0) return;
    const s = a.session;
    const pf = this.stage.playfield;
    const arena = this.currentArena();
    const palette = this.palette();
    for (const e of events) {
      switch (e.type) {
        case 'hit': {
          const g = enemyAt(e.note.lane, e.note.time, e.note.time, arena);
          pf.hitAt(g.x, g.y, e.grade);
          if (e.grade === 'marvelous' || e.grade === 'perfect') this.stage.background.hit(palette.lane[e.note.lane]!, 0.12);
          // Good and Boo get through the guard: the ring flashes when the core actually lost some
          if (e.core < 0) this.arena?.hurt();
          this.judgment(e.grade);
          break;
        }
        case 'miss': {
          const p = enemyAt(e.note.lane, e.note.time, e.time, arena, s.stacks.slow);
          pf.explodeAt(p.x, p.y);
          this.stage.shake(0.3);
          this.stage.background.hit(palette.accent.danger, 0.4);
          this.arena?.hurt();
          this.judgment('miss');
          break;
        }
        case 'kill': {
          const p = enemyAt(e.note.lane, e.note.time, e.time, arena, s.stacks.slow);
          pf.hitAt(p.x, p.y, 'great');
          if (e.cause === 'turret') this.arena?.turretFire(e.note.lane);
          break;
        }
        case 'hold': {
          const g = enemyAt(e.note.lane, e.note.time, e.note.time, arena);
          if (e.ok) pf.hitAt(g.x, g.y, 'great');
          else this.arena?.hurt();
          break;
        }
        case 'mine': {
          const g = enemyAt(e.note.lane, e.note.time, e.note.time, arena);
          pf.explodeAt(g.x, g.y);
          this.stage.shake(0.35);
          this.stage.background.hit(palette.mine, 1.2);
          this.arena?.hurt();
          audio.play1('mine-explode');
          break;
        }
        case 'heal':
          this.arena?.heal();
          break;
        case 'charge':
          audio.play1('milestone', { gain: 0.45 });
          break;
        case 'shockwave':
          this.arena?.shockwave();
          this.stage.shake(0.25);
          this.stage.background.hit(palette.text.primary, 0.6);
          audio.play1('whoosh', { gain: 0.8 });
          break;
        case 'level':
          this.arena?.levelUp();
          // Every upgrade maxed: the level is reached without a pause
          if (!s.offer) this.message(`LEVEL ${e.level}`, 'hint', 1200);
          break;
        case 'defeat':
          break;
      }
    }
    if (a.lastCombo >= 20 && s.combo === 0) audio.play1('combo-break', { gain: 0.7 });
    a.lastCombo = s.combo;
  }

  // --------------------------------------------------------------------------
  // Pause, level-up, resume
  // --------------------------------------------------------------------------

  /**
   * Stop the audio clock where it is heard now (as GameController.pause): lanes released there,
   * and the inputs and Space presses not processed yet judged first, so none carries over the
   * pause to be judged against a clock that moved. False when those judgments emptied the core:
   * the clock keeps running for defeat()'s tape-stop
   */
  private stopClock(now: number): boolean {
    const a = this.attempt!;
    const raw = audio.songTimeAt(now);
    this.lanes.releaseAll(now);
    this.feed(this.lanes.drain(), raw);
    if (a.session.defeated) return false;
    audio.pause(raw);
    a.pausedAt = raw;
    return true;
  }

  private openLevelUp(now: number): void {
    const a = this.attempt!;
    if (!this.stopClock(now)) return this.defeat(now);
    // The inputs judged while stopping took the last enemy: nothing left to choose for
    if (!a.session.offer) return this.restart();
    this.showLevelUp(now, true);
  }

  /** The choice, with the clock already stopped; `chime` for a level just reached */
  private showLevelUp(now: number, chime: boolean): void {
    const a = this.attempt!;
    this.phase = 'levelup';
    a.levelUpAt = now;
    document.body.classList.remove('in-game');
    if (chime) audio.play1('milestone', { gain: 0.8 });
    this.renderLevelUp();
  }

  private levelUpInput(inputs: LaneInput[], now: number): void {
    const a = this.attempt!;
    for (const e of inputs) {
      if (!e.pressed || e.timestamp < a.levelUpAt + CHOICE_LOCK_MS) continue;
      const slot = SLOT_LANES.indexOf(e.lane as (typeof SLOT_LANES)[number]);
      if (slot < 0) continue;
      const id = a.session.choose(slot);
      if (!id) continue;
      audio.play1('ui-select', { gain: 0.8 });
      if (id === 'plating') this.arena?.heal();
      if (a.session.offer) {
        // Another level was reached on the way: its choice follows
        a.levelUpAt = now;
        this.renderLevelUp();
      } else this.beginResume(now);
      return;
    }
  }

  /** The choice's cards; `arm`: the choice just showed, so the cards stay dim while presses do not pick yet */
  private renderLevelUp(arm = true): void {
    const a = this.attempt!;
    const s = a.session;
    const offer = s.offer ?? [];
    this.el.levelHead!.textContent = `Level ${s.offerLevel}`;
    this.el.levelup!.querySelectorAll('.siege-upgrade').forEach((c) => c.remove());
    const arena = this.currentArena();
    offer.forEach((id, slot) => {
      const lane = SLOT_LANES[slot]!;
      const card = document.createElement('div');
      card.className = 'siege-upgrade glass';
      card.dataset.id = id;
      card.dataset.slot = String(slot);
      const next = s.stacks[id] + 1;
      const max = UPGRADES[id].max;
      card.innerHTML = `
        <kbd class="l${lane}">${ARROWS[lane]}</kbd>
        <b>${UPGRADES[id].name}${Number.isFinite(max) && max > 1 ? ` <small>${ROMAN[next] ?? next}</small>` : ''}</b>
        <p>${escapeHtml(upgradeLine(id, s.stacks, id === 'turret' ? s.turretSide() : null))}</p>
        ${Number.isFinite(max) && max > 1 ? `<span class="siege-pips">${Array.from({ length: max }, (_, i) => `<i class="${i < s.stacks[id] ? 'on' : i === s.stacks[id] ? 'next' : ''}"></i>`).join('')}</span>` : ''}`;
      // On the side its key points to: ← left, ↑ top, → right
      const [dx, dy] = lane === 0 ? [-1, 0] : lane === 2 ? [0, 1] : [1, 0];
      const r = dx !== 0 ? (arena.gate + arena.width / 2) / 2 : (arena.gate + arena.height / 2) / 2;
      const [sx, sy] = this.stage.worldToScreen(dx * r, dy * r);
      card.style.left = `${sx * 100}%`;
      card.style.top = `${sy * 100}%`;
      this.el.levelup!.appendChild(card);
    });
    this.el.levelup!.classList.add('on');
    if (!arm) return;
    this.el.levelup!.classList.remove('locked');
    // Dim until presses count (CHOICE_LOCK_MS), so a press meant for an enemy is seen not to pick
    void this.el.levelup!.offsetWidth;
    this.el.levelup!.classList.add('locked');
  }

  private beginResume(now: number): void {
    const a = this.attempt!;
    this.el.levelup!.classList.remove('on', 'locked');
    this.el.pause!.classList.remove('on');
    this.lanes.drain();
    this.phase = 'resuming';
    a.resumeAt = now + RESUME_COUNTDOWN_MS;
    a.countdownShown = 0;
    document.body.classList.add('in-game');
  }

  /** Frozen field through a 3-2-1, then the song from the exact point it stopped */
  private tickResume(now: number): void {
    const a = this.attempt!;
    const left = Math.ceil((a.resumeAt - now) / (RESUME_COUNTDOWN_MS / 3));
    if (left > 0) {
      if (left !== a.countdownShown) {
        a.countdownShown = left;
        this.message(String(left), 'count', RESUME_COUNTDOWN_MS / 3 - 20);
        audio.play1('ui-move', { gain: 0.7 });
      }
      return;
    }
    this.restart();
  }

  /** The song again from the exact point it stopped */
  private restart(): void {
    const a = this.attempt!;
    this.lanes.drain();
    // Lanes held through the countdown keep their holds alive
    for (let lane = 0; lane < 4; lane++) a.session.setHeld(lane, this.lanes.isLaneHeld(lane));
    this.phase = 'play';
    document.body.classList.add('in-game');
    a.assistIdx = a.assistRows.findIndex((t) => t + a.songOffset >= a.pausedAt);
    if (a.assistIdx < 0) a.assistIdx = a.assistRows.length;
    audio.play(a.pausedAt, 120);
  }

  /** Esc or focus lost during a song; the level-up choice simply waits under the pause card */
  private pause(now: number): void {
    const a = this.attempt;
    if (!a) return;
    if (this.phase === 'play') {
      if (!this.stopClock(now)) return this.defeat(now);
      a.pausedFrom = 'play';
    } else if (this.phase === 'resuming') a.pausedFrom = 'play';
    else if (this.phase === 'levelup') a.pausedFrom = 'levelup';
    else return;
    this.phase = 'paused';
    a.pauseAt = now;
    document.body.classList.remove('in-game');
    this.el.levelup!.classList.remove('on');
    this.el.pause!.classList.add('on');
  }

  /** Enter, or ↑ once the pause card has been up START_LOCK_MS (a pad has no Enter) */
  private pauseInput(inputs: LaneInput[], now: number): void {
    const a = this.attempt!;
    if (inputs.some((e) => e.pressed && e.lane === 2 && e.timestamp >= a.pauseAt + START_LOCK_MS)) this.unpause(now);
  }

  private unpause(now: number): void {
    const a = this.attempt!;
    this.el.pause!.classList.remove('on');
    // A choice waiting, or one reached while pausing (a turret's kill): straight to it, the
    // clock is stopped already and the 3-2-1 comes once, after the pick
    if (a.pausedFrom === 'levelup' || a.session.offer) this.showLevelUp(now, a.pausedFrom !== 'levelup');
    else this.beginResume(now);
  }

  // --------------------------------------------------------------------------
  // Start and end of a song
  // --------------------------------------------------------------------------

  private async start(offer: SongOffer): Promise<void> {
    const token = ++this.token;
    this.phase = 'loading';
    this.notice = '';
    this.showCard();
    try {
      const song = await this.load(offer.entry);
      if (token !== this.token) return;
      const chart =
        song.charts.find((c) => c.difficulty === offer.chart.difficulty) ??
        [...song.charts].sort((x, y) => Math.abs(x.level - offer.chart.level) - Math.abs(y.level - offer.chart.level))[0];
      if (!chart || chart.notes.length === 0) throw new Error('no playable chart');
      await audio.unlock();
      if (token !== this.token) return;
      const settings = this.settings!;
      audio.stopPreview(150);
      audio.stopMenuMusic(300);
      audio.setVolumes({ music: settings.musicVolume, sfx: settings.sfxVolume, voice: settings.voiceVolume });
      void audio.loadSfx();
      let buffer: AudioBuffer | null = null;
      const url = song.silent ? null : assetUrl(song.basePath, song.musicFile);
      if (url) {
        try {
          buffer = await audio.loadMusic(url);
        } catch (e) {
          console.warn('Music unavailable, playing on a silent clock', e);
        }
        if (token !== this.token) return;
      }
      await syncedSongs.read(song);
      if (token !== this.token) return;
      this.begin(offer, song, chart, buffer);
      // Focus lost while the song loaded: no blur comes now, so the song starts paused
      if (document.hidden || !document.hasFocus()) this.pause(this.now());
    } catch (e) {
      if (token !== this.token) return;
      console.warn('Siege: could not load the song', e);
      this.phase = 'card';
      this.notice = `Could not load ${escapeHtml(offer.entry.title)}. Pick another song.`;
      this.showCard();
    }
  }

  private begin(offer: SongOffer, song: Song, chart: Chart, buffer: AudioBuffer | null): void {
    // The rate setting does not apply: Siege plays at 1.0x
    audio.setSong(buffer, 1);
    const notes = chart.notes;
    const first = notes[0]?.time ?? 0;
    const lastEnd = notes.reduce((m, n) => Math.max(m, n.endTime ?? n.time), 0);
    const startMs = Math.min(-1500, first - LEAD_IN_MS);
    const endMs = Math.max(lastEnd + 1200, buffer ? Math.min(audio.songDurationMs, lastEnd + 6000) : 0);
    const timing = buildTimingData(chart.timing);
    const rank = siegeProgress(siegeAttempts.all()).rank;
    const session = new SiegeSession({ notes, beatAt: (ms) => timing.timeToBeat(ms), rank, random: this.random });
    const goAt = Math.max(startMs + 1300, first - 1500);
    const a: Attempt = {
      offer,
      song,
      chart,
      notes,
      timing,
      session,
      rank,
      first,
      lastEnd,
      startMs,
      endMs,
      songOffset: getSongOffset(song.id),
      cues: [
        { at: startMs + 250, run: () => this.message('READY?', 'ready', 1100) },
        { at: goAt, run: () => this.message('GO!', 'go', 800) },
      ],
      assistRows: [...new Set(notes.filter((n) => n.type !== 'mine').map((n) => n.time))].sort((x, y) => x - y),
      assistIdx: 0,
      pausedAt: 0,
      resumeAt: 0,
      countdownShown: 0,
      levelUpAt: 0,
      pausedFrom: 'play',
      pauseAt: 0,
      outroAt: 0,
      cleared: false,
      cursor: 0,
      shocks: [],
      lastCombo: 0,
    };
    this.attempt = a;
    this.result = null;
    this.shown = {};
    this.el.msg!.innerHTML = '';
    this.stage.background.setImage(assetUrl(song.basePath, song.background));
    this.backgroundSet = true;
    this.el.title!.textContent = song.title;
    this.el.chart!.textContent = `${chart.difficulty.toUpperCase()} ${chart.level}`;
    this.el.chart!.dataset.diff = chart.difficulty;
    this.root.classList.add('playing');
    this.root.classList.remove('carded');
    document.body.classList.add('in-game');
    this.lanes.drain();
    this.phase = 'play';
    audio.loadSfx().then(() => {
      if (this.attempt !== a || this.phase !== 'play') return;
      audio.scheduleCountdown(startMs + 250, goAt);
    });
    audio.play(startMs);
  }

  private clear(now: number): void {
    const a = this.attempt!;
    this.phase = 'outro';
    a.cleared = true;
    a.outroAt = now + OUTRO_CLEAR_MS;
    const fc = a.session.summary().fullCombo;
    this.message(fc ? 'FULL COMBO' : 'CLEARED', fc ? 'fc-great' : 'cleared', 2400);
    audio.play1('clear-fanfare', { gain: 0.8 });
    audio.play1(fc ? 'vo-full-combo' : 'vo-cleared', { duck: true });
    audio.fadeOut(2.2);
  }

  private defeat(now: number): void {
    const a = this.attempt!;
    this.phase = 'outro';
    a.cleared = false;
    a.outroAt = now + OUTRO_DEFEAT_MS;
    this.el.levelup!.classList.remove('on', 'locked');
    audio.tapeStop(1.6);
    audio.play1('fail');
    audio.play1('vo-failed', { duck: false });
    this.message('CORE DOWN', 'failed', 2600);
    // The core goes up with every enemy still on the field: nothing is judged any more
    this.stage.playfield.explodeAt(0, 0);
    this.arena?.hurt();
    this.stage.shake(0.6);
    this.stage.background.hit(this.palette().accent.danger, 1.5);
  }

  /** The song is over (cleared or defeated): saved, then the results card */
  private finish(): void {
    const a = this.attempt!;
    const sum = a.session.summary();
    const attempt: SiegeAttempt = {
      date: Date.now(),
      songId: a.song.id,
      difficulty: a.chart.difficulty,
      title: a.song.title,
      chartLevel: a.chart.level,
      score: sum.score,
      accuracy: Math.round(sum.accuracy * 100) / 100,
      cleared: a.cleared,
      fullCombo: a.cleared && sum.fullCombo,
      level: sum.level,
      upgrades: sum.upgrades,
    };
    const before = siegeProgress(siegeAttempts.all());
    const chartBefore = before.charts.get(chartKey(attempt.songId, attempt.difficulty));
    // Storage full or blocked: the results still show, and say so
    const saved = siegeAttempts.add(attempt);
    const after = saved ? siegeProgress(siegeAttempts.all()) : before;
    this.result = {
      attempt,
      offer: a.offer,
      stars: starsFor(attempt),
      previousBest: chartBefore?.best ?? null,
      previousStars: chartBefore?.stars ?? 0,
      rankBefore: before.rank,
      rankAfter: after.rank,
      maxCombo: sum.maxCombo,
      saved,
    };
    audio.stopSong();
    this.attempt = null;
    this.phase = 'card';
    document.body.classList.remove('in-game');
    const record = attempt.cleared && (this.result.previousBest === null || attempt.score > this.result.previousBest);
    audio.play1(after.rank > before.rank || record ? 'clear-fanfare' : 'ui-select', { gain: 0.7 });
    audio.playMenuMusic(2500);
    this.showCard();
  }

  /** Esc on the pause card: the song is dropped, not saved */
  private stop(): void {
    audio.stopSong();
    audio.playMenuMusic(1500);
    this.attempt = null;
    this.phase = 'card';
    this.notice = 'Song stopped, not saved.';
    document.body.classList.remove('in-game');
    this.showCard();
  }

  // --------------------------------------------------------------------------
  // Keys
  // --------------------------------------------------------------------------

  /** Lane presses on the cards: ← → choose a song, ↑ plays it (a pad has no Enter) */
  private cardInput(inputs: LaneInput[], now: number): void {
    for (const e of inputs) {
      if (!e.pressed || now - this.cardAt < START_LOCK_MS) continue;
      if (this.result) {
        if (e.lane === 2) this.toOffers();
        continue;
      }
      if (e.lane === 0 || e.lane === 3) this.select(this.selected + (e.lane === 0 ? -1 : 1));
      else if (e.lane === 2) this.play();
      return;
    }
  }

  private select(i: number): void {
    if (i < 0 || i >= this.offers.length || i === this.selected) return;
    this.selected = i;
    audio.play1('ui-move', { gain: 0.6 });
    this.root.querySelectorAll('.siege-offers li').forEach((li, j) => li.classList.toggle('on', j === i));
  }

  private play(): void {
    const offer = this.offers[this.selected];
    if (offer) void this.start(offer);
  }

  private toOffers(): void {
    this.result = null;
    this.notice = '';
    this.drawOffers();
    audio.play1('ui-move', { gain: 0.6 });
    this.showCard();
  }

  private onKey = (e: KeyboardEvent) => {
    if (!this.visible) return;
    const now = this.now();
    if (e.code === 'Escape') {
      e.preventDefault();
      if (e.repeat) return;
      switch (this.phase) {
        case 'card':
          this.deps.onClose();
          break;
        case 'loading':
          this.token++;
          this.phase = 'card';
          this.showCard();
          break;
        case 'play':
        case 'levelup':
        case 'resuming':
          audio.play1('ui-back', { gain: 0.6 });
          this.pause(now);
          break;
        case 'paused':
          audio.play1('ui-back', { gain: 0.6 });
          this.stop();
          break;
        case 'outro':
          this.finish();
          break;
      }
    } else if (e.code === 'Enter') {
      e.preventDefault();
      if (e.repeat) return;
      if (this.phase === 'paused') this.unpause(now);
      else if (this.phase === 'card') {
        if (this.result) this.toOffers();
        else this.play();
      }
    } else if (e.code === 'Space') {
      e.preventDefault();
      if (!e.repeat && this.phase === 'play') this.attempt!.shocks.push(e.timeStamp);
    } else if (e.code === 'KeyR' && !e.repeat && this.phase === 'card' && this.result) {
      e.preventDefault();
      void this.start(this.result.offer);
    }
  };

  private onBlur = () => {
    if (document.hidden || !document.hasFocus()) this.pause(this.now());
  };

  // --------------------------------------------------------------------------
  // Drawing
  // --------------------------------------------------------------------------

  private palette() {
    return this.settings?.effects === 'night' ? NIGHT : THEME;
  }

  private currentArena(): Arena {
    return arenaFor(this.stage.freeArea());
  }

  private draw(now: number, dt: number): void {
    const { width, height } = this.stage.size;
    const a = this.attempt;
    const time = now / 1000;
    if (!a || this.phase === 'loading') {
      this.stage.background.update({ width, height, time, beat: audio.menuBeatAt(now) ?? -1, energy: 0.2, danger: 0, dt });
      this.stage.playfield.updateFree({ time, dt, arrows: [] });
      this.arena?.setVisible(false);
      this.stage.render(dt);
      return;
    }
    const s = a.session;
    const view = this.songNow(now);
    const arena = this.currentArena();
    const beat = a.timing.timeToBeat(view);
    const pulse = beat >= 0 ? Math.exp(-(beat - Math.floor(beat)) * 6) : 0;
    const share = s.core / s.coreMax;
    this.stage.background.update({ width, height, time, beat, energy: Math.min(1, s.combo / 150), danger: share < 0.25 ? 1 - share / 0.25 : 0, dt });
    const { arrows, tails, satellites } = this.field(a, view, arena);
    this.stage.playfield.updateFree({ time, dt, arrows });
    if (this.arena) {
      this.arena.setVisible(true);
      this.arena.update({
        arena,
        time,
        dt,
        coreShare: share,
        xpShare: xpProgress(s.xp).share,
        pulse,
        tails,
        satellites,
        turrets: s.turrets.map((t) => t.lane),
        slowField: s.stacks.slow,
        charged: s.stacks.shockwave > 0 && s.charges > 0,
        enemyScale: ENEMY_SCALE,
      });
    }
    this.stage.render(dt);
    this.updateHud(a, view);
  }

  /** Enemies on screen at song time `view`: arrows, hold tails, satellites */
  private field(a: Attempt, view: number, arena: Arena): { arrows: FreeArrow[]; tails: ArenaTail[]; satellites: { x: number; y: number }[] } {
    const s = a.session;
    const slow = s.stacks.slow;
    const notes = a.notes;
    const arrows: FreeArrow[] = [];
    const tails: ArenaTail[] = [];
    const satellites: { x: number; y: number }[] = [];
    // After a defeat the field is empty: enemies piling into a dead core would read as still in play
    if (s.defeated) return { arrows, tails, satellites };
    const gone = (n: Note): boolean => {
      if (s.isDestroyed(n)) return true;
      const rt = s.runtime(n);
      if (n.type === 'mine') return rt.resolved;
      if (!isLong(n)) return rt.grade !== undefined;
      return rt.resolved && n.endTime! <= view;
    };
    while (a.cursor < notes.length && gone(notes[a.cursor]!)) a.cursor++;
    const tailRadius = (n: Note) => radiusAt(n.lane, Math.min(1, pathFraction(n.endTime! - view, slow)), arena);
    for (let i = a.cursor; i < notes.length; i++) {
      const n = notes[i]!;
      if (n.time - TRAVEL_MS > view) break;
      if (gone(n)) continue;
      const rt = s.runtime(n);
      if (n.type === 'mine') {
        const p = enemyAt(n.lane, n.time, view, arena, slow);
        satellites.push({ x: p.x, y: p.y });
        continue;
      }
      if (rt.grade === undefined) {
        // Coming in, or crashing into the core inside its window
        const p = enemyAt(n.lane, n.time, view, arena, slow);
        arrows.push({ lane: n.lane, x: p.x, y: p.y, scale: ENEMY_SCALE });
        if (isLong(n)) tails.push({ lane: n.lane, from: radiusAt(n.lane, p.d, arena), to: tailRadius(n), roll: n.type === 'roll', state: 'live' });
        continue;
      }
      if (!isLong(n)) continue;
      const h = rt.hold!;
      if (h.active) {
        // Head held on the gate while the tail comes in
        const g = enemyAt(n.lane, n.time, n.time, arena);
        arrows.push({ lane: n.lane, x: g.x, y: g.y, scale: ENEMY_SCALE });
        tails.push({
          lane: n.lane,
          from: arena.gate,
          to: Math.max(arena.gate, tailRadius(n)),
          roll: n.type === 'roll',
          state: s.judge.isHeld(n.lane) ? 'held' : 'live',
        });
      } else if (h.result === 'ng') {
        const to = tailRadius(n);
        if (to > arena.gate) tails.push({ lane: n.lane, from: arena.gate, to, roll: n.type === 'roll', state: 'dead' });
      }
    }
    return { arrows, tails, satellites };
  }

  private set(key: string, value: string, apply: (v: string) => void): void {
    if (this.shown[key] === value) return;
    this.shown[key] = value;
    apply(value);
  }

  private updateHud(a: Attempt, view: number): void {
    const s = a.session;
    this.set('points', fmt(s.points), (v) => (this.el.points!.textContent = v));
    this.set('acc', `${s.accuracy.toFixed(2)}%`, (v) => (this.el.acc!.textContent = v));
    this.set('combo', s.combo >= 4 ? String(s.combo) : '', (v) => (this.el.combo!.textContent = v));
    const xp = xpProgress(s.xp);
    this.set('level', `LV ${s.level} · ${s.xp - xp.from}/${xp.to - xp.from} XP`, (v) => (this.el.level!.textContent = v));
    const progress = Math.max(0, Math.min(1, (view - a.first) / Math.max(1, a.lastEnd - a.first)));
    this.set('progress', progress.toFixed(3), (v) => (this.el.progress!.style.transform = `scaleX(${v})`));
    const perks = UPGRADE_IDS.filter((id) => s.stacks[id] > 0)
      .map((id) => `<li data-id="${id}">${UPGRADES[id].name}${s.stacks[id] > 1 ? ` <small>${ROMAN[s.stacks[id]] ?? s.stacks[id]}</small>` : ''}</li>`)
      .join('');
    this.set('perks', perks, (v) => (this.el.perks!.innerHTML = v));
    const shock =
      s.stacks.shockwave > 0
        ? `<kbd>Space</kbd><span>Shockwave</span>${Array.from({ length: SHOCKWAVE_MAX_CHARGES }, (_, i) => `<i class="${i < s.charges ? 'on' : ''}"></i>`).join('')}`
        : '';
    this.set('shock', shock, (v) => (this.el.shock!.innerHTML = v));
    const turrets = s.turrets.map((t) => `<span>Turret <b class="l${t.lane}">${ARROWS[t.lane]}</b> ${t.notes.length}</span>`).join('');
    this.set('turrets', turrets, (v) => (this.el.turrets!.innerHTML = v));
    this.set('danger', String(s.core / s.coreMax < 0.25), (v) => this.el.core!.classList.toggle('danger', v === 'true'));
  }

  private judgment(grade: JudgmentGrade): void {
    const el = this.el.judge!;
    el.textContent = JUDGMENT_LABEL[grade];
    el.dataset.grade = grade;
    el.getAnimations?.().forEach((x) => x.cancel());
    el.animate?.(
      [
        { transform: 'scale(1.35)', opacity: 1 },
        { transform: 'scale(1)', opacity: 1, offset: 0.2 },
        { transform: 'scale(1)', opacity: 0 },
      ],
      { duration: 700, easing: 'ease-out', fill: 'forwards' }
    );
  }

  /** Big centered message, as the gameplay HUD's (same look: hud.css .hud-msg) */
  private message(text: string, variant: string, durationMs: number): void {
    const node = document.createElement('div');
    node.className = `hud-msg hud-msg-${variant}`;
    node.textContent = text;
    this.el.msg!.appendChild(node);
    const anim = node.animate?.(
      [
        { transform: 'scale(2.2) skewX(-8deg)', opacity: 0, letterSpacing: '0.6em' },
        { transform: 'scale(1) skewX(-8deg)', opacity: 1, letterSpacing: '0.08em', offset: 0.15 },
        { transform: 'scale(1.04) skewX(-8deg)', opacity: 1, offset: 0.8 },
        { transform: 'scale(1.1) skewX(-8deg)', opacity: 0 },
      ],
      { duration: durationMs, easing: 'cubic-bezier(.2,.9,.2,1)', fill: 'forwards' }
    );
    if (anim) anim.finished.then(() => node.remove()).catch(() => node.remove());
  }

  /** The level-up cards follow the arena on a resize */
  private layout = (): void => {
    if (this.phase === 'levelup') this.renderLevelUp(false);
  };

  // --------------------------------------------------------------------------
  // Cards
  // --------------------------------------------------------------------------

  private drawOffers(): void {
    const rank = siegeProgress(siegeAttempts.all()).rank;
    this.offers = drawOffers(this.deps.songs(), rank, this.random);
    this.selected = 0;
  }

  private showCard(): void {
    this.cardAt = this.now();
    this.root.classList.remove('playing');
    this.root.classList.add('carded');
    this.el.levelup!.classList.remove('on', 'locked');
    this.el.pause!.classList.remove('on');
    const attempts = siegeAttempts.all();
    const main = this.result ? this.resultHtml(this.result) : this.introHtml(attempts);
    this.el.card!.innerHTML = cardHtml(main, this.historyHtml(attempts));
  }

  private introHtml(attempts: readonly SiegeAttempt[]): string {
    const progress = siegeProgress(attempts);
    const loading = this.phase === 'loading';
    const any = this.offers.some((o) => !o.inBand);
    const offers = this.offers.length
      ? `<ul class="siege-offers">${this.offers
          .map((o, i) => {
            const p = progress.charts.get(chartKey(o.entry.id, o.chart.difficulty));
            return `<li class="${i === this.selected ? 'on' : ''}">
              <span class="siege-offer-title">${escapeHtml(o.entry.title)}</span>
              <span class="siege-offer-meta">${escapeHtml(o.entry.artist)} · <b data-diff="${o.chart.difficulty}">${o.chart.difficulty.toUpperCase()} ${o.chart.level}</b></span>
              <span class="siege-offer-best">${starsHtml(p?.stars ?? 0)}${p?.best != null ? ` best ${fmt(p.best)}` : ''}</span>
            </li>`;
          })
          .join('')}</ul>`
      : `<p class="arc-notice">Your library has no charts to play. Add songs, then come back.</p>`;
    return `
      <h2>Siege</h2>
      <p class="arc-lead">The chart's notes rush the core from four sides: ← from the left, → from the right, ↑ from the top, ↓ from the bottom. Hit each one as it touches the ring; kills give XP, and every level-up pauses the song for an upgrade.</p>
      <p class="siege-rank">Rank <b>${progress.rank}</b> · chart levels ${bandLabel(progress.rank)}${any ? ' · <span>not enough songs there: nearest levels added</span>' : ''}</p>
      ${offers}
      ${loading ? '<p class="arc-hint">Loading…</p>' : ''}
      ${this.notice ? `<p class="arc-notice">${this.notice}</p>` : ''}
      ${actionsHtml([
        [['←', '→'], 'Choose'],
        [['Enter', '↑'], 'Play'],
        [['Esc'], 'Back'],
      ])}`;
  }

  private resultHtml(r: Result): string {
    const at = r.attempt;
    let tag: string;
    if (!at.cleared) tag = tagHtml('Core destroyed: nothing gained', 'bad');
    else if (r.previousBest === null) tag = tagHtml('First clear of this song', 'good');
    else if (at.score > r.previousBest) tag = tagHtml(`New best · +${fmt(at.score - r.previousBest)}`, 'best');
    else tag = tagHtml(`${at.score === r.previousBest ? 'Your best' : `−${fmt(r.previousBest - at.score)} vs your best`}`);
    // Stars count only once stored
    const newStars = r.saved ? Math.max(0, r.stars - r.previousStars) : 0;
    const rankLine =
      r.rankAfter > r.rankBefore
        ? `<p class="siege-rankup">Rank ${r.rankAfter}: chart levels ${bandLabel(r.rankAfter)}${UPGRADE_IDS.filter((id) => UPGRADES[id].rank === r.rankAfter)
            .map((id) => ` · ${UPGRADES[id].name} unlocked`)
            .join('')}</p>`
        : '';
    const upgrades = at.upgrades.length
      ? `<ul class="siege-perks siege-taken">${at.upgrades.map((id) => `<li>${UPGRADES[id].name}</li>`).join('')}</ul>`
      : '<p class="arc-hint">No upgrade taken.</p>';
    return `
      <h2>${escapeHtml(at.title)} <small class="siege-chart" data-diff="${at.difficulty}">${at.difficulty.toUpperCase()} ${at.chartLevel}</small></h2>
      ${bigNumberHtml('Score', fmt(at.score))}
      ${tag}
      ${r.saved ? '' : '<p class="arc-notice">Not saved: the browser refused to store this attempt (storage full or blocked).</p>'}
      <p class="siege-result-stars">${starsHtml(r.stars)}${newStars ? `<span>+${newStars} ★</span>` : ''}</p>
      <p class="arc-sub">Accuracy ${at.accuracy.toFixed(2)}% · level ${at.level} · max combo ${r.maxCombo}</p>
      ${upgrades}
      ${rankLine}
      ${actionsHtml([
        [['Enter', '↑'], 'Next song'],
        [['R'], 'Retry'],
        [['Esc'], 'Back'],
      ])}`;
  }

  private historyHtml(attempts: readonly SiegeAttempt[]): string {
    if (attempts.length === 0) {
      return emptyHistoryHtml(
        `Every song you play is kept here with its score and stars: 1 for a clear, 2 at 90%, 3 for a full combo. Each ${STARS_PER_RANK} stars raise your rank: harder songs, and two more upgrades.`
      );
    }
    const p = siegeProgress(attempts);
    const toNext = p.toNext === null ? 'top rank' : `${p.toNext} ★ to rank ${p.rank + 1}`;
    const fill = p.toNext === null ? 1 : (STARS_PER_RANK - p.toNext) / STARS_PER_RANK;
    const unlocks = UPGRADE_IDS.filter((id) => UPGRADES[id].rank > 1)
      .map((id) => `<li class="${p.rank >= UPGRADES[id].rank ? 'on' : ''}">${UPGRADES[id].name} <small>rank ${UPGRADES[id].rank}</small></li>`)
      .join('');
    const best = attempts.reduce<SiegeAttempt | null>((b, x) => (x.cleared && (!b || x.score > b.score) ? x : b), null);
    const current = this.result?.attempt ?? null;
    const recent = attempts
      .slice(-RECENT_ROWS)
      .reverse()
      .map((x) => ({
        date: x.date,
        value: `<span class="siege-recent-title">${escapeHtml(x.title)}</span> ${x.cleared ? `${fmt(x.score)} ${starsHtml(starsFor(x))}` : '<em>core down</em>'}`,
        best: x === best,
        now: current !== null && x.date === current.date,
      }));
    return `
      <h3>Rank <b>${p.rank}</b>${p.rank >= MAX_RANK ? '' : ` of ${MAX_RANK}`} · <b>${p.stars}</b> ★ · ${p.charts.size} song${p.charts.size === 1 ? '' : 's'}</h3>
      <div class="siege-ladder" title="${toNext}"><i style="transform: scaleX(${fill})"></i><span>${toNext}</span></div>
      <ul class="siege-unlocks">${unlocks}</ul>
      ${best ? `<p class="arc-hint">Best ${fmt(best.score)} on ${escapeHtml(best.title)}</p>` : ''}
      ${recentHtml(recent)}`;
  }
}
