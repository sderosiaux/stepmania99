import { audio } from '../../audio';
import type { Settings } from '../../types';
import type { Stage } from '../../render/stage';
import { input, type InputManager } from '../../input';
import type { PlayChart, PlayOutcome } from '../play';
import {
  ClickScheduler,
  bestRun,
  compareRun,
  notesPerSecond,
  openCheckpoints,
  rampPlan,
  rampRuns,
  runFrom,
  shortDate,
  stageAt,
  tempoMeter,
  stageBpm,
  stageEnergy,
  type RampPlan,
  type RampRun,
} from './rules';
import { emptyHistoryHtml, recentHtml } from '../history';
import { actionsHtml, bigNumberHtml, cardHtml, optionHtml, tagHtml } from '../ui';

// ============================================================================
// Ramp screen: the intro and results cards, and the attempt in between.
//
// The attempt is a generated chart played through ctx.playChart, in the
// game's own playfield and HUD; the game's pause and quit keys apply. While
// it runs, this screen only keeps a frame loop for what the chart can't
// carry: the click track (the generated song is silent), scheduled ahead on
// the song clock, and the tempo meter beside the lanes (stage, BPM, bars to
// the next +5 %), which flashes when the receptors reach a new stage.
// Neither schedules anything once the life bar empties; a click already
// scheduled ahead (at most one) may still sound.
//
// The beat is the game's assist clap and the accent its grade slam: the
// sound set has no kick, and the arcade adds no sound but lane tones (A9).
//
// Between attempts the screen draws the stage itself (the menu backdrop is
// off while a game is open), pulsing at the chosen start's tempo.
// ============================================================================

/** Clicks are scheduled this far ahead of the audio clock (as the assist clap) */
const LOOKAHEAD_MS = 250;
const BEAT_SOUND = 'assist-clap';
const BEAT_GAIN = 0.55;
/** Layered on the beat that starts a stage */
const ACCENT_SOUND = 'grade-slam';
const ACCENT_GAIN = 0.7;
/** After a card shows up, ↑ starts only after this long: the last stomp on a pad must not */
const START_LOCK_MS = 1000;
const RECENT_ROWS = 4;

export type RampStage = Pick<Stage, 'renderMenu' | 'setPerspective'>;
export type RampInput = Pick<InputManager, 'start' | 'stop' | 'drain' | 'pollGamepads'>;

export interface RampDeps {
  stage: RampStage;
  settings(): Settings;
  playChart: PlayChart;
  /** Esc on a card: back to the mosaic (the shell calls close()) */
  onClose(): void;
  lanes?: RampInput;
  now?: () => number;
  /** The stream's seed for each attempt */
  seed?: () => number;
}

interface Attempt {
  plan: RampPlan;
  clicks: ClickScheduler;
  /** The stage the tempo meter shows: a new one makes it flash */
  meterStage: number;
  /** The life bar emptied: nothing more to schedule or announce */
  over: boolean;
}

interface Result {
  run: RampRun;
  first: boolean;
  previousBest: number | null;
  unlocked: number | null;
}

export class RampScreen {
  private readonly root: HTMLElement;
  private readonly lanes: RampInput;
  private readonly now: () => number;
  private readonly seed: () => number;
  private visible = false;
  private raf = 0;
  private lastFrame = 0;
  private cardAt = 0;
  /** The checkpoint the next attempt starts from */
  private start = 0;
  private attempt: Attempt | null = null;
  private result: Result | null = null;
  private notice = '';

  constructor(
    parent: HTMLElement,
    private readonly deps: RampDeps
  ) {
    this.lanes = deps.lanes ?? input;
    this.now = deps.now ?? (() => performance.now());
    this.seed = deps.seed ?? (() => Math.floor(Math.random() * 2 ** 32));
    this.root = document.createElement('div');
    this.root.className = 'ramp hidden';
    this.root.innerHTML = `<div class="arc-card glass"></div>
      <div class="ramp-meter" aria-live="off">
        <span class="ramp-meter-stage"></span>
        <div class="ramp-meter-bpm"><b></b><small>BPM</small></div>
        <div class="ramp-meter-bar"><i></i></div>
        <span class="ramp-meter-next"></span>
      </div>`;
    parent.appendChild(this.root);
  }

  get playing(): boolean {
    return this.attempt !== null;
  }

  show(): void {
    this.visible = true;
    this.attempt = null;
    this.result = null;
    this.notice = '';
    // Last start played, if still open
    const runs = rampRuns.all();
    const last = runs.at(-1)?.start ?? 0;
    this.start = openCheckpoints(runs).includes(last) ? last : 0;
    this.deps.stage.setPerspective(this.deps.settings().perspective);
    audio.stopPreview(150);
    audio.stopMenuMusic(300);
    this.lanes.start();
    window.addEventListener('keydown', this.onKey);
    this.root.classList.remove('hidden');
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

  /** One frame at `now` (rAF time): on a card, lane presses and the backdrop; during an attempt, the click track and the banner */
  frame(now: number): void {
    const dt = Math.min(0.1, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    if (this.attempt) {
      this.tickAttempt(this.attempt, now);
      return;
    }
    this.lanes.pollGamepads();
    for (const e of this.lanes.drain()) {
      if (!e.pressed) continue;
      if (e.lane === 0) this.moveStart(-1);
      else if (e.lane === 3) this.moveStart(1);
      else if (e.lane === 2 && now - this.cardAt >= START_LOCK_MS) {
        void this.begin();
        return;
      }
    }
    this.deps.stage.renderMenu({ time: now / 1000, beat: (now / 60000) * stageBpm(this.start), dt, energy: stageEnergy(this.start) });
  }

  private tickAttempt(a: Attempt, now: number): void {
    if (a.over) return;
    for (const c of a.clicks.due(audio.scheduledSongTimeMs(), audio.paused)) {
      audio.scheduleAt(BEAT_SOUND, c.at, BEAT_GAIN);
      if (c.accent) audio.scheduleAt(ACCENT_SOUND, c.at, ACCENT_GAIN);
    }
    // What the receptors show: song time as heard, minus the player's offset (as gameplay)
    const songNow = audio.songTimeAt(now) - this.deps.settings().offsetMs;
    this.showMeter(a, songNow);
  }

  /** The tempo meter beside the lanes: stage, BPM, bars to the next +5 %; it flashes when the tempo goes up */
  private showMeter(a: Attempt, songNow: number): void {
    const m = tempoMeter(a.plan, songNow);
    const el = this.root.querySelector('.ramp-meter') as HTMLElement;
    (el.querySelector('.ramp-meter-stage') as HTMLElement).textContent = `Stage ${m.stage}`;
    (el.querySelector('.ramp-meter-bpm b') as HTMLElement).textContent = `${m.bpm}`;
    (el.querySelector('.ramp-meter-bar i') as HTMLElement).style.setProperty('--p', `${m.progress}`);
    (el.querySelector('.ramp-meter-next') as HTMLElement).textContent =
      songNow < 0 ? 'Count-in' : m.barsLeft > 0 ? `+5 % in ${m.barsLeft} bar${m.barsLeft === 1 ? '' : 's'}` : 'Top speed';
    if (m.stage > a.meterStage) {
      // The first stage of the attempt is not an increase
      if (a.meterStage >= a.plan.start) {
        el.getAnimations?.().forEach((x) => x.cancel());
        el.animate?.(
          [
            { transform: 'scale(1.25)', filter: 'brightness(2)' },
            { transform: 'scale(1)', filter: 'brightness(1)' },
          ],
          { duration: 700, easing: 'cubic-bezier(0.2, 0.9, 0.2, 1)' }
        );
        el.dataset.up = `${m.stage}`;
      }
      a.meterStage = m.stage;
    }
  }

  private moveStart(dir: -1 | 1): void {
    const open = openCheckpoints(rampRuns.all());
    const next = open[open.indexOf(this.start) + dir];
    if (next === undefined) return;
    this.start = next;
    audio.play1('ui-move', { gain: 0.6 });
    this.showCard();
  }

  private async begin(): Promise<void> {
    if (!this.visible || this.attempt) return;
    const plan = rampPlan(this.start, this.seed());
    const attempt: Attempt = { plan, clicks: new ClickScheduler(plan.clicks, LOOKAHEAD_MS), meterStage: plan.start - 1, over: false };
    this.attempt = attempt;
    this.result = null;
    this.notice = '';
    this.root.classList.add('playing');
    document.body.classList.add('ramp-run');
    // The game starts the input manager afresh: no press from the card reaches the chart
    this.lanes.stop();
    const outcome = await this.deps.playChart(plan.song, plan.chart, {
      badge: 'RAMP',
      quitLabel: 'stop this attempt (not saved)',
      asWritten: true,
      energy: (ms) => stageEnergy(stageAt(plan, ms)),
      onFail: () => {
        attempt.over = true;
      },
    });
    if (this.attempt !== attempt) return;
    this.end(attempt, outcome);
  }

  private end(attempt: Attempt, outcome: PlayOutcome): void {
    this.attempt = null;
    this.root.classList.remove('playing');
    document.body.classList.remove('ramp-run');
    this.lanes.start();
    if (outcome.kind === 'finished') {
      const before = rampRuns.all();
      const run = runFrom(attempt.plan, outcome.results, Date.now());
      rampRuns.add(run);
      this.result = { run, ...compareRun(run, before) };
      const record = !this.result.first && run.stage > this.result.previousBest!;
      audio.play1(record ? 'clear-fanfare' : 'ui-select', { gain: 0.7 });
    } else if (outcome.kind === 'quit') {
      this.notice = 'Run stopped, not saved.';
    } else {
      console.error('Ramp: the stream could not start', outcome.error);
      this.notice = 'The stream could not start. Try again.';
    }
    this.showCard();
  }

  // --------------------------------------------------------------------------
  // Keys
  // --------------------------------------------------------------------------

  /** Cards only: during an attempt the game's own keys (pause, resume, quit) apply */
  private onKey = (e: KeyboardEvent) => {
    if (!this.visible || this.attempt) return;
    if (e.code === 'Escape') {
      e.preventDefault();
      this.deps.onClose();
    } else if ((e.code === 'Enter' || e.code === 'Space') && !e.repeat) {
      e.preventDefault();
      void this.begin();
    }
  };

  /**
   * Tear down; safe to call more than once. The shell only closes a game from its cards (Esc), never
   * mid-attempt; if it ever did, the chart would play on: playChart has no way to stop it from here.
   */
  close(): void {
    if (!this.visible) return;
    this.visible = false;
    this.attempt = null;
    cancelAnimationFrame(this.raf);
    this.lanes.stop();
    audio.stopSong();
    window.removeEventListener('keydown', this.onKey);
    document.body.classList.remove('ramp-run');
    this.root.classList.add('hidden');
    this.root.classList.remove('playing');
    this.deps.stage.setPerspective(this.deps.settings().perspective);
  }

  // --------------------------------------------------------------------------
  // Cards
  // --------------------------------------------------------------------------

  private showCard(): void {
    this.cardAt = this.now();
    const runs = rampRuns.all();
    (this.root.querySelector('.arc-card') as HTMLElement).innerHTML = cardHtml(this.result ? this.resultHtml(this.result, runs) : this.introHtml(runs), this.historyHtml(runs));
  }

  private startOption(runs: readonly RampRun[]): string {
    const open = openCheckpoints(runs);
    const i = open.indexOf(this.start);
    return optionHtml('Start at', `Stage ${this.start} · ${Math.round(stageBpm(this.start))} BPM`, i > 0, i < open.length - 1);
  }

  private introHtml(runs: readonly RampRun[]): string {
    return `
      <h2>Ramp</h2>
      <p class="arc-lead">An endless stream of sixteenths that speeds up 5% every 8 bars and brings new patterns as it goes. Your number is the stage you reach before your life bar runs out.</p>
      ${this.startOption(runs)}
      <p class="arc-hint">Jumps join at stage 5, jacks at 10, hands at 15. Every 5 stages reached opens a new start. Esc pauses.</p>
      ${this.notice ? `<p class="arc-notice">${this.notice}</p>` : ''}
      ${actionsHtml([
        [['Enter', '↑'], 'Start'],
        [['←', '→'], 'Start stage'],
        [['Esc'], 'Back'],
      ])}`;
  }

  private resultHtml(res: Result, runs: readonly RampRun[]): string {
    const { run } = res;
    let tag: string;
    if (res.first) tag = tagHtml(run.start ? `First run from stage ${run.start}` : 'First run');
    else if (run.stage > res.previousBest!) tag = tagHtml(`New best${run.start ? ` from stage ${run.start}` : ''} · +${run.stage - res.previousBest!}`, 'best');
    else if (run.stage === res.previousBest) tag = tagHtml('Equals your best', 'good');
    else {
      const d = res.previousBest! - run.stage;
      tag = tagHtml(`${d} stage${d === 1 ? '' : 's'} below your best (${res.previousBest})`);
    }
    return `
      ${bigNumberHtml('Stage', String(run.stage))}
      <div class="ramp-tags">${tag}${res.unlocked !== null ? tagHtml(`Start at stage ${res.unlocked} unlocked`, 'good') : ''}</div>
      <p class="arc-sub">At the break: <b>${Math.round(stageBpm(run.stage))}</b> BPM · <b>${notesPerSecond(run.stage).toFixed(1)}</b> notes/s<br>Accuracy <b>${run.accuracy.toFixed(1)}%</b></p>
      ${this.startOption(runs)}
      ${actionsHtml([
        [['Enter', '↑'], 'Again'],
        [['←', '→'], 'Start stage'],
        [['Esc'], 'Back'],
      ])}`;
  }

  private historyHtml(runs: readonly RampRun[]): string {
    if (runs.length === 0) {
      return emptyHistoryHtml('Every run is kept with its date. After the first one, this shows your best stage from each start and your last runs.');
    }
    const best = bestRun(runs)!;
    const starts = openCheckpoints(runs)
      .map((c) => {
        const b = bestRun(runs, c);
        return `<li class="${c === this.start ? 'on' : ''}${b ? '' : ' none'}"><span>From ${c}</span><b>${b ? b.stage : '—'}</b><small>${b ? shortDate(b.date) : 'not played'}</small></li>`;
      })
      .join('');
    const now = this.result?.run;
    const recent = runs
      .slice(-RECENT_ROWS)
      .reverse()
      .map((r) => ({ date: r.date, value: `Stage ${r.stage}${r.start ? `<small> from ${r.start}</small>` : ''}`, best: r === best, now: now !== undefined && r.date === now.date }));
    return `
      <h3>${runs.length} run${runs.length === 1 ? '' : 's'} · best <b>${best.stage}</b></h3>
      <ul class="ramp-starts" title="Best stage per start">${starts}</ul>
      ${recentHtml(recent)}`;
  }
}
