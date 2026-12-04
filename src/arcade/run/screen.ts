import { audio } from '../../audio';
import { KEY_TO_DIRECTION, type Chart, type Difficulty, type Settings, type Song } from '../../types';
import type { SongEntry } from '../../core/manifest';
import type { PatternFeature } from '../../core/patterns';
import { buildTimingData } from '../../core/timing-data';
import type { Stage } from '../../render/stage';
import { input, type InputManager } from '../../input';
import { escapeHtml } from '../../ui/dom';
import type { PlayChart, PlayOptions } from '../play';
import { emptyHistoryHtml, recentHtml } from '../history';
import { actionsHtml, bigNumberHtml, cardHtml, optionHtml, tagHtml } from '../ui';
import { CARDS, CARD_IDS, MAX_SHIELDS, cardPool, cardTerms, offerCards, starsToNextUnlock, type CardId, type FloorEffects } from './cards';
import { FLOORS, chartChoices, comfortLevel, firstOfEachDifficulty, floorTarget, pickRoutes, type ChartChoice, type Clear, type Routes } from './library';
import { cutSection, type Section } from './section';
import {
  BOSS_FLOOR,
  bestByAscension,
  clearFloor,
  currentFloor,
  effectsNow,
  endRun,
  lastPact,
  progressAfter,
  runProgress,
  runRuns,
  startRun,
  takeCard,
  targetNow,
  type RunRecord,
  type RunState,
} from './rules';

// ============================================================================
// Run screen: the intro card, the floor map between floors (route and card
// choices), the floors themselves through ctx.playChart, and the end card.
//
// Between floors this screen draws the stage (free layout, nothing on it but
// the background) and reads ← → from the input manager, so arrows, S D K L and
// a dance pad all choose; Enter (or ↑ after a short lock, for a pad) confirms.
// During a floor the game controller owns the stage, the input and Esc: this
// screen only shows its badge (multiplier, shields, cards in force) and waits.
// Floors are played as written: the player's No hands and No mines never
// apply (Clean Sweep's mine removal does), so a run is the same game for all.
//
// Esc between floors asks once more, then abandons: a death on the coming
// floor, as Esc on the pause menu is (spec A4, B6). While it asks, any key only
// takes the question back. The run in progress is never saved; a finished run
// (death or boss) is, with its stars. Leaving the arcade mid-run is neither: no
// run is recorded, as when the app closes.
// ============================================================================

/** ↑ confirms only this long after a screen came up: the floor's last stomp on a pad must not pick a card */
const CONFIRM_LOCK_MS = 1000;
const RECENT_ROWS = 4;
const LANE_LEFT = 0;
const LANE_UP = 2;
const LANE_RIGHT = 3;
const TRAIT_LABELS: Record<PatternFeature, string> = {
  speed: 'speed',
  jack: 'jacks',
  jump: 'jumps',
  hand: 'hands',
  hold: 'holds in hand',
  stamina: 'stamina',
  rhythm: 'rhythm changes',
};

export type RunStage = Pick<Stage, 'playfield' | 'background' | 'size' | 'render' | 'setPerspective' | 'setFocus'>;
export type RunInput = Pick<InputManager, 'start' | 'stop' | 'drain' | 'pollGamepads'>;

/** The library as the run sees it (src/ui/my-levels.ts, src/core/loader.ts, the score book) */
export interface RunLibrary {
  songs(): readonly SongEntry[];
  loadSong(entry: SongEntry): Promise<Song>;
  /** Personal level, when known */
  level(songId: string, difficulty: Difficulty): number | undefined;
  traits(songId: string, difficulty: Difficulty): readonly PatternFeature[];
  /** The score book's records */
  clears(): Clear[];
}

export interface RunScreenDeps {
  stage: RunStage;
  settings(): Settings;
  playChart: PlayChart;
  /** Esc on a card: back to the mosaic */
  exit(): void;
  library: RunLibrary;
}

type Phase = 'intro' | 'route' | 'loading' | 'play' | 'cards' | 'end';

interface EndState {
  record: RunRecord;
  first: boolean;
  previousBest: number | null;
  cards: CardId[];
  ascension: number | null;
  totalStars: number;
}

const fmt = (n: number): string => Math.round(n).toLocaleString('en-US');
const mult = (m: number): string => `×${m.toFixed(2)}`;

export class RunScreen {
  private readonly root: HTMLElement;
  private visible = false;
  private raf = 0;
  private lastFrame = 0;
  private settings: Settings | null = null;
  private phase: Phase = 'intro';
  private run: RunState | null = null;
  private ascension = 0;
  private routes: Routes = { routes: [], off: null };
  private offer: CardId[] = [];
  private pick = 0;
  private notice = '';
  /** Esc once between floors: the next Esc abandons */
  private armed = false;
  /** Bumped by close() and by an abandon: an awaited load or floor that comes back late is dropped */
  private token = 0;
  /** Songs that failed to load or to play in this run: none of their charts is offered again */
  private failed = new Set<string>();
  private lastFloor: { title: string; score: number; percentage: number; life: number } | null = null;
  private end: EndState | null = null;
  private screenAt = 0;
  /** Bumped by every screen change */
  private screens = 0;

  constructor(
    parent: HTMLElement,
    private readonly deps: RunScreenDeps,
    private readonly lanes: RunInput = input,
    private readonly now: () => number = () => performance.now(),
    private readonly random: () => number = Math.random,
    private readonly date: () => number = () => Date.now()
  ) {
    this.root = document.createElement('div');
    this.root.className = 'run hidden';
    this.root.innerHTML = `
      <div class="arc-card glass run-card"></div>
      <div class="run-board glass"></div>
      <aside class="run-hud"></aside>`;
    parent.appendChild(this.root);
  }

  get currentPhase(): Phase {
    return this.phase;
  }

  show(settings: Settings): void {
    this.settings = settings;
    this.visible = true;
    this.token++;
    this.run = null;
    this.end = null;
    this.notice = '';
    const last = runRuns.all().at(-1);
    this.ascension = Math.min(last?.ascension ?? 0, runProgress.get().ascension);
    audio.stopPreview(150);
    audio.stopMenuMusic(300);
    window.addEventListener('keydown', this.onKey);
    this.root.classList.remove('hidden');
    this.enterScreens();
    this.setPhase('intro');
    this.lastFrame = this.now();
    cancelAnimationFrame(this.raf);
    const loop = (t: number) => {
      if (!this.visible) return;
      this.frame(t);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  /**
   * Tear down; safe twice. Mid-floor the shell has already aborted the chart (ctx.playChart's signal),
   * which stops the game controller and resolves as a quit: that quit comes back after this and is
   * dropped (token, visible), so leaving mid-run records nothing. It is not a death.
   */
  close(): void {
    if (!this.visible) return;
    this.visible = false;
    this.token++;
    this.run = null;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKey);
    this.root.classList.add('hidden');
    this.lanes.stop();
    if (this.settings) this.deps.stage.setPerspective(this.settings.perspective);
  }

  /** One frame between floors: lane presses, then the stage. During a floor the game controller does both */
  frame(now: number): void {
    if (this.phase === 'play') {
      this.lastFrame = now;
      return;
    }
    const dt = Math.min(0.1, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this.lanes.pollGamepads();
    this.pumpLanes(now);
    const { width, height } = this.deps.stage.size;
    this.deps.stage.background.update({ width, height, time: now / 1000, beat: -1, energy: this.phase === 'end' ? 0.15 : 0.35, danger: this.danger(), dt });
    this.deps.stage.playfield.updateFree({ time: now / 1000, dt, arrows: [] });
    this.deps.stage.render(dt);
  }

  // --------------------------------------------------------------------------
  // Flow
  // --------------------------------------------------------------------------

  private begin(): void {
    const songs = this.deps.library.songs();
    if (chartChoices(songs, () => undefined).length === 0) {
      this.notice = 'Your library has no charts: add songs to play a run.';
      this.render();
      return;
    }
    this.token++;
    this.failed.clear();
    this.lastFloor = null;
    this.end = null;
    this.run = startRun(this.ascension, this.comfort().level);
    audio.play1('ui-start', { gain: 0.6 });
    this.showRoutes('');
  }

  /** R from the score book, levels personal when known; a chart's level is that of the first under its difficulty */
  private comfort(): { level: number; charts: number } {
    const lib = this.deps.library;
    const chartLevel = new Map<string, number>();
    for (const e of lib.songs()) for (const c of firstOfEachDifficulty(e.charts)) chartLevel.set(`${e.id}::${c.difficulty}`, c.level);
    return comfortLevel(lib.clears(), (songId, difficulty) => lib.level(songId, difficulty as Difficulty) ?? chartLevel.get(`${songId}::${difficulty}`));
  }

  /** Every chart of the library, the failed songs' included */
  private allChoices(): ChartChoice[] {
    const lib = this.deps.library;
    return chartChoices(lib.songs(), (id, d) => lib.level(id, d));
  }

  private showRoutes(notice: string): void {
    const run = this.run!;
    const choices = this.allChoices().filter((c) => !this.failed.has(c.entry.id));
    this.routes = pickRoutes(choices, targetNow(run), new Set(run.played), this.random);
    if (this.routes.routes.length === 0) {
      this.stopUnsaved('No chart of your library could be loaded: run stopped, not saved.');
      return;
    }
    this.pick = 0;
    this.notice = notice;
    this.setPhase('route');
  }

  private confirmRoute(): void {
    const { routes } = this.routes;
    const choice = routes[this.pick];
    if (!choice) return;
    audio.play1('ui-select', { gain: 0.7 });
    void this.playFloor(choice, routes.find((r) => r !== choice) ?? null);
  }

  private async playFloor(choice: ChartChoice, fallback: ChartChoice | null): Promise<void> {
    const run = this.run!;
    const token = this.token;
    const floor = currentFloor(run);
    this.setPhase('loading');
    let song: Song;
    let chart: Chart;
    let section: Section | null = null;
    try {
      song = await this.deps.library.loadSong(choice.entry);
      // The first under its difficulty, as offered (chartChoices)
      const found = song.charts.find((c) => c.difficulty === choice.chart.difficulty);
      if (!found) throw new Error(`No ${choice.chart.difficulty} chart`);
      chart = found;
      if (floor !== BOSS_FLOOR) {
        section = cutSection(chart.notes, buildTimingData(chart.timing));
        if (!section) throw new Error('No notes to play');
      }
    } catch (e) {
      if (token !== this.token) return;
      console.warn(`Run: ${choice.entry.title} could not be loaded`, e);
      this.loadFailed(choice, fallback);
      return;
    }
    if (token !== this.token) return;

    const fx = effectsNow(run);
    this.showPlayHud(run, fx);
    this.setPhase('play');
    const opts: PlayOptions = {
      initialLife: run.life,
      badge: `RUN · FLOOR ${floor}${floor === BOSS_FLOOR ? ' · BOSS' : ''}`,
      quitLabel: 'abandon the run (it counts as a death)',
      rate: fx.rate,
      asWritten: true,
      rules: fx.rules,
      removeMines: fx.removeMines,
      onShield: (left) => this.shieldUsed(left),
      ...(section ? { section } : {}),
      ...(fx.visibility ? { visibility: fx.visibility } : {}),
    };
    const outcome = await this.deps.playChart(song, chart, opts);
    // Closed mid-floor (the shell's abort resolves as a quit) or abandoned: dropped, nothing recorded
    if (token !== this.token || !this.visible) return;
    this.enterScreens();

    if (outcome.kind === 'error') {
      console.warn(`Run: ${choice.entry.title} could not be played`, outcome.error);
      this.loadFailed(choice, fallback);
    } else if (outcome.kind === 'quit') {
      this.finish(true);
    } else {
      const r = outcome.results;
      if (r.failed || r.finalLife <= 0) {
        this.finish(false);
        return;
      }
      this.run = clearFloor(run, { songId: choice.entry.id, score: r.score, life: r.finalLife, shieldsLeft: r.shieldsLeft ?? run.shields });
      this.lastFloor = { title: choice.entry.title, score: r.score, percentage: r.percentage, life: r.finalLife };
      if (floor === BOSS_FLOOR) this.finish(false);
      else this.showCards();
    }
  }

  /** The chosen chart did not load: its song is out for the run, the other route plays instead, or two new ones show */
  private loadFailed(choice: ChartChoice, fallback: ChartChoice | null): void {
    this.failed.add(choice.entry.id);
    if (fallback && !this.failed.has(fallback.entry.id)) {
      this.notice = `${choice.entry.title} could not be loaded: playing ${fallback.entry.title} instead.`;
      void this.playFloor(fallback, null);
      return;
    }
    this.showRoutes(`${choice.entry.title} could not be loaded: two other charts.`);
  }

  private showCards(): void {
    const run = this.run!;
    this.offer = offerCards(cardPool(runProgress.get().stars), run.taken, run.shields, this.random);
    this.pick = 0;
    this.notice = '';
    audio.play1('milestone', { gain: 0.5 });
    if (this.offer.length === 0) this.showRoutes('');
    else this.setPhase('cards');
  }

  private confirmCard(): void {
    const id = this.offer[this.pick];
    if (!id || !this.run) return;
    this.run = takeCard(this.run, id);
    audio.play1(CARDS[id].kind === 'pact' ? 'grade-slam' : 'ui-select', { gain: 0.7 });
    this.showRoutes('');
  }

  /** Death (life at zero or abandoned) or the boss beaten: the run is kept, its stars added */
  private finish(abandoned: boolean): void {
    const run = this.run!;
    this.token++;
    const before = runRuns.all();
    const record = endRun(run, this.date(), abandoned);
    const best = bestByAscension(before).get(record.ascension) ?? null;
    runRuns.add(record);
    const after = progressAfter(runProgress.get(), record);
    runProgress.set(after.progress);
    this.end = {
      record,
      first: !before.some((r) => r.ascension === record.ascension),
      previousBest: best?.score ?? null,
      cards: after.cards,
      ascension: after.ascension,
      totalStars: after.progress.stars,
    };
    this.run = null;
    this.notice = '';
    if (record.cleared >= BOSS_FLOOR) audio.play1('clear-fanfare', { gain: 0.7 });
    else audio.play1('ui-back', { gain: 0.6 });
    this.setPhase('end');
  }

  /** The library let the run down (nothing loads): not the player's death, nothing saved */
  private stopUnsaved(notice: string): void {
    this.token++;
    this.run = null;
    this.notice = notice;
    this.setPhase('intro');
  }

  // --------------------------------------------------------------------------
  // Input
  // --------------------------------------------------------------------------

  private onLane(lane: number, now: number): void {
    // While Esc asks, a lane press only takes the question back: ↑ must not also take a route or a card
    if (this.armed) {
      this.disarm();
      return;
    }
    const n = this.phase === 'route' ? this.routes.routes.length : this.phase === 'cards' ? this.offer.length : 0;
    if (lane === LANE_LEFT || lane === LANE_RIGHT) {
      const d = lane === LANE_LEFT ? -1 : 1;
      if (this.phase === 'intro' || this.phase === 'end') this.setAscension(this.ascension + d);
      else if (n > 1) this.choose(Math.max(0, Math.min(n - 1, this.pick + d)));
    } else if (lane === LANE_UP && now - this.screenAt >= CONFIRM_LOCK_MS) this.confirm();
  }

  /** Lane presses queued since the last frame, in order */
  private pumpLanes(now: number): void {
    for (const e of this.lanes.drain()) if (e.pressed) this.onLane(e.lane, now);
  }

  private onKey = (e: KeyboardEvent) => {
    if (!this.visible || e.repeat || this.phase === 'play') return;
    if (e.code === 'Escape' || e.code === 'Enter') {
      e.preventDefault();
      // A → pressed just before is still queued for the next frame: it acts first (moves the choice,
      // and must not take back the question this Esc is about to ask). If that queue changed the
      // screen (↑ confirmed), this key was meant for the old one
      const screen = this.screens;
      this.pumpLanes(this.now());
      if (this.screens !== screen) return;
      if (e.code === 'Escape') this.escape();
      else this.confirm();
    } else if (this.armed && KEY_TO_DIRECTION[e.code] === undefined) {
      // A lane key (arrows, S D K L) also reaches the input manager: onLane takes the question back then
      this.disarm();
    }
  };

  private disarm(): void {
    this.armed = false;
    this.render();
  }

  private confirm(): void {
    if (this.armed) {
      this.disarm();
      return;
    }
    if (this.phase === 'intro' || this.phase === 'end') this.begin();
    else if (this.phase === 'route') this.confirmRoute();
    else if (this.phase === 'cards') this.confirmCard();
  }

  private escape(): void {
    if (this.phase === 'intro' || this.phase === 'end') {
      this.deps.exit();
      return;
    }
    if (!this.armed) {
      this.armed = true;
      audio.play1('ui-back', { gain: 0.5 });
      this.render();
      return;
    }
    this.armed = false;
    this.finish(true);
  }

  private choose(i: number): void {
    if (i === this.pick) return;
    this.pick = i;
    this.armed = false;
    audio.play1('ui-move', { gain: 0.6 });
    this.render();
  }

  private setAscension(a: number): void {
    const max = runProgress.get().ascension;
    const next = Math.max(0, Math.min(max, a));
    if (next === this.ascension) return;
    this.ascension = next;
    audio.play1('ui-change', { gain: 0.6 });
    this.render();
  }

  // --------------------------------------------------------------------------
  // Screens
  // --------------------------------------------------------------------------

  /** Back to this screen's own layout: free stage, our input */
  private enterScreens(): void {
    const s = this.settings!;
    // The last floor's song picture would stay behind the map
    this.deps.stage.background.setImage(null);
    this.deps.stage.setPerspective(s.perspective, true);
    this.deps.stage.setFocus(s.effects !== 'full');
    this.lanes.start();
    this.lanes.drain();
    this.root.querySelector('.run-hud')!.innerHTML = '';
  }

  private setPhase(phase: Phase): void {
    this.phase = phase;
    this.armed = false;
    this.screenAt = this.now();
    this.screens++;
    this.render();
  }

  private render(): void {
    this.root.dataset.phase = this.phase;
    const card = this.root.querySelector('.run-card') as HTMLElement;
    const board = this.root.querySelector('.run-board') as HTMLElement;
    if (this.phase === 'intro') card.innerHTML = cardHtml(this.introHtml(), this.historyHtml());
    else if (this.phase === 'end') card.innerHTML = cardHtml(this.endHtml(), this.historyHtml());
    else if (this.phase !== 'play') board.innerHTML = this.boardHtml();
  }

  private danger(): number {
    const life = this.run?.life ?? 100;
    return this.phase === 'route' || this.phase === 'cards' ? Math.max(0, 1 - life / 25) : 0;
  }

  private introHtml(): string {
    const { level, charts } = this.comfort();
    const max = runProgress.get().ascension;
    const comfortLine =
      charts >= 5 ? `From your last ${charts} charts cleared with A or better.` : `The default: fewer than 5 charts cleared with A or better (${charts} so far).`;
    // The chosen Ascension included, and never under level 1
    const targets = Array.from({ length: FLOORS }, (_, i) => floorTarget(level, this.ascension, i + 1));
    const [lo, hi] = [Math.min(...targets), Math.max(...targets)];
    const aim = `Floors aim at ${lo === hi ? `level ${lo}` : `${lo} to ${hi}`}${this.ascension ? ` at Ascension ${this.ascension}` : ''}.`;
    return `
      <h2>Run</h2>
      <p class="arc-lead">Seven floors of your own library: six 40-second sections, then a full chart as the boss, on one life bar. Between floors, take one card of three: boons keep you alive, pacts make it harder and multiply your score.</p>
      <div class="run-comfort"><span>Comfort level</span><b>${level}</b><small>${comfortLine} ${aim}</small></div>
      ${max > 0 ? this.ascensionHtml(max) : '<p class="arc-hint">Beat the boss to unlock Ascension 1: every floor one level higher.</p>'}
      ${this.notice ? `<p class="arc-notice">${escapeHtml(this.notice)}</p>` : ''}
      <p class="arc-hint">Esc on the pause menu abandons the run: it counts as a death. Stars from cleared floors are kept.</p>
      ${actionsHtml([...(max > 0 ? [[['←', '→'], 'Ascension'] as const] : []), [['Enter'], 'Start'], [['Esc'], 'Back']])}`;
  }

  private ascensionHtml(max: number): string {
    const a = this.ascension;
    return optionHtml('Ascension', a === 0 ? 'Off' : `${a} · +${a} level${a > 1 ? 's' : ''}`, a > 0, a < max);
  }

  private endHtml(): string {
    const end = this.end!;
    const r = end.record;
    const won = r.cleared >= BOSS_FLOOR;
    const floor = r.cleared + 1;
    const tags = [
      won ? tagHtml('Boss beaten', 'best') : tagHtml(`${r.abandoned ? 'Abandoned' : 'Died'} on ${floor === BOSS_FLOOR ? 'the boss' : `floor ${floor}`}`, 'bad'),
      end.first
        ? tagHtml(`First run${r.ascension ? ` at Ascension ${r.ascension}` : ''}`)
        : end.previousBest !== null && r.score > end.previousBest
          ? tagHtml(`New best${r.ascension ? ` at Ascension ${r.ascension}` : ''}`, 'best')
          : end.previousBest !== null
            ? tagHtml(`Best ${fmt(end.previousBest)}`)
            : '',
    ].join('');
    const pact = lastPact(r.cards);
    const max = runProgress.get().ascension;
    const unlocks = [
      ...end.cards.map((id) => `New card unlocked: <b>${CARDS[id].name}</b>`),
      ...(end.ascension !== null ? [`Ascension ${end.ascension} unlocked`] : []),
    ];
    return `
      <h2>Run</h2>
      ${bigNumberHtml('Score', fmt(r.score))}
      <div class="run-tags">${tags}</div>
      <p class="arc-sub">Floors cleared ${r.cleared}/${FLOORS} · multiplier ${mult(r.multiplier)} · ${r.cards.length} card${r.cards.length === 1 ? '' : 's'}${r.ascension ? ` · Ascension ${r.ascension}` : ''}</p>
      ${won ? '' : `<p class="run-hurt">${pact ? `The card that hurt most: <b>${CARDS[pact].name}</b>` : 'No pact taken'}</p>`}
      ${r.cards.length ? `<ul class="run-chips">${r.cards.map((id) => `<li class="${CARDS[id].kind}">${CARDS[id].name}</li>`).join('')}</ul>` : ''}
      <p class="run-stars">+${r.stars} ★ · ${end.totalStars} in all</p>
      ${unlocks.map((u) => `<p class="arc-notice">${u}</p>`).join('')}
      ${max > 0 ? this.ascensionHtml(max) : ''}
      ${actionsHtml([...(max > 0 ? [[['←', '→'], 'Ascension'] as const] : []), [['Enter'], 'Again'], [['Esc'], 'Back']])}`;
  }

  private historyHtml(): string {
    const runs = runRuns.all();
    const progress = runProgress.get();
    if (runs.length === 0) {
      return emptyHistoryHtml('Every run is kept: its score, the floor it reached and the cards taken. Stars from cleared floors unlock new cards; beating the boss unlocks the next Ascension.');
    }
    const best = bestByAscension(runs);
    const now = this.phase === 'end' ? (this.end?.record ?? null) : null;
    const recent = runs
      .slice(-RECENT_ROWS)
      .reverse()
      .map((r) => ({
        date: r.date,
        value: `${fmt(r.score)} <small>${r.cleared >= BOSS_FLOOR ? 'boss beaten' : `${r.abandoned ? 'left' : 'died'} on ${r.cleared + 1 === BOSS_FLOOR ? 'the boss' : `floor ${r.cleared + 1}`}`}${r.ascension ? ` · A${r.ascension}` : ''}</small>`,
        best: best.get(r.ascension) === r,
        now: now !== null && r.date === now.date,
      }));
    const ladder = [...best.entries()]
      .sort(([a], [b]) => a - b)
      .map(([a, r]) => `<li><span>${a === 0 ? 'Ascension off' : `Ascension ${a}`}</span><b>${fmt(r.score)}</b></li>`)
      .join('');
    const next = starsToNextUnlock(progress.stars);
    const pool = cardPool(progress.stars).length;
    return `
      <h3>${runs.length} run${runs.length === 1 ? '' : 's'} · <b>${progress.stars}</b> ★ · Ascension ${progress.ascension}/5</h3>
      <ul class="arc-recent run-ladder">${ladder}</ul>
      ${recentHtml(recent)}
      <p class="arc-hint">Cards ${pool}/${CARD_IDS.length}${next ? ` · ${CARDS[next.card].name} unlocks in ${next.stars} ★` : ' · all unlocked'}</p>`;
  }

  private boardHtml(): string {
    const run = this.run;
    if (!run) return '';
    const floor = currentFloor(run);
    const fx = effectsNow(run);
    const target = targetNow(run);
    const where = floor === BOSS_FLOOR ? 'Boss' : `Floor ${floor}`;
    let head: string;
    let body: string;
    if (this.phase === 'cards') {
      const lf = this.lastFloor;
      head = `<p class="run-kicker">${lf ? `${escapeHtml(lf.title)} · ${lf.percentage.toFixed(1)} % · +${fmt(lf.score)}` : ''}</p><h2>Floor ${floor - 1} cleared · choose a card</h2>`;
      body = `<div class="run-picks cards">${this.offer.map((id, i) => this.cardTileHtml(id, i === this.pick)).join('')}</div>`;
    } else {
      const shift = fx.targetShift ? ' (Breather)' : '';
      head = `<p class="run-kicker">${where} · target level ${target}${shift} · ${floor === BOSS_FLOOR ? 'the full chart' : 'a 40-second section'}</p><h2>Choose your chart</h2>`;
      const loading = this.phase === 'loading';
      body = `<div class="run-picks routes${loading ? ' loading' : ''}">${this.routes.routes.map((c, i) => this.routeHtml(c, i === this.pick, target, floor === BOSS_FLOOR)).join('')}</div>`;
      const off = loading ? '' : this.offTargetNotice(target);
      if (off) body += `<p class="arc-notice">${off}</p>`;
    }
    const notice = this.notice ? `<p class="arc-notice">${escapeHtml(this.notice)}</p>` : '';
    const esc = this.armed
      ? `<p class="run-armed">Esc again abandons the run: a death on ${floor === BOSS_FLOOR ? 'the boss' : `floor ${floor}`}. Any other key goes on.</p>`
      : '';
    const actions =
      this.phase === 'loading'
        ? '<p class="run-loading">Loading…</p>'
        : actionsHtml([
            [['←', '→'], 'Choose'],
            [['Enter'], this.phase === 'cards' ? 'Take' : 'Play'],
            [['Esc'], 'Abandon'],
          ]);
    return `${this.mapHtml(run)}<div class="run-step">${head}${body}${notice}${esc}${actions}</div>`;
  }

  /** Why no route is at the target, in words that are true */
  private offTargetNotice(target: number): string {
    if (this.routes.off === 'played') return `Every level-${target} chart left is in a song already played this run: nearest level offered.`;
    if (this.routes.off !== 'none') return '';
    const failedThere = this.allChoices().some((c) => this.failed.has(c.entry.id) && Math.round(c.level) === target);
    return failedThere ? `No level-${target} chart left that loads: nearest level offered.` : `Nothing at level ${target} in your library: the nearest charts instead.`;
  }

  /** The signature: seven floors, where the run is, its life, multiplier, shields and the cards in force */
  private mapHtml(run: RunState): string {
    const floor = currentFloor(run);
    const fx = effectsNow(run);
    const dots = Array.from({ length: FLOORS }, (_, i) => {
      const f = i + 1;
      const state = f < floor ? 'done' : f === floor ? 'here' : 'ahead';
      const level = floorTarget(run.comfort, run.ascension, f, f === floor ? fx.targetShift : 0);
      return `<li class="${state}${f === BOSS_FLOOR ? ' boss' : ''}"><i></i><span>${f === BOSS_FLOOR ? 'Boss' : f}</span><small>Lv ${level}</small></li>`;
    }).join('');
    const life = Math.round(run.life);
    const shields = Array.from({ length: MAX_SHIELDS }, (_, i) => `<i class="${i < run.shields ? 'on' : ''}"></i>`).join('');
    const active = fx.active.length
      ? `<ul class="run-chips">${fx.active.map((id) => `<li class="${CARDS[id].kind}" title="${escapeHtml(CARDS[id].text)}">${CARDS[id].name}<small>${CARDS[id].lasts === 'run' ? 'run' : 'this floor'}</small></li>`).join('')}</ul>`
      : '';
    return `
      <header class="run-map">
        <ol class="run-floors" style="--done:${Math.max(0, floor - 1) / (FLOORS - 1)}">${dots}</ol>
        <div class="run-status">
          <div class="run-life${life < 25 ? ' low' : ''}"><span>Life</span><p><i><b style="width:${life}%"></b></i><em>${life}</em></p></div>
          <div class="run-mult"><span>Multiplier</span><b>${mult(run.multiplier)}</b></div>
          <div class="run-shields"><span>Shields</span><p>${shields}</p></div>
          <div class="run-banked"><span>Banked</span><b>${fmt(run.floors.reduce((a, b) => a + b, 0))}</b></div>
        </div>
        ${active}
      </header>`;
  }

  private routeHtml(c: ChartChoice, on: boolean, target: number, boss: boolean): string {
    const traits = this.deps.library.traits(c.entry.id, c.chart.difficulty).map((t) => TRAIT_LABELS[t]);
    const off = Math.round(c.level) - target;
    return `
      <div class="run-pick route${on ? ' on' : ''}">
        <div class="run-lv"><b>${Math.round(c.level)}</b>${off ? `<small>${off > 0 ? '+' : '−'}${Math.abs(off)}</small>` : ''}</div>
        <h4>${escapeHtml(c.entry.title)}</h4>
        <p class="run-artist">${escapeHtml(c.entry.artist)}</p>
        <p class="run-diff">${c.chart.difficulty} ${c.chart.level}${c.mine !== undefined ? ` · my level ${c.mine.toFixed(1)}` : ''}</p>
        <p class="run-traits">${traits.length ? `Weak for you: ${traits.join(' · ')}` : c.mine !== undefined ? 'No weak pattern for you here' : 'Weak patterns: not known yet'}</p>
        <p class="run-len">${boss ? `Full chart · ${c.chart.steps} steps` : '40-second section'}</p>
      </div>`;
  }

  private cardTileHtml(id: CardId, on: boolean): string {
    const c = CARDS[id];
    return `
      <div class="run-pick card ${c.kind}${on ? ' on' : ''}">
        <small>${c.kind === 'boon' ? 'Boon' : 'Pact'}</small>
        <h4>${c.name}</h4>
        <p>${c.text}</p>
        <em>${cardTerms(c)}</em>
      </div>`;
  }

  // --------------------------------------------------------------------------
  // During a floor
  // --------------------------------------------------------------------------

  private showPlayHud(run: RunState, fx: FloorEffects): void {
    const hud = this.root.querySelector('.run-hud') as HTMLElement;
    const shields = run.shields
      ? `<div class="run-hud-shields">${Array.from({ length: run.shields }, () => '<i class="on"></i>').join('')}</div>`
      : '';
    const cards = fx.active.filter((id) => id !== 'shield');
    hud.innerHTML = `
      <div class="run-hud-mult"><span>Run</span><b>${mult(run.multiplier)}</b></div>
      ${shields}
      ${cards.length ? `<ul class="run-chips">${cards.map((id) => `<li class="${CARDS[id].kind}">${CARDS[id].name}</li>`).join('')}</ul>` : ''}`;
  }

  /** A shield charge took a hit: its pip breaks */
  private shieldUsed(left: number): void {
    const pips = this.root.querySelectorAll<HTMLElement>('.run-hud-shields i.on');
    const pip = pips[pips.length - 1];
    if (pip) {
      pip.classList.remove('on');
      pip.classList.add('broken');
    }
    audio.play1('whoosh', { gain: 0.5 });
    if (left === 0) this.root.querySelector('.run-hud-shields')?.classList.add('spent');
  }
}
