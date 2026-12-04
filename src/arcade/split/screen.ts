import { audio } from '../../audio';
import type { Chart, InputSource, Settings, Song } from '../../types';
import type { SongEntry } from '../../core/manifest';
import type { Stage } from '../../render/stage';
import { NIGHT, THEME, type Palette } from '../../render/theme';
import { input, type InputManager } from '../../input';
import { assetUrl, loadSong } from '../../core/loader';
import { buildTimingData, type TimingData } from '../../core/timing-data';
import { escapeHtml } from '../../ui/dom';
import { emptyHistoryHtml, recentHtml } from '../history';
import { actionsHtml, bigNumberHtml, cardHtml, optionHtml, tagHtml } from '../ui';
import {
  BEATS_PER_BAR,
  SHARP_MS,
  SplitRun,
  endTimeOf,
  generateTrack,
  halfOf,
  hashString,
  laneOf,
  seededRandom,
  stageOf,
  starsFor,
  swapTones,
  swappedAt,
  type SplitEvent,
  type SplitTrack,
  type Stage as SplitStageNumber,
} from './rules';
import {
  chartOfSlot,
  chartPool,
  isBetter,
  isCleared,
  nextTrack,
  splitLadder,
  splitRuns,
  syncLadder,
  totalStars,
  withAttempt,
  type SplitAttempt,
  type SplitLadder,
} from './progress';
import { SplitView } from './view';

// ============================================================================
// Split screen: the intro and results cards, and an attempt at a track.
//
// An attempt runs its own loop, not playChart: the song and its music load as
// GameController.start loads them, and time is the audio output clock minus
// the player's offset, so gems land with the music as notes do. Presses are
// placed at their event timestamps through that clock; arrivals are settled
// INPUT_GRACE_MS behind it, so a key event dispatched just before a frame
// still counts (rules.ts SplitRun). Esc or focus lost pauses; Esc again
// leaves the track (not saved); Enter resumes after a 3-2-1 from the exact
// pause point, as gameplay does. An attempt that ends (song over, or three
// walls hit) is saved: a lost track keeps its best stars.
// ============================================================================

/** Real ms of lead-in before the first object reaches the line (as gameplay) */
const LEAD_IN_MS = 3200;
/** Arrivals are settled this far behind the clock (as gameplay's misses) */
const INPUT_GRACE_MS = 25;
const RESUME_COUNTDOWN_MS = 1500;
/** Swap tones are put on the audio clock this far ahead */
const TONE_LOOKAHEAD_MS = 250;
const OUTRO_MS = 1200;
/** After the cards come up, ↑ starts only after this long: the last stomp on a pad must not */
const START_LOCK_MS = 1000;
const RECENT_ROWS = 4;
/** Tracks listed in the history panel */
const LADDER_ROWS = 10;
/** StepMania C-mod is in 64 px-arrow pixels per second at 480p; the free layout's screen is 7.5 units high */
const UNITS_PER_CMOD = 1 / 64;

export type SplitStage = Pick<Stage, 'playfield' | 'background' | 'overlay' | 'size' | 'render' | 'setPerspective' | 'setFocus' | 'freeArea' | 'shake'>;
export type SplitInput = Pick<InputManager, 'start' | 'stop' | 'drain' | 'pollGamepads'>;

export interface SplitDeps {
  stage: SplitStage;
  settings(): Settings;
  songs(): readonly SongEntry[];
  /** Esc on a card: back to the mosaic (the shell then calls close()) */
  onClose(): void;
  lanes?: SplitInput;
  load?: (entry: SongEntry) => Promise<Song>;
  now?: () => number;
  /** Which chart a new track gets */
  random?: () => number;
}

type Phase = 'card' | 'loading' | 'playing' | 'paused' | 'resuming' | 'outro';

interface Attempt {
  number: number;
  entry: SongEntry;
  song: Song;
  chart: Chart;
  timing: TimingData;
  track: SplitTrack;
  run: SplitRun;
  startMs: number;
  endMs: number;
  lastEnd: number;
  tones: { at: number; lane: number }[];
  toneIdx: number;
  cues: { at: number; run: () => void }[];
  presses: Record<InputSource, number>;
  lastSource: InputSource;
  /** Hits per orb: its cracks */
  damage: [number, number];
  finished: boolean;
}

interface Result {
  attempt: SplitAttempt;
  previous: SplitLadder['tracks'][number]['best'];
  firstClear: boolean;
}

const STAGE_RULE: Record<SplitStageNumber, string> = {
  1: 'Gems only: learn to place.',
  2: 'Walls on some rows: never be under one when it lands.',
  3: 'Long walls: stay out of their column for their whole length.',
  4: 'Swap: for about 8 bars the halves trade colors and keys. A rising tone and the columns’ colors warn a bar ahead.',
};
const STAGE_NAME: Record<SplitStageNumber, string> = { 1: 'Gems', 2: 'Walls', 3: 'Long walls', 4: 'Swap' };

const starsHtml = (stars: number): string => `<span class="split-stars">${[0, 1, 2].map((i) => `<i class="${i < stars ? 'on' : ''}">★</i>`).join('')}</span>`;

export class SplitScreen {
  private readonly root: HTMLElement;
  private readonly lanes: SplitInput;
  private readonly load: (entry: SongEntry) => Promise<Song>;
  private readonly now: () => number;
  private readonly random: () => number;
  private visible = false;
  private raf = 0;
  private lastFrame = 0;
  private settings: Settings | null = null;
  private palette: Palette = THEME;
  private phase: Phase = 'card';
  private ladder: SplitLadder = { tracks: [] };
  /** The track picked on the card */
  private selected = 1;
  private view: SplitView | null = null;
  private play: Attempt | null = null;
  private result: Result | null = null;
  private notice = '';
  private cardAt = 0;
  private loadToken = 0;
  private pausedAt = 0;
  private resumeAt = 0;
  private countdownShown = 0;
  private outroAt = 0;
  /** A song is set on the audio timeline: close() stops it */
  private ownsAudio = false;

  constructor(
    parent: HTMLElement,
    private readonly deps: SplitDeps
  ) {
    this.lanes = deps.lanes ?? input;
    this.load = deps.load ?? loadSong;
    this.now = deps.now ?? (() => performance.now());
    this.random = deps.random ?? Math.random;
    this.root = document.createElement('div');
    this.root.className = 'split hidden';
    this.root.innerHTML = `
      <aside class="split-hud">
        <div class="split-hud-track"></div>
        <div class="split-hud-title"></div>
        <div class="split-lives"><i></i><i></i><i></i></div>
        <div class="split-gems"><b>0</b><small></small></div>
        <div class="split-meter"><i></i></div>
      </aside>
      <div class="split-msgs"></div>
      <div class="split-msgs split-side"></div>
      <div class="split-dim"></div>
      <div class="split-pause glass"><h2>Paused</h2>${actionsHtml([
        [['Enter'], 'Resume'],
        [['Esc'], 'Leave the track (not saved)'],
      ])}</div>
      <div class="arc-card glass"></div>`;
    parent.appendChild(this.root);
  }

  /** card | loading | playing | paused | resuming | outro */
  get state(): Phase {
    return this.phase;
  }

  get track(): SplitTrack | null {
    return this.play?.track ?? null;
  }

  get run(): SplitRun | null {
    return this.play?.run ?? null;
  }

  show(): void {
    const settings = (this.settings = this.deps.settings());
    this.palette = settings.effects === 'night' ? NIGHT : THEME;
    this.visible = true;
    this.phase = 'card';
    this.result = null;
    this.notice = '';
    this.deps.stage.setPerspective(settings.perspective, true);
    this.deps.stage.setFocus(settings.effects !== 'full');
    audio.stopPreview(150);
    audio.stopMenuMusic(300);
    this.lanes.start();
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('resize', this.onResize);
    document.addEventListener('visibilitychange', this.onBlur);
    this.view = new SplitView(this.deps.stage.freeArea(), this.palette, settings.effects === 'full', this.pixelsPerUnit());
    this.view.group.visible = false;
    this.deps.stage.overlay.add(this.view.group);
    this.root.classList.remove('hidden');
    this.syncLadder();
    this.selected = nextTrack(this.ladder);
    this.clampSelected();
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

  /** Tear down: listeners, frames, input, audio, stage objects, layout. Safe to call more than once */
  close(): void {
    if (!this.visible) return;
    this.visible = false;
    this.loadToken++;
    cancelAnimationFrame(this.raf);
    this.lanes.stop();
    if (this.ownsAudio) audio.stopSong();
    this.ownsAudio = false;
    this.play = null;
    this.phase = 'card';
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('resize', this.onResize);
    document.removeEventListener('visibilitychange', this.onBlur);
    this.view?.dispose();
    this.view = null;
    this.root.classList.add('hidden');
    if (this.settings) this.deps.stage.setPerspective(this.settings.perspective);
    // Menus keep their effects: focus is a gameplay mode (as GameController.stop)
    this.deps.stage.setFocus(false);
  }

  // --------------------------------------------------------------------------
  // Ladder and the card's track choice
  // --------------------------------------------------------------------------

  private syncLadder(): void {
    const synced = syncLadder(splitLadder.get(), chartPool(this.deps.songs()), this.random);
    this.ladder = synced;
    if (synced.tracks.length) splitLadder.set(synced);
  }

  private clampSelected(): void {
    this.selected = Math.max(1, Math.min(this.selected, this.ladder.tracks.length));
  }

  private choose(delta: number): void {
    const next = this.selected + delta;
    if (next < 1 || next > this.ladder.tracks.length) return;
    this.selected = next;
    audio.play1('ui-move', { gain: 0.6 });
    this.showCard();
  }

  private entryOf(songId: string): SongEntry | undefined {
    return this.deps.songs().find((e) => e.id === songId);
  }

  // --------------------------------------------------------------------------
  // Starting an attempt
  // --------------------------------------------------------------------------

  private async start(): Promise<void> {
    if (this.phase !== 'card') return;
    const slot = this.ladder.tracks[this.selected - 1];
    const entry = slot && this.entryOf(slot.songId);
    if (!slot || !entry) {
      this.notice = 'No song to play: the library is empty.';
      this.showCard();
      return;
    }
    const number = this.selected;
    const token = ++this.loadToken;
    this.phase = 'loading';
    this.result = null;
    this.notice = '';
    this.showCard();
    try {
      const song = await this.load(entry);
      const chart = chartOfSlot(song.charts, slot);
      if (!chart) throw new Error(`no ${slot.difficulty} ${slot.level} chart`);
      await audio.unlock();
      if (token !== this.loadToken) return;
      const s = this.settings!;
      audio.stopPreview(150);
      audio.stopMenuMusic(300);
      audio.setVolumes({ music: s.musicVolume, sfx: s.sfxVolume, voice: s.voiceVolume });
      void audio.loadSfx();
      let buffer: AudioBuffer | null = null;
      const url = song.silent ? null : assetUrl(song.basePath, song.musicFile);
      if (url) {
        try {
          buffer = await audio.loadMusic(url);
        } catch (e) {
          console.warn('Split: music unavailable, playing on a silent clock', e);
        }
      }
      if (token !== this.loadToken) return;
      this.begin(number, entry, song, chart, buffer);
    } catch (e) {
      if (token !== this.loadToken) return;
      this.phase = 'card';
      this.notice = `Could not load ${escapeHtml(entry.title)}: ${escapeHtml(e instanceof Error ? e.message : String(e))}.`;
      this.showCard();
    }
  }

  private begin(number: number, entry: SongEntry, song: Song, chart: Chart, buffer: AudioBuffer | null): void {
    const timing = buildTimingData(chart.timing);
    // Seeded by the track: every attempt at it meets the same rows
    const track = generateTrack(chart, number, timing, seededRandom(hashString(`${song.id}|${chart.difficulty}|${number}`)));
    if (track.objects.length === 0) {
      this.phase = 'card';
      this.notice = 'This chart has no notes to play.';
      this.showCard();
      return;
    }
    const first = track.objects[0]!.time;
    const lastEnd = Math.max(...track.objects.map(endTimeOf));
    const startMs = Math.min(-1500, first - LEAD_IN_MS);
    const endMs = Math.max(lastEnd + OUTRO_MS, buffer ? Math.min(buffer.duration * 1000, lastEnd + 6000) : 0);
    const goAt = Math.max(startMs + 1300, first - 1500);
    const cues: Attempt['cues'] = [
      { at: startMs + 250, run: () => this.message(`TRACK ${number}`, 'ready', 1100) },
      { at: goAt, run: () => this.message('GO!', 'go', 800) },
      ...track.swaps.flatMap((w) => [
        { at: timing.beatToTime(w.fromBeat - BEATS_PER_BAR), run: () => this.message('SWAP', 'swap', 1600, true) },
        { at: timing.beatToTime(w.toBeat - BEATS_PER_BAR), run: () => this.message('SWAP BACK', 'swap', 1600, true) },
      ]),
    ].sort((a, b) => a.at - b.at);
    const run = new SplitRun(track);
    this.play = {
      number,
      entry,
      song,
      chart,
      timing,
      track,
      run,
      startMs,
      endMs,
      lastEnd,
      tones: swapTones(track.swaps, timing),
      toneIdx: 0,
      cues,
      presses: { keyboard: 0, gamepad: 0 },
      lastSource: 'keyboard',
      damage: [0, 0],
      finished: false,
    };
    audio.setSong(buffer, 1);
    this.ownsAudio = true;
    this.deps.stage.background.setImage(assetUrl(song.basePath, song.background));
    this.view!.reset(track.objects, [run.column(0), run.column(1)]);
    this.view!.group.visible = true;
    this.lanes.drain();
    this.phase = 'playing';
    this.root.classList.add('running');
    this.root.classList.remove('carded');
    this.root.querySelectorAll('.split-msgs').forEach((m) => (m.innerHTML = ''));
    this.updateHud();
    audio.play(startMs);
    audio.play1('ui-start', { gain: 0.6 });
    // A window shown but not focused gets no key: the track waits, as it does when focus is lost
    if (document.hidden || !document.hasFocus()) this.pause();
  }

  // --------------------------------------------------------------------------
  // Frames
  // --------------------------------------------------------------------------

  /** One frame at `now` (rAF time): presses by their own timestamps, arrivals, then the picture */
  frame(now: number): void {
    const dt = Math.min(0.1, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    audio.sync();
    this.lanes.pollGamepads();
    const p = this.play;
    const songNow = p ? audio.songTimeAt(now) - this.offset : 0;
    switch (this.phase) {
      case 'card':
      case 'loading':
        for (const e of this.lanes.drain()) {
          if (!e.pressed || this.phase !== 'card') continue;
          if (e.lane === 0) this.choose(-1);
          else if (e.lane === 3) this.choose(1);
          else if (e.lane === 2 && now - this.cardAt >= START_LOCK_MS) void this.start();
        }
        break;
      case 'playing':
        this.playFrame(p!, songNow);
        break;
      case 'resuming':
        this.lanes.drain();
        this.tickResume(now);
        break;
      case 'outro':
        this.lanes.drain();
        if (now >= this.outroAt) this.finish();
        break;
      default:
        this.lanes.drain();
    }
    this.draw(now, dt, songNow);
  }

  private get offset(): number {
    return this.settings?.offsetMs ?? 0;
  }

  /** Presses up to `songNow`, each at its own time on the song clock */
  private takePresses(p: Attempt, songNow: number): void {
    for (const e of this.lanes.drain()) {
      if (!e.pressed) continue;
      const t = Math.min(songNow, audio.songTimeAt(e.timestamp) - this.offset);
      if (!p.run.press(e.lane, t)) continue;
      p.presses[e.source]++;
      p.lastSource = e.source;
    }
  }

  private playFrame(p: Attempt, songNow: number): void {
    this.takePresses(p, songNow);
    for (const e of p.run.advance(songNow - INPUT_GRACE_MS)) this.apply(p, e);
    while (p.cues.length && p.cues[0]!.at <= songNow) p.cues.shift()!.run();
    this.scheduleTones(p);
    if (p.run.over) this.lose();
    else if ((p.run.done && songNow >= p.lastEnd + 600) || songNow >= p.endMs) this.clear(p);
  }

  /** The Swap tones, on the audio clock (the timeline as heard, as gameplay's assist claps) */
  private scheduleTones(p: Attempt): void {
    const until = audio.scheduledSongTimeMs() + TONE_LOOKAHEAD_MS;
    while (p.toneIdx < p.tones.length && p.tones[p.toneIdx]!.at <= until) {
      const t = p.tones[p.toneIdx++]!;
      audio.tone(t.lane, { at: t.at, gain: 0.9, durationMs: 260 });
    }
  }

  private apply(p: Attempt, e: SplitEvent): void {
    const view = this.view!;
    const o = e.object;
    const x = view.columnX(o.column);
    const color = this.palette.lane[laneOf(o.column, swappedAt(p.track.swaps, o.time))]!;
    switch (e.type) {
      case 'catch':
        view.caught(o, color);
        if (e.sharp) {
          // A sharp catch rings: a ring at the orb and its key's tone
          this.deps.stage.playfield.hitAt(x, view.lineY, 'marvelous');
          audio.tone(laneOf(o.column, swappedAt(p.track.swaps, o.time)), { gain: 0.55, durationMs: 420 });
        }
        break;
      case 'miss':
        view.missed(o);
        break;
      case 'hit': {
        const orb = halfOf(o.column) as 0 | 1;
        p.damage[orb]++;
        view.hit(o, p.damage[orb]);
        this.deps.stage.shake(0.35);
        this.deps.stage.background.hit(this.palette.accent.danger, 0.9);
        audio.play1('mine-explode', { gain: 0.6 });
        this.dim();
        break;
      }
      case 'dodge':
        view.dodged(o);
        break;
    }
    this.updateHud();
  }

  // --------------------------------------------------------------------------
  // Pause, resume, leave
  // --------------------------------------------------------------------------

  private pause(): void {
    if (this.phase === 'resuming') {
      this.phase = 'paused';
      this.root.classList.add('paused');
      return;
    }
    const p = this.play;
    if (this.phase !== 'playing' || !p) return;
    const raw = audio.songTimeAt(this.now());
    // Presses made before the pause still count
    this.takePresses(p, raw - this.offset);
    audio.pause(raw);
    this.pausedAt = raw;
    this.phase = 'paused';
    this.root.classList.add('paused');
    audio.play1('ui-back', { gain: 0.5 });
  }

  /** The field stays frozen through a 3-2-1, then the song goes on from the exact pause point */
  private resume(): void {
    if (this.phase !== 'paused') return;
    this.lanes.drain();
    this.root.classList.remove('paused');
    this.phase = 'resuming';
    this.resumeAt = this.now() + RESUME_COUNTDOWN_MS;
    this.countdownShown = 0;
  }

  private tickResume(now: number): void {
    const left = Math.ceil((this.resumeAt - now) / (RESUME_COUNTDOWN_MS / 3));
    if (left > 0) {
      if (left !== this.countdownShown) {
        this.countdownShown = left;
        this.message(String(left), 'count', RESUME_COUNTDOWN_MS / 3 - 20);
        audio.play1('ui-move', { gain: 0.7 });
      }
      return;
    }
    const p = this.play!;
    this.lanes.drain();
    // Tones the pause cancelled are put back on the clock
    p.toneIdx = p.tones.findIndex((t) => t.at >= this.pausedAt);
    if (p.toneIdx < 0) p.toneIdx = p.tones.length;
    this.phase = 'playing';
    audio.play(this.pausedAt, 120);
  }

  /** Esc on the pause card: the attempt is dropped, not saved */
  private leave(): void {
    audio.stopSong();
    this.ownsAudio = false;
    this.play = null;
    this.phase = 'card';
    this.root.classList.remove('paused');
    this.notice = 'Track left: not saved.';
    this.showCard();
  }

  private onBlur = () => {
    if ((this.phase === 'playing' || this.phase === 'resuming') && (document.hidden || !document.hasFocus())) this.pause();
  };

  private onResize = () => {
    this.view?.relayout(this.deps.stage.freeArea(), this.pixelsPerUnit());
  };

  private onKey = (e: KeyboardEvent) => {
    if (!this.visible) return;
    if (e.code === 'Escape') {
      e.preventDefault();
      if (e.repeat) return;
      switch (this.phase) {
        case 'card':
          this.deps.onClose();
          break;
        case 'loading':
          this.loadToken++;
          this.phase = 'card';
          this.showCard();
          break;
        case 'playing':
        case 'resuming':
          this.pause();
          break;
        case 'paused':
          audio.play1('ui-back', { gain: 0.6 });
          this.leave();
          break;
      }
    } else if ((e.code === 'Enter' || e.code === 'Space') && !e.repeat) {
      if (this.phase === 'card') {
        e.preventDefault();
        void this.start();
      } else if (this.phase === 'paused') {
        e.preventDefault();
        this.resume();
      }
    }
  };

  // --------------------------------------------------------------------------
  // The end of an attempt
  // --------------------------------------------------------------------------

  private lose(): void {
    this.phase = 'outro';
    audio.tapeStop(1.6);
    audio.play1('fail', { gain: 0.8 });
    this.message('OUT OF LIVES', 'failed', 2400);
    this.outroAt = this.now() + 2600;
  }

  private clear(p: Attempt): void {
    // Arrivals still within the grace are settled now: the song is over
    for (const e of p.run.advance(Infinity)) this.apply(p, e);
    if (p.run.over) {
      this.lose();
      return;
    }
    p.finished = true;
    this.phase = 'outro';
    const stars = starsFor(true, p.run.tally());
    this.message(stars === 3 ? '★★★' : 'CLEARED', stars === 3 ? 'perfect' : 'cleared', 2400);
    audio.play1('clear-fanfare', { gain: 0.8 });
    audio.fadeOut(2.2);
    this.outroAt = this.now() + 2800;
  }

  /** Save the attempt, update the ladder, show the results */
  private finish(): void {
    const p = this.play!;
    audio.stopSong();
    this.ownsAudio = false;
    const tally = p.run.tally();
    const stars = starsFor(p.finished, tally);
    const { keyboard, gamepad } = p.presses;
    const attempt: SplitAttempt = {
      date: Date.now(),
      track: p.number,
      level: p.chart.level,
      songId: p.entry.id,
      difficulty: p.chart.difficulty,
      stars,
      gems: tally.gems,
      total: tally.total,
      sharp: tally.sharp,
      hits: tally.hits,
      finished: p.finished,
      source: keyboard === gamepad ? p.lastSource : keyboard > gamepad ? 'keyboard' : 'gamepad',
    };
    splitRuns.add(attempt);
    const before = this.ladder.tracks[p.number - 1];
    const wasCleared = before ? isCleared(before) : false;
    const after = withAttempt(this.ladder, p.number, { stars, gems: tally.gems, total: tally.total, sharp: tally.sharp });
    this.ladder = syncLadder(after, chartPool(this.deps.songs()), this.random);
    splitLadder.set(this.ladder);
    this.result = { attempt, previous: before?.best ?? null, firstClear: stars > 0 && !wasCleared };
    // Cleared for the first time: the card offers the track it opened
    this.selected = this.result.firstClear ? nextTrack(this.ladder) : p.number;
    this.clampSelected();
    this.play = null;
    this.phase = 'card';
    audio.play1(this.result.firstClear || isBetter({ ...attempt }, before?.best ?? null) ? 'clear-fanfare' : 'ui-select', { gain: 0.6 });
    this.showCard();
  }

  // --------------------------------------------------------------------------
  // Drawing
  // --------------------------------------------------------------------------

  private pixelsPerUnit(): number {
    const area = this.deps.stage.freeArea();
    return (this.deps.stage.size.height / Math.max(1e-6, area.height)) * Math.min(globalThis.devicePixelRatio || 1, 2);
  }

  private draw(now: number, dt: number, songNow: number): void {
    const stage = this.deps.stage;
    const { width, height } = stage.size;
    const p = this.play;
    const playing = p !== null && this.phase !== 'card' && this.phase !== 'loading';
    const beat = playing ? p.timing.timeToBeat(songNow) : -1;
    stage.background.update({ width, height, time: now / 1000, beat, energy: playing ? 0.35 : 0.15, danger: playing && p.run.lives === 1 ? 0.6 : 0, dt });
    const arrows = playing && this.view ? this.view.keyArrows(swappedAt(p.track.swaps, songNow), dt) : [];
    stage.playfield.updateFree({ time: now / 1000, dt, arrows });
    if (playing && this.view) {
      this.view.update({
        songNow,
        beat,
        time: now / 1000,
        dt,
        speed: (this.settings!.cmod * UNITS_PER_CMOD) / 1000,
        objects: p.track.objects,
        swaps: p.track.swaps,
        orbs: [p.run.column(0), p.run.column(1)],
      });
      this.updateMeter(p, songNow);
    }
    stage.render(dt);
  }

  private updateHud(): void {
    const p = this.play;
    if (!p) return;
    const q = (s: string) => this.root.querySelector(s) as HTMLElement;
    q('.split-hud-track').textContent = `Track ${p.number} · ${STAGE_NAME[stageOf(p.number)]}`;
    q('.split-hud-title').textContent = p.song.title;
    this.root.querySelectorAll('.split-lives i').forEach((el, i) => el.classList.toggle('lost', i >= p.run.lives));
    q('.split-gems b').textContent = String(p.run.gems);
    q('.split-gems small').textContent = ` / ${p.run.total} gems${p.run.sharp ? ` · ${p.run.sharp} sharp` : ''}`;
  }

  private updateMeter(p: Attempt, songNow: number): void {
    const first = p.track.objects[0]!.time;
    const k = Math.max(0, Math.min(1, (songNow - first) / Math.max(1, p.lastEnd - first)));
    (this.root.querySelector('.split-meter i') as HTMLElement).style.transform = `scaleX(${k})`;
  }

  /**
   * A big word: TRACK 5, GO!, 3-2-1 in the middle of the field, where nothing falls yet (or the
   * field is frozen); `side`: in the right gutter, so a banner mid-play never hides incoming rows.
   */
  private message(text: string, kind: string, durationMs: number, side = false): void {
    const box = this.root.querySelector(side ? '.split-side' : '.split-msgs:not(.split-side)') as HTMLElement;
    const node = document.createElement('div');
    node.className = `split-msg split-msg-${kind}`;
    node.textContent = text;
    box.appendChild(node);
    const a = node.animate?.(
      [
        { transform: 'scale(1.8)', opacity: 0 },
        { transform: 'scale(1)', opacity: 1, offset: 0.15 },
        { transform: 'scale(1.03)', opacity: 1, offset: 0.8 },
        { transform: 'scale(1.08)', opacity: 0 },
      ],
      { duration: durationMs, easing: 'cubic-bezier(.2,.9,.2,1)', fill: 'forwards' }
    );
    a?.finished.then(() => node.remove()).catch(() => node.remove());
  }

  /** A wall hit dims the screen for a moment */
  private dim(): void {
    const el = this.root.querySelector('.split-dim') as HTMLElement;
    el.getAnimations?.().forEach((a) => a.cancel());
    el.animate?.([{ opacity: 0.55 }, { opacity: 0 }], { duration: 450, easing: 'ease-out' });
  }

  // --------------------------------------------------------------------------
  // Cards
  // --------------------------------------------------------------------------

  private showCard(): void {
    this.cardAt = this.now();
    this.root.classList.remove('running', 'paused');
    this.root.classList.add('carded');
    if (this.view && this.phase === 'card') this.view.group.visible = false;
    const runs = splitRuns.all();
    const main = this.phase === 'loading' ? this.loadingHtml() : this.result ? this.resultHtml(this.result) : this.introHtml();
    (this.root.querySelector('.arc-card') as HTMLElement).innerHTML = cardHtml(main, this.historyHtml(runs));
  }

  private trackHtml(): string {
    const n = this.selected;
    const t = this.ladder.tracks[n - 1];
    if (!t) return '';
    const entry = this.entryOf(t.songId);
    const stage = stageOf(n);
    const isNew = n === 1 || stageOf(n - 1) !== stage;
    return `
      ${optionHtml('Track', String(n), n > 1, n < this.ladder.tracks.length)}
      <div class="split-pick">
        <div class="split-pick-song"><b>${escapeHtml(entry?.title ?? t.songId)}</b><small>${t.difficulty} ${t.level}</small></div>
        <p class="split-rule">${isNew ? '<em>New</em> ' : ''}${STAGE_RULE[stage]}</p>
        <div class="split-pick-best">${starsHtml(t.best?.stars ?? 0)}<span>${t.best ? `best ${t.best.gems} / ${t.best.total} gems` : 'not played yet'}</span></div>
      </div>`;
  }

  private keysHtml(enter: string): string {
    return actionsHtml([
      [['Enter', '↑'], enter],
      [['←', '→'], 'Track'],
      [['Esc'], 'Back'],
    ]);
  }

  private introHtml(): string {
    const empty = this.ladder.tracks.length === 0;
    return `
      <h2>Split</h2>
      <p class="arc-lead">One orb per hand: <b class="l0">←</b> <b class="l1">↓</b> put the left orb in column 1 or 2, <b class="l2">↑</b> <b class="l3">→</b> the right orb in column 3 or 4, and it stays there. Be under every gem when it lands, never under a wall.</p>
      ${empty ? '<p class="arc-notice">No chart in the library: add songs to play Split.</p>' : this.trackHtml()}
      ${this.notice ? `<p class="arc-notice">${this.notice}</p>` : ''}
      ${empty ? actionsHtml([[['Esc'], 'Back']]) : this.keysHtml('Play')}`;
  }

  private loadingHtml(): string {
    const t = this.ladder.tracks[this.selected - 1];
    const title = t ? (this.entryOf(t.songId)?.title ?? t.songId) : '';
    return `<h2>Split</h2><p class="arc-lead">Loading track ${this.selected}: ${escapeHtml(title)}…</p>${actionsHtml([[['Esc'], 'Cancel']])}`;
  }

  private resultHtml(res: Result): string {
    const a = res.attempt;
    const pct = a.total ? Math.floor((a.gems / a.total) * 100) : 100;
    let tag: string;
    if (!a.finished) tag = tagHtml(res.previous && res.previous.stars > 0 ? `Out of lives · best kept: ${'★'.repeat(res.previous.stars)}` : 'Out of lives', 'bad');
    else if (res.firstClear) tag = tagHtml(`Cleared · track ${a.track + 1} is open`, 'best');
    else if (isBetter(a, res.previous)) tag = tagHtml('New best on this track', 'best');
    else tag = tagHtml(`Best on this track: ${'★'.repeat(res.previous?.stars ?? 0) || 'none'}`);
    const again = this.selected === a.track ? (a.finished ? 'Again' : 'Retry') : 'Next track';
    return `
      ${bigNumberHtml(`Track ${a.track}`, starsHtml(a.stars))}
      ${tag}
      <p class="arc-sub">Gems <b>${a.gems}</b> / ${a.total} (${pct} %) · ${a.sharp} sharp · ${a.hits} wall${a.hits === 1 ? '' : 's'} hit</p>
      <p class="arc-hint">★ the song finished · ★★ and 90 % of the gems · ★★★ and no wall hit. A move into a gem’s column in its last ${SHARP_MS} ms is a sharp catch.</p>
      ${this.notice ? `<p class="arc-notice">${this.notice}</p>` : ''}
      ${this.trackHtml()}
      ${this.keysHtml(again)}`;
  }

  private historyHtml(runs: readonly SplitAttempt[]): string {
    if (runs.length === 0) {
      return emptyHistoryHtml('Every attempt is kept with its date. Your stars on each track and your last attempts show here; clearing a track opens the next one.');
    }
    const l = this.ladder;
    const from = Math.max(0, Math.min(this.selected - 1 - Math.floor(LADDER_ROWS / 2), l.tracks.length - LADDER_ROWS));
    const rows = l.tracks
      .slice(from, from + LADDER_ROWS)
      .map((t, i) => {
        const n = from + i + 1;
        return `<li class="${n === this.selected ? 'on' : ''}${isCleared(t) ? '' : ' open'}"><span>${n}</span>${starsHtml(t.best?.stars ?? 0)}</li>`;
      })
      .join('');
    const last = this.result?.attempt ?? null;
    const recent = runs
      .slice(-RECENT_ROWS)
      .reverse()
      .map((r) => ({ date: r.date, value: `T${r.track} ${'★'.repeat(r.stars) || '✕'} <small>${r.gems}/${r.total}</small>`, now: last !== null && r.date === last.date }));
    return `
      <h3>Track ${nextTrack(l)} next · <b>${totalStars(l)}</b> ★</h3>
      <ul class="split-ladder">${rows}</ul>
      <h3>Last attempts</h3>
      ${recentHtml(recent)}`;
  }
}
