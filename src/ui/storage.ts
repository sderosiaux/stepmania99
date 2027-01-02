import type { Settings, LetterGrade, ErrorMark, Held } from '../types';
import { DEFAULT_SETTINGS, EFFECTS, PAD_DEBOUNCE_OPTIONS, RECEPTOR_STYLES, SCROLL_DIRECTIONS } from '../types';
import { median } from '../arcade/history';
import { WHEEL_SORTS, type PlayStat, type Plays, type WheelSort } from '../core/wheel';
import type { RunLog } from '../core/my-level';
import { bestHeld, HELD_GRADES } from '../core/held';
import { PRACTICE_MODES, type DrillGrade, type PracticeMode, type Streak } from '../core/drill';
import type { SyncReading } from '../core/sync-reading';
import { parseKeyMapping } from '../input/key-mapping';
import { parsePadMapping } from '../input/pad-mapping';

// ============================================================================
// localStorage persistence: settings, personal bests, plays, favorites.
// The arcade keeps its own data (src/arcade/storage.ts).
// Unknown/old fields are dropped; missing ones fall back to defaults.
// ============================================================================

const SETTINGS_KEY = 'sm99.settings.v2';
const SCORES_KEY = 'sm99.scores.v2';
const LAST_RUN_KEY = 'sm99.lastrun.v1';

export function loadSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<Settings>;
    const s: Settings = { ...DEFAULT_SETTINGS };
    for (const k of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
      if (raw[k] !== undefined && typeof raw[k] === typeof DEFAULT_SETTINGS[k]) (s as unknown as Record<string, unknown>)[k] = raw[k];
    }
    // Saved by another build: a style that no longer exists
    if (!RECEPTOR_STYLES.includes(s.receptorStyle)) s.receptorStyle = DEFAULT_SETTINGS.receptorStyle;
    if (!EFFECTS.includes(s.effects)) s.effects = DEFAULT_SETTINGS.effects;
    if (!SCROLL_DIRECTIONS.includes(s.scroll)) s.scroll = DEFAULT_SETTINGS.scroll;
    if (!(PAD_DEBOUNCE_OPTIONS as readonly number[]).includes(s.padDebounceMs)) s.padDebounceMs = DEFAULT_SETTINGS.padDebounceMs;
    s.padMapping = parsePadMapping(raw.padMapping);
    s.keyMapping = parseKeyMapping(raw.keyMapping);
    return s;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: Settings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
}

export interface ScoreRecord {
  grade: LetterGrade;
  score: number;
  exScore: number;
  maxCombo: number;
  percentage: number;
  fullCombo: boolean;
  date: number;
  /** Points lost at each 1% judged — pacemaker reference for the next attempt */
  lossCurve?: number[];
}

type ScoreBook = Record<string, ScoreRecord>;

const readScores = (): ScoreBook => {
  try {
    return JSON.parse(localStorage.getItem(SCORES_KEY) ?? '{}') as ScoreBook;
  } catch {
    return {};
  }
};

const key = (songId: string, difficulty: string) => `${songId}::${difficulty}`;

export function getBest(songId: string, difficulty: string): ScoreRecord | null {
  const r = readScores()[key(songId, difficulty)];
  // Failed runs are not records (older builds stored them)
  return r && r.grade !== 'E' ? r : null;
}

/** Store if better; returns true on a new personal best, once it is saved */
export function submitScore(songId: string, difficulty: string, record: ScoreRecord): boolean {
  if (record.grade === 'E') return false;
  const book = readScores();
  const prev = book[key(songId, difficulty)];
  if (prev && prev.grade !== 'E' && prev.score >= record.score) return false;
  book[key(songId, difficulty)] = record;
  return writeBook(SCORES_KEY, book);
}

/** A saved book, one entry per chart; empty when it cannot be read as one */
function readBook(storageKey: string): Record<string, unknown> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
    return typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Written on the way out of a song: a full storage loses the entry, it must not keep the player in. False when it did */
function writeBook(storageKey: string, book: unknown): boolean {
  try {
    localStorage.setItem(storageKey, JSON.stringify(book));
    return true;
  } catch (e) {
    console.warn(`${storageKey} not saved`, e);
    return false;
  }
}

const HELD_KEY = 'sm99.held.v1';

/** How far each grade was ever held on this chart */
export function getHeld(songId: string, difficulty: string): Held {
  const raw = (readBook(HELD_KEY)[key(songId, difficulty)] ?? {}) as Record<string, unknown>;
  const held: Held = {};
  for (const g of HELD_GRADES) {
    const v = raw[g];
    // JSON has no Infinity and writes it null
    if (v === null) held[g] = Infinity;
    else if (typeof v === 'number' && v >= 0) held[g] = v;
  }
  return held;
}

/** Keep what this run held farther than the ones before */
export function keepHeld(songId: string, difficulty: string, held: Held): void {
  const before = getHeld(songId, difficulty);
  const best = bestHeld(before, held);
  if (best !== before) writeBook(HELD_KEY, { ...readBook(HELD_KEY), [key(songId, difficulty)]: best });
}

const DRILL_KEY = 'sm99.drill.v1';

/** Hold drills of one chart and grade: the longest streak ever, and how the last drill of the whole song went, to compare the next one with */
export interface DrillRecord {
  best: Streak;
  last: { arrows: number; slips: number } | null;
}

const drillKey = (songId: string, difficulty: string, grade: DrillGrade) => `${key(songId, difficulty)}::${grade}`;
/** An object whose `names` are all counts or lengths of time */
const measures = (o: unknown, ...names: string[]): boolean => names.every((n) => Number.isFinite((o as Record<string, unknown> | null | undefined)?.[n]) && Number((o as Record<string, unknown>)[n]) >= 0);

export function getDrill(songId: string, difficulty: string, grade: DrillGrade): DrillRecord | null {
  const r = readBook(DRILL_KEY)[drillKey(songId, difficulty, grade)] as DrillRecord | undefined;
  return r && measures(r.best, 'arrows', 'ms') ? { best: r.best, last: measures(r.last, 'arrows', 'slips') ? r.last : null } : null;
}

export function saveDrill(songId: string, difficulty: string, grade: DrillGrade, r: DrillRecord): void {
  writeBook(DRILL_KEY, { ...readBook(DRILL_KEY), [drillKey(songId, difficulty, grade)]: r });
}

const HIDDEN_KEY = 'sm99.hidden.v1';

/** Hidden practice: the longest the player went without the arrows on this chart, ms. 0: never */
export function getHidden(songId: string, difficulty: string): number {
  const ms = readBook(HIDDEN_KEY)[key(songId, difficulty)];
  return typeof ms === 'number' && Number.isFinite(ms) ? ms : 0;
}

export function saveHidden(songId: string, difficulty: string, ms: number): void {
  writeBook(HIDDEN_KEY, { ...readBook(HIDDEN_KEY), [key(songId, difficulty)]: ms });
}

const LEARNING_KEY = 'sm99.learning.v1';

/** The chart being learned by heart in a band of Progress (core/progress.ts), as `songId::difficulty`. Null until one is picked */
export function getLearning(band: number): string | null {
  const chart = readBook(LEARNING_KEY)[band];
  return typeof chart === 'string' ? chart : null;
}

export function setLearning(band: number, chart: string): void {
  writeBook(LEARNING_KEY, { ...readBook(LEARNING_KEY), [band]: chart });
}

const STEPS_KEY = 'sm99.steps.v1';

/** How many steps of Progress are behind. A step stays passed, whatever becomes of its songs */
export const getStepsPassed = (): number => Math.max(0, Math.floor(Number(localStorage.getItem(STEPS_KEY)) || 0));

export function saveStepsPassed(steps: number): void {
  writeBook(STEPS_KEY, steps);
}

const EARLIER_KEY = 'sm99.earlier.v1';

/** A song played before hits were kept, as far as its record still told (ui/progress.ts) */
export interface EarlierSong {
  date: number;
  /** How far from the arrow its hits landed, ms */
  distance: number;
  arrows: number;
  marvelous: number;
}

/** By `songId::difficulty` */
export function getEarlier(): Record<string, EarlierSong> {
  const songs = Object.entries(readBook(EARLIER_KEY)).filter(([, song]) => measures(song, 'date', 'distance', 'arrows', 'marvelous'));
  return Object.fromEntries(songs) as Record<string, EarlierSong>;
}

export function saveEarlier(songs: Record<string, EarlierSong>): void {
  writeBook(EARLIER_KEY, songs);
}

const PRACTICE_KEY = 'sm99.practice.v1';

/** What practice was last opened for. Perfect to begin with: AAA comes before AAAA */
export function getPracticeMode(): PracticeMode {
  const v = localStorage.getItem(PRACTICE_KEY);
  return PRACTICE_MODES.find((m) => m === v) ?? 'AAA';
}

export function setPracticeMode(mode: PracticeMode): void {
  localStorage.setItem(PRACTICE_KEY, mode);
}

const LETTER_GRADES: readonly string[] = ['AAAA', 'AAA', 'AA', 'A', 'B', 'C', 'D', 'E'] satisfies readonly LetterGrade[];

/**
 * Every record of the score book with its chart, read only (the arcade Run's comfort level reads the
 * clears). A key without `::` or a record without a known grade, a score and a date is left out.
 */
export function scoreRecords(): { songId: string; difficulty: string; record: ScoreRecord }[] {
  const book: unknown = readScores();
  if (typeof book !== 'object' || book === null || Array.isArray(book)) return [];
  return Object.entries(book as Record<string, unknown>).flatMap(([k, r]) => {
    const at = k.lastIndexOf('::');
    const rec = r as Partial<ScoreRecord> | null;
    const ok = at > 0 && typeof rec === 'object' && rec !== null && LETTER_GRADES.includes(rec.grade as string) && Number.isFinite(rec.score) && Number.isFinite(rec.date);
    return ok ? [{ songId: k.slice(0, at), difficulty: k.slice(at + 2), record: rec as ScoreRecord }] : [];
  });
}

type LastRuns = Record<string, { errors: ErrorMark[]; date: number }>;

const readLastRuns = (): LastRuns => {
  try {
    return JSON.parse(localStorage.getItem(LAST_RUN_KEY) ?? '{}') as LastRuns;
  } catch {
    return {};
  }
};

/** Where the last attempt broke: drawn on the song-select density graph */
export function saveLastRunErrors(songId: string, difficulty: string, errors: ErrorMark[]): void {
  const book = readLastRuns();
  book[key(songId, difficulty)] = { errors, date: Date.now() };
  writeBook(LAST_RUN_KEY, book);
}

export function getLastRunErrors(songId: string, difficulty: string): ErrorMark[] | null {
  return readLastRuns()[key(songId, difficulty)]?.errors ?? null;
}

export interface PastRun {
  /** `songId::difficulty` */
  key: string;
  date: number;
  errors: ErrorMark[];
  /** The run that set the chart's record, so played to the end; any other may have failed */
  cleared: boolean;
}

/** The last run of each chart, from before runs were logged: what the personal levels start from */
export function pastRuns(): PastRun[] {
  const scores = readScores();
  // A record and its run's errors are saved in the same tick
  return Object.entries(readLastRuns()).map(([k, r]) => {
    const best = scores[k];
    return { key: k, date: r.date, errors: r.errors, cleared: !!best && best.grade !== 'E' && Math.abs(best.date - r.date) < 5000 };
  });
}

const RUNS_KEY = 'sm99.runs.v1';
/** ~100 bytes a run: the oldest go first, they describe an earlier player anyway */
const MAX_RUNS = 600;

export interface RunBook {
  /** pastRuns() has been brought in: it needs the chart patterns, which may arrive after the first new run */
  seeded: boolean;
  runs: RunLog[];
}

/** Runs the personal levels learn from, oldest first */
export function getRunBook(): RunBook {
  try {
    const book = JSON.parse(localStorage.getItem(RUNS_KEY) ?? 'null') as Partial<RunBook> | null;
    return { seeded: book?.seeded === true, runs: Array.isArray(book?.runs) ? book.runs : [] };
  } catch {
    return { seeded: false, runs: [] };
  }
}

export function saveRunBook(book: RunBook): void {
  const runs = [...book.runs].sort((a, b) => a.date - b.date).slice(-MAX_RUNS);
  writeBook(RUNS_KEY, { seeded: book.seeded, runs });
}

const PLAYS_KEY = 'sm99.plays.v1';

/**
 * Plays started before they were counted: each chart with a record or a last run was played at least
 * once. A lower bound, never more than what happened.
 */
function playsFromHistory(): Record<string, PlayStat> {
  const charts = new Map<string, number>();
  for (const [k, r] of Object.entries(readScores())) charts.set(k, Math.max(charts.get(k) ?? 0, r.date ?? 0));
  for (const [k, r] of Object.entries(readLastRuns())) charts.set(k, Math.max(charts.get(k) ?? 0, r.date ?? 0));
  const plays: Record<string, PlayStat> = {};
  for (const [k, date] of charts) {
    const id = k.slice(0, k.lastIndexOf('::'));
    const p = plays[id];
    plays[id] = { count: (p?.count ?? 0) + 1, last: Math.max(p?.last ?? 0, date) };
  }
  return plays;
}

/** Plays per song: runs that reached the results screen, failed ones included; autoplay and practice aside */
export function getPlays(): Plays {
  const raw = localStorage.getItem(PLAYS_KEY);
  if (raw === null) {
    const seeded = playsFromHistory();
    writeBook(PLAYS_KEY, seeded);
    return seeded;
  }
  try {
    return JSON.parse(raw) as Plays;
  } catch {
    return {};
  }
}

export function recordPlay(songId: string): void {
  const plays = { ...getPlays() };
  plays[songId] = { count: (plays[songId]?.count ?? 0) + 1, last: Date.now() };
  writeBook(PLAYS_KEY, plays);
}

const WHEEL_SORT_KEY = 'sm99.wheel.sort.v1';

/** How the song wheel groups songs: kept between sessions, apart from the gameplay settings */
export function getWheelSort(): WheelSort {
  const v = localStorage.getItem(WHEEL_SORT_KEY);
  return WHEEL_SORTS.find((s) => s === v) ?? 'pack';
}

export function setWheelSort(sort: WheelSort): void {
  localStorage.setItem(WHEEL_SORT_KEY, sort);
}

const FORGOTTEN_KEY = 'sm99.jukebox.forgotten.v1';

/** Songs skipped in the jukebox as "not for me": it never picks them again */
export function getForgotten(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(FORGOTTEN_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

export function setForgotten(songId: string, forgotten: boolean): void {
  const ids = getForgotten();
  if (forgotten) ids.add(songId);
  else ids.delete(songId);
  localStorage.setItem(FORGOTTEN_KEY, JSON.stringify([...ids]));
}

const FAVORITES_KEY = 'sm99.favorites.v1';

/** Songs marked with F, to find again among the others: kept per song id, like the play counts */
export function getFavorites(): Set<string> {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(FAVORITES_KEY) ?? '[]');
    return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

/** Marks the song a favorite, or unmarks it; returns whether it now is one */
export function toggleFavorite(songId: string): boolean {
  const ids = getFavorites();
  const on = !ids.has(songId);
  if (on) ids.add(songId);
  else ids.delete(songId);
  localStorage.setItem(FAVORITES_KEY, JSON.stringify([...ids]));
  return on;
}

const SONG_OFFSETS_KEY = 'sm99.song-offsets.v1';
export const SONG_OFFSET_LIMIT_MS = 300;

/** Whole ms, and never -0 */
export const clampSongOffset = (ms: number): number => Math.max(-SONG_OFFSET_LIMIT_MS, Math.min(SONG_OFFSET_LIMIT_MS, Math.round(ms))) || 0;

/** Sync offsets the player gave to songs (song ms, on top of the global hardware offset). They win over what was read from the audio, 0 included */
export function getSongOffsets(): Record<string, number> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(SONG_OFFSETS_KEY) ?? '{}');
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
    const out: Record<string, number> = {};
    for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v !== 'number' || !Number.isFinite(v)) continue;
      out[id] = clampSongOffset(v);
    }
    return out;
  } catch {
    return {};
  }
}

/** The offset a song is played with: the player's, or the one its audio calls for */
export function getSongOffset(songId: string): number {
  return getSongOffsets()[songId] ?? heardOffset(songId);
}

/** Saves the player's offset for a song, null to go back to the one its audio calls for. Returns the offset in force */
export function setSongOffset(songId: string, offsetMs: number | null): number {
  const offsets = getSongOffsets();
  const heard = heardOffset(songId);
  const next = offsetMs === null || !Number.isFinite(offsetMs) ? heard : clampSongOffset(offsetMs);
  if (next === heard) delete offsets[songId];
  else offsets[songId] = next;
  localStorage.setItem(SONG_OFFSETS_KEY, JSON.stringify(offsets));
  return next;
}

const SYNC_KEY = 'sm99.sync.v1';

/** What the audio of a song says of its sync, and which recording and chart it was read from */
export interface SongSync extends SyncReading {
  /** Bytes of the audio file */
  size: number;
  /** Tells the chart's beats from others (synced-songs.ts): corrected in the simfile, the song has to be read again */
  timing: number;
}

let syncText: string | null = null;
let syncBook = new Map<string, SongSync>();

/** Every song read so far. Asked for on each row of the wheel: parsed again only when it changed */
function songSyncs(): Map<string, SongSync> {
  const text = localStorage.getItem(SYNC_KEY);
  if (text === syncText) return syncBook;
  syncText = text;
  syncBook = new Map();
  try {
    for (const [id, v] of Object.entries(JSON.parse(text ?? '{}') as Record<string, unknown>)) {
      if (!Array.isArray(v) || v.length !== 4 || !v.every(Number.isFinite)) continue;
      const [ms, sure, size, timing] = v as [number, number, number, number];
      syncBook.set(id, { ms: clampSongOffset(ms), sure: sure === 1, size, timing });
    }
  } catch {
    // Unreadable: the songs are read again
  }
  return syncBook;
}

export const getSongSync = (songId: string): SongSync | undefined => songSyncs().get(songId);

export function saveSongSync(songId: string, sync: SongSync): void {
  const book = new Map(songSyncs()).set(songId, sync);
  writeBook(SYNC_KEY, Object.fromEntries([...book].map(([id, s]) => [id, [s.ms, s.sure ? 1 : 0, s.size, s.timing]])));
}

const heardOffset = (songId: string): number => getSongSync(songId)?.ms ?? 0;

/** Whose offset a song is played with. `heard`: measured in its audio, within a millisecond */
export function offsetFrom(songId: string): 'player' | 'heard' | null {
  if (songId in getSongOffsets()) return 'player';
  return getSongSync(songId)?.sure ? 'heard' : null;
}

const HAND_KEY = 'sm99.hand.v1';
const HAND_PASSES = 5;

/** The global offset the passes were tapped at, then how late each one was */
function handPasses(offsetMs: number): number[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(HAND_KEY) ?? '[]');
    if (!Array.isArray(raw) || !raw.every(Number.isFinite)) return [];
    const [at, ...late] = raw as number[];
    return at === offsetMs ? late : [];
  } catch {
    return [];
  }
}

/** How long after its beats this player taps music, ms: a beat in music is not tapped like the bare claps of the calibration. Null until told */
export const getHand = (offsetMs: number): number | null => median(handPasses(offsetMs));

/** A blind pass on a song known to be in sync: all it can be off by is the hand. Returns what the last ones say */
export function learnHand(offsetMs: number, lateMs: number): number {
  const passes = [...handPasses(offsetMs), lateMs].slice(-HAND_PASSES);
  writeBook(HAND_KEY, [offsetMs, ...passes]);
  return median(passes)!;
}

const DEVICE_OFFSETS_KEY = 'sm99.device-offsets.v1';
export const DEVICE_OFFSET_LIMIT_MS = 300;

const clampDeviceOffset = (ms: number): number => Math.max(-DEVICE_OFFSET_LIMIT_MS, Math.min(DEVICE_OFFSET_LIMIT_MS, Math.round(ms)));

/**
 * Per-audio-output hardware offsets (real ms, e.g. MacBook Speakers vs External Headphones vs AirPods).
 * Unlike per-song offsets, `0` is preserved explicitly so a device calibrated to 0 ms stays distinguished
 * from a brand-new device that has never been calibrated yet (`undefined`).
 */
export function getDeviceOffsets(): Record<string, number> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(DEVICE_OFFSETS_KEY) ?? '{}');
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
    const out: Record<string, number> = {};
    for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
      if (!id || typeof v !== 'number' || !Number.isFinite(v)) continue;
      out[id] = clampDeviceOffset(v);
    }
    return out;
  } catch {
    return {};
  }
}

export function getDeviceOffset(deviceKey: string): number | undefined {
  return getDeviceOffsets()[deviceKey];
}

export function setDeviceOffset(deviceKey: string, offsetMs: number): number {
  const clamped = Number.isFinite(offsetMs) ? clampDeviceOffset(offsetMs) : 0;
  if (!deviceKey) return clamped;
  const offsets = getDeviceOffsets();
  offsets[deviceKey] = clamped;
  localStorage.setItem(DEVICE_OFFSETS_KEY, JSON.stringify(offsets));
  return clamped;
}

/**
 * Resolve the hardware offset for a newly detected active audio output:
 * - Known device: returns its saved offset (`known: true`).
 * - Very first device ever seen (empty book): binds the player's existing `currentOffsetMs` to it (`seeded: true`).
 * - Brand-new device added later: returns `0 ms` without recording it yet (`known: false`) until calibrated or nudged.
 */
export function applyAudioOutputOffset(
  deviceKey: string,
  currentOffsetMs: number
): { offsetMs: number; known: boolean; seeded: boolean } {
  const book = getDeviceOffsets();
  const saved = book[deviceKey];
  if (saved !== undefined) return { offsetMs: saved, known: true, seeded: false };
  if (Object.keys(book).length === 0) {
    const seededOffset = setDeviceOffset(deviceKey, currentOffsetMs);
    return { offsetMs: seededOffset, known: true, seeded: true };
  }
  return { offsetMs: 0, known: false, seeded: false };
}
