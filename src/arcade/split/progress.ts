import type { Difficulty, InputSource } from '../../types';
import { INPUT_SOURCES } from '../../types';
import { DIFFICULTY_ORDER, type SongEntry } from '../../core/manifest';
import { arcadeKey, isCount, isFiniteNumber, isObject, runStore, stateStore } from '../storage';
import { LIVES, enoughGems, starsFor } from './rules';

// ============================================================================
// Split progression: the ladder of tracks, and what is saved.
//
// Tracks are library charts proposed in order of chart level. Track 1 is a
// chart of the lowest level in the library; clearing a track (1 star or more)
// opens the next one, a chart of the next level above the cleared one (the
// cleared level + 1 when the library has it). Track numbers stay contiguous
// whatever levels the library is missing, so the rules that arrive with the
// track number (gems, walls, long walls, Swap) are always met in order. Past
// the library's highest level, new tracks stay at that level.
//
// A track keeps its chart once assigned: retrying a lost track replays the
// same song, and "best per track" means one thing. A chart that left the
// library is replaced by another of the same level when the ladder is synced.
// A chart is its song, difficulty and level: a song can hold two charts of one
// difficulty (an Edit reads as Medium), and the level on the card must be the
// chart played.
//
// Saved data is checked on load; anything malformed, or that the game can't
// produce (stars that don't add up), is dropped, never repaired.
// ============================================================================

export interface TrackSlot {
  level: number;
  songId: string;
  difficulty: Difficulty;
}

export interface TrackBest {
  stars: number;
  gems: number;
  total: number;
  sharp: number;
}

export interface LadderTrack extends TrackSlot {
  best: TrackBest | null;
}

/** Track n is `tracks[n - 1]`; every track but the last is cleared */
export interface SplitLadder {
  tracks: LadderTrack[];
}

export type PoolChart = TrackSlot;

export const emptyLadder = (): SplitLadder => ({ tracks: [] });

export const isCleared = (t: Pick<LadderTrack, 'best'>): boolean => (t.best?.stars ?? 0) >= 1;

/** Every chart of the library a track can use */
export function chartPool(entries: readonly SongEntry[]): PoolChart[] {
  return entries.flatMap((e) => e.charts.filter((c) => c.steps > 0 && c.level >= 1).map((c) => ({ level: c.level, songId: e.id, difficulty: c.difficulty })));
}

/** The lowest level above `after` (any level when null); the highest when there is none above */
export function nextLevel(pool: readonly PoolChart[], after: number | null): number | null {
  if (pool.length === 0) return null;
  const levels = [...new Set(pool.map((c) => c.level))].sort((a, b) => a - b);
  return levels.find((l) => after === null || l > after) ?? levels.at(-1)!;
}

/** A chart of `level` (the nearest level when none), from a song no other track uses when possible */
export function pickChart(pool: readonly PoolChart[], level: number, used: ReadonlySet<string>, random: () => number): PoolChart | null {
  if (pool.length === 0) return null;
  const distance = Math.min(...pool.map((c) => Math.abs(c.level - level)));
  // Nearest level, the higher one on a tie: a track never gets easier than asked when it can't be exact
  const near = pool.filter((c) => Math.abs(c.level - level) === distance);
  const top = Math.max(...near.map((c) => c.level));
  const candidates = near.filter((c) => c.level === top);
  const fresh = candidates.filter((c) => !used.has(c.songId));
  const from = fresh.length ? fresh : candidates;
  const sorted = [...from].sort((a, b) => a.songId.localeCompare(b.songId) || DIFFICULTY_ORDER.indexOf(a.difficulty) - DIFFICULTY_ORDER.indexOf(b.difficulty));
  return sorted[Math.min(sorted.length - 1, Math.floor(random() * sorted.length))]!;
}

export const sameSlot = (a: TrackSlot, b: TrackSlot): boolean => a.songId === b.songId && a.difficulty === b.difficulty && a.level === b.level;

/** The chart of a loaded song a track plays (the first one when a song repeats a difficulty and level) */
export const chartOfSlot = <C extends { difficulty: Difficulty; level: number }>(charts: readonly C[], slot: TrackSlot): C | undefined =>
  charts.find((c) => c.difficulty === slot.difficulty && c.level === slot.level);

/**
 * The ladder against the library: tracks whose chart left the library get another of the same
 * level (their best kept: the track is the same step of the ladder), and when the last track is
 * cleared (or there is none) the next one is added.
 */
export function syncLadder(ladder: SplitLadder, pool: readonly PoolChart[], random: () => number): SplitLadder {
  if (pool.length === 0) return ladder;
  const used = new Set(ladder.tracks.map((t) => t.songId));
  const tracks = ladder.tracks.map((t) => {
    if (pool.some((c) => sameSlot(c, t))) return t;
    const c = pickChart(pool, t.level, used, random)!;
    used.add(c.songId);
    return { ...c, best: t.best };
  });
  const last = tracks.at(-1);
  if (!last || isCleared(last)) {
    const level = nextLevel(pool, last ? last.level : null)!;
    const c = pickChart(pool, level, used, random)!;
    tracks.push({ ...c, best: null });
  }
  return { tracks };
}

/** Better: more stars, then a larger share of the gems, then more sharp catches */
export function isBetter(a: TrackBest, b: TrackBest | null): boolean {
  if (!b) return true;
  if (a.stars !== b.stars) return a.stars > b.stars;
  const share = (x: TrackBest) => (x.total ? x.gems / x.total : 1);
  if (share(a) !== share(b)) return share(a) > share(b);
  return a.sharp > b.sharp;
}

/** The ladder after an attempt at track `number`: its best kept or beaten (a lost track keeps its stars) */
export function withAttempt(ladder: SplitLadder, number: number, attempt: TrackBest): SplitLadder {
  return {
    tracks: ladder.tracks.map((t, i) => (i === number - 1 && isBetter(attempt, t.best) ? { ...t, best: { ...attempt } } : t)),
  };
}

/** The track to play next: the first one not cleared */
export function nextTrack(ladder: SplitLadder): number {
  const i = ladder.tracks.findIndex((t) => !isCleared(t));
  return i >= 0 ? i + 1 : ladder.tracks.length + 1;
}

export const totalStars = (ladder: SplitLadder): number => ladder.tracks.reduce((s, t) => s + (t.best?.stars ?? 0), 0);

// ----------------------------------------------------------------------------
// Saved data
// ----------------------------------------------------------------------------

export interface SplitAttempt {
  /** Date.now() when the attempt ended */
  date: number;
  track: number;
  level: number;
  songId: string;
  difficulty: Difficulty;
  /** 0 when the lives ran out */
  stars: number;
  gems: number;
  total: number;
  sharp: number;
  hits: number;
  /** The song ended with a life left */
  finished: boolean;
  /** The input most presses came from */
  source: InputSource;
}

const isStars = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 3;
const isLevel = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1;
const isDifficulty = (v: unknown): v is Difficulty => DIFFICULTY_ORDER.includes(v as Difficulty);
const isSongId = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

/**
 * A best as the game makes them: 1 star is a finish under 90 % of the gems, 2 or 3 stars at 90 %
 * or more (whether 3 had no wall hit, a best doesn't say)
 */
function parseBest(raw: unknown): TrackBest | null {
  if (!isObject(raw)) return null;
  const { stars, gems, total, sharp } = raw;
  if (!isStars(stars) || !isCount(gems) || !isCount(total) || !isCount(sharp) || gems > total || sharp > gems) return null;
  if (stars > 0 && enoughGems({ gems, total }) !== stars >= 2) return null;
  return { stars, gems, total, sharp };
}

export function parseSplitAttempt(raw: unknown): SplitAttempt | null {
  if (!isObject(raw)) return null;
  const r = raw;
  if (!isFiniteNumber(r.date) || !isLevel(r.track) || !isLevel(r.level) || !isSongId(r.songId) || !isDifficulty(r.difficulty)) return null;
  if (typeof r.finished !== 'boolean' || !INPUT_SOURCES.includes(r.source as InputSource) || !isCount(r.hits)) return null;
  const best = parseBest(r);
  if (!best) return null;
  // Only a finish keeps a life, and only running out of lives ends a saved attempt early
  if (r.finished ? r.hits >= LIVES : r.hits !== LIVES) return null;
  // The stars must add up: none unfinished, 2 at 90 % of the gems, 3 with that and no wall hit
  if (best.stars !== starsFor(r.finished, { gems: best.gems, total: best.total, hits: r.hits })) return null;
  return {
    date: r.date,
    track: r.track,
    level: r.level,
    songId: r.songId,
    difficulty: r.difficulty,
    stars: best.stars,
    gems: best.gems,
    total: best.total,
    sharp: best.sharp,
    hits: r.hits,
    finished: r.finished,
    source: r.source as InputSource,
  };
}

/** A ladder whose tracks are all well formed, every one but the last cleared; null otherwise */
export function parseLadder(raw: unknown): SplitLadder | null {
  if (!isObject(raw) || !Array.isArray(raw.tracks)) return null;
  const tracks: LadderTrack[] = [];
  for (const t of raw.tracks as unknown[]) {
    if (!isObject(t) || !isLevel(t.level) || !isSongId(t.songId) || !isDifficulty(t.difficulty)) return null;
    const best = t.best === null ? null : parseBest(t.best);
    if (t.best !== null && !best) return null;
    tracks.push({ level: t.level, songId: t.songId, difficulty: t.difficulty, best });
  }
  if (tracks.slice(0, -1).some((t) => !isCleared(t))) return null;
  return { tracks };
}

/** Attempts (with their date: the history panel), and the ladder (unlocks and best per track) */
export const splitRuns = runStore(arcadeKey('split'), parseSplitAttempt);
export const splitLadder = stateStore(arcadeKey('split.tracks'), parseLadder, emptyLadder);
