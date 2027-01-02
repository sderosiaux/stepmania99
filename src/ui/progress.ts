import type { Difficulty, Settings } from '../types';
import { audio } from '../audio';
import type { ChartMeta, SongEntry } from '../core/manifest';
import { loadSong } from '../core/loader';
import { removeHands } from '../core/modifiers';
import { BANDS, bandName, bandOf, counts, DAYS, dayOf, daysIn, enough, heldDays, judgmentsIn, learnable, MIN_HITS, STEPS, stepsPassed, type Day, type PlayedSong, type Step } from '../core/progress';
import { chartTotals } from '../core/score';
import { shortClock } from '../core/held';
import { bestHeld, TEMPO_TIERS, tempoRuns, tempoState, tierOf, UNLOCK_BEATS, unlockedTier, type TempoRun, type TierId } from '../arcade/tempo/rules';
import { keyLabel } from '../arcade/keys';
import { allRuns, type RunSummary } from './hit-log';
import { distanceFrom, expectedWithin } from './precision';
import { escapeHtml } from './dom';
import { getBest, getDrill, getEarlier, getHidden, getLearning, getSongSync, getStepsPassed, pastRuns, saveEarlier, saveStepsPassed, scoreRecords, setLearning } from './storage';

// ============================================================================
// Progress: the levels on the left, the one picked on the right with every
// song that counted, and the exercises of the day at the bottom, one key away.
// The steps are in core/progress.ts, the reasons in docs/decisions.md.
// ============================================================================

export interface ProgressCallbacks {
  onClose: () => void;
  onTempo: () => void;
  /** `song`: the whole of it, as from the list */
  onPlay: (how: 'hidden' | 'drill' | 'song', entry: SongEntry, difficulty: Difficulty) => void;
}

/** `mode`: what the hit log calls it. The last two are whole songs: they go on the curve */
const EXERCISES = [
  { id: 'tempo', mode: null, name: 'Tempo', line: 'Keep the beat in silence.' },
  { id: 'hidden', mode: 'hidden', name: 'Hidden', line: 'The arrows vanish on the way.' },
  { id: 'hold', mode: 'drill', name: 'Hold Marvelous', line: 'A Perfect takes you back.' },
  { id: 'aaaa', mode: 'song', name: 'Go for AAAA', line: 'The one you learn, in one go.' },
  { id: 'new', mode: 'song', name: 'New song', line: 'One you have not learned.' },
] as const;
type Exercise = (typeof EXERCISES)[number];

/** The tier the first step is about */
const SLOW = TEMPO_TIERS.find((t) => t.name === 'Slow')!.id;
/** Charts of the right length looked into for one to learn */
const LOOKED_INTO = 12;
/** How far from the length of the song to learn a new one may be */
const LENGTHS = [0.6, 1.6] as const;
const MIN_DAYS_SHOWN = 28;
/** A record is dated a little before the run that set it is */
const SAME_RUN_MS = 5000;
const DAY_MS = 86_400_000;
const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const listFormat = new Intl.ListFormat('en-GB');

/** A chart of the library */
interface Offer {
  key: string;
  entry: SongEntry;
  meta: ChartMeta;
}

/** A song that counts */
interface Played extends PlayedSong {
  chart: Offer;
  arrows: number;
  marvelous: number;
  /** Mean of the hits, ms. Null when it was worked out from a record */
  mean: number | null;
}

/** One arrow in how many is not Marvelous when the hits land this far, two digits of it */
const oneIn = (ms: number): string => Number((1 / (1 - expectedWithin(0, ms))).toPrecision(2)).toLocaleString('en-US');
const daysBetween = (a: number, b: number): number => Math.round((b - a) / DAY_MS);
const figure = (label: string, value: number, of: number, what: string): string => `<div><span>${label}</span><b>${Math.min(value, of)}<i>/${of}</i></b><small>${what}</small></div>`;

/** Round values around what is drawn, and where a distance falls between them, % */
function scaleOf(drawn: readonly number[]): { lines: number[]; y: (ms: number) => number } {
  const [min, max] = [Math.min(...drawn) - 1, Math.max(...drawn) + 1];
  const step = [2, 5, 10].find((s) => (max - min) / s <= 6) ?? 20;
  const lo = Math.max(0, Math.floor(min / step) * step);
  const count = Math.ceil((max - lo) / step);
  return { lines: Array.from({ length: count + 1 }, (_, i) => lo + i * step), y: (ms) => ((ms - lo) / (count * step)) * 100 };
}

/** Points of a curve over a 100 × 100 box that CSS stretches */
const path = (days: readonly Day[], x: (day: number) => number, y: (ms: number) => number): string =>
  days.map((d, i) => `${i ? 'L' : 'M'}${x(d.day).toFixed(2)} ${(100 - y(d.distance)).toFixed(2)}`).join('');

function sparkHtml(days: readonly Day[], hold: number | undefined): string {
  const last = days.at(-1);
  if (!last) return '<span></span>';
  const { y } = scaleOf([...days.map((d) => d.distance), ...(hold ? [hold] : [])]);
  const from = days[0]!.day;
  const x = (day: number) => (last.day > from ? ((day - from) / (last.day - from)) * 100 : 100);
  return `<span class="prog-spark">${hold ? `<u style="bottom:${y(hold)}%"></u>` : ''}<svg viewBox="0 0 100 100" preserveAspectRatio="none"><path d="${path(days, x, y)}" /></svg><i style="left:100%;bottom:${y(last.distance)}%"></i></span>`;
}

function tipOf({ chart, date, distance, arrows, marvelous, mean }: Played): string {
  const off = mean === null ? `about ${distance.toFixed(0)} ms` : `${distance.toFixed(1)} ms, ${Math.abs(mean).toFixed(0)} ${mean < 0 ? 'early' : 'late'}`;
  return `${chart.entry.title} · ${dateFormat.format(date)} · ${off} · ${Math.round((marvelous / arrows) * 100)}% Marvelous`;
}

/** Every song, each day, and the line to get under */
function plotHtml(songs: readonly Played[], days: readonly Day[], hold: number | undefined, empty: string): string {
  // Nothing yet: the line to hold, with the room there is above it
  const { lines, y } = scaleOf([...(songs.length ? songs.map((s) => s.distance) : [2 * (hold ?? 10)]), ...(hold ? [hold] : [])]);
  const today = dayOf(Date.now());
  const from = days[0]?.day ?? today;
  const shown = Math.max(MIN_DAYS_SHOWN, daysBetween(from, today) + 1);
  const x = (day: number) => ((daysBetween(from, day) + 0.5) / shown) * 100;
  const at = (day: number, ms: number) => `left:${x(day).toFixed(2)}%;bottom:${y(ms).toFixed(2)}%`;
  const weeks = Math.ceil(shown / 7 / 8);
  const ticks = Array.from({ length: Math.ceil(shown / 7 / weeks) }, (_, i) => new Date(from).setDate(new Date(from).getDate() + i * 7 * weeks));
  const last = days.at(-1);
  // Where the line does not come from
  const figureUnder = last && last.distance < (days.at(-2)?.distance ?? 0);
  return `
    <div class="prog-plot" role="img" aria-label="${songs.length} songs${last ? `, ${last.distance.toFixed(1)} ms from the arrow on the last day` : ''}">
      ${lines.map((ms, i) => `<u style="bottom:${y(ms)}%"><span>${ms}${i === lines.length - 1 ? ' ms' : ''}</span></u>`).join('')}
      ${ticks.map((day) => `<s style="left:${x(day).toFixed(2)}%">${dateFormat.format(day)}</s>`).join('')}
      ${hold ? `<u class="hold" style="bottom:${y(hold)}%"><b>${hold} ms<br />to hold</b></u>` : ''}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none"><path d="${path(days, x, y)}" /></svg>
      ${days.map((d) => `<i class="day" style="${at(d.day, d.distance)}">${d === last ? `<b${figureUnder ? ' class="under"' : ''}>${d.distance.toFixed(1)}</b>` : ''}</i>`).join('')}
      ${songs.map((s) => `<i${s.mean === null ? ' class="old"' : ''} style="${at(dayOf(s.date), s.distance)};--x:${x(dayOf(s.date)).toFixed(0)}%" data-tip="${escapeHtml(tipOf(s))}"></i>`).join('')}
      ${songs.length ? '' : `<p>${empty}</p>`}
    </div>`;
}

export class ProgressScreen {
  private readonly root: HTMLElement;
  /** Another visit has started, or this one is over, when it moved during a wait */
  private visit = 0;
  /** The songs are picked: the exercises are on screen */
  private ready = false;
  private settings!: Settings;
  private charts = new Map<string, Offer>();
  /** Those to propose in each band */
  private offers: Offer[][] = [];
  private runs: readonly RunSummary[] = [];
  private tempo: readonly TempoRun[] = [];
  /** Every song that counts, from the oldest on */
  private songs: Played[] = [];
  /** How many steps are behind */
  private passed = 0;
  /** The levels shown, and the exercise Enter starts */
  private band = 0;
  private exercise = 0;
  /** Charts worth learning at this step, the best first, and the one being learned */
  private toLearn: Offer[] = [];
  private learning: Offer | undefined;
  /** New ones, of about that length first, then the one left aside the longest. And those turned down since the game was opened */
  private toPlay: Offer[] = [];
  private readonly turnedDown = new Set<Offer['key']>();

  constructor(
    parent: HTMLElement,
    private readonly cb: ProgressCallbacks
  ) {
    this.root = document.createElement('div');
    this.root.className = 'progress hidden';
    parent.appendChild(this.root);
  }

  async show(songs: readonly SongEntry[], settings: Settings): Promise<void> {
    const visit = ++this.visit;
    this.settings = settings;
    this.ready = false;
    this.root.innerHTML = '';
    this.root.classList.remove('hidden');
    window.addEventListener('keydown', this.onKey);
    audio.playMenuMusic(600);
    this.readLibrary(songs);
    this.runs = await allRuns().catch((e) => {
      console.warn('Hit log not read', e);
      return [];
    });
    const earlier = await this.earlierSongs((this.runs[0]?.date ?? Infinity) - SAME_RUN_MS);
    if (visit !== this.visit) return;
    this.songs = [...earlier, ...this.runs.flatMap((run) => this.played(run) ?? [])];
    this.tempo = tempoRuns.all();
    // Only the log passes a step, and a day once it is over
    const over = this.logged.filter((s) => dayOf(s.date) < dayOf(Date.now()));
    this.passed = Math.max(getStepsPassed(), stepsPassed(over, this.tempoBest(SLOW)));
    saveStepsPassed(this.passed);
    this.band = this.step.band;
    this.render();
    const pool = this.pool();
    const fits = new Map(await Promise.all(pool.slice(0, LOOKED_INTO).map(async (o) => [o, await this.fit(o)] as const)));
    if (visit !== this.visit) return;
    this.pick(pool, fits);
    this.ready = true;
    this.exercise = Math.max(0, EXERCISES.findIndex((e) => !this.doneToday(e)));
    this.renderToday();
  }

  hide(): void {
    this.visit++;
    this.root.classList.add('hidden');
    window.removeEventListener('keydown', this.onKey);
  }

  // --------------------------------------------------------------------------
  // What was played
  // --------------------------------------------------------------------------

  private readLibrary(songs: readonly SongEntry[]): void {
    this.charts = new Map();
    for (const entry of songs)
      for (const meta of entry.charts) {
        const key = `${entry.id}::${meta.difficulty}`;
        // A simfile may hold two charts under one name: the first is the one that gets played
        if (!this.charts.has(key)) this.charts.set(key, { key, entry, meta });
      }
    const steady = [...this.charts.values()].filter(({ entry, meta }) => !entry.silent && entry.bpmMin === entry.bpmMax && meta.steps >= MIN_HITS);
    this.offers = BANDS.map((_, band) => steady.filter((o) => bandOf(o.meta.level) === band));
  }

  private chartOf(run: RunSummary): Offer | undefined {
    return this.charts.get(`${run.songId}::${run.difficulty}`);
  }

  private played(run: RunSummary): Played | null {
    const chart = this.chartOf(run);
    if (!chart || !counts(run, chart.meta.steps)) return null;
    const { date, distance, arrows, marvelous, mean } = run;
    return { date, level: chart.meta.level, distance, chart, arrows, marvelous, mean };
  }

  /**
   * Songs from before hits were kept. Their records tell how far the hits landed as long as what their runs missed is
   * known, and playing the song again wipes that: they are written down the first time
   */
  private async earlierSongs(before: number): Promise<Played[]> {
    const songs = getEarlier();
    const known = Object.keys(songs).length;
    const ownRun = new Map(pastRuns().filter((r) => r.cleared).map((r) => [r.key, r.errors]));
    for (const { songId, difficulty, record } of scoreRecords()) {
      const key = `${songId}::${difficulty}`;
      const [chart, marks] = [this.charts.get(key), ownRun.get(key)];
      if (key in songs || !chart || !marks) continue;
      const notes = (await loadSong(chart.entry).catch(() => null))?.charts.find((c) => c.difficulty === difficulty)?.notes ?? [];
      // Whether No hands was on was not kept either: only one of the two adds up
      const judged = judgmentsIn(record, marks, chartTotals({ notes })) ?? judgmentsIn(record, marks, chartTotals({ notes: removeHands(notes) }));
      const arrows = judged ? Object.values(judged).reduce((a, b) => a + b, 0) : 0;
      if (judged && enough(arrows - judged.miss, arrows)) songs[key] = { date: record.date, distance: distanceFrom(judged), arrows, marvelous: judged.marvelous };
    }
    if (Object.keys(songs).length > known) saveEarlier(songs);
    return Object.entries(songs)
      .flatMap(([key, song]) => {
        const chart = this.charts.get(key);
        return chart && song.date < before ? [{ ...song, level: chart.meta.level, chart, mean: null }] : [];
      })
      .sort((a, b) => a.date - b.date);
  }

  private get logged(): Played[] {
    return this.songs.filter((s) => s.mean !== null);
  }

  /** The step under way. One whose levels have no song here gives way to the next that does, or to the last one that did */
  private get step(): Step {
    const playable = STEPS.map((s) => this.offers[s.band]!.length > 0);
    const next = playable.indexOf(true, this.passed);
    return STEPS[next >= 0 ? next : Math.max(0, playable.lastIndexOf(true))]!;
  }

  private tempoBest(tier: TierId): number {
    return bestHeld(this.tempo.filter((r) => r.tier === tier))?.held ?? 0;
  }

  /** The tier to hold next */
  private get tier(): TierId {
    return unlockedTier(this.tempo, tempoState.get());
  }

  /** Done today, at the level of the step: Hidden on a hard song is another exercise */
  private doneToday({ id, mode }: Exercise): boolean {
    const now = (date: number) => dayOf(date) === dayOf(Date.now());
    if (!mode) return this.tempo.some((r) => now(r.date));
    const { band } = this.step;
    if (mode !== 'song') return this.runs.some((r) => r.mode === mode && now(r.date) && bandOf(this.chartOf(r)?.meta.level ?? 0) === band);
    return this.logged.some(({ date, level, chart }) => now(date) && bandOf(level) === band && (id === 'aaaa' ? chart === this.learning : chart.entry !== this.learning?.entry));
  }

  // --------------------------------------------------------------------------
  // What to play
  // --------------------------------------------------------------------------

  /** Songs for the step under way, the right length first */
  private pool(): Offer[] {
    const { band, arrows } = this.step;
    // One that may be off its own audio would be learned off it. Not read yet, it is no worse than another
    const trusted = this.offers[band]!.filter((o) => getSongSync(o.entry.id)?.sure !== false);
    return [...(trusted.length ? trusted : this.offers[band]!)].sort((a, b) => Math.abs(a.meta.steps - arrows) - Math.abs(b.meta.steps - arrows));
  }

  private async fit({ entry, meta }: Offer): Promise<number> {
    const chart = (await loadSong(entry).catch(() => null))?.charts.find((c) => c.difficulty === meta.difficulty);
    return chart ? learnable(this.step.arrows, chart) : Infinity;
  }

  private pick(pool: readonly Offer[], fits: ReadonlyMap<Offer, number>): void {
    const { band, arrows } = this.step;
    const readable = pool.filter((o) => fits.get(o) !== Infinity);
    this.toLearn = readable.filter((o) => fits.has(o)).sort((a, b) => fits.get(a)! - fits.get(b)!);
    const kept = this.charts.get(getLearning(band) ?? '');
    this.learning = kept && bandOf(kept.meta.level) === band ? kept : this.toLearn[0];
    // Turned down by mistake, it can be found again
    if (this.learning && !this.toLearn.includes(this.learning)) this.toLearn.unshift(this.learning);
    const lastPlayed = new Map(this.runs.map((r) => [`${r.songId}::${r.difficulty}`, r.date]));
    const near = ({ meta }: Offer) => Number(meta.steps >= arrows * LENGTHS[0] && meta.steps <= arrows * LENGTHS[1]);
    this.toPlay = [...readable].sort((a, b) => near(b) - near(a) || (lastPlayed.get(a.key) ?? 0) - (lastPlayed.get(b.key) ?? 0));
  }

  private songFor({ id }: Exercise): Offer | undefined {
    if (id === 'tempo') return undefined;
    if (id !== 'new') return this.learning;
    const others = this.toPlay.filter((o) => o.entry !== this.learning?.entry);
    return others.find((o) => !this.turnedDown.has(o.key)) ?? others[0];
  }

  /** C: another song than the one on this exercise */
  private anotherSong(): void {
    const at = EXERCISES[this.exercise]!;
    const song = this.songFor(at);
    if (!this.ready || !song) return;
    if (at.id === 'new') {
      this.turnedDown.add(song.key);
      if (this.toPlay.every((o) => this.turnedDown.has(o.key) || o.entry === this.learning?.entry)) this.turnedDown.clear();
    } else {
      this.learning = this.toLearn[(this.toLearn.indexOf(song) + 1) % this.toLearn.length]!;
      setLearning(this.step.band, this.learning.key);
    }
    audio.play1('ui-change', { gain: 0.7 });
    this.renderToday();
  }

  private start(exercise: number): void {
    const at = EXERCISES[exercise]!;
    const song = this.songFor(at);
    if (!this.ready || (at.mode && !song)) return;
    audio.play1('ui-start');
    this.hide();
    if (!at.mode) {
      const { tier } = this;
      tempoState.set({ tier, unlocked: tier });
      return this.cb.onTempo();
    }
    // From now on it is this one, whatever joins the library
    if (at.id !== 'new') setLearning(this.step.band, song!.key);
    this.cb.onPlay(at.mode, song!.entry, song!.meta.difficulty);
  }

  // --------------------------------------------------------------------------
  // Input
  // --------------------------------------------------------------------------

  private onKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'Escape' || e.code === 'KeyE') {
      if (!e.repeat) this.leave();
    } else if (!this.root.firstElementChild) return;
    else if (e.code === 'ArrowUp') this.showBand(this.band - 1);
    else if (e.code === 'ArrowDown') this.showBand(this.band + 1);
    else if (e.code === 'ArrowLeft') this.focusExercise(this.exercise - 1);
    else if (e.code === 'ArrowRight') this.focusExercise(this.exercise + 1);
    else if (e.code === 'KeyC') this.anotherSong();
    else if (e.code !== 'Enter') return;
    else if (!e.repeat) this.start(this.exercise);
    e.preventDefault();
  };

  private showBand(band: number): void {
    if (band === this.band || !BANDS[band]) return;
    this.band = band;
    audio.play1('ui-move', { gain: 0.6 });
    this.root.querySelectorAll('.prog-band').forEach((el, i) => el.classList.toggle('on', i === band));
    this.renderLevel();
    // A narrow window does not show everything at once, and the arrows do not scroll it
    this.root.querySelector('.prog-level')!.scrollIntoView?.({ block: 'nearest' });
  }

  private focusExercise(exercise: number): void {
    if (!this.ready || exercise === this.exercise || !EXERCISES[exercise]) return;
    this.exercise = exercise;
    audio.play1('ui-move', { gain: 0.6 });
    this.markFocus();
    this.root.querySelector('.prog-tile.on')!.scrollIntoView?.({ block: 'nearest' });
  }

  private markFocus(): void {
    this.root.querySelectorAll('.prog-tile').forEach((el, i) => el.classList.toggle('on', i === this.exercise));
    this.root.querySelector('.prog-foot .swap')!.classList.toggle('off', !this.songFor(EXERCISES[this.exercise]!));
  }

  private leave(): void {
    audio.play1('ui-back');
    this.hide();
    this.cb.onClose();
  }

  // --------------------------------------------------------------------------
  // Render
  // --------------------------------------------------------------------------

  /** Where a band is on the ladder: the step under way in it, else the last one there. -1: it has none */
  private stepIn(band: number): number {
    return band === this.step.band ? STEPS.indexOf(this.step) : STEPS.map((s) => s.band).lastIndexOf(band);
  }

  private isPassed(step: number): boolean {
    return step >= 0 && step < this.passed;
  }

  private render(): void {
    this.root.innerHTML = `
      <div class="prog">
        <header class="prog-head"><h1>Progress</h1><p>${this.isPassed(STEPS.length - 1) ? 'All five steps passed: go for the AAAAs.' : 'Precise on easy songs first, then on harder ones.'}</p></header>
        <nav class="prog-ladder" aria-label="Levels">${BANDS.map((_, b) => this.bandHtml(b)).join('')}</nav>
        <section class="prog-level glass"></section>
        <section class="prog-today"></section>
        <footer class="prog-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> level</span><span><kbd>←</kbd><kbd>→</kbd> exercise</span><span><kbd>Enter</kbd> start</span><span class="swap"><kbd>${keyLabel('KeyC')}</kbd> another song</span>
          <button class="btn btn-ghost" data-act="back"><kbd>Esc</kbd> Songs</button>
        </footer>
      </div>`;
    this.root.querySelectorAll('.prog-band').forEach((el, i) => el.addEventListener('click', () => this.showBand(i)));
    this.root.querySelector('[data-act="back"]')!.addEventListener('click', () => this.leave());
    this.renderLevel();
  }

  private bandHtml(band: number): string {
    const days = daysIn(band, this.songs);
    const at = this.stepIn(band);
    const step = STEPS[at];
    const passed = this.isPassed(at);
    const goal = !step ? 'for fun' : passed ? `✓ ${step.ms} ms held` : `${step.ms} ms to hold`;
    return `
      <button class="prog-band${band === this.band ? ' on' : ''}${passed ? ' passed' : ''}">
        <span class="prog-name"><small>Level</small><b>${bandName(band)}</b>${step === this.step && !passed ? '<em>Now</em>' : ''}</span>
        ${sparkHtml(days, step?.ms)}
        <span class="prog-ms"><b>${days.at(-1)?.distance.toFixed(1) ?? '–'}</b><small>${goal}</small></span>
      </button>`;
  }

  private renderLevel(): void {
    const { band } = this;
    const at = this.stepIn(band);
    const step = STEPS[at];
    const passed = this.isPassed(at);
    const songs = this.songs.filter((s) => bandOf(s.level) === band);
    const where = !step ? 'No step here: play them for fun' : `Step ${at + 1} of ${STEPS.length}${passed ? ' · passed' : ''}`;
    const held = step ? heldDays(step.ms, daysIn(band, this.logged)) : 0;
    const opens = held === DAYS && STEPS[at + 1] && this.tempoBest(SLOW) >= (step!.slowBeats ?? 0);
    const figures = [
      step && !passed ? figure('In a row', held, DAYS, opens ? 'the next step opens tomorrow' : `days at ${step.ms} ms or less`) : '',
      step?.slowBeats && !passed ? figure('Tempo, Slow', this.tempoBest(SLOW), step.slowBeats, `beats held in silence${this.tier < SLOW ? ', after Pulse and Fast' : ''}`) : '',
    ].join('');
    const legend = [
      songs.some((s) => s.mean !== null) ? '<span><i></i> a song</span>' : '',
      songs.some((s) => s.mean === null) ? '<span><i class="old"></i> one from your records</span>' : '',
      songs.length ? '<span><i class="day"></i> the day</span>' : '',
    ];
    this.root.querySelector('.prog-level')!.innerHTML = `
      <header><div><h2>Level ${bandName(band)}</h2><span>${where}</span></div><div class="prog-figures">${figures}</div></header>
      ${plotHtml(songs, daysIn(band, this.songs), step?.ms, this.emptyText(band))}
      <footer>
        <p>How far from the arrow your hits land, early or late.${step ? ` At ${step.ms} ms, about one in ${oneIn(step.ms)} is not Marvelous.` : ''}</p>
        <p class="prog-legend">${legend.join('')}</p>
      </footer>`;
  }

  /** What to do to see something, and where the rest is */
  private emptyText(band: number): string {
    const others = BANDS.flatMap((_, b) => (this.songs.some((s) => bandOf(s.level) === b) ? [bandName(b)] : []));
    const some = [...this.charts.values()].some(({ meta }) => bandOf(meta.level) === band && meta.steps >= MIN_HITS);
    const play = some ? `Play one song of level ${bandName(band)} to the end, and it lands here.` : `This library has no song of level ${bandName(band)} long enough to land here.`;
    return `${play}${others.length ? `<br />What you have played so far is under ${listFormat.format(others)}.` : ''}`;
  }

  private renderToday(): void {
    const el = this.root.querySelector('.prog-today')!;
    const { rate } = this.settings;
    const { band } = this.step;
    const wanted = STEPS[Math.min(this.passed, STEPS.length - 1)]!.band;
    const what =
      rate !== 1
        ? `The rate is ${rate}×: only songs at 1× count.`
        : EXERCISES.every((e) => this.doneToday(e))
          ? 'All done. The rest of the day is for what you like to play.'
          : `On level ${bandName(band)}${band === wanted ? '' : `, for lack of ${band > wanted ? 'easier' : 'harder'} songs with a steady tempo`}, then play what you like.`;
    el.innerHTML = `
      <header><h3>Today</h3><p>${what}</p></header>
      <div class="prog-tiles">${EXERCISES.map((e) => this.exerciseHtml(e)).join('')}</div>`;
    this.markFocus();
    el.querySelectorAll('.prog-tile').forEach((tile, i) => {
      tile.querySelector('.prog-go')!.addEventListener('click', () => this.start(i));
      tile.querySelector('.prog-swap')?.addEventListener('click', () => this.anotherSong());
      // A pointer at rest that finds a tile under it must not change what Enter starts
      tile.addEventListener('mousemove', (e) => ((e as MouseEvent).movementX || (e as MouseEvent).movementY) && this.focusExercise(i));
    });
  }

  private exerciseHtml(e: Exercise): string {
    const song = this.songFor(e);
    const done = this.doneToday(e);
    const what = e.id === 'tempo' ? tierOf(this.tier).name : song ? `${escapeHtml(song.entry.title)} <em data-diff="${song.meta.difficulty}">${song.meta.level}</em>` : 'No song yet';
    return `
      <div class="prog-tile${done ? ' done' : ''}">
        <button class="prog-go">
          <b>${e.name}${done ? '<i>✓</i>' : ''}</b>
          <strong>${what}</strong>
          <span>${e.line}</span>
          <small>${this.soFar(e, song)}</small>
        </button>
        ${song ? `<button class="prog-swap" title="Another song" aria-label="Another song"><kbd>${keyLabel('KeyC')}</kbd></button>` : ''}
      </div>`;
  }

  private soFar({ id }: Exercise, song: Offer | undefined): string {
    if (id === 'tempo') {
      const best = this.tempoBest(this.tier);
      return `Best ${best}${best < UNLOCK_BEATS ? ` of ${UNLOCK_BEATS}` : ''} beats`;
    }
    if (!song) return 'It takes one with a steady tempo';
    const { entry, meta } = song;
    if (id === 'new') return `${meta.difficulty}, ${meta.steps} arrows`;
    if (id === 'aaaa') {
      if (getBest(entry.id, meta.difficulty)?.grade === 'AAAA') return `Done! ${keyLabel('KeyC')} picks the next one`;
      const short = this.songs.filter((s) => s.chart === song).map((s) => s.arrows - s.marvelous);
      // All Marvelous and no AAAA: a freeze was let go
      if (short.length) return `${Math.max(1, Math.min(...short))} short at best`;
    }
    const hidden = getHidden(entry.id, meta.difficulty);
    const hold = getDrill(entry.id, meta.difficulty, 'AAAA')?.best.ms;
    if (id === 'hidden' && hidden) return `Best ${Math.round(hidden)} ms unseen`;
    if (id === 'hold' && hold) return `Longest hold ${shortClock(hold)}`;
    return 'No best yet';
  }
}
