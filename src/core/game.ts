import type { Song, Chart, Note, Settings, ResultsData, Direction, DirectionStats, HitSample, ErrorMark, NoteVisibility, Held, HeldGrade } from '../types';
import { DIRECTIONS } from '../types';
import { audio, type SfxId } from '../audio';
import { assetUrl } from './loader';
import { applyChartMods, type ChartMods } from './modifiers';
import { input } from '../input';
import type { Stage } from '../render/stage';
import type { Hud } from '../render/hud';
import { arrowLead } from '../render/display-delay';
import { THEME } from '../render/theme';
import { buildTimingData, type TimingData } from './timing-data';
import { JudgeEngine, autoplayInputs, type JudgeEvent, type SyntheticInput } from './judge';
import {
  createScoreState,
  applyEvent,
  chartTotals,
  calculateScore,
  calculatePercentage,
  calculateGrade,
  isFullCombo,
  fullComboTier,
  liveFullComboLamp,
  maxExScore,
  judgedFraction,
  lostPoints,
  possibleGrade,
  possibleScore,
  referenceLoss,
  type ScoreRules,
  type ScoreState,
} from './score';
import { endHeld, loseGrades, outlasts } from './held';
import { Blind } from './blind';
import { Drill, type DrillGrade, type Streak } from './drill';
import { multiplayerGameManager } from '../multiplayer/game-manager';
import type { HitRun, Hits } from '../ui/hit-log';

// ============================================================================
// Game controller — one song (or one practice section, or a hold drill), start to results.
//
// Time flow: performance.now() → output clock → song time (as heard) − user
// offset. Inputs are judged at their own timestamps through the same mapping,
// so frame rate never affects judgments. Song time runs `rate` times faster
// than real time; every real-time constant below is scaled by it.
// ============================================================================

/** Real ms of lead-in before the first note reaches the receptors */
const LEAD_IN_MS = 3200;
/** Misses are declared this late so an input event dispatched after a frame still gets its chance */
const INPUT_GRACE_MS = 25;
const RESUME_COUNTDOWN_MS = 1500;
const ASSIST_LOOKAHEAD_MS = 250;
const OUTRO_MS = 1200;
const PRACTICE_LEAD_MS = 2000;
/** Hold drill, real ms: the field stands still on the slip, long enough to read a number, then runs back to the checkpoint */
const STOP_MS = 480;
/** …and this long for the field to come back from what was drawn ahead to the press itself */
const SETTLE_MS = 90;
const REWIND_MS = 340;
/** Every judgment is known this long after its arrow: the widest window, and the grace */
const KNOWN_MS = 250;
const CURVE_SAMPLES = 100;
/** Hidden practice: how fast the place where arrows vanish may move, ms per second. Slower than they do, or one would come back to sight */
const BLIND_GLIDE = 500;
/** Rows per real second that count as full speed: 16ths at 180 BPM */
const FULL_SPEED = 12;

export interface GameOptions {
  autoplay: boolean;
  multiplayer: boolean;
  /** Autoplay run in the jukebox: no announcer, no fanfare, straight on to the next song */
  jukebox?: boolean;
  /** Loop a section (song ms), fail off, no record. Review keeps the same musical boundaries across edits. Hidden: arrows vanish (core/blind.ts) */
  practice?: { from: number; to: number; review?: boolean; hidden?: boolean };
  /** Arcade: play a section of the chart (song ms) once, failing allowed, no loop */
  section?: { from: number; to: number };
  /** Life at the start instead of the usual 50: an arcade run carries it from one chart to the next, a drill has no use for the bar */
  initialLife?: number;
  /** Arcade or review label in place of PRACTICE / JUKEBOX / AUTOPLAY */
  badge?: string;
  /** Arcade: music rate for this chart instead of the player's setting (battles stay 1.0x) */
  rate?: number;
  /** Per-song sync offset in song ms (corrects a chart's #OFFSET mismatch without moving the global hardware offset) */
  songOffsetMs?: number;
  /** The player set it: the badge says so. What was read from the audio needs no reminder */
  ownOffset?: boolean;
  /** Arcade: what Esc on the pause card does, shown there ("abandon the run"); no R restart line */
  quitLabel?: string;
  /** Arcade: the chart is played as given, the player's No hands and No mines left out (a generated chart is its game's protocol) */
  asWritten?: boolean;
  /** Arcade: background energy (0..1) at a song time, in place of the combo's (Ramp: it rises with the stage) */
  energy?: (songMs: number) => number;
  /** Arcade: the life bar just emptied; the outro and the results follow */
  onFail?: () => void;
  /** Pacemaker reference: personal-best loss curve, or null to pace against `paceTarget` */
  paceCurve?: number[] | null;
  paceTarget?: { label: string; percentage: number };
  /** Show the best grade still possible */
  showPossible?: boolean;
  /** Where the best of how far each grade was held on this chart is read and kept (core/held.ts): only when the run counts */
  heldBook?: { best: () => Held; keep: (held: Held) => void };
  /** Hidden practice: the longest the player went without the arrows on this chart, real ms (0: never), read and kept */
  hiddenBook?: { best: () => number; keep: (ms: number) => void };
  /** Hold this grade, back to the last checkpoint on a slip (core/drill.ts). Fail off, no record but the longest hold */
  drill?: { grade: DrillGrade; best: () => Streak | null; keep: (best: Streak) => void };
  // Arcade Run's cards (src/arcade/run/cards.ts). Absent, the chart plays by the normal rules
  /** Life and combo rules: shields, Glass, Steady Hands, No Regen, Vampire, Clean Sweep */
  rules?: ScoreRules;
  /** Where notes are drawn on the field: Sudden, Hidden */
  visibility?: NoteVisibility;
  /** Mines out whatever the player's No mines setting says (Clean Sweep) */
  removeMines?: boolean;
  /** A shield charge was just used; `left` remain */
  onShield?: (left: number) => void;
  /** Every arrow judged, when the run ends or starts over, out of how many, and how they were shown */
  keepHits?: (hits: Hits, about: Required<Pick<HitRun, 'steps' | 'leadMs' | 'hiddenMs'>>) => void;
}

/**
 * resuming = frozen field with a 3-2-1 countdown, then play from the exact pause point.
 * halted, rewinding = a drill stopped on a slip, then on its way back to the checkpoint
 */
type Phase = 'playing' | 'paused' | 'resuming' | 'halted' | 'rewinding' | 'outro' | 'done';

export class GameController {
  private song!: Song;
  private chart!: Chart;
  private opts!: GameOptions;
  private timing!: TimingData;
  private notes: readonly Note[] = [];
  private judge!: JudgeEngine;
  private score!: ScoreState;
  private rate = 1;
  private songOffsetMs = 0;
  private ownOffset = false;
  /** Smoothly trails songOffsetMs during live nudges so arrows glide instead of snapping */
  private visualSongOffsetMs = 0;
  /** How far ahead arrows are drawn, real ms. It glides too: the screen's delay can change in the middle of a song */
  private lead = 0;
  private songBuffer: AudioBuffer | null = null;
  private musicUnavailable = false;
  private phase: Phase = 'done';
  private raf = 0;
  private lastPerf = 0;
  private lastSongTime = -Infinity;
  private startMs = 0;
  private endMs = 0;
  /** Cached end time of the last note/hold tail in the chart (avoids O(N) scan every frame) */
  private lastNoteEndMs = 0;
  private readonly heldSnapshot = [false, false, false, false];
  private pausedAt = 0;
  private resumeAt = 0;
  private countdownShown = 0;
  private loop = 1;
  private handsRemoved = 0;
  private minesRemoved = 0;

  private auto: SyntheticInput[] = [];
  private autoIdx = 0;
  /** Every row of the run, and those of this try: the assist clap is for arrows that are on the field */
  private rows: number[] = [];
  private assistRows: number[] = [];
  /** Rows in each real second of the song */
  private rowsAt: number[] = [];
  private assistIdx = 0;
  private jumpRows = new Set<number>();
  private cues: { at: number; run: () => void }[] = [];
  private offsets: number[] = [];
  private hits: HitSample[] = [];
  /** Since the run started. `hits` starts over with each lap and each try, this does not */
  private tape: Hits = { times: [], lanes: [], offsets: [] };
  private errors: ErrorMark[] = [];
  private lossCurve: number[] = [];
  private lifeHistory: { time: number; life: number }[] = [];
  private dirStats: Record<Direction, number[]> = { left: [], down: [], up: [], right: [] };
  /** How far each grade stayed possible in this run, and in the best of the runs before it */
  private held: Held = {};
  private heldBest: Held = {};
  /** The last arrow judged, song ms. Null before the first, and once the run is closed */
  private judgedTo: number | null = null;
  private drill: Drill | null = null;
  /** Hidden practice, and the vanishing time on screen: it glides to what `blind` asks for */
  private blind: Blind | null = null;
  private blindMs = 0;
  /** The longest without arrows before this run */
  private blindBefore = 0;
  /** The highest hundred of combo this drill has celebrated */
  private crossed = 0;
  /** Where and when the drill stopped: song ms, and performance.now() */
  private halt: { song: number; at: number; note: Note | null } = { song: 0, at: 0, note: null };
  private outroAt = 0;
  private failed = false;
  /** stop() ran — start() must not resume after its awaits */
  private stopped = false;

  onFinish: ((results: ResultsData) => void) | null = null;

  constructor(
    private readonly stage: Stage,
    private readonly hud: Hud,
    private settings: Settings
  ) {}

  // --------------------------------------------------------------------------
  // Lifecycle
  // --------------------------------------------------------------------------

  async start(song: Song, chart: Chart, opts: GameOptions): Promise<void> {
    this.song = song;
    this.chart = chart;
    this.opts = opts;
    // Battles are always 1.0x
    this.rate = opts.multiplayer ? 1 : (opts.rate ?? this.settings.rate);
    this.songOffsetMs = opts.songOffsetMs ?? 0;
    this.ownOffset = opts.ownOffset ?? false;
    this.visualSongOffsetMs = this.songOffsetMs;
    this.lead = this.leadDue;
    this.timing = buildTimingData(chart.timing);
    const p = opts.practice;
    /** The part of the chart played: a practice loop or an arcade section */
    const range = p ?? opts.section;
    // Every battle player gets the same chart; an arcade chart may be played as written (Ramp) or lose its mines (Run)
    const mods = applyChartMods(chart.notes, chartModsFor(this.settings, opts), range);
    this.handsRemoved = mods.handsRemoved;
    this.minesRemoved = mods.minesRemoved;
    this.notes = mods.notes;
    if (p?.review && !this.notes.some((n) => n.type !== 'mine')) throw new Error('No playable notes in this review passage.');
    this.jumpRows = rowsWithJumps(this.notes);
    this.loop = 1;
    this.failed = false;

    await audio.unlock();
    if (this.stopped) return;
    audio.setVolumes({ music: this.settings.musicVolume, sfx: this.settings.sfxVolume, voice: this.settings.voiceVolume });
    void audio.loadSfx();

    let buffer: AudioBuffer | null = null;
    const musicUrl = song.silent ? null : assetUrl(song.basePath, song.musicFile);
    if (musicUrl) {
      try {
        buffer = await audio.loadMusic(musicUrl);
      } catch (e) {
        console.warn('Music unavailable, playing on a silent clock', e);
      }
      if (this.stopped) return;
    }
    // Keep the menu audible on a cold download, then give the countdown the stage.
    audio.stopPreview(150);
    audio.stopMenuMusic(300);
    this.songBuffer = buffer;
    audio.setSong(buffer, this.rate);

    const first = p?.review ? p.from : (this.notes[0]?.time ?? 0);
    this.lastNoteEndMs = computeLastNoteEnd(this.notes);
    const last = this.lastNoteEndMs;
    this.startMs = range ? first - PRACTICE_LEAD_MS * this.rate : Math.min(-1500 * this.rate, first - LEAD_IN_MS * this.rate);
    // Keep rests in the comparison and let any freeze crossing the cut play to its tail.
    if (p?.review) this.endMs = Math.max(p.to, last);
    else this.endMs = range ? last + 600 * this.rate : Math.max(last + OUTRO_MS * this.rate, buffer ? Math.min(audio.songDurationMs, last + 6000) : 0);

    this.auto = opts.autoplay ? autoplayInputs(this.notes) : [];
    this.rows = [...new Set(this.notes.filter((n) => n.type !== 'mine').map((n) => n.time))].sort((a, b) => a - b);
    this.rowsAt = [];
    for (const t of this.rows) {
      const s = Math.floor(t / 1000 / this.rate);
      this.rowsAt[s] = (this.rowsAt[s] ?? 0) + 1;
    }
    // Hidden practice measures the field: it has to be the one this run is played on
    this.stage.setPerspective(this.settings.perspective, false, this.settings.scroll);
    this.openDrill();
    this.resetRun();

    // Visuals
    this.musicUnavailable = Boolean(musicUrl && !buffer);
    this.stage.playfield.setReceptorStyle(this.settings.receptorStyle);
    this.applyEffects();
    this.stage.background.setImage(assetUrl(song.basePath, song.background));
    this.hud.show(song, chart, this.badgeText());
    const [l, r] = this.stage.laneScreenSpan();
    this.hud.layout(this.stage.receptorScreenY(), [l, r], this.settings.perspective === 'tilted');

    this.armIntroCues();

    if (opts.multiplayer) {
      multiplayerGameManager.setOnAttackReceived((a) => this.injectAttack(a.note));
      multiplayerGameManager.setOnOpponentEliminated((playerId) => {
        if (this.phase !== 'playing') return;
        const name = multiplayerGameManager.getOpponents().find((o) => o.id === playerId)?.name ?? 'RIVAL';
        audio.play1('eliminated', { gain: 0.8 });
        this.hud.message(`${name.toUpperCase()} OUT`, 'hint', 1400);
      });
    }

    input.start();
    this.phase = 'playing';
    this.lastSongTime = -Infinity;
    audio.play(this.startMs);
    this.lastPerf = performance.now();
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('pagehide', this.onLeave);
    this.raf = requestAnimationFrame(this.frame);
  }

  private armIntroCues(): void {
    const p = this.opts.practice;
    const first = p?.review ? p.from : (this.notes[0]?.time ?? 0);
    const goAt = Math.max(this.startMs + 1300 * this.rate, first - 1500 * this.rate);
    this.cues = p
      ? [{ at: this.startMs + 200 * this.rate, run: () => this.hud.message(`LOOP ${this.loop}`, 'ready', 900) }]
      : this.opts.jukebox
        ? []
        : [
            { at: this.startMs + 250 * this.rate, run: () => this.hud.message('READY?', 'ready', 1100) },
            { at: goAt, run: () => this.hud.message('GO!', 'go', 800) },
          ];
    if (!p && !this.opts.jukebox) {
      audio.loadSfx().then(() => {
        if (this.phase !== 'playing') return;
        audio.scheduleCountdown(this.startMs + 250 * this.rate, goAt);
      });
    }
  }

  /** Instantaneous in-place restart (<2 ms): reuses the already-decoded buffer and parsed chart */
  restart(): boolean {
    if (this.stopped || this.phase === 'done' || this.opts.multiplayer || this.opts.jukebox) return false;
    this.closeHeld();
    this.closeDrill();
    this.closeTape();
    this.loop = 1;
    this.failed = false;
    this.lastSongTime = -Infinity;
    this.hud.showPause(false, false);
    this.hud.show(this.song, this.chart, this.badgeText());
    const [l, r] = this.stage.laneScreenSpan();
    this.hud.layout(this.stage.receptorScreenY(), [l, r], this.settings.perspective === 'tilted');
    this.openDrill();
    this.resetRun();
    input.stop();
    input.start();
    this.phase = 'playing';
    audio.setSong(this.songBuffer, this.rate);
    this.armIntroCues();
    audio.play(this.startMs);
    this.lastPerf = performance.now();
    return true;
  }

  private openDrill(): void {
    const d = this.opts.drill;
    this.drill = d ? new Drill(this.notes, d.grade, this.timing, this.rate, d.best()) : null;
    this.crossed = 0;
    this.blindBefore = this.opts.hiddenBook?.best() ?? 0;
    this.blind = this.opts.practice?.hidden ? new Blind(this.stage.inSightMs(this.settings.cmod), this.blindBefore, this.rate) : null;
    this.blindMs = this.blind?.ms ?? 0;
  }

  /** Fresh judge and score for a run, a practice loop, or a drill's next try from its checkpoint */
  private resetRun(): void {
    const noBoo = !this.opts.multiplayer && !this.opts.asWritten && this.settings.noBoo;
    const notes = this.drill?.ahead ?? this.notes;
    this.judge = new JudgeEngine(notes, this.rate, noBoo ? { noBoo: true } : undefined);
    this.lastNoteEndMs = computeLastNoteEnd(this.notes);
    const totals = chartTotals({ notes: this.notes });
    this.score = createScoreState(totals.steps, totals.freezes, this.opts.initialLife, this.opts.rules);
    // Back at a checkpoint with the combo and the judgments it was passed with
    for (const e of this.drill?.take ?? []) this.score = applyEvent(this.score, e, false);
    this.autoIdx = 0;
    this.assistRows = this.rows.filter((t) => t >= (notes[0]?.time ?? 0));
    this.assistIdx = 0;
    this.offsets = [];
    this.hits = [];
    this.errors = [];
    this.lossCurve = [0];
    this.lifeHistory = [{ time: this.notes[0]?.time ?? 0, life: this.score.life }];
    this.dirStats = { left: [], down: [], up: [], right: [] };
    this.held = {};
    this.heldBest = this.opts.heldBook?.best() ?? {};
    this.judgedTo = null;
  }

  /**
   * The run is over, whatever ended it: its last arrow, the life bar, a restart, the way out, the window closed. All
   * of them count: starting over at the first Perfect is how one learns to hold
   */
  private closeHeld(): void {
    if (this.judgedTo === null) return;
    this.held = endHeld(this.held, this.judge.isComplete() && !this.failed ? Infinity : this.judgedTo);
    this.judgedTo = null;
    this.opts.heldBook?.keep(this.held);
  }

  /**
   * A rival's arrow: moved to a lane with no note within ±250 ms (an overlap would turn into a forced miss),
   * dropped if every lane is busy. It counts in the totals like a chart note.
   */
  private injectAttack(attack: Note): void {
    if (this.phase !== 'playing') return;
    const gap = 250 * this.rate;
    const busy = (lane: number) => this.judge.getNotes().some((n) => n.lane === lane && Math.abs(n.time - attack.time) < gap);
    const lane = [attack.lane, 0, 1, 2, 3].find((l) => !busy(l));
    if (lane === undefined) return;
    const note: Note = { ...attack, lane, direction: DIRECTIONS[lane]! };
    this.judge.addNote(note);
    this.score = { ...this.score, totalSteps: this.score.totalSteps + 1 };
    this.lastNoteEndMs = Math.max(this.lastNoteEndMs, note.endTime ?? note.time);
    this.endMs = Math.max(this.endMs, note.time + OUTRO_MS * this.rate);
  }

  stop(): void {
    this.closeHeld();
    this.closeDrill();
    this.closeTape();
    this.stopped = true;
    this.phase = 'done';
    cancelAnimationFrame(this.raf);
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('pagehide', this.onLeave);
    audio.stopSong();
    audio.mood(null);
    input.stop();
    this.hud.showPause(false, false);
    this.hud.hide();
    // Menus keep their effects; focus is a gameplay mode (night, which reaches the menus, is main.ts's)
    this.stage.setFocus(false);
    this.hud.setFocus(false);
    multiplayerGameManager.setOnAttackReceived(() => {});
    multiplayerGameManager.setOnOpponentEliminated(() => {});
  }

  setSettings(s: Settings): void {
    const prevAssist = this.settings.assistTick;
    // The rate is fixed for the run: the audio timeline was built with it
    this.settings = { ...s, rate: this.settings.rate };
    if (this.phase !== 'done') {
      this.applyEffects();
      if (s.assistTick !== prevAssist && this.phase === 'playing') {
        audio.clearScheduled();
        if (s.assistTick) this.resetAssistCursor();
      }
    }
  }

  /** Focus and Night: only notes and receptors */
  private get bare(): boolean {
    return this.settings.effects !== 'full';
  }

  private applyEffects(): void {
    this.stage.setFocus(this.bare);
    this.hud.setFocus(this.bare);
  }

  /** Live manual per-song offset nudge (Shift+[ / ] mid-song): glides visuals and reschedules Assist Tick */
  setSongOffset(offsetMs: number): void {
    if (offsetMs === this.songOffsetMs) return;
    this.songOffsetMs = offsetMs;
    this.ownOffset = true;
    if (this.phase !== 'done') {
      if (this.phase === 'playing' && this.settings.assistTick) {
        audio.clearScheduled();
        this.resetAssistCursor();
      }
      this.hud.setBadge(this.badgeText(), true);
    }
  }

  private resetAssistCursor(): void {
    const from = audio.scheduledSongTimeMs() + 15 * this.rate;
    const idx = this.assistRows.findIndex((t) => t + this.songOffsetMs >= from);
    this.assistIdx = idx < 0 ? this.assistRows.length : idx;
  }

  private badgeText(): string {
    const p = this.opts.practice;
    const noBoo = !this.opts.multiplayer && !this.opts.asWritten && this.settings.noBoo;
    return [
      this.opts.badge ?? (p?.hidden ? 'HIDDEN' : p ? 'PRACTICE' : this.opts.jukebox ? 'JUKEBOX' : this.opts.autoplay ? 'AUTOPLAY' : ''),
      this.rate !== 1 ? `${this.rate}×` : '',
      this.ownOffset ? `SONG ${this.songOffsetMs > 0 ? '+' : this.songOffsetMs < 0 ? '−' : ''}${Math.abs(this.songOffsetMs)}ms` : '',
      noBoo ? 'TIGHT' : '',
      this.handsRemoved ? 'NO HANDS' : '',
      this.minesRemoved ? 'NO MINES' : '',
      this.musicUnavailable ? 'MUSIC UNAVAILABLE' : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }

  get isPaused(): boolean {
    return this.phase === 'paused';
  }

  get isResuming(): boolean {
    return this.phase === 'resuming';
  }

  get isPlaying(): boolean {
    return this.phase === 'playing';
  }

  get canPause(): boolean {
    return (this.phase === 'playing' || this.phase === 'halted' || this.phase === 'rewinding') && !this.opts.multiplayer;
  }

  get isPractice(): boolean {
    return !!this.opts.practice;
  }

  /** A drill, as far as it went: for its summary */
  get drillReport(): { song: Song; chart: Chart; drill: Drill } | null {
    return this.drill && { song: this.song, chart: this.chart, drill: this.drill };
  }

  /** Life right now (an arcade run carries it to its next chart). 0 while the song loads: there is no score yet */
  get life(): number {
    return this.score?.life ?? 0;
  }

  /** What separates the judge from what is heard, song ms: the delay of the output, where this player hits, this song's own sync */
  private get offset(): number {
    return (this.settings.offsetMs + this.center) * this.rate + this.songOffsetMs;
  }

  /** Where this player hits, real ms from the arrow. The machine hits on it */
  private get center(): number {
    return this.opts.autoplay ? 0 : this.settings.judgeMs;
  }

  /** How far ahead of the judge arrows are drawn, real ms. Where the judge is centered comes off again: arrows do not move with it */
  private get leadDue(): number {
    return arrowLead(this.settings) + this.center;
  }

  pause(): void {
    if (this.phase === 'resuming') {
      this.phase = 'paused';
      this.hud.showPause(true, false, this.opts.quitLabel);
      return;
    }
    if (!this.canPause) return;
    const now = performance.now();
    if (this.phase === 'halted') this.rewind();
    const raw = this.phase === 'rewinding' ? this.drill!.start : audio.songTimeAt(now);
    this.pausedAt = raw;
    // Lanes are released at the pause instant: holds drain from there if not re-pressed after resume
    input.releaseAll(now);
    if (this.phase === 'rewinding') this.lastSongTime = raw - this.offset + this.lead * this.rate;
    else {
      this.processInputs(raw - this.offset);
      // Those releases may have finished the run (fail) or stopped the drill: never pause over it
      if (this.phase !== 'playing') return;
    }
    audio.pause(raw);
    this.phase = 'paused';
    this.hud.showPause(true, false, this.opts.quitLabel);
  }

  /** Field stays frozen through a 3-2-1, then the song continues from the exact pause point */
  resume(): void {
    if (this.phase !== 'paused') return;
    input.drain();
    this.hud.showPause(false, false);
    this.phase = 'resuming';
    this.resumeAt = performance.now() + RESUME_COUNTDOWN_MS;
    this.countdownShown = 0;
  }

  private tickResume(now: number): void {
    const left = Math.ceil((this.resumeAt - now) / (RESUME_COUNTDOWN_MS / 3));
    if (left > 0) {
      if (left !== this.countdownShown) {
        this.countdownShown = left;
        this.hud.message(String(left), 'count', RESUME_COUNTDOWN_MS / 3 - 20);
        audio.play1('ui-move', { gain: 0.7 });
      }
      return;
    }
    input.drain();
    // Lanes held through the countdown keep their freezes alive
    for (let lane = 0; lane < 4; lane++) this.judge.setHeld(lane, input.isLaneHeld(lane));
    this.phase = 'playing';
    this.assistIdx = this.assistRows.findIndex((t) => t + this.songOffsetMs >= this.pausedAt);
    if (this.assistIdx < 0) this.assistIdx = this.assistRows.length;
    audio.play(this.pausedAt, 120);
  }

  /** The window closes */
  private onLeave = () => {
    this.closeHeld();
    this.closeDrill();
    this.closeTape();
  };

  private onVisibility = () => {
    if (document.hidden && this.canPause) this.pause();
  };

  // --------------------------------------------------------------------------
  // Frame
  // --------------------------------------------------------------------------

  private frame = () => {
    if (this.phase === 'done') return;
    this.raf = requestAnimationFrame(this.frame);
    const now = performance.now();
    const dt = Math.min(0.1, Math.max(0, (now - this.lastPerf) / 1000));
    this.lastPerf = now;

    audio.sync();
    input.pollGamepads();
    const songNow = audio.songTimeAt(now) - this.offset;

    if (this.phase === 'playing') {
      this.processInputs(songNow);
      if (this.opts.autoplay) {
        while (this.autoIdx < this.auto.length && this.auto[this.autoIdx]!.time <= songNow) {
          const a = this.auto[this.autoIdx++]!;
          if (a.pressed) this.stage.playfield.press(a.lane);
          this.handle(a.pressed ? this.judge.press(a.lane, a.time) : this.judge.release(a.lane, a.time));
        }
      }
      this.handle(this.judge.advance(songNow - INPUT_GRACE_MS * this.rate));
      if (this.phase === 'playing' && this.drill?.reach(songNow - KNOWN_MS * this.rate)) this.stage.background.hit(THEME.accent.gold, 0.8);
      if (this.blind) this.reachHidden(this.blind, songNow);
      this.runCues(songNow);
      this.scheduleAssist();
      if (this.opts.multiplayer) {
        multiplayerGameManager.update(this.score.life, this.score.combo, calculateScore(this.score), songNow);
      }
      if (this.opts.practice) this.checkLoop(songNow);
      else this.checkEnd(songNow);
    } else if (this.phase === 'halted') {
      input.drain();
      if (now >= this.halt.at + STOP_MS) this.rewind();
    } else if (this.phase === 'rewinding') {
      input.drain();
      if (now >= this.halt.at + REWIND_MS) this.phase = 'playing';
    } else if (this.phase === 'outro') {
      input.drain();
      if (now >= this.outroAt) return this.finish();
    } else if (this.phase === 'resuming') {
      this.tickResume(now);
    } else {
      input.drain();
    }

    if (Math.abs(this.songOffsetMs - this.visualSongOffsetMs) < 0.25) this.visualSongOffsetMs = this.songOffsetMs;
    else this.visualSongOffsetMs += (this.songOffsetMs - this.visualSongOffsetMs) * (1 - Math.exp(-dt * 12));
    this.lead += (this.leadDue - this.lead) * (1 - Math.exp(-dt * 2));
    let ahead = this.lead * this.rate;
    let visualNow = songNow + ahead + this.songOffsetMs - this.visualSongOffsetMs;
    if (this.phase === 'halted') {
      ahead *= Math.max(0, 1 - (now - this.halt.at) / SETTLE_MS) ** 3;
      visualNow = this.halt.song + ahead;
    } else if (this.phase === 'rewinding') {
      // Into the music, which is running already: no jump where the two meet
      const k = Math.min(1, (now - this.halt.at) / REWIND_MS);
      visualNow = this.halt.song + (visualNow - this.halt.song) * k * k * (3 - 2 * k);
    }
    this.render(visualNow, ahead, now / 1000, dt);
  };

  private processInputs(songNow: number): void {
    for (const ev of input.drain()) {
      const t = Math.min(songNow, audio.songTimeAt(ev.timestamp) - this.offset);
      if (this.opts.autoplay) continue;
      if (ev.pressed) {
        this.stage.playfield.press(ev.lane);
        this.handle(this.judge.press(ev.lane, t));
      } else {
        this.handle(this.judge.release(ev.lane, t));
      }
    }
  }

  private handle(events: JudgeEvent[]): void {
    const canFail = !this.opts.autoplay && !this.opts.practice;
    // The drill stopped on an arrow of this same frame: what came after it is not played
    if (this.phase === 'halted') return;
    for (const e of events) {
      if (e.kind === 'tap') {
        this.tape.times.push(e.note.time);
        this.tape.lanes.push(e.note.lane);
        this.tape.offsets.push(e.grade === 'miss' ? NaN : e.offset);
      }
      this.blind?.judge(e);
      if (this.drill) {
        const { streak, best } = this.drill;
        // A slip is not scored: the take goes on from the checkpoint as if it had not been
        if (this.drill.judge(e)) return this.stopOn(e);
        if (best.ms > 0 && streak.ms <= best.ms && this.drill.streak.ms > best.ms) this.celebrate();
      }
      const prev = this.score;
      this.score = applyEvent(this.score, e, canFail);
      if ((this.score.shields ?? 0) < (prev.shields ?? 0)) this.opts.onShield?.(this.score.shields ?? 0);
      this.lifeHistory.push({ time: e.time, life: this.score.life });
      this.trackHeld(e.kind === 'hold' ? e.time : e.note.time);
      this.sampleCurve();
      const lane = e.note.lane;

      const lamp = liveFullComboLamp(this.score);
      if (e.kind === 'tap') {
        if (e.grade !== 'miss') {
          this.offsets.push(e.offset);
          this.hits.push({ offset: e.offset, quant: e.note.quant, jump: this.jumpRows.has(e.note.time), lane });
          this.dirStats[DIRECTIONS[lane]!].push(e.offset);
          this.stage.playfield.hit(lane, e.grade, e.offset);
          if (e.grade === 'marvelous' || e.grade === 'perfect') this.stage.background.hit(THEME.lane[lane]!, 0.12);
        } else this.stage.playfield.missed(lane);
        if (e.grade === 'miss' || e.grade === 'boo' || e.grade === 'good') this.errors.push({ time: e.note.time, kind: e.grade });
        this.hud.judgment(e.grade, e.offset, this.score.combo, this.settings.showHitMs, lamp);
      } else if (e.kind === 'hold') {
        if (e.grade === 'ng') this.errors.push({ time: e.time, kind: 'ng' });
        this.stage.playfield.holdDone(lane, e.grade === 'ok');
        this.hud.holdResult(e.grade);
        this.hud.combo(this.score.combo, lamp);
      } else {
        this.errors.push({ time: e.note.time, kind: 'mine' });
        this.stage.playfield.mine(lane);
        this.stage.shake(0.35);
        this.stage.background.hit(THEME.mine, 1.2);
        audio.stun(0.8);
        audio.play1('mine-explode');
        this.hud.combo(this.score.combo, lamp);
      }

      if (prev.combo >= 20 && this.score.combo === 0) {
        // The longer the combo, the harder the fall: 0.2 at 20, 0.7 at 100
        const weight = 1 - Math.exp(-prev.combo / 90);
        this.stage.shake(0.06 + 0.2 * weight);
        audio.stun(0.7 * weight);
        audio.play1('combo-break', { gain: 0.5 + 0.35 * weight, rate: 1.12 - 0.34 * weight });
        this.hud.comboBreak(prev.combo, weight);
      }
      this.milestone(prev.combo, this.score.combo);

      if (this.score.failed && !this.failed) {
        this.fail();
        return;
      }
    }
  }

  /** The streak ends here: on a slip, or wherever the player leaves */
  private closeDrill(): void {
    if (!this.drill) return;
    this.drill.end();
    this.opts.drill!.keep(this.drill.best);
  }

  private reachHidden(blind: Blind, songNow: number): void {
    const { best } = blind;
    blind.reach(songNow - KNOWN_MS * this.rate, songNow);
    if (blind.best <= best) return;
    this.opts.hiddenBook?.keep(blind.best);
    if (best > 0) this.celebrate();
  }

  private closeTape(): void {
    const { tape } = this;
    // The player may also leave while the song loads, when there are no options yet
    if (tape.times.length === 0) return;
    this.tape = { times: [], lanes: [], offsets: [] };
    if (!this.opts.autoplay) this.opts.keepHits?.(tape, { steps: this.score.totalSteps, leadMs: this.lead, hiddenMs: this.blind?.usual ?? 0 });
  }

  /** The drill's grade is gone. Everything stands still on the arrow that cost it, and the player reads by how much */
  private stopOn(e: JudgeEvent): void {
    this.phase = 'halted';
    // The arrow is left where it was when the key went down: its distance to the receptor is the error. One that was
    // never hit stands on its receptor
    this.halt = { song: e.kind === 'tap' && e.grade === 'miss' ? e.note.time : e.time, at: performance.now(), note: e.note };
    if (e.kind === 'tap') {
      const rt = this.judge.get(e.note);
      delete rt.grade;
      // A freeze that is down stays on its receptor: this one shows where it was
      if (rt.hold) rt.hold = { active: false, life: 1 };
      // For its tick on the precision bar: the words give way to the number
      this.hud.judgment(e.grade, e.offset, this.score.combo);
    }
    this.stage.playfield.missed(e.note.lane);
    this.hud.slip(this.drill!.slips.at(-1)!);
    audio.clearScheduled();
    audio.tapeStop(STOP_MS / 1000);
    this.closeDrill();
  }

  /** The drill's next try: the field runs back to where it starts, while the music comes up again from there */
  private rewind(): void {
    this.phase = 'rewinding';
    this.halt.at = performance.now();
    this.drill!.retry();
    this.resetRun();
    this.hud.combo(this.score.combo);
    audio.play1('whoosh', { gain: 0.5, rate: 1.4 });
    audio.play(this.drill!.start, REWIND_MS);
  }

  /** An arrow at `at` was judged: which grades it cost, and whether one still standing has just been held farther than ever */
  private trackHeld(at: number): void {
    const from = this.judgedTo ?? -Infinity;
    const grade = possibleGrade(this.score);
    this.held = loseGrades(this.held, grade, at);
    this.judgedTo = Math.max(from, at);
    const best = this.heldBest[grade as HeldGrade];
    if (outlasts(this.judgedTo, best) && !outlasts(from, best)) this.celebrate();
  }

  /** Points lost at each 1% of the chart judged — the next run's pacemaker */
  private sampleCurve(): void {
    const upTo = Math.floor(judgedFraction(this.score) * CURVE_SAMPLES);
    while (this.lossCurve.length <= upTo) this.lossCurve.push(Math.round(lostPoints(this.score)));
  }

  /**
   * Every 100 combo: a crest of gold, and the announcer at 100, 200 and 500. No chime: a high shimmer
   * every 100 arrows came back too often and pulled attention off the arrows.
   */
  private milestone(prev: number, combo: number): void {
    if (combo <= prev || Math.floor(combo / 100) === Math.floor(prev / 100)) return;
    // A drill goes through the same hundred again after a slip: once is enough
    if (this.drill && combo <= this.crossed) return;
    this.crossed = combo;
    const VOICE: Record<number, SfxId> = { 100: 'vo-combo-100', 200: 'vo-combo-200', 500: 'vo-combo-500' };
    const vo = VOICE[Math.floor(combo / 100) * 100];
    if (vo && !this.opts.jukebox && !this.opts.practice?.review) audio.play1(vo, { duck: true });
    this.celebrate();
  }

  /** Gold runs up the echoes of the music, behind the lanes */
  private celebrate(): void {
    this.stage.background.crest();
    this.stage.background.hit(THEME.accent.gold, 1.2);
  }

  private runCues(songNow: number): void {
    while (this.cues.length && this.cues[0]!.at <= songNow) this.cues.shift()!.run();
  }

  private scheduleAssist(): void {
    if (!this.settings.assistTick) return;
    // Horizon from the audio clock itself: scheduleAt drops anything before ctx.currentTime,
    // which is ahead of the heard time by the output latency (huge on Bluetooth).
    // Only the per-song chart offset shifts the clap (the music and clap share the hardware pipe).
    const until = audio.scheduledSongTimeMs() + ASSIST_LOOKAHEAD_MS * this.rate;
    while (this.assistIdx < this.assistRows.length && this.assistRows[this.assistIdx]! + this.songOffsetMs <= until) {
      audio.scheduleAt('assist-clap', this.assistRows[this.assistIdx++]! + this.songOffsetMs, 0.8);
    }
  }

  /** Practice: when the section is over, report it and replay it */
  private checkLoop(songNow: number): void {
    if (songNow < this.endMs) return;
    // A review can end on a tap. Give it its full judgment window before resetting the judge.
    if (this.opts.practice?.review && !this.judge.isComplete()) return;
    const pct = calculatePercentage(this.score);
    const marv = this.hits.length ? (this.hits.filter((h) => Math.abs(h.offset) <= 22.5).length / Math.max(1, this.score.totalSteps)) * 100 : 0;
    this.hud.message(`${this.blind ? `HIDDEN ${this.blind.usual} MS` : `${pct.toFixed(1)}%`} · ${marv.toFixed(0)}% MARV`, fullComboTier(this.score) ? 'fc-great' : 'hint', 1800);
    if (!this.opts.practice?.review && fullComboTier(this.score)) audio.play1('milestone', { gain: 0.6 });
    this.loop++;
    this.blind?.lap();
    this.resetRun();
    this.cues = [{ at: this.startMs + 200 * this.rate, run: () => this.hud.message(`LOOP ${this.loop}`, 'ready', 900) }];
    audio.play(this.startMs);
  }

  private checkEnd(songNow: number): void {
    if (this.phase !== 'playing') return;
    const done = this.judge.isComplete() && songNow >= this.lastNoteEndMs + 600 * this.rate;
    if (!done && songNow < this.endMs) return;
    if (this.drill && this.opts.section && !this.drill.whole) {
      // A section held in pieces: again from its top, until it holds in one go
      this.hud.message('AGAIN', 'ready', 900);
      this.halt = { song: songNow, at: 0, note: null };
      this.closeDrill();
      return this.rewind();
    }
    this.phase = 'outro';
    if (this.opts.jukebox) {
      audio.fadeOut(1.6);
      this.outroAt = performance.now() + 1800;
      return;
    }
    const tier = this.drill && !this.drill.whole ? null : fullComboTier(this.score);
    if (tier) {
      const [label, vo]: [string, SfxId] = this.drill
        ? [this.drill.grade, this.drill.grade === 'AAAA' ? 'vo-grade-aaaa' : 'vo-grade-aaa']
        : tier === 'marvelous'
          ? ['MARVELOUS FULL COMBO', 'vo-marvelous-full-combo']
          : tier === 'perfect'
            ? ['PERFECT FULL COMBO', 'vo-perfect-full-combo']
            : ['FULL COMBO', 'vo-full-combo'];
      this.hud.message(label, `fc-${tier}`, 2600);
      audio.play1('clear-fanfare', { gain: 0.8 });
      audio.play1(vo, { duck: true });
      this.stage.playfield.fireworks(tier === 'marvelous' ? '#e8fbff' : tier === 'perfect' ? THEME.accent.gold : THEME.accent.success);
    } else {
      this.hud.message('CLEARED', 'cleared', 2200);
      audio.play1('clear-fanfare', { gain: 0.8 });
      audio.play1('vo-cleared', { duck: true });
    }
    audio.fadeOut(2.2);
    this.outroAt = performance.now() + 2800;
  }

  private fail(): void {
    this.failed = true;
    this.phase = 'outro';
    audio.tapeStop(1.6);
    audio.play1('fail');
    audio.play1('vo-failed', { duck: false });
    this.hud.message('FAILED', 'failed', 2600);
    this.stage.shake(0.6);
    this.stage.background.hit(THEME.accent.danger, 1.5);
    if (this.opts.multiplayer) multiplayerGameManager.notifyDeath();
    this.outroAt = performance.now() + 3000;
    this.opts.onFail?.();
  }

  private finish(): void {
    this.closeHeld();
    const results = this.results();
    if (this.opts.multiplayer && !this.failed) multiplayerGameManager.notifyGameFinished(results.score);
    this.stop();
    this.onFinish?.(results);
  }

  // --------------------------------------------------------------------------
  // Render
  // --------------------------------------------------------------------------

  private render(songNow: number, ahead: number, time: number, dt: number): void {
    const frozen = this.phase === 'paused' || this.phase === 'resuming' ? this.lastSongTime : songNow;
    this.lastSongTime = frozen;
    const beat = this.timing.timeToBeat(frozen);
    const { width, height } = this.stage.size;
    const danger = this.score.life < 25 && this.phase !== 'done' && !this.opts.practice ? 1 - this.score.life / 25 : 0;
    const heat = Math.min(1, this.score.combo / 150);
    // A review is there to judge the mix: it is heard as recorded
    audio.mood(this.bare || this.opts.practice?.review ? null : { heat, danger });
    this.stage.background.update({
      width,
      height,
      time,
      beat,
      energy: this.opts.energy ? this.opts.energy(frozen) : heat,
      danger,
      dt,
      speed: Math.min(1, (this.rowsAt[Math.floor(frozen / 1000 / this.rate)] ?? 0) / FULL_SPEED),
      // The echoes are those of the music: a silent chart has none
      combo: this.songBuffer ? this.score.combo : 0,
    });
    for (let l = 0; l < 4; l++) this.heldSnapshot[l] = this.judge.isHeld(l);
    if (this.blind) {
      const glide = BLIND_GLIDE * dt;
      this.blindMs += Math.max(-glide, Math.min(glide, this.blind.ms - this.blindMs));
    }
    const visibility = this.blind ? { vanishAt: this.blindMs / this.stage.playfield.wayMs(this.settings.cmod) } : this.opts.visibility;
    this.stage.playfield.update({
      songTime: frozen,
      ahead,
      beat,
      time,
      dt,
      cmod: this.settings.cmod,
      rate: this.rate,
      notes: this.judge.getNotes(),
      runtime: (n: Note) => this.judge.get(n),
      held: this.heldSnapshot,
      combo: this.score.combo,
      slipped: this.phase === 'halted' ? this.halt.note : null,
      ...(visibility ? { visibility } : {}),
    });
    const review = this.opts.practice?.review ? this.opts.practice : undefined;
    const first = review?.from ?? this.notes[0]?.time ?? 0;
    const last = review?.to ?? this.lastNoteEndMs;
    const pace =
      this.opts.paceTarget && !this.opts.practice && judgedFraction(this.score) > 0
        ? {
            label: this.opts.paceTarget.label,
            delta: Math.round(referenceLoss(this.opts.paceCurve ?? null, this.opts.paceTarget.percentage, judgedFraction(this.score)) - lostPoints(this.score)),
          }
        : null;
    this.hud.update({
      life: this.score.life,
      score: calculateScore(this.score),
      percentage: calculatePercentage(this.score),
      combo: this.score.combo,
      lamp: liveFullComboLamp(this.score),
      progress: (frozen - first) / Math.max(1, last - first),
      elapsedMs: Math.max(0, frozen),
      totalMs: last,
      bpm: this.timing.bpmAt(beat) * this.rate,
      counts: this.score.counts,
      holds: this.score.holds,
      opponents: this.opts.multiplayer ? multiplayerGameManager.getOpponents() : [],
      pace,
      drill: this.drill
        ? { grade: this.drill.grade, ms: this.drill.streak.ms, best: this.drill.best.ms, tries: this.drill.slips.length + 1, passed: (this.drill.passed - first) / Math.max(1, last - first) }
        : null,
      hidden: this.blind ? { ms: this.blind.ms, best: this.blind.best, beaten: this.blindBefore > 0 && this.blind.best > this.blindBefore } : null,
      possible: this.opts.showPossible && !this.failed ? { grade: possibleGrade(this.score), score: possibleScore(this.score), lost: this.held, heldTo: this.judgedTo ?? 0, best: this.heldBest, end: this.lastNoteEndMs } : null,
    });
    this.stage.render(dt);
  }

  private results(): ResultsData {
    const s = this.score;
    const directionStats = Object.fromEntries(
      DIRECTIONS.map((d) => {
        const t = this.dirStats[d];
        const stats: DirectionStats = { count: t.length, avgTiming: t.length ? t.reduce((a, b) => a + b, 0) / t.length : 0, timings: t };
        return [d, stats];
      })
    ) as Record<Direction, DirectionStats>;
    while (this.lossCurve.length <= CURVE_SAMPLES) this.lossCurve.push(Math.round(lostPoints(s)));
    return {
      song: this.song,
      chart: this.chart,
      score: calculateScore(s),
      exScore: s.exScore,
      maxExScore: maxExScore(s),
      grade: calculateGrade(s),
      maxCombo: s.maxCombo,
      judgmentCounts: { ...s.counts },
      holdCounts: { ...s.holds },
      minesHit: s.minesHit,
      totalNotes: s.totalSteps,
      percentage: calculatePercentage(s),
      failed: s.failed,
      isFullCombo: isFullCombo(s),
      offsets: this.offsets,
      hits: this.hits,
      errors: this.errors,
      lossCurve: this.lossCurve,
      rate: this.rate,
      lifeHistory: this.lifeHistory,
      finalLife: s.life,
      directionStats,
      autoplay: this.opts.autoplay,
      handsRemoved: this.handsRemoved,
      globalOffsetMs: this.settings.offsetMs,
      judgeMs: this.settings.judgeMs,
      songOffsetMs: this.songOffsetMs,
      ...(this.opts.heldBook ? { held: { run: this.held, best: this.heldBest } } : {}),
      ...(s.rules ? { shieldsLeft: s.shields ?? 0 } : {}),
    };
  }
}

/** The player's No hands / No mines, except in battles (every player gets the same chart); a Run card may force No mines */
export function chartModsFor(settings: Pick<Settings, 'noHands' | 'noMines'>, opts: Pick<GameOptions, 'multiplayer' | 'asWritten' | 'removeMines'>): ChartMods {
  if (opts.multiplayer) return { noHands: false, noMines: false };
  const removeMines = opts.removeMines === true;
  // As written: the player's comfort options stay out; what the game itself asks for still applies
  if (opts.asWritten) return { noHands: false, noMines: removeMines };
  return { noHands: settings.noHands, noMines: settings.noMines || removeMines };
}

/** Latest note/tail timestamp across `notes` */
function computeLastNoteEnd(notes: readonly Note[]): number {
  let max = 0;
  for (let i = 0; i < notes.length; i++) {
    const end = notes[i]!.endTime ?? notes[i]!.time;
    if (end > max) max = end;
  }
  return max;
}

/** Row times holding 2+ playable notes (jumps, hands, quads) */
function rowsWithJumps(notes: readonly Note[]): Set<number> {
  const count = new Map<number, number>();
  for (const n of notes) if (n.type !== 'mine') count.set(n.time, (count.get(n.time) ?? 0) + 1);
  return new Set([...count].filter(([, c]) => c >= 2).map(([t]) => t));
}
