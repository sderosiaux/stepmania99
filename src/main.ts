// Fonts are bundled, not fetched from Google: the game has to look right offline
import '@fontsource/chakra-petch/400.css';
import '@fontsource/chakra-petch/500.css';
import '@fontsource/chakra-petch/600.css';
import '@fontsource/chakra-petch/700.css';
import '@fontsource/chakra-petch/600-italic.css';
import '@fontsource/chakra-petch/700-italic.css';
import '@fontsource/orbitron/600.css';
import '@fontsource/orbitron/800.css';
import '@fontsource/orbitron/900.css';
import './styles/base.css';
import './styles/hud.css';
import './styles/select.css';
import './styles/results.css';
import './styles/progress.css';
import type { Difficulty, GameScreen, ResultsData, Settings } from './types';
import { audio } from './audio';
import { activeAudioOutputName, AudioOutputTracker, setActiveAudioOutputName, type AudioOutputDevice } from './audio/output-device';
import { GameController, type GameOptions } from './core/game';
import { loadManifest, loadSong } from './core/loader';
import { closestChart, type SongEntry } from './core/manifest';
import { Jukebox, jukeboxAction } from './core/jukebox';
import type { DrillGrade } from './core/drill';
import { readReview, reviewKey, type Review } from './core/review';
import { Stage } from './render/stage';
import { displayDelay } from './render/display-delay';
import { Hud } from './render/hud';
import { applyThemeVars, NIGHT, THEME } from './render/theme';
import { SongSelectScreen, type PracticeRange } from './ui/song-select';
import { ResultsScreen, unsavedReasons } from './ui/results';
import { DrillResultsScreen } from './ui/drill-results';
import { CalibrationScreen } from './ui/calibration';
import { SongSyncScreen } from './ui/song-sync';
import { ProgressScreen } from './ui/progress';
import { PadSetupScreen } from './ui/pad-setup';
import { KeySetupScreen } from './ui/key-setup';
import { ArcadeScreen } from './arcade/shell';
import { loadKeyLabels } from './arcade/keys';
import { ARCADE_GAME_IDS, type ArcadeGameId } from './arcade/types';
import { input } from './input';
import { toast, escapeHtml } from './ui/dom';
import { bindTitle, titlePoster } from './ui/title';
import { reviewBadge, reviewKeys, reviewPicker } from './ui/review';
import {
  applyAudioOutputOffset,
  getBest,
  getDrill,
  getForgotten,
  getHeld,
  getHidden,
  getPlays,
  getSongOffset,
  keepHeld,
  loadSettings,
  offsetFrom,
  recordPlay,
  saveDrill,
  saveHidden,
  saveLastRunErrors,
  saveSettings,
  setDeviceOffset,
  setForgotten,
  setSongOffset,
  submitScore,
  toggleFavorite,
} from './ui/storage';
import { myLevels } from './ui/my-levels';
import { syncedSongs } from './ui/synced-songs';
import { keepRun, type HitRun } from './ui/hit-log';
import { stepOption } from './ui/options';
import { multiplayerClient, multiplayerGameManager, type MultiplayerEvent } from './multiplayer';

// ============================================================================
// App shell: one WebGL stage behind everything, DOM screens on top.
// title → song select ⇄ gameplay → results, plus calibration, pad setup, the arcade and Progress.
// ============================================================================

const JUKEBOX_KEYS = '<span><kbd>←</kbd><kbd>→</kbd>Previous · Next</span><span><kbd>⌫</kbd>Not for me</span><span><kbd>U</kbd>Undo</span><span><kbd>F</kbd>Favorite</span><span><kbd>Esc</kbd>Exit</span>';
/** Songs in a row that fail to load before the jukebox gives up */
const JUKEBOX_MAX_FAILURES = 5;
/** Hold Tab: menus run this many times faster, StepMania's fast-forward */
const TAB_WARP = 4;

/** The grade to hold, on a section of the chart or the whole of it */
interface DrillChoice {
  grade: DrillGrade;
  section: PracticeRange | undefined;
}

class App {
  private readonly ui: HTMLElement;
  private readonly stage: Stage;
  private readonly hud: Hud;
  private readonly select: SongSelectScreen;
  private readonly results: ResultsScreen;
  private readonly drillResults: DrillResultsScreen;
  private readonly calibration: CalibrationScreen;
  private readonly songSync: SongSyncScreen;
  private readonly padSetup: PadSetupScreen;
  private readonly keySetup: KeySetupScreen;
  private readonly arcade: ArcadeScreen;
  private readonly progress: ProgressScreen;
  private readonly audioOutputs: AudioOutputTracker;
  private game: GameController | null = null;

  private readonly loading = document.getElementById('loading')!;
  private screen: GameScreen | 'title' | 'poster' = 'loading';
  private settings: Settings = loadSettings();
  private songs: SongEntry[] = [];
  private syncSongId: string | null = null;
  private last: { entry: SongEntry; difficulty: Difficulty; autoplay: boolean; practice?: GameOptions['practice']; drill?: DrillChoice | undefined } | null = null;
  private review: Review | null = null;
  private multiplayer = false;
  /** Playing an exercise of Progress: it is where the end of it leads back to */
  private fromProgress = false;
  private escArmedUntil = 0;
  /** Set while the jukebox runs: `dropped` is this session's ⌫ history, for U */
  private jukebox: { box: Jukebox; difficulty: Difficulty; dropped: SongEntry[]; failures: number } | null = null;

  // Menu backdrop clock
  private menuLast = performance.now();
  /** Tab warp: time and beats gained on top of the music's clock while Tab is held */
  private warp = { scale: 1, time: 0, beats: 0, lastBeat: null as number | null };

  constructor() {
    applyThemeVars();
    const canvas = document.getElementById('stage') as HTMLCanvasElement;
    this.ui = document.getElementById('ui') as HTMLElement;
    this.stage = new Stage(canvas);
    this.stage.listenTo((out) => audio.levels(out));
    this.applyNight();
    this.hud = new Hud(this.ui);
    this.select = new SongSelectScreen(this.ui, this.settings, {
      onPlay: (entry, difficulty, autoplay, practice) => void this.play(entry, difficulty, autoplay, false, practice),
      onDrill: (entry, difficulty, grade, section) => void this.play(entry, difficulty, false, false, undefined, { grade, section }),
      onCalibrate: () => this.showCalibration(),
      onSongSync: (entry, difficulty) => this.showSongSync(entry, difficulty),
      onPadSetup: () => this.showPadSetup(),
      onKeySetup: () => this.showKeySetup(),
      onSettings: (s) => this.updateSettings(s),
      onJukebox: (entries, difficulty) => this.startJukebox(entries, difficulty),
      onArcade: () => this.showArcade(),
      onProgress: () => this.showProgress(),
    });
    this.results = new ResultsScreen(this.ui, {
      onContinue: () => this.showSelect(),
      onRetry: () => this.retry(),
      onSlam: (weight, color) => this.stage.background.slam(weight, color),
      onApplySongOffset: (songId, offsetMs) => setSongOffset(songId, offsetMs),
      onCenterJudge: (judgeMs) => this.updateSettings({ ...this.settings, judgeMs }),
    });
    this.drillResults = new DrillResultsScreen(this.ui, {
      onBack: () => this.showSelect(),
      onDrill: (section) => {
        const l = this.last!;
        void this.play(l.entry, l.difficulty, false, false, undefined, { grade: l.drill!.grade, section });
      },
    });
    this.calibration = new CalibrationScreen(this.ui, {
      onDone: (result) => {
        if (result) this.updateSettings({ ...this.settings, ...result }, true);
        this.showSelect();
      },
    });
    this.songSync = new SongSyncScreen(this.ui, {
      onDone: (offset) => {
        if (offset !== null && this.syncSongId) setSongOffset(this.syncSongId, offset);
        this.syncSongId = null;
        this.showSelect();
      },
    });
    this.padSetup = new PadSetupScreen(this.ui, {
      onSave: (padMapping) => this.updateSettings({ ...this.settings, padMapping }),
      onClose: () => this.showSelect(),
    });
    this.keySetup = new KeySetupScreen(this.ui, {
      onSave: (keyMapping) => this.updateSettings({ ...this.settings, keyMapping }),
      onClose: () => this.showSelect(),
    });
    this.arcade = new ArcadeScreen(this.ui, {
      stage: this.stage,
      hud: this.hud,
      settings: () => this.settings,
      songs: () => this.songs,
      onExit: () => this.showSelect(),
    });
    this.progress = new ProgressScreen(this.ui, {
      onClose: () => this.showSelect(),
      onTempo: () => {
        this.fromProgress = true;
        this.showArcade('tempo', true);
      },
      onPlay: (how, entry, difficulty) => {
        this.fromProgress = true;
        const hidden = how === 'hidden' ? { from: -Infinity, to: Infinity, hidden: true } : undefined;
        void this.play(entry, difficulty, false, false, hidden, how === 'drill' ? { grade: 'AAAA', section: undefined } : undefined);
      },
    });
    input.setPadMapping(this.settings.padMapping);
    input.setKeyMapping(this.settings.keyMapping);
    input.setPadDebounce(this.settings.padDebounceMs);
    this.audioOutputs = new AudioOutputTracker(
      (device, isInitial) => this.onAudioOutput(device, isInitial),
      () => this.screen !== 'gameplay' && !document.hidden
    );

    window.addEventListener('resize', () => this.stage.resize());
    // Tab is StepMania's fast-forward. Left alone, it walks the focus out to the browser's address bar
    // and the game stops hearing the keyboard; only the multiplayer modal keeps it, to move between its fields.
    // Capture phase: the search box stops its keys from bubbling.
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.code !== 'Tab' || (e.target as Element | null)?.closest?.('.modal')) return;
        e.preventDefault();
        this.setWarp(TAB_WARP);
      },
      true
    );
    window.addEventListener('keyup', (e) => e.code === 'Tab' && this.setWarp(1), true);
    // Released outside the window: no keyup ever comes
    window.addEventListener('blur', () => this.setWarp(1));
    window.addEventListener('keydown', this.onKey);
    multiplayerClient.addEventListener(this.onMultiplayer);
  }

  async init(): Promise<void> {
    this.audioOutputs.start();
    // Key labels follow the layout (KeyQ reads A on AZERTY); read alongside the manifest, and never worth more than a second's wait
    const labels = Promise.race([loadKeyLabels(), new Promise<void>((r) => setTimeout(r, 1000))]);
    try {
      this.songs = await loadManifest();
      // Personal levels come in behind the menus: the wheel does not wait for them
      void myLevels.load(this.songs).catch((e) => console.warn('Personal levels unavailable', e));
      // On the web each song is a download: there, only those picked are read
      if (location.protocol === 'app:') {
        const plays = getPlays();
        const playedFirst = [...this.songs].sort((a, b) => Number(b.id in plays) - Number(a.id in plays));
        void syncedSongs.readLibrary(playedFirst, () => this.screen === 'song-select');
      }
    } catch (e) {
      console.error(e);
    }
    await labels;
    this.loading.classList.add('hidden');
    this.showTitle();
    this.menuLoop();
  }

  // --------------------------------------------------------------------------
  // Screens
  // --------------------------------------------------------------------------

  private showTitle(): void {
    const title = document.createElement('div');
    title.className = 'title-screen';
    // A shared song link lands on that song: the click is still needed to unlock audio, but no attract-mode intro
    const params = new URLSearchParams(window.location.search);
    const linked = this.songs.find((s) => s.id === params.get('song'));
    const request = readReview(params, this.songs);
    const review = typeof request === 'string' ? null : request;
    const diff = linked?.charts.find((c) => c.difficulty === params.get('diff')) ?? linked?.charts[linked.charts.length - 1];
    this.screen = linked ? 'title' : 'poster';
    title.innerHTML = linked
      ? `
      <div class="title-linked">
        <div class="title-linked-pack">${review ? 'Chart review · ' : ''}${escapeHtml(linked.pack)}</div>
        <div class="title-linked-song">${escapeHtml(linked.title)}</div>
        <div class="title-linked-artist">${escapeHtml(linked.artist)}${diff ? ` · <b data-diff="${diff.difficulty}">${diff.difficulty.toUpperCase()} ${diff.level}</b>` : ''}</div>
      </div>
      ${review ? reviewPicker(review) : ''}
      <button class="title-start btn btn-play">PRESS <kbd>ENTER</kbd></button>
      <p class="title-foot">STEPMANIA 99 · headphones recommended</p>`
      : titlePoster(this.songs.length);
    if (!linked) title.classList.add('title-arcade');
    this.ui.appendChild(title);
    const intro = audio.loadTitle();
    audio.setVolumes({ music: this.settings.musicVolume, sfx: this.settings.sfxVolume, voice: this.settings.voiceVolume });
    const posterKey = linked ? null : bindTitle(title, intro, this.settings.musicVolume > 0);
    let started = false;
    const start = async (index = 0) => {
      if (started) return;
      started = true;
      // Start drawing the menu behind the poster while the audio unlocks.
      this.screen = 'title';
      title.setAttribute('aria-busy', 'true');
      window.removeEventListener('keydown', onKey);
      await Promise.all([audio.unlock(), intro]);
      void audio.loadSfx();
      if (linked) audio.play1('ui-select');
      else audio.playIntro();
      title.classList.add('leaving');
      setTimeout(() => {
        title.remove();
        if (typeof request === 'string') {
          this.showSelect();
          this.clearReviewLink();
          toast(request, 5000);
        } else if (review) {
          this.playReview({ ...review, index });
        } else this.afterTitle();
      }, 450);
    };
    const onKey = (e: KeyboardEvent) => {
      if (!e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) posterKey?.(e.code);
      if (review && !e.metaKey && !e.ctrlKey && !e.altKey && e.code.startsWith('Digit')) {
        const selected = reviewKey(review, e.code);
        if (selected) {
          e.preventDefault();
          void start(selected.index);
        }
      }
      if (e.code === 'Enter' || e.code === 'Space') {
        if (e.target instanceof HTMLElement && e.target.closest('[data-passage]')) return;
        e.preventDefault();
        void start();
      }
    };
    window.addEventListener('keydown', onKey);
    title.querySelector('.title-start')!.addEventListener('click', () => void start());
    title.querySelectorAll<HTMLButtonElement>('[data-passage]').forEach((button) => {
      button.addEventListener('click', () => void start(Number(button.dataset.passage)));
    });
  }

  /** Deep links: ?room=CODE joins a battle, ?song=<id>&diff=<Difficulty>&autoplay=1 starts a chart, ?arcade[=<game>] opens the arcade, ?reflex its reflex drill */
  private afterTitle(): void {
    const params = new URLSearchParams(window.location.search);
    if (params.has('reflex')) return this.showArcade('reflex');
    if (params.has('arcade')) {
      const id = params.get('arcade');
      return this.showArcade(ARCADE_GAME_IDS.find((g) => g === id));
    }
    this.showSelect();
    const room = params.get('room');
    if (room) void this.select.joinFromUrl(room);
    // ?song=<id>&diff=<Difficulty> focuses a chart; &play=1 starts it, &autoplay=1 starts the demo
    const songId = params.get('song');
    if (!songId) return;
    if (!this.select.focusSong(songId, params.get('diff'))) {
      toast(`"${songId}" is not in this song library`, 4000);
      return;
    }
    const cur = this.select.current;
    if (cur && (params.get('play') === '1' || params.get('autoplay') === '1')) void this.play(cur.entry, cur.meta.difficulty, params.get('autoplay') === '1');
  }

  private showSelect(): void {
    this.loading.classList.add('hidden');
    this.multiplayer = false;
    this.results.hide();
    this.drillResults.hide();
    void this.audioOutputs.refresh();
    if (this.fromProgress) return this.showProgress();
    this.screen = 'song-select';
    this.select.show(this.songs, this.settings);
    if (this.review) {
      this.hud.setKeys(null);
      this.select.focusSong(this.review.primary.id, this.review.difficulty);
      this.review = null;
      this.clearReviewLink();
    }
  }

  private clearReviewLink(): void {
    const url = new URL(window.location.href);
    for (const key of ['review', 'compare', 'compareDiff', 'play', 'autoplay']) url.searchParams.delete(key);
    window.history.replaceState(null, '', url);
  }

  private showCalibration(): void {
    this.screen = 'calibration';
    this.select.hide();
    audio.stopMenuMusic(300);
    void this.audioOutputs.refresh().then(() => {
      if (this.screen === 'calibration') void this.calibration.show(this.settings, this.settings.cmod, this.settings.keyMapping);
    });
  }

  private showSongSync(entry: SongEntry, difficulty: Difficulty): void {
    this.screen = 'song-sync';
    this.syncSongId = entry.id;
    this.select.hide();
    audio.stopMenuMusic(300);
    void this.songSync.show(entry, difficulty, this.settings);
  }

  private showPadSetup(): void {
    this.screen = 'pad-setup';
    this.select.hide();
    void this.padSetup.show(this.settings.padMapping);
  }

  private showKeySetup(): void {
    this.screen = 'key-setup';
    this.select.hide();
    this.keySetup.show(this.settings.keyMapping);
  }

  private showArcade(game?: ArcadeGameId, alone = false): void {
    this.screen = 'arcade';
    this.select.hide();
    this.arcade.show(game, alone);
  }

  private showProgress(): void {
    this.screen = 'progress';
    this.fromProgress = false;
    this.select.hide();
    void this.progress.show(this.songs, this.settings);
  }

  private playReview(review: Review): void {
    this.review = review;
    const b = review.comparing ? review.comparison : null;
    void this.play(b?.entry ?? review.primary, b?.chart.difficulty ?? review.difficulty, false, false, { ...review.passages[review.index]!, review: true });
  }

  private async play(entry: SongEntry, difficulty: Difficulty, autoplay: boolean, multiplayer = false, practice?: GameOptions['practice'], drill?: DrillChoice): Promise<void> {
    this.game?.stop();
    this.select.hide();
    this.results.hide();
    this.drillResults.hide();
    this.screen = 'gameplay';
    this.multiplayer = multiplayer;
    this.last = practice ? { entry, difficulty, autoplay, practice } : { entry, difficulty, autoplay, drill };
    document.body.classList.add('in-game');
    const review = this.review;
    const mode: HitRun['mode'] = multiplayer ? 'battle' : drill ? 'drill' : practice?.hidden ? 'hidden' : practice ? 'practice' : 'song';
    this.hud.setKeys(review ? reviewKeys(review) : this.jukebox ? JUKEBOX_KEYS : null);
    const game = new GameController(this.stage, this.hud, this.settings);
    this.game = game;
    this.loading.dataset.song = entry.title;
    this.loading.classList.remove('hidden');
    game.onFinish = (r) => (this.jukebox ? this.jukeboxPlay(this.jukebox.box.next()) : game.drillReport ? this.showDrill(game.drillReport) : this.showResults(r));
    try {
      const song = await loadSong(entry);
      if (this.game !== game) return;
      const matching = song.charts.find((c) => c.difficulty === difficulty);
      if (review && !matching) throw new Error('Review chart unavailable.');
      const chart = matching ?? song.charts[0]!;
      const best = getBest(song.id, chart.difficulty);
      await syncedSongs.read(song);
      if (this.game !== game) return;
      await game.start(song, chart, {
        autoplay,
        multiplayer,
        jukebox: this.jukebox !== null,
        songOffsetMs: getSongOffset(song.id),
        ownOffset: offsetFrom(song.id) === 'player',
        keepHits: (hits, about) =>
          void keepRun(hits, {
            songId: song.id,
            difficulty: chart.difficulty,
            level: chart.level,
            mode,
            rate: multiplayer ? 1 : this.settings.rate,
            offsetMs: this.settings.offsetMs,
            songOffsetMs: getSongOffset(song.id),
            judgeMs: this.settings.judgeMs,
            output: activeAudioOutputName(),
            screenMs: displayDelay.ms,
            ...about,
          }),
        ...(practice ? { practice } : {}),
        // At another rate it is another exercise
        ...(practice?.hidden && this.settings.rate === 1 ? { hiddenBook: { best: () => getHidden(song.id, chart.difficulty), keep: (ms: number) => saveHidden(song.id, chart.difficulty, ms) } } : {}),
        ...(review ? { badge: reviewBadge(review) } : {}),
        paceCurve: best?.lossCurve ?? null,
        paceTarget: best ? { label: 'PB', percentage: best.percentage } : { label: 'AA', percentage: 93 },
        ...(drill ? this.drillOptions(song.id, chart.difficulty, drill) : multiplayer || practice || autoplay || this.jukebox ? {} : this.possible(song.id, chart.difficulty)),
      });
      if (this.game !== game) return;
      this.loading.classList.add('hidden');
      if (this.jukebox) this.jukebox.failures = 0;
    } catch (e) {
      console.error('Failed to start', e);
      // Another song may have started meanwhile (a jukebox skip): it is not ours to tear down
      if (this.game !== game) return;
      if (review) {
        game.stop();
        toast(e instanceof Error ? e.message : 'Could not start this passage.', 5000);
      } else if (!this.jukebox) toast(`"${entry.title}" could not start`, 4000);
      this.game = null;
      document.body.classList.remove('in-game');
      if (this.jukebox && ++this.jukebox.failures < JUKEBOX_MAX_FAILURES) return this.jukeboxPlay(this.jukebox.box.next());
      this.jukebox = null;
      this.showSelect();
    }
  }

  // --------------------------------------------------------------------------
  // Jukebox: autoplay runs back to back; ⌫ drops a song for good, F keeps it (persisted)
  // --------------------------------------------------------------------------

  private startJukebox(entries: SongEntry[], difficulty: Difficulty): void {
    this.jukebox = { box: new Jukebox(entries, getForgotten), difficulty, dropped: [], failures: 0 };
    this.jukeboxPlay(this.jukebox.box.next());
  }

  private jukeboxPlay(entry: SongEntry | null): void {
    const j = this.jukebox;
    if (!j) return;
    if (!entry) {
      toast('Nothing left to play in this list: every song is skipped or has no audio', 4000);
      this.exitJukebox();
      return;
    }
    void this.play(entry, closestChart(entry, j.difficulty).difficulty, true);
  }

  /** ⌫: never pick this song again, on to the next */
  private jukeboxDrop(): void {
    const j = this.jukebox;
    const cur = j?.box.current;
    if (!j || !cur) return;
    setForgotten(cur.id, true);
    j.dropped.push(cur);
    toast(`"${cur.title}" won't come back · U to undo`, 3000);
    audio.play1('ui-back', { gain: 0.6 });
    this.jukeboxPlay(j.box.next());
  }

  /** U: bring back the last song dropped and play it now */
  private jukeboxUndo(): void {
    const j = this.jukebox;
    const back = j?.dropped.pop();
    if (!j || !back) return;
    setForgotten(back.id, false);
    toast(`"${back.title}" is back in the jukebox`, 2200);
    audio.play1('ui-select', { gain: 0.6 });
    this.jukeboxPlay(j.box.playNow(back));
  }

  /** F: a song worth finding again, listed in song select by Favorites */
  private jukeboxFavorite(): void {
    const cur = this.jukebox?.box.current;
    if (!cur) return;
    const on = toggleFavorite(cur.id);
    toast(on ? `★ "${cur.title}" added to Favorites` : `"${cur.title}" removed from Favorites`, 2200);
    audio.play1(on ? 'ui-select' : 'ui-back', { gain: 0.6 });
  }

  /** Jukebox controls; false for any other key (V, Enter on pause… keep working) */
  private onJukeboxKey(e: KeyboardEvent): boolean {
    switch (jukeboxAction(e)) {
      case 'drop':
        this.jukeboxDrop();
        return true;
      case 'next':
        this.jukeboxPlay(this.jukebox?.box.next() ?? null);
        return true;
      case 'previous': {
        // Already on the first song of the session: nothing to go back to
        const prev = this.jukebox?.box.previous();
        if (prev) this.jukeboxPlay(prev);
        return true;
      }
      case 'undo':
        this.jukeboxUndo();
        return true;
      case 'favorite':
        this.jukeboxFavorite();
        return true;
      case 'exit':
        this.exitJukebox();
        return true;
      default:
        return false;
    }
  }

  /** For a whole song played alone: the best grade still possible. How far it is held is kept by the rule of the records */
  private possible(songId: string, difficulty: Difficulty): Pick<GameOptions, 'showPossible' | 'heldBook'> {
    if (unsavedReasons({ autoplay: false, rate: this.settings.rate }).length > 0) return { showPossible: true };
    return { showPossible: true, heldBook: { best: () => getHeld(songId, difficulty), keep: (held) => keepHeld(songId, difficulty, held) } };
  }

  /** Back to song select, on the song that was playing */
  private exitJukebox(): void {
    const j = this.jukebox;
    this.jukebox = null;
    this.hud.setKeys(null);
    this.game?.stop();
    this.game = null;
    document.body.classList.remove('in-game');
    audio.play1('ui-back');
    this.showSelect();
    const last = j?.box.current;
    if (j && last) this.select.focusSong(last.id, j.difficulty);
  }

  private showResults(r: ResultsData): void {
    this.game = null;
    document.body.classList.remove('in-game');
    this.screen = 'results';
    if (!r.autoplay) {
      saveLastRunErrors(r.song.id, r.chart.difficulty, r.errors);
      recordPlay(r.song.id);
      myLevels.record(r, !this.multiplayer && !this.last?.practice);
    }
    const record = r.failed || unsavedReasons(r).length > 0
      ? false
      : submitScore(r.song.id, r.chart.difficulty, {
          grade: r.grade,
          score: r.score,
          exScore: r.exScore,
          maxCombo: r.maxCombo,
          percentage: r.percentage,
          fullCombo: r.isFullCombo,
          date: Date.now(),
          lossCurve: r.lossCurve,
        });
    this.results.show(r, record, this.multiplayer);
    // Music comes back once the grade has been announced
    setTimeout(() => this.screen === 'results' && audio.playMenuMusic(2500), 3600);
  }

  /** What a hold drill needs to know and keep. At another rate it is another exercise: nothing is saved */
  private drillOptions(songId: string, difficulty: Difficulty, { grade, section }: DrillChoice): Pick<GameOptions, 'drill' | 'section' | 'initialLife'> {
    const saved = () => (this.settings.rate === 1 ? getDrill(songId, difficulty, grade) : null);
    return {
      ...(section ? { section } : {}),
      initialLife: 100,
      drill: {
        grade,
        best: () => saved()?.best ?? null,
        keep: (best) => this.settings.rate === 1 && saveDrill(songId, difficulty, grade, { last: saved()?.last ?? null, best }),
      },
    };
  }

  private showDrill(report: NonNullable<GameController['drillReport']>): void {
    const { song, chart, drill } = report;
    this.game = null;
    document.body.classList.remove('in-game');
    this.screen = 'results';
    const section = this.last?.drill?.section;
    const saved = this.settings.rate === 1;
    const last = (saved && getDrill(song.id, chart.difficulty, drill.grade)?.last) || null;
    // How often an arrow gets away is compared from song to song: a section is easier or harder than the song it is from
    if (saved) saveDrill(song.id, chart.difficulty, drill.grade, { best: drill.best, last: section ? last : { arrows: drill.arrows, slips: drill.slips.length } });
    this.drillResults.show({ ...report, section, last: section ? null : last, saved });
    audio.playMenuMusic(2500);
  }

  /** Same chart, same mode (practice section, autoplay, drill), from the top. Fast in-place restart when already loaded. */
  private retry(): void {
    if (this.game?.restart()) return;
    const l = this.last;
    if (l) void this.play(l.entry, l.difficulty, l.autoplay, false, l.practice, l.drill);
  }

  private quitGame(): void {
    if (this.multiplayer) multiplayerGameManager.notifyDeath();
    this.game?.stop();
    audio.play1('ui-back');
    const report = this.game?.drillReport;
    if (report?.drill.arrows) return this.showDrill(report);
    this.game = null;
    document.body.classList.remove('in-game');
    this.showSelect();
  }

  /** Night reaches every screen, unlike focus: the stage goes black and the page dims (base.css) */
  private applyNight(): void {
    const night = this.settings.effects === 'night';
    this.stage.setNight(night);
    applyThemeVars(night ? NIGHT : THEME);
    document.body.classList.toggle('night', night);
  }

  private updateSettings(s: Settings, forceSaveDeviceOffset = false): void {
    const offsetChanged = s.offsetMs !== this.settings.offsetMs;
    this.applySettingsState(s);
    const dev = this.audioOutputs.device;
    if (dev && (offsetChanged || forceSaveDeviceOffset)) {
      setDeviceOffset(dev.key, s.offsetMs);
    }
  }

  private applySettingsState(s: Settings): void {
    this.settings = s;
    saveSettings(s);
    this.applyNight();
    audio.setVolumes({ music: s.musicVolume, sfx: s.sfxVolume, voice: s.voiceVolume });
    input.setPadMapping(s.padMapping);
    input.setKeyMapping(s.keyMapping);
    input.setPadDebounce(s.padDebounceMs);
    this.select.setSettings(s);
    this.game?.setSettings(s);
  }

  /** Automatically switch to the active audio output's remembered offset (AirPods vs wired headphones vs speakers) */
  private onAudioOutput(device: AudioOutputDevice, isInitial: boolean): void {
    setActiveAudioOutputName(device.name);
    if (!isInitial) audio.resetClock();
    const prevOffset = this.settings.offsetMs;
    const { offsetMs, known, seeded } = applyAudioOutputOffset(device.key, prevOffset);
    if (offsetMs !== prevOffset) {
      this.applySettingsState({ ...this.settings, offsetMs });
    } else {
      this.select.setSettings(this.settings);
    }
    const fmt = `${offsetMs > 0 ? '+' : ''}${offsetMs} ms`;
    if (!known) {
      const msg = `Audio output: ${device.name} · 0 ms (press C to calibrate once)`;
      if (this.screen === 'gameplay' && this.game) this.hud.message(`${device.name.toUpperCase()} · 0MS`, 'hint', 1800);
      else toast(msg, 4200);
    } else if (!isInitial || (!seeded && offsetMs !== prevOffset)) {
      const msg = `Audio output: ${device.name} · offset ${fmt}`;
      if (this.screen === 'gameplay' && this.game) this.hud.message(`${device.name.toUpperCase()} · ${fmt.toUpperCase()}`, 'hint', 1600);
      else toast(msg, 2800);
    }
  }

  // --------------------------------------------------------------------------
  // Global input (gameplay only; screens own their keys)
  // --------------------------------------------------------------------------

  private onKey = (e: KeyboardEvent) => {
    if (this.screen !== 'gameplay' || !this.game) return;
    // Live manual per-song offset nudge mid-song (repeatable when held)
    if (
      (e.code === 'BracketLeft' || e.code === 'BracketRight') &&
      e.shiftKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      !this.multiplayer &&
      !this.jukebox &&
      this.last?.entry
    ) {
      e.preventDefault();
      const id = this.last.entry.id;
      const next = setSongOffset(id, getSongOffset(id) + (e.code === 'BracketLeft' ? -5 : 5));
      this.game.setSongOffset(next);
      return;
    }
    if (e.repeat) return;
    if (this.review && !e.metaKey && !e.ctrlKey && !e.altKey) {
      if (e.code === 'Escape') {
        e.preventDefault();
        return this.quitGame();
      }
      const next = this.game.isPaused && e.code === 'Enter' ? null : reviewKey(this.review, e.code);
      if (next) {
        e.preventDefault();
        return this.playReview(next);
      }
    }
    if (this.jukebox && this.onJukeboxKey(e)) {
      e.preventDefault();
      return;
    }
    const boundLane = input.isGameplayKey(e.code);
    // Quick restart in solo play without opening pause (Backquote or Shift+R), reusing the decoded song buffer
    if (
      !this.multiplayer &&
      !this.jukebox &&
      !this.review &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !boundLane &&
      (e.code === 'Backquote' || (e.code === 'KeyR' && e.shiftKey))
    ) {
      e.preventDefault();
      audio.play1('ui-start');
      this.retry();
      return;
    }
    if (e.code === 'KeyV' && !boundLane) {
      e.preventDefault();
      this.updateSettings(stepOption(this.settings, 'effects', e.shiftKey ? -1 : 1));
      return;
    }
    if (e.code === 'KeyT' && !e.ctrlKey && !e.metaKey && !boundLane) {
      e.preventDefault();
      this.updateSettings(stepOption(this.settings, 'assist', 1));
      return;
    }
    if (e.code === 'Escape') {
      e.preventDefault();
      if (this.game.isPaused || (!this.multiplayer && !this.loading.classList.contains('hidden'))) return this.quitGame();
      if (this.game.isResuming) return this.game.pause();
      if (this.game.canPause) return this.game.pause();
      if (this.multiplayer || this.last?.autoplay) {
        const now = performance.now();
        if (now < this.escArmedUntil || this.last?.autoplay) return this.quitGame();
        this.escArmedUntil = now + 1500;
        this.hud.message('ESC AGAIN TO QUIT', 'hint', 1500);
      }
    } else if (e.code === 'Enter' && this.game.isPaused) {
      e.preventDefault();
      this.game.resume();
    } else if (e.code === 'KeyR' && this.game.isPaused) {
      e.preventDefault();
      audio.play1('ui-start');
      this.retry();
    }
  };

  private onMultiplayer = (e: MultiplayerEvent) => {
    if (e.type === 'game-ended' && this.screen === 'gameplay' && this.multiplayer) {
      // Battle decided; the song plays out, the placement is announced now
      const me = multiplayerClient.getPlayerId();
      const placement = (e.data as { playerId: string; placement: number }[] | undefined)?.find((p) => p.playerId === me)?.placement;
      if (placement === 1) {
        audio.play1('clear-fanfare', { gain: 0.7 });
        this.hud.message('VICTORY', 'fc-perfect', 2600);
      } else if (placement) {
        this.hud.message(`#${placement}`, 'hint', 2000);
      }
      return;
    }
    if (e.type === 'game-started') {
      const room = multiplayerClient.getRoom();
      const entry = this.songs.find((s) => s.id === room?.songId);
      if (!entry || !room?.difficulty) {
        // Without the song we can't play: bow out so the room can still finish
        console.error('Battle song not found locally', room?.songId);
        multiplayerGameManager.notifyDeath();
        toast(`The host picked a song you don't have (${room?.songId ?? '?'}). You sit this round out.`, 5000);
        return;
      }
      multiplayerGameManager.init();
      void this.play(entry, room.difficulty, false, true);
    }
  };

  // --------------------------------------------------------------------------
  // Menu backdrop: beat-synced to the song preview
  // --------------------------------------------------------------------------

  /** Screens that render the beat-synced WebGL menu backdrop (calibration, sync, pad/key setup and gameplay stop it) */
  private get ownsMenuBackdrop(): boolean {
    if (this.screen === 'arcade') return !this.arcade.ownsStage;
    return this.screen === 'title' || this.screen === 'poster' || this.screen === 'song-select' || this.screen === 'results' || this.screen === 'progress';
  }

  private menuLoop = () => {
    requestAnimationFrame(this.menuLoop);
    if (!this.ownsMenuBackdrop || document.hidden) return;
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.menuLast) / 1000);
    this.menuLast = now;
    audio.sync();
    const previewBeat = this.screen === 'song-select' ? this.select.previewBeatAt(now) : null;
    const beat = previewBeat ?? audio.menuBeatAt(now) ?? (now / 1000) * (96 / 60);
    const w = this.warp;
    const dBeat = w.lastBeat === null ? 0 : beat - w.lastBeat;
    w.lastBeat = beat;
    if (w.scale !== 1) {
      w.time += dt * (w.scale - 1);
      // At the music's tempo; a jump (preview loop, another song) is not tempo
      if (dBeat > 0 && dBeat < 1) w.beats += dBeat * (w.scale - 1);
      // CSS animations and transitions too, including ones that started since the last frame
      for (const a of document.getAnimations()) a.playbackRate = w.scale;
    }
    if (this.screen === 'song-select') this.select.tick(dt * w.scale);
    // The poster fills the screen. Tab still accelerates its CSS animations.
    if (this.screen === 'poster') return;
    this.stage.renderMenu({ time: now / 1000 + w.time, beat: beat + w.beats, dt: dt * w.scale, energy: this.screen === 'results' ? 0.6 : 0.25 });
  };

  /** Tab held: the menus' pulse and animations run TAB_WARP× (the music keeps its tempo). Gameplay runs on the music's clock: untouched. */
  private setWarp(scale: number): void {
    const w = this.warp;
    if (w.scale === scale) return;
    w.scale = scale;
    if (scale !== 1) return;
    // Pulse back on the music's beats, not a fraction off
    w.beats = Math.round(w.beats);
    for (const a of document.getAnimations()) a.playbackRate = 1;
  }
}

const app = new App();
app.init().catch(console.error);
// Dev-only handle for automated timing/perf checks
if (import.meta.env.DEV) Object.assign(window, { __sm99: { app, audio } });
