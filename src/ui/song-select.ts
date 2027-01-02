import type { Song, Chart, Settings, Difficulty } from '../types';
import type { HostNavigationState } from '../types/multiplayer';
import { closestChart, DIFFICULTY_ORDER, type SongEntry, type ChartMeta } from '../core/manifest';
import { buildRows, findRow, groupOf, listsSong, nextSort, parseQuery, rowAfterSortChange, usableSort, type Plays, type WheelRow, type WheelSort } from '../core/wheel';
import { loadSong, songDir, assetUrl } from '../core/loader';
import { audio } from '../audio';
import { buildTimingData, type TimingData } from '../core/timing-data';
import { multiplayerClient, type MultiplayerEvent } from '../multiplayer';
import { chartStats, type ChartStats } from './chart-stats';
import { getBest, getDrill, getFavorites, getHeld, getHidden, getLastRunErrors, getPlays, getPracticeMode, getSongOffset, getSongSync, getWheelSort, offsetFrom, setPracticeMode, setSongOffset, setWheelSort, toggleFavorite } from './storage';
import { myLevels } from './my-levels';
import { syncedSongs } from './synced-songs';
import { drawHeld } from './held-marks';
import { heldClock, heldStory, heldUntil, shortClock } from '../core/held';
import type { DrillGrade } from '../core/drill';
import { pickPractice } from './practice-picker';
import type { PatternFeature } from '../core/patterns';
import { escapeHtml, fitCanvas, toast } from './dom';
import { THEME } from '../render/theme';
import { openMultiplayerModal, roomBarHtml, bindRoomBar } from './multiplayer-ui';
import { BAR_OPTIONS, OPTIONS, optionForKey, stepOption, type OptionId, type OptionKind } from './options';
import { activeKeyMapping } from '../input/key-mapping';
import { openOptionsPanel } from './options-panel';
import { Spring } from './spring';
import { keyLabel } from '../arcade/keys';
import wordmark from '../assets/title/wordmark.svg';

// ============================================================================
// Song select: music wheel (left), song + chart detail (right), options bar.
// Works from manifest entries; the simfile is loaded when a song is focused.
// Keyboard-first; every action is also clickable.
// ============================================================================

export interface PracticeRange {
  from: number;
  to: number;
}

export interface SongSelectCallbacks {
  onPlay: (entry: SongEntry, difficulty: Difficulty, autoplay: boolean, practice?: PracticeRange & { hidden?: boolean }) => void;
  /** Hold `grade` on the chart, or on the section picked on it */
  onDrill?: (entry: SongEntry, difficulty: Difficulty, grade: DrillGrade, section?: PracticeRange) => void;
  onCalibrate: () => void;
  onSongSync?: (entry: SongEntry, difficulty: Difficulty) => void;
  onPadSetup: () => void;
  onKeySetup?: () => void;
  onSettings: (s: Settings) => void;
  /** Shuffle the listed songs (search applied), each on the chart nearest to `difficulty` */
  onJukebox: (entries: SongEntry[], difficulty: Difficulty) => void;
  /** The arcade (physical KeyQ: A on AZERTY) */
  onArcade: () => void;
  onProgress: () => void;
}

const WHEEL_SPAN = 6;
/** A trackpad's stream of small steps costs a row per this many px */
const SCROLL_PER_ROW = 48;
/** Scroll events further apart than this are a mouse's notches, one row each: on macOS a slow notch is worth 4 px */
const NOTCH_GAP_MS = 40;
const SORT_LABELS: Record<WheelSort, { name: string; groups: string }> = {
  pack: { name: 'Pack', groups: 'pack' },
  level: { name: 'Level', groups: 'level' },
  mine: { name: 'My level', groups: 'my level' },
  played: { name: 'Most played', groups: 'play count' },
  favorites: { name: 'Favorites', groups: 'pack' },
};
const totalPlays = (p: Plays) => Object.values(p).reduce((n, s) => n + s.count, 0);
const sameSongs = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((id) => b.has(id));
const PREVIEW_DELAY_MS = 220;
const TRAIT_LABELS: Record<PatternFeature, string> = {
  speed: 'speed',
  jack: 'jacks',
  jump: 'jumps',
  hand: 'hands',
  hold: 'holds in hand',
  stamina: 'stamina',
  rhythm: 'rhythm changes',
};
/** Under half a level, the personal level agrees with the chart's own */
const shiftOf = (mine: number, level: number): 'harder' | 'easier' | 'same' => (mine - level >= 0.5 ? 'harder' : level - mine >= 0.5 ? 'easier' : 'same');
const myLevelOf = (songId: string, difficulty: Difficulty) => myLevels.level(songId, difficulty);
const ERROR_COLORS: Record<string, string> = {
  miss: THEME.judgment.miss,
  boo: THEME.judgment.boo,
  good: THEME.judgment.good,
  ng: '#ff8a3d',
  mine: THEME.mine,
};

export class SongSelectScreen {
  private readonly root: HTMLElement;
  /** The library as handed over: coming back to the screen with the same one keeps the wheel as it was */
  private source: readonly SongEntry[] | null = null;
  private all: SongEntry[] = [];
  private list: WheelRow[] = [];
  private sort: WheelSort = getWheelSort();
  /** Play counts the rows were ordered with */
  private plays: Plays = {};
  /** Songs marked with F, as of now: the stars */
  private favorites: ReadonlySet<string> = getFavorites();
  /** The favorites the rows were listed with: a song unmarked in Favorites stays until the wheel is rebuilt, so F again marks it back */
  private listedFavorites: ReadonlySet<string> = this.favorites;
  private query = '';
  private index = 0;
  private diff: Difficulty = 'Medium';
  /** Rows on screen, each `k` rows below the focused one */
  private wheelItems = new Map<string, { el: HTMLElement; k: number }>();
  /** Rows the picture still has to travel to reach the focus. It carries its speed from one press to the next */
  private readonly slide = new Spring(3.1, 0.78);
  /** Scrolled and not yet turned into a row, px */
  private scrolled = 0;
  private scrolledAt = -Infinity;
  private readonly reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  private previewTimer = 0;
  private previewTiming: TimingData | null = null;
  private visible = false;
  /** Previews start at the first navigation: arriving on the screen keeps the menu music */
  private previewArmed = false;
  /** Section to loop, per song+difficulty */
  private practice = new Map<string, PracticeRange>();
  /** Loaded simfile + stats for the focused chart (null while loading) */
  private loaded: { key: string; song: Song; chart: Chart; stats: ChartStats } | null = null;

  constructor(
    parent: HTMLElement,
    private settings: Settings,
    private readonly cb: SongSelectCallbacks
  ) {
    this.root = document.createElement('div');
    this.root.className = 'select hidden';
    this.root.innerHTML = `
      <header class="select-top">
        <img class="logo" src="${wordmark}" alt="Stepmania 99" />
        <label class="search"><kbd>/</kbd><input type="search" placeholder="Search · lv:12 · my:12" aria-label="Search songs" /><span class="search-count"></span></label>
        <button class="sort-toggle" data-act="sort" title="Order the wheel by pack, level, my level, plays or favorites (Shift+G goes back)"><kbd>G</kbd><span>By</span><b></b></button>
        <div class="select-room"></div>
        <button class="btn btn-ghost" data-act="progress" title="How precise you are, level by level, and what to work on today"><kbd>E</kbd> Progress</button>
        <button class="btn btn-ghost" data-act="arcade" title="Eight micro-games on the four arrows"><kbd>Q</kbd> Arcade</button>
        <button class="btn btn-ghost" data-act="jukebox" title="Songs play themselves, shuffled from this list"><kbd>J</kbd> Jukebox</button>
        <button class="btn btn-ghost" data-act="mp"><kbd>M</kbd> Multiplayer</button>
      </header>
      <section class="wheel" aria-label="Songs"><div class="wheel-track"></div><div class="wheel-focus"></div></section>
      <section class="detail"></section>
      <footer class="options glass"></footer>
      <div class="select-empty hidden">
        <h2>No songs yet</h2>
        <p>Drop StepMania song folders (<code>.sm</code> or <code>.ssc</code> + audio) into <code>public/songs/&lt;Pack&gt;/&lt;Song&gt;/</code>, then run <code>npm run scan-songs</code>.</p>
      </div>`;
    parent.appendChild(this.root);
    this.root.querySelector('[data-act="mp"]')!.addEventListener('click', () => this.openMultiplayer());
    this.root.querySelector('[data-act="jukebox"]')!.addEventListener('click', () => this.startJukebox());
    this.root.querySelector('[data-act="arcade"]')!.addEventListener('click', () => !multiplayerClient.getRoom() && this.cb.onArcade());
    this.root.querySelector('[data-act="progress"]')!.addEventListener('click', () => !multiplayerClient.getRoom() && this.cb.onProgress());
    this.root.querySelector('[data-act="sort"]')!.addEventListener('click', (e) => this.toggleSort((e as MouseEvent).shiftKey ? -1 : 1));
    this.root.querySelector('.wheel')!.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const { deltaY, deltaMode, timeStamp } = e as WheelEvent;
        const notch = timeStamp - this.scrolledAt > NOTCH_GAP_MS;
        this.scrolledAt = timeStamp;
        this.scrolled = notch ? 0 : this.scrolled + deltaY * (deltaMode ? 16 : 1);
        if (!notch && Math.abs(this.scrolled) < SCROLL_PER_ROW) return;
        this.scrolled = 0;
        this.move(Math.sign(deltaY));
      },
      { passive: false }
    );
    const search = this.searchInput;
    search.addEventListener('input', () => {
      this.previewArmed = true;
      this.applySearch(search.value);
    });
    search.addEventListener('keydown', (e) => {
      if (e.code === 'Escape') {
        search.value = '';
        this.applySearch('');
        search.blur();
      } else if (e.code === 'Enter' || e.code === 'ArrowDown' || e.code === 'ArrowUp') {
        search.blur();
      }
      e.stopPropagation();
    });
    multiplayerClient.addEventListener(this.onMultiplayer);
    myLevels.subscribe(() => this.onMyLevels());
    syncedSongs.subscribe((songId) => {
      // Behind the list, songs are read by the hundred: only those on screen are worth a new picture
      if (this.visible && [...this.wheelItems.keys()].some((key) => key.split('::')[0] === songId)) this.renderSync();
    });
  }

  /** Personal levels arrived or moved (library analysed, a run logged): rows ordered or filtered by them are rebuilt */
  private onMyLevels(): void {
    if (this.source === null) return;
    if (this.sort === 'mine' || parseQuery(this.query).mine) this.applySearch(this.query);
    else if (this.visible) {
      this.renderWheel();
      this.renderDetail();
    }
  }

  private get searchInput(): HTMLInputElement {
    return this.root.querySelector('.search input') as HTMLInputElement;
  }

  // --------------------------------------------------------------------------
  // Lifecycle
  // --------------------------------------------------------------------------

  show(entries: SongEntry[], settings: Settings): void {
    this.settings = settings;
    // Hotkeys are physical keys: print what the player's layout writes on them (KeyQ reads A on AZERTY, KeyA reads Q)
    for (const [act, code] of [
      ['progress', 'KeyE'],
      ['arcade', 'KeyQ'],
      ['jukebox', 'KeyJ'],
      ['mp', 'KeyM'],
      ['sort', 'KeyG'],
    ] as const)
      (this.root.querySelector(`[data-act="${act}"] kbd`) as HTMLElement).textContent = keyLabel(code);
    const before = this.current;
    const plays = getPlays();
    // Marked or unmarked meanwhile, on the results screen or in the jukebox
    this.favorites = getFavorites();
    let rebuild = false;
    if (entries !== this.source) {
      this.source = entries;
      this.all = [...entries].sort((a, b) => a.pack.localeCompare(b.pack) || a.title.localeCompare(b.title));
      rebuild = true;
    }
    // Most played is only offered once a song of this library has been played, Favorites once one is marked (saved order, cleared history, another library)
    const sort = usableSort(this.sort, this.all, { plays, favorites: this.favorites });
    if (sort !== this.sort) {
      this.sort = sort;
      rebuild = true;
    }
    // Back from a run that counted: the song may move up
    if (this.sort === 'played' && totalPlays(plays) !== totalPlays(this.plays)) rebuild = true;
    // A song unmarked before leaving goes, one marked elsewhere comes
    if (this.sort === 'favorites' && !sameSongs(this.favorites, this.listedFavorites)) rebuild = true;
    if (rebuild) this.applySearch(this.query, false);
    // The rebuilt wheel may no longer list the song (unmarked on the results screen): a guest stays on
    // the host's song; anyone else lands on another, and the address bar and the guests follow
    if (before && this.current?.entry.id !== before.entry.id) {
      if (this.isGuest) this.locate(before.entry.id, before.meta.difficulty);
      else this.broadcast();
    }
    this.visible = true;
    this.previewArmed = false;
    audio.playMenuMusic();
    this.root.classList.remove('hidden');
    this.root.querySelector('.select-empty')!.classList.toggle('hidden', this.all.length > 0);
    window.addEventListener('keydown', this.onKey);
    this.renderAll();
    this.queuePreview();
  }

  hide(): void {
    this.visible = false;
    this.root.classList.add('hidden');
    window.removeEventListener('keydown', this.onKey);
    clearTimeout(this.previewTimer);
    audio.stopPreview(150);
  }

  /** Refresh live settings when an external event (e.g. audio output device hot-swap) changes offsetMs */
  setSettings(settings: Settings): void {
    this.settings = settings;
    if (!this.visible) return;
    this.renderOptions();
    this.renderSongOffset();
  }

  get current(): { entry: SongEntry; meta: ChartMeta } | null {
    const row = this.list[this.index];
    if (!row) return null;
    return { entry: row.entry, meta: this.chartFor(row) };
  }

  private chartFor(row: WheelRow): ChartMeta {
    return row.chart ?? closestChart(row.entry, this.diff);
  }

  /**
   * A row holding its own chart sets the browsing difficulty: the focused chart then stays the same
   * when the rows go back to following that difficulty (sort by pack, level filter cleared).
   */
  private followRow(): void {
    const chart = this.list[this.index]?.chart;
    if (chart) this.diff = chart.difficulty;
  }

  /** The charts ←/→ step through: all of the song's, or only those the wheel lists when rows hold one chart each */
  private chartsOffered(entry: SongEntry): ChartMeta[] {
    if (!this.list[this.index]?.chart) return entry.charts;
    return this.list
      .filter((r) => r.entry === entry)
      .map((r) => r.chart!)
      .sort((a, b) => DIFFICULTY_ORDER.indexOf(a.difficulty) - DIFFICULTY_ORDER.indexOf(b.difficulty));
  }

  private get isGuest(): boolean {
    return multiplayerClient.getRoom() !== null && !multiplayerClient.isHost();
  }

  /** `sortChanged`: the order was just switched, the cursor may go to the top (rowAfterSortChange) */
  private applySearch(q: string, render = true, sortChanged = false): void {
    const keep = this.current;
    this.query = q;
    this.plays = getPlays();
    this.listedFavorites = this.favorites;
    this.list = buildRows(this.all, parseQuery(q), this.sort, { plays: this.plays, favorites: this.favorites, myLevel: myLevelOf });
    const current = keep ? { songId: keep.entry.id, difficulty: keep.meta.difficulty } : null;
    this.index = sortChanged ? rowAfterSortChange(this.list, this.sort, current) : current ? Math.max(0, findRow(this.list, current.songId, current.difficulty)) : 0;
    this.followRow();
    (this.root.querySelector('.search-count') as HTMLElement).textContent = `${this.list.length}`;
    this.wheelItems.forEach((i) => i.el.remove());
    this.wheelItems.clear();
    this.slide.settle();
    if (render && this.visible) {
      this.renderWheel();
      this.renderDetail();
      this.queuePreview();
    }
  }

  // --------------------------------------------------------------------------
  // Input
  // --------------------------------------------------------------------------

  private onKey = (e: KeyboardEvent) => {
    if (!this.visible || (e.target as HTMLElement)?.tagName === 'INPUT') return;
    const nav = !this.isGuest;
    const solo = !multiplayerClient.getRoom();
    switch (e.code) {
      case 'ArrowUp':
        if (nav) this.move(-1);
        break;
      case 'ArrowDown':
        if (nav) this.move(1);
        break;
      case 'PageUp':
        if (nav) this.jumpGroup(-1);
        break;
      case 'PageDown':
        if (nav) this.jumpGroup(1);
        break;
      case 'KeyG':
        if (!e.repeat) this.toggleSort(e.shiftKey ? -1 : 1);
        break;
      case 'ArrowLeft':
        this.changeDiff(-1);
        break;
      case 'ArrowRight':
        this.changeDiff(1);
        break;
      case 'Slash':
        this.focusSearch();
        break;
      case 'KeyF':
        // Ctrl/Cmd+F searches, as in a browser
        if (e.ctrlKey || e.metaKey) this.focusSearch();
        else if (!e.repeat) this.markFavorite();
        break;
      case 'Enter':
        if (!e.repeat && solo) this.play(e.shiftKey);
        break;
      case 'KeyA':
        if (!e.repeat && solo) this.play(true);
        break;
      case 'KeyS':
        if (!e.repeat && solo) void this.openPractice();
        break;
      case 'Backspace':
      case 'Delete':
        this.clearPractice();
        break;
      case 'KeyO':
        if (!e.repeat) void this.openOptions();
        break;
      case 'KeyM':
        this.openMultiplayer();
        break;
      case 'KeyJ':
        if (!e.repeat && solo) this.startJukebox();
        break;
      case 'KeyL':
        void this.copyLink();
        break;
      case 'KeyQ':
        if (!e.repeat && solo) this.cb.onArcade();
        break;
      case 'KeyE':
        if (!e.repeat && solo) this.cb.onProgress();
        break;
      case 'BracketLeft':
      case 'BracketRight':
        if (e.shiftKey && !e.ctrlKey && !e.metaKey) {
          this.stepSongOffset(e.code === 'BracketLeft' ? -5 : 5);
          break;
        }
        if (!this.optionKey(e)) return;
        break;
      default:
        if (!this.optionKey(e)) return;
    }
    e.preventDefault();
  };

  /**
   * An option's key, straight from the list. Not on a key that plays a lane: fingers still press those between two
   * songs, and D alone would put the arrows at the bottom for good. In the options panel, where it is seen, it works.
   */
  private optionKey(e: KeyboardEvent): boolean {
    const opt = optionForKey(e);
    if (!opt || activeKeyMapping(this.settings.keyMapping).includes(e.code)) return false;
    this.runOption(opt.id, opt.dir);
    return true;
  }

  private focusSearch(): void {
    this.searchInput.focus();
    this.searchInput.select();
  }

  /** F: mark the song a favorite, or unmark it. Personal, so a guest can too: the cursor does not move */
  private markFavorite(): void {
    const cur = this.current;
    if (!cur) return;
    const on = toggleFavorite(cur.entry.id);
    this.favorites = getFavorites();
    audio.play1(on ? 'ui-select' : 'ui-back', { gain: 0.6 });
    toast(on ? `★ "${cur.entry.title}" added to Favorites` : `"${cur.entry.title}" removed from Favorites`, 2200);
    this.renderWheel();
    this.renderFavorite();
  }

  /** Shift+[ / ] or detail buttons: nudge or clear this song's chart sync offset */
  private stepSongOffset(delta: number): void {
    const cur = this.current;
    if (!cur) return;
    const next = setSongOffset(cur.entry.id, getSongOffset(cur.entry.id) + delta);
    audio.play1('ui-change', { gain: 0.7 });
    this.renderSync();
    if (offsetFrom(cur.entry.id) !== 'player') toast(`"${cur.entry.title}" song offset back to ${next} ms`, 1800);
  }

  /** The player lets go of the offset they gave: back to what the audio calls for */
  private resetSongOffset(): void {
    const cur = this.current;
    if (!cur || offsetFrom(cur.entry.id) !== 'player') return;
    const ms = setSongOffset(cur.entry.id, null);
    audio.play1('ui-back', { gain: 0.6 });
    this.renderSync();
    toast(`"${cur.entry.title}" song offset back to ${ms} ms`, 1800);
  }

  private renderSync(): void {
    this.renderWheel();
    this.renderSongOffset();
  }

  private move(delta: number): void {
    if (this.list.length === 0 || this.isGuest) return;
    const next = (((this.index + delta) % this.list.length) + this.list.length) % this.list.length;
    if (next === this.index) return;
    this.goTo(next);
    this.followRow();
    this.previewArmed = true;
    // The faster it spins, the higher it ticks
    audio.play1('ui-move', { gain: 0.6, rate: 1 + Math.min(0.28, Math.abs(this.slide.v) * 0.011) });
    this.renderWheel();
    this.renderDetail();
    this.queuePreview();
    this.broadcast();
  }

  /** More rows than the screen shows: the list closes on itself, and its end is above its start */
  private get isWheel(): boolean {
    return this.list.length > 2 * WHEEL_SPAN + 1;
  }

  /**
   * Focus row `i`. The picture stays where it is, with its speed, and has that many rows to travel: the short way
   * round on a wheel, straight on a list that fits the screen, where a row changing side would jump across it.
   * Never more than the wheel shows: a jump of 300 songs comes in from the edge.
   */
  private goTo(i: number): void {
    const n = this.list.length;
    const straight = i - this.index;
    const way = this.isWheel ? ((((straight + n / 2) % n) + n) % n) - n / 2 : straight;
    this.index = i;
    if (this.visible) this.slide.x = Math.max(-WHEEL_SPAN, Math.min(WHEEL_SPAN, this.slide.x + way));
  }

  /** PgUp/PgDn: to the first row of the previous/next pack, or level when sorted by one */
  private jumpGroup(dir: number): void {
    const n = this.list.length;
    if (n === 0) return;
    const groupAt = (i: number) => groupOf(this.list[((i % n) + n) % n]!, this.sort, { plays: this.plays, myLevel: myLevelOf });
    const cur = groupAt(this.index);
    let i = this.index;
    for (let k = 0; k < n && groupAt(i) === cur; k++) i += dir;
    const target = groupAt(i);
    for (let k = 0; k < n && groupAt(i - 1) === target; k++) i--;
    this.move((((i - this.index) % n) + n) % n);
  }

  private changeDiff(dir: number): void {
    const cur = this.current;
    if (!cur) return;
    const available = this.chartsOffered(cur.entry).map((c) => c.difficulty);
    const pos = available.indexOf(cur.meta.difficulty);
    const next = available[Math.max(0, Math.min(available.length - 1, pos + dir))]!;
    if (next === cur.meta.difficulty) return;
    this.selectDiff(next);
  }

  /** When rows hold one chart each, the song's other chart is another row: the wheel goes there */
  private selectDiff(d: Difficulty): void {
    const row = this.list[this.index];
    if (!row) return;
    if (row.chart) {
      const i = this.list.findIndex((r) => r.entry === row.entry && r.chart?.difficulty === d);
      if (i < 0) return;
      this.goTo(i);
    }
    this.diff = d;
    audio.play1('ui-change', { gain: 0.7 });
    this.renderDetail();
    this.renderWheel();
    this.broadcast();
  }

  private toggleSort(dir: number): void {
    // A guest's wheel stays on the host's song, whatever the order
    const hostSong = this.isGuest ? this.current : null;
    this.sort = nextSort(this.sort, dir, this.all, { plays: getPlays(), favorites: this.favorites });
    audio.play1('ui-change', { gain: 0.7 });
    this.applySearch(this.query, false, !hostSong);
    // Most played or Favorites may not list that song: locate() then goes back to by pack
    if (hostSong) this.locate(hostSong.entry.id, hostSong.meta.difficulty);
    setWheelSort(this.sort);
    this.renderSort();
    this.renderOptions();
    this.renderWheel();
    this.renderDetail();
    this.queuePreview();
    // The cursor may have moved (top of Most played): the address bar and the guests follow
    this.broadcast();
  }

  /**
   * Focus a song's chart picked elsewhere (link, host, jukebox), at the browsing difficulty `d`.
   * Most played does not list a song never played, nor Favorites one not marked: the wheel goes back to by pack for it.
   * The search is dropped only when it hides the song or that chart.
   */
  private locate(id: string, d: Difficulty): boolean {
    const entry = this.all.find((e) => e.id === id);
    if (!entry) return false;
    const target = closestChart(entry, d).difficulty;
    const hidden = () => !this.list.some((r) => r.entry === entry && (!r.chart || r.chart.difficulty === target));
    if (hidden() && !listsSong(this.sort, id, { plays: this.plays, favorites: this.favorites })) {
      // Not saved: the order the player chose comes back with the next session
      this.sort = 'pack';
      this.applySearch(this.query, false);
      this.renderSort();
      this.renderOptions();
    }
    if (hidden()) this.applySearch('', false);
    this.diff = d;
    const i = findRow(this.list, id, target);
    if (i < 0) return false;
    this.goTo(i);
    this.followRow();
    return true;
  }

  private play(autoplay: boolean): void {
    const cur = this.current;
    if (!cur) return;
    audio.play1('ui-start');
    this.cb.onPlay(cur.entry, cur.meta.difficulty, autoplay);
  }

  private startJukebox(): void {
    if (multiplayerClient.getRoom() || this.list.length === 0) return;
    audio.play1('ui-start');
    this.cb.onJukebox([...new Set(this.list.map((r) => r.entry))], this.diff);
  }

  private practiceKey(): string | null {
    const cur = this.current;
    return cur ? `${cur.entry.id}::${cur.meta.difficulty}` : null;
  }

  /** How precise to be, then the selected section, or the whole chart when nothing is selected */
  private async openPractice(): Promise<void> {
    const cur = this.current;
    const key = this.practiceKey();
    if (!cur || !key) return;
    const { entry, meta } = cur;
    const section = this.practice.get(key);
    audio.play1('ui-select', { gain: 0.6 });
    window.removeEventListener('keydown', this.onKey);
    audio.muffle(true);
    const mode = await pickPractice({
      last: getPracticeMode(),
      where: section ? `${heldClock(section.from)}–${heldClock(section.to)}` : 'The whole song. Drag across its graph to keep a section',
      held: (grade) => {
        const best = getDrill(entry.id, meta.difficulty, grade)?.best;
        return best?.ms ? shortClock(best.ms) : null;
      },
      hiddenMs: getHidden(entry.id, meta.difficulty),
    });
    audio.muffle(false);
    if (!this.visible) return;
    window.addEventListener('keydown', this.onKey);
    if (!mode) return;
    setPracticeMode(mode);
    const whole = this.loaded?.key === key ? { from: this.loaded.stats.startMs, to: this.loaded.stats.endMs } : null;
    const range = section ?? whole;
    if (mode === 'AAA' || mode === 'AAAA') this.cb.onDrill?.(entry, meta.difficulty, mode, section);
    else if (range) this.cb.onPlay(entry, meta.difficulty, false, mode === 'hidden' ? { ...range, hidden: true } : range);
    else return;
    audio.play1('ui-start');
  }

  private clearPractice(): void {
    const key = this.practiceKey();
    if (key && this.practice.delete(key)) {
      audio.play1('ui-back', { gain: 0.6 });
      this.drawDensity();
    }
  }

  /** Battle rooms leave out what would make players' runs differ (rate, no hands) and the screens that take over (calibration, pad setup) */
  private runOption(id: OptionId, dir: number): void {
    if (OPTIONS[id].solo && multiplayerClient.getRoom()) return;
    if (id === 'calibrate') this.cb.onCalibrate();
    else if (id === 'pad') this.cb.onPadSetup();
    else if (id === 'keys') this.cb.onKeySetup?.();
    else if (id === 'songsync') this.openSongSync();
    else this.option(id, dir);
  }

  private openSongSync(): void {
    const cur = this.current;
    if (!cur) return;
    if (cur.entry.silent) {
      toast('This song has no audio to sync', 2200);
      return;
    }
    this.cb.onSongSync?.(cur.entry, cur.meta.difficulty);
  }

  private option(kind: OptionKind, dir: number): void {
    this.settings = stepOption(this.settings, kind, dir);
    audio.play1('ui-change', { gain: 0.7 });
    this.cb.onSettings(this.settings);
    this.renderOptions();
    if (kind === 'offset') this.renderSongOffset();
  }

  private async openOptions(): Promise<void> {
    audio.play1('ui-select', { gain: 0.6 });
    window.removeEventListener('keydown', this.onKey);
    audio.muffle(true);
    await openOptionsPanel({
      settings: () => this.settings,
      inRoom: !!multiplayerClient.getRoom(),
      change: (kind, dir) => this.option(kind, dir),
      calibrate: () => this.cb.onCalibrate(),
      padSetup: () => this.cb.onPadSetup(),
      keySetup: () => this.cb.onKeySetup?.(),
      songSync: () => this.openSongSync(),
    });
    audio.muffle(false);
    if (this.visible) window.addEventListener('keydown', this.onKey);
  }

  private async openMultiplayer(): Promise<void> {
    if (multiplayerClient.getRoom()) return;
    audio.play1('ui-select');
    window.removeEventListener('keydown', this.onKey);
    audio.muffle(true);
    await openMultiplayerModal();
    audio.muffle(false);
    if (this.visible) window.addEventListener('keydown', this.onKey);
    this.renderAll();
  }

  async joinFromUrl(code: string): Promise<void> {
    window.removeEventListener('keydown', this.onKey);
    await openMultiplayerModal(code);
    if (this.visible) window.addEventListener('keydown', this.onKey);
    this.renderAll();
  }

  // --------------------------------------------------------------------------
  // Multiplayer sync
  // --------------------------------------------------------------------------

  // --------------------------------------------------------------------------
  // Shareable URL: ?song=<id>&diff=<Difficulty> always mirrors the focused chart
  // --------------------------------------------------------------------------

  /** Focus a song by id (deep link) and play its preview. Returns false when it is not in the library. */
  focusSong(id: string, difficulty?: string | null): boolean {
    if (!this.locate(id, DIFFICULTY_ORDER.find((x) => x === difficulty) ?? this.diff)) return false;
    this.previewArmed = true;
    if (this.visible) {
      this.renderWheel();
      this.renderDetail();
      this.queuePreview();
    }
    this.syncUrl();
    return true;
  }

  static linkFor(entry: SongEntry, difficulty: Difficulty): string {
    const url = new URL(window.location.href);
    url.search = '';
    url.searchParams.set('song', entry.id);
    url.searchParams.set('diff', difficulty);
    return url.toString();
  }

  private syncUrl(): void {
    const cur = this.current;
    if (!cur) return;
    const url = new URL(window.location.href);
    url.searchParams.set('song', cur.entry.id);
    url.searchParams.set('diff', cur.meta.difficulty);
    url.searchParams.delete('play');
    url.searchParams.delete('autoplay');
    window.history.replaceState(null, '', url.toString());
  }

  private async copyLink(): Promise<void> {
    const cur = this.current;
    if (!cur) return;
    try {
      await navigator.clipboard.writeText(SongSelectScreen.linkFor(cur.entry, cur.meta.difficulty));
      audio.play1('ui-select', { gain: 0.6 });
      toast(`Link to ${cur.entry.title} (${cur.meta.difficulty}) copied`, 2200);
    } catch {
      toast('Could not access the clipboard: copy the address bar instead', 3000);
    }
  }

  private broadcast(): void {
    this.syncUrl();
    if (!multiplayerClient.getRoom() || !multiplayerClient.isHost()) return;
    const cur = this.current;
    const nav: HostNavigationState = { packIndex: 0, songIndex: this.index };
    if (cur) {
      nav.songId = cur.entry.id;
      nav.difficulty = cur.meta.difficulty;
    }
    multiplayerClient.sendHostNavigation(nav);
  }

  private onMultiplayer = (e: MultiplayerEvent) => {
    const joinedNav = e.type === 'room-joined' ? (e.data as { hostNavigation?: HostNavigationState })?.hostNavigation : undefined;
    if (e.type === 'host-navigation' || joinedNav) {
      if (!this.isGuest) return;
      const nav = joinedNav ?? (e.data as HostNavigationState);
      if (nav.songId) this.locate(nav.songId, nav.difficulty ?? this.diff);
      else if (nav.difficulty) this.diff = nav.difficulty;
      this.previewArmed = true;
      if (this.visible) {
        this.renderWheel();
        this.renderDetail();
        this.queuePreview();
      }
    }
    if (['room-created', 'room-joined', 'room-updated', 'player-joined', 'player-left', 'connection-changed'].includes(e.type) && this.visible) {
      this.renderRoom();
      this.renderOptions();
      this.renderDetail();
      if (e.type === 'room-created') this.broadcast();
    }
  };

  // --------------------------------------------------------------------------
  // Rendering
  // --------------------------------------------------------------------------

  private renderAll(): void {
    this.renderSort();
    this.renderRoom();
    this.renderWheel();
    this.renderDetail();
    this.renderOptions();
  }

  private renderSort(): void {
    const b = this.root.querySelector('[data-act="sort"]') as HTMLElement;
    b.querySelector('b')!.textContent = SORT_LABELS[this.sort].name;
    b.classList.toggle('on', this.sort !== 'pack');
  }

  private renderRoom(): void {
    const el = this.root.querySelector('.select-room') as HTMLElement;
    const room = multiplayerClient.getRoom();
    el.innerHTML = room ? roomBarHtml(room) : '';
    (this.root.querySelector('[data-act="mp"]') as HTMLElement).classList.toggle('hidden', !!room);
    (this.root.querySelector('[data-act="jukebox"]') as HTMLElement).classList.toggle('hidden', !!room);
    if (room)
      bindRoomBar(
        el,
        () => {
          const c = this.current;
          return c ? { songId: c.entry.id, difficulty: c.meta.difficulty } : null;
        },
        () => this.renderAll()
      );
  }

  private renderWheel(): void {
    const track = this.root.querySelector('.wheel-track') as HTMLElement;
    const n = this.list.length;
    const keep = new Set<string>();
    // While it slides, the rows it is leaving are still in the picture, if there are any to spare: each has one place.
    // A short list shows all of its own
    const leaving = Math.min(n - 1 - 2 * WHEEL_SPAN, Math.ceil(Math.abs(this.slide.x)));
    const first = this.isWheel ? -WHEEL_SPAN - (this.slide.x > 0 ? leaving : 0) : -this.index;
    const last = this.isWheel ? WHEEL_SPAN + (this.slide.x < 0 ? leaving : 0) : n - 1 - this.index;
    for (let k = first; k <= last; k++) {
      const i = (((this.index + k) % n) + n) % n;
      const row = this.list[i]!;
      keep.add(row.key);
      let item = this.wheelItems.get(row.key);
      if (!item) {
        item = { el: this.wheelItem(row), k };
        track.appendChild(item.el);
        this.wheelItems.set(row.key, item);
      }
      item.k = k;
      const { el } = item;
      el.classList.toggle('active', k === 0);
      el.classList.toggle('fav', this.favorites.has(row.entry.id));
      const meta = this.chartFor(row);
      const best = getBest(row.entry.id, meta.difficulty);
      const level = el.querySelector('.wi-level') as HTMLElement;
      level.textContent = String(meta.level);
      level.dataset.diff = meta.difficulty;
      const mine = myLevels.level(row.entry.id, meta.difficulty);
      level.dataset.mine = mine === undefined ? '' : mine.toFixed(1);
      level.dataset.shift = mine === undefined ? '' : shiftOf(mine, meta.level);
      const grade = el.querySelector('.wi-grade') as HTMLElement;
      grade.textContent = best?.grade ?? '';
      grade.dataset.grade = best?.grade ?? '';
      const from = offsetFrom(row.entry.id);
      const off = getSongOffset(row.entry.id);
      const offEl = el.querySelector('.wi-offset') as HTMLElement;
      offEl.textContent = from === 'heard' ? ' · ✓ synced' : from === 'player' ? ` · ${off > 0 ? '+' : ''}${off}ms` : '';
      offEl.classList.toggle('heard', from === 'heard');
      offEl.classList.toggle('hidden', from === null);
    }
    for (const [id, item] of this.wheelItems) {
      if (!keep.has(id)) {
        item.el.remove();
        this.wheelItems.delete(id);
      }
    }
    if (this.reducedMotion?.matches) this.slide.settle();
    this.placeWheel();
  }

  /** One frame of the menu (main.ts): the wheel glides to the focused row. Costs nothing once it is there */
  tick(dt: number): void {
    if (this.slide.x === 0 && this.slide.v === 0) return;
    this.slide.step(dt);
    this.placeWheel();
  }

  /** The focused item sits flush in the track; neighbours recede to the left along an arc, and lean with the speed */
  private placeWheel(): void {
    const { x: lag, v } = this.slide;
    const lean = Math.max(-14, Math.min(14, v * 0.7));
    for (const { el, k } of this.wheelItems.values()) {
      const at = k + lag;
      const far = Math.abs(at);
      const x = -far * far * 4 - Math.min(14, Math.abs(v) * 0.5);
      const s = 1 - Math.min(0.24, far * 0.035);
      el.style.transform = `translate3d(${x.toFixed(2)}px, ${(at * 78).toFixed(2)}px, 0) rotateX(${(-at * 9 + lean).toFixed(2)}deg) scale(${s.toFixed(4)})`;
      el.style.opacity = Math.max(0, 1 - far * 0.14).toFixed(3);
      el.style.zIndex = String(100 - Math.round(far * 4));
    }
  }

  private wheelItem(row: WheelRow): HTMLElement {
    const { entry } = row;
    const plays = this.sort === 'played' ? (this.plays[entry.id]?.count ?? 0) : 0;
    const el = document.createElement('button');
    el.className = 'wheel-item';
    el.innerHTML = `
      <span class="wi-pack">${plays ? `<b class="wi-plays">${plays} play${plays > 1 ? 's' : ''}</b> · ` : ''}${escapeHtml(entry.pack)}<b class="wi-offset hidden"></b></span>
      <span class="wi-title"><i class="wi-fav" aria-label="Favorite">★</i>${escapeHtml(entry.title)}</span>
      <span class="wi-artist">${escapeHtml(entry.artist)}</span>
      <span class="wi-level"></span>
      <span class="wi-grade"></span>`;
    el.addEventListener('click', () => {
      const i = this.list.indexOf(row);
      if (i === this.index) this.play(false);
      else if (i >= 0) this.move(i - this.index);
    });
    return el;
  }

  private renderDetail(): void {
    const el = this.root.querySelector('.detail') as HTMLElement;
    const cur = this.current;
    if (!cur) {
      el.innerHTML = this.query ? `<div class="detail-none">No song matches "${escapeHtml(this.query)}".</div>` : '';
      return;
    }
    const { entry, meta } = cur;
    const best = getBest(entry.id, meta.difficulty);
    const dir = songDir(entry);
    const art = assetUrl(dir, entry.jacket) ?? assetUrl(dir, entry.background) ?? assetUrl(dir, entry.banner);
    const bpmText = Math.round(entry.bpmMin) === Math.round(entry.bpmMax) ? `${Math.round(entry.bpmMin)}` : `${Math.round(entry.bpmMin)}–${Math.round(entry.bpmMax)}`;
    const inRoom = !!multiplayerClient.getRoom();
    const offered = new Set(this.chartsOffered(entry).map((c) => c.difficulty));

    el.innerHTML = `
      <div class="jacket" style="${art ? `--art: url(&quot;${art}&quot;)` : ''}">
        <div class="jacket-art"></div>
      </div>
      <div class="detail-head">
        <div class="detail-pack">${escapeHtml(entry.pack)}
          ${entry.silent ? `<span class="detail-silent">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 9H6L12 4V20L6 15H2ZM16 9L22 15M22 9L16 15"/></svg>
            Silent drill
          </span>` : ''}
        </div>
        <h1 class="detail-title">${escapeHtml(entry.title)}</h1>
        ${entry.subtitle ? `<div class="detail-sub">${escapeHtml(entry.subtitle)}</div>` : ''}
        <div class="detail-artist">${escapeHtml(entry.artist)}</div>
        <div class="detail-meta"><span><b>${bpmText}</b> BPM</span><span class="meta-len"><b>–:––</b></span><span><b>${meta.steps}</b> steps</span><span class="meta-song-offset hidden"></span></div>
      </div>
      <div class="ladder" role="listbox" aria-label="Difficulty">
        ${DIFFICULTY_ORDER.map((d) => {
          const c = entry.charts.find((x) => x.difficulty === d);
          const b = c ? getBest(entry.id, d) : null;
          const m = c ? myLevels.level(entry.id, d) : undefined;
          const state = !c ? 'empty' : offered.has(d) ? '' : 'out';
          return `<button class="rung ${state} ${d === meta.difficulty ? 'active' : ''}" data-diff="${d}" ${state ? 'disabled' : ''} ${state === 'out' ? 'title="Outside the level filter"' : ''}>
            <span class="rung-name">${d}</span><span class="rung-level" ${c && m !== undefined ? `data-mine="${m.toFixed(1)}" data-shift="${shiftOf(m, c.level)}"` : ''}>${c ? c.level : '–'}</span><span class="rung-grade" data-grade="${b?.grade ?? ''}">${b?.grade ?? ''}</span>
          </button>`;
        }).join('')}
      </div>
      <div class="chart-panel glass">
        <div class="chart-best">
          ${best
            ? `<div class="best-grade" data-grade="${best.grade}">${best.grade}</div><div><div class="best-score">${best.score.toLocaleString('en-US')}</div><div class="best-sub">${best.percentage.toFixed(2)}% · ${best.maxCombo} max combo${best.fullCombo ? ' · <b>FC</b>' : ''}</div></div>`
            : '<div class="best-none">Not played yet. Clear it to set a record.</div>'}
          <div class="density-legend"></div>
        </div>
        ${this.myLevelHtml(entry, meta)}
        <div class="density-wrap" title="Drag to pick a section to practice">
          <canvas class="density" aria-label="Note density over time"></canvas>
          <div class="density-range hidden"></div>
        </div>
        <div class="chart-row">
          <svg class="radar" viewBox="-60 -60 120 120" aria-label="Groove radar"></svg>
          <dl class="chart-stats"></dl>
        </div>
      </div>
      <div class="play-cta">
        ${inRoom
          ? this.isGuest ? '<span class="cta-wait">Waiting for the host…</span>' : '<span class="cta-wait">Start the battle from the room bar</span>'
          : `<button class="btn btn-play" data-act="play"><kbd>Enter</kbd> Play</button>
             <button class="btn btn-ghost" data-act="practice"><kbd>${keyLabel('KeyS')}</kbd> Practice</button>
             <button class="btn btn-ghost" data-act="demo"><kbd>${keyLabel('KeyA')}</kbd> Autoplay</button>
             ${entry.silent ? '' : `<button class="btn btn-ghost" data-act="sync" title="Loop a section, tap its beat to measure this song’s offset, then check it with arrows"><kbd>${keyLabel('KeyU')}</kbd> Sync</button>`}`}
        <button class="btn btn-ghost" data-act="link" title="Copy a link that opens this chart"><kbd>${keyLabel('KeyL')}</kbd> Share</button>
        <button class="btn btn-ghost fav-toggle" data-act="fav" title="Mark the song to find it again: the wheel lists them by Favorites (G)"><kbd>${keyLabel('KeyF')}</kbd> <span class="fav-star"></span> Favorite</button>
      </div>`;

    el.querySelectorAll<HTMLButtonElement>('.rung:not(:disabled)').forEach((r) =>
      r.addEventListener('click', () => this.selectDiff(r.dataset.diff as Difficulty))
    );
    el.querySelector('[data-act="play"]')?.addEventListener('click', () => this.play(false));
    el.querySelector('[data-act="demo"]')?.addEventListener('click', () => this.play(true));
    el.querySelector('[data-act="link"]')?.addEventListener('click', () => void this.copyLink());
    el.querySelector('[data-act="practice"]')?.addEventListener('click', () => void this.openPractice());
    el.querySelector('[data-act="sync"]')?.addEventListener('click', () => this.openSongSync());
    el.querySelector('[data-act="fav"]')!.addEventListener('click', () => this.markFavorite());
    this.renderSongOffset();
    this.renderFavorite();
    this.bindRangeDrag(el.querySelector('.density-wrap') as HTMLElement);

    const key = `${entry.id}::${meta.difficulty}`;
    if (this.loaded?.key === key) this.fillStats();
    else {
      this.loaded = null;
      loadSong(entry)
        .then((song) => {
          const chart = song.charts.find((c) => c.difficulty === meta.difficulty) ?? song.charts[0]!;
          const cur2 = this.current;
          if (!cur2 || `${cur2.entry.id}::${cur2.meta.difficulty}` !== key) return;
          this.loaded = { key, song, chart, stats: chartStats(chart) };
          this.fillStats();
        })
        .catch((e) => console.warn(e));
    }
  }

  private renderSongOffset(): void {
    const el = this.root.querySelector('.detail .meta-song-offset') as HTMLElement | null;
    const cur = this.current;
    if (!el || !cur) return;
    const off = getSongOffset(cur.entry.id);
    const from = offsetFrom(cur.entry.id);
    const heard = getSongSync(cur.entry.id);
    const fmt = (ms: number) => `${ms > 0 ? '+' : ''}${ms} ms`;
    el.classList.toggle('heard', from === 'heard');
    el.classList.toggle('hidden', from === null && off === 0);
    if (from === 'heard') {
      const gap = off === 0 ? 'its arrows already land on the sound' : `its sound comes ${Math.abs(off)} ms ${off > 0 ? 'after' : 'before'} the arrows, so they were moved`;
      el.title = `Measured in the song’s own audio: ${gap}. Shift+[ / ] to change it`;
      el.innerHTML = `✓ Synced <b>±1 ms</b>${off === 0 ? '' : `<span>arrows moved ${fmt(off)}</span>`}`;
      return;
    }
    const total = this.settings.offsetMs + off;
    const source = from === 'player' ? (heard?.sure ? `Yours. Its audio calls for ${fmt(heard.ms)}` : 'Yours') : 'From the start of its MP3: StepMania plays a silence there that Chrome skips';
    el.title = `${source} (global ${fmt(this.settings.offsetMs)} → total ${fmt(total)}). Shift+[ / ] to adjust`;
    // The player's own wins over what was measured. Said here: one saved long ago may be the reason a song feels off
    const own = from === 'player' ? `${heard?.sure ? `<span>its audio says ${fmt(heard.ms)}</span>` : ''}<button class="chip" data-reset aria-label="Reset song offset">×</button>` : '';
    el.innerHTML = `Song offset <button class="chip" data-step="-5" aria-label="Decrease song offset">−</button><b>${fmt(off)}</b><button class="chip" data-step="5" aria-label="Increase song offset">+</button>${own}`;
    el.querySelectorAll<HTMLButtonElement>('[data-step]').forEach((b) =>
      b.addEventListener('click', () => this.stepSongOffset(Number(b.dataset.step)))
    );
    el.querySelector('[data-reset]')?.addEventListener('click', () => this.resetSongOffset());
  }

  private renderFavorite(): void {
    const b = this.root.querySelector('.detail [data-act="fav"]');
    const cur = this.current;
    if (!b || !cur) return;
    const on = this.favorites.has(cur.entry.id);
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
    b.querySelector('.fav-star')!.textContent = on ? '★' : '☆';
  }

  /** The personal level next to the chart's own, with the patterns behind it; while learning, how far along */
  private myLevelHtml(entry: SongEntry, meta: ChartMeta): string {
    const { ready, runs, runsNeeded } = myLevels.status;
    if (!ready) {
      const progress = runs < runsNeeded ? `${runs} of ${runsNeeded} runs played` : 'more errors needed to tell patterns apart';
      return `<div class="my-level learning"><span class="ml-label">My level</span><span>Learning from your runs: ${progress}.</span></div>`;
    }
    const mine = myLevels.level(entry.id, meta.difficulty);
    if (mine === undefined) return '';
    const shift = shiftOf(mine, meta.level);
    const gap = Math.abs(mine - meta.level).toFixed(1);
    const verdict = shift === 'same' ? `in line with its ${meta.level}` : `${gap} ${shift} for you than its ${meta.level}`;
    const traits = myLevels.traits(entry.id, meta.difficulty).map((t) => TRAIT_LABELS[t]);
    return `<div class="my-level" data-shift="${shift}" title="Learned from where your runs break, pattern by pattern">
      <span class="ml-label">My level</span><b>${mine.toFixed(1)}</b><span class="ml-verdict">${verdict}</span>
      ${traits.length ? `<span class="ml-traits">${traits.join(' · ')}</span>` : ''}
    </div>`;
  }

  /** Second pass once the simfile is parsed: length, density, radar, counts */
  private fillStats(): void {
    const l = this.loaded;
    if (!l) return;
    const el = this.root.querySelector('.detail') as HTMLElement;
    const st = l.stats;
    (el.querySelector('.meta-len') as HTMLElement).innerHTML = `<b>${Math.floor(st.durationSec / 60)}:${String(Math.round(st.durationSec % 60)).padStart(2, '0')}</b>`;
    (el.querySelector('.radar') as SVGElement).innerHTML = this.radarSvg(st.radar);
    (el.querySelector('.chart-stats') as HTMLElement).innerHTML = `
      <div><dt>Jumps</dt><dd>${st.jumps}</dd></div>
      <div><dt>Freezes</dt><dd>${st.holds}</dd></div>
      <div><dt>Rolls</dt><dd>${st.rolls}</dd></div>
      <div><dt>Mines</dt><dd>${st.mines}</dd></div>
      <div><dt>Avg NPS</dt><dd>${st.avgNps.toFixed(1)}</dd></div>
      <div><dt>Peak NPS</dt><dd>${st.peakNps.toFixed(1)}</dd></div>`;
    this.drawDensity();
  }

  private bindRangeDrag(wrap: HTMLElement): void {
    let start: number | null = null;
    const toMs = (clientX: number): number | null => {
      const l = this.loaded;
      if (!l) return null;
      const r = wrap.getBoundingClientRect();
      const k = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
      return l.stats.startMs + k * (l.stats.endMs - l.stats.startMs);
    };
    wrap.addEventListener('pointerdown', (e) => {
      start = toMs(e.clientX);
      if (start !== null) wrap.setPointerCapture(e.pointerId);
    });
    wrap.addEventListener('pointermove', (e) => {
      const key = this.practiceKey();
      const cur = toMs(e.clientX);
      if (start === null || cur === null || !key) return;
      this.practice.set(key, { from: Math.min(start, cur), to: Math.max(start, cur) });
      this.drawDensity();
    });
    wrap.addEventListener('pointerup', () => {
      const key = this.practiceKey();
      const r = key ? this.practice.get(key) : undefined;
      // A click without a real drag clears the selection
      if (key && r && r.to - r.from < 1500) this.practice.delete(key);
      start = null;
      this.drawDensity();
    });
  }

  private radarSvg(v: number[]): string {
    const axes = ['STREAM', 'VOLTAGE', 'AIR', 'FREEZE', 'CHAOS'];
    const pt = (i: number, r: number) => {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
      return `${(Math.cos(a) * r).toFixed(1)},${(Math.sin(a) * r).toFixed(1)}`;
    };
    const ring = (r: number) => `<polygon class="radar-ring" points="${axes.map((_, i) => pt(i, r)).join(' ')}"/>`;
    return `${ring(42)}${ring(28)}${ring(14)}
      <polygon class="radar-shape" points="${v.map((x, i) => pt(i, 4 + x * 38)).join(' ')}"/>
      ${axes.map((a, i) => { const [x, y] = pt(i, 52).split(','); return `<text x="${x}" y="${y}">${a}</text>`; }).join('')}`;
  }

  /** Density curve + last run's errors + how far each grade was ever held + the practice section */
  private drawDensity(): void {
    const canvas = this.root.querySelector('.density') as HTMLCanvasElement | null;
    const l = this.loaded;
    const cur = this.current;
    if (!canvas || !l || !cur) return;
    const { ctx, w, h } = fitCanvas(canvas);
    const st = l.stats;
    const max = Math.max(8, ...st.density);
    const color = getComputedStyle(this.root).getPropertyValue(`--diff-${cur.meta.difficulty.toLowerCase()}`).trim() || '#22e7ff';
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, color);
    grad.addColorStop(1, 'transparent');
    ctx.beginPath();
    ctx.moveTo(0, h);
    st.density.forEach((d, i) => ctx.lineTo((i / Math.max(1, st.density.length - 1)) * w, h - (d / max) * (h - 8)));
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const x = (t: number) => ((t - st.startMs) / Math.max(1, st.endMs - st.startMs)) * w;
    const errors = getLastRunErrors(cur.entry.id, cur.meta.difficulty) ?? [];
    for (const e of errors) {
      const tall = e.kind === 'miss' || e.kind === 'ng' || e.kind === 'mine';
      ctx.fillStyle = ERROR_COLORS[e.kind] ?? '#fff';
      ctx.globalAlpha = e.kind === 'good' ? 0.55 : 0.9;
      ctx.fillRect(Math.round(x(e.time)) - 1, tall ? 0 : h * 0.35, 2, tall ? h : h * 0.65);
    }
    ctx.globalAlpha = 1;
    const held = getHeld(cur.entry.id, cur.meta.difficulty);
    drawHeld(ctx, held, x, w);
    const legend = this.root.querySelector('.density-legend') as HTMLElement;
    const count = (k: string) => errors.filter((e) => e.kind === k).length;
    const story = heldStory(held).map((h) => `<i><b data-grade="${h.grade}">${h.grade}</b> ${heldUntil(h.until)}</i>`);
    const last = ['miss', 'ng', 'boo', 'good'].filter((k) => count(k)).map((k) => `<i style="--c:${ERROR_COLORS[k]}">${count(k)} ${k === 'ng' ? 'N.G.' : k}</i>`);
    legend.innerHTML = [
      story.length ? `<div title="How far each grade was still possible, in your best run for it. AAAA is only Marvelous, AAA is Perfect or better"><span>Held</span>${story.join('')}</div>` : '',
      last.length ? `<div><span>Last run</span>${last.join('')}</div>` : '',
    ].join('');

    const range = this.root.querySelector('.density-range') as HTMLElement;
    const key = this.practiceKey();
    const r = key ? this.practice.get(key) : undefined;
    range.classList.toggle('hidden', !r);
    if (r) {
      range.style.left = `${(x(r.from) / w) * 100}%`;
      range.style.width = `${((x(r.to) - x(r.from)) / w) * 100}%`;
      const secs = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms / 1000) % 60)).padStart(2, '0')}`;
      range.dataset.label = `${secs(r.from)}–${secs(r.to)} · S to practice`;
    }
  }

  /** Speed and rate, and the way into the options panel */
  private renderOptions(): void {
    const el = this.root.querySelector('.options') as HTMLElement;
    const s = this.settings;
    const inRoom = !!multiplayerClient.getRoom();
    const button = (id: OptionId) => {
      const o = OPTIONS[id];
      return `<button class="opt ${o.warn?.(s) ? 'warn' : ''}" data-opt="${id}" ${o.solo && inRoom ? 'disabled' : ''} title="${escapeHtml(o.hint)}">
        <span class="opt-k">${o.keys.map((k) => `<kbd>${k}</kbd>`).join('')}</span><span class="opt-l">${o.label}</span><b>${o.value(s)}</b></button>`;
    };
    el.innerHTML = `
      ${BAR_OPTIONS.map(button).join('')}
      <button class="opt opt-more" data-act="options" title="Offset, calibration, song sync, view, receptors, effects…"><span class="opt-k"><kbd>O</kbd></span><span class="opt-l">Timing · Display</span><b>Options</b></button>
      <div class="opt-hints"><span><kbd>↑</kbd><kbd>↓</kbd> song</span><span><kbd>←</kbd><kbd>→</kbd> difficulty</span><span><kbd>PgUp</kbd><kbd>PgDn</kbd> ${SORT_LABELS[this.sort].groups}</span><span><kbd>/</kbd> search</span></div>`;
    el.querySelectorAll<HTMLElement>('[data-opt]').forEach((b) =>
      b.addEventListener('click', (e) => this.runOption(b.dataset.opt as OptionId, e.shiftKey ? -1 : 1))
    );
    el.querySelector('[data-act="options"]')!.addEventListener('click', () => void this.openOptions());
  }

  /** While the next track loads, the lights still follow the one we hear. */
  previewBeatAt(now: number): number | null {
    if (!this.previewTiming) return null;
    const ms = audio.previewTimeAt(now);
    return ms === null ? null : this.previewTiming.timeToBeat(ms);
  }

  private queuePreview(): void {
    clearTimeout(this.previewTimer);
    // Do not let an old download take over during the debounce interval.
    audio.cancelPreviewLoad();
    const cur = this.current;
    if (!this.previewArmed) return;
    this.previewTimer = window.setTimeout(async () => {
      if (!this.visible) return;
      if (!cur || cur.entry.silent) {
        audio.stopPreview();
        audio.playMenuMusic(600);
        return;
      }
      const { entry } = cur;
      const playing = await audio.playPreview(assetUrl(songDir(entry), entry.musicFile)!, entry.previewStart, entry.previewLength);
      if (!playing) return;
      this.previewTiming = buildTimingData(entry.timing);
      void loadSong(entry).then((song) => syncedSongs.read(song)).catch((e) => console.warn(e));
    }, PREVIEW_DELAY_MS);
  }
}
