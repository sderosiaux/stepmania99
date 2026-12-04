import type { LetterGrade } from '../../types';
import type { ChartMeta, SongEntry } from '../../core/manifest';
import { median } from '../history';
import { shuffle } from './cards';

// ============================================================================
// Run and the player's library: how hard the run is (the comfort level R and
// the seven floor targets) and which two charts each floor offers.
//
// Levels are the player's when known (personal levels, src/ui/my-levels.ts),
// the chart's own otherwise, both for R and for matching a target: a chart
// that is a 9 on paper but an 8 for this player is offered as an 8.
//
// A song can hold two charts under one difficulty name (an Edit is read as a
// Medium). A loaded song is searched by difficulty, which finds the first: only
// that one is ever offered or counted, so what is shown is what is played.
// ============================================================================

export const FLOORS = 7;
/** Targets relative to R, floor 1 to the boss; Ascension adds to all of them */
export const FLOOR_OFFSETS: readonly number[] = [-1, -1, 0, 0, 1, 1, 1];
/** R comes from this many recent clears… */
export const COMFORT_CHARTS = 20;
/** …and needs at least this many; under it, R is the default */
export const COMFORT_MIN_CHARTS = 5;
export const DEFAULT_COMFORT = 6;
export const CLEAR_GRADES: readonly LetterGrade[] = ['AAAA', 'AAA', 'AA', 'A'];

/** A record of the score book */
export interface Clear {
  songId: string;
  difficulty: string;
  grade: LetterGrade;
  date: number;
}

/**
 * R: the median level of the last 20 charts cleared with A or better, rounded to a whole level.
 * A record whose chart is not in the library any more has no level and is skipped.
 */
export function comfortLevel(clears: readonly Clear[], levelOf: (songId: string, difficulty: string) => number | undefined): { level: number; charts: number } {
  const levels = clears
    .filter((c) => CLEAR_GRADES.includes(c.grade))
    .sort((a, b) => b.date - a.date)
    .map((c) => levelOf(c.songId, c.difficulty))
    .filter((l): l is number => l !== undefined && Number.isFinite(l))
    .slice(0, COMFORT_CHARTS);
  if (levels.length < COMFORT_MIN_CHARTS) return { level: DEFAULT_COMFORT, charts: levels.length };
  return { level: Math.round(median(levels)!), charts: levels.length };
}

/** Floor `floor` (1-7)'s target level; never under 1 */
export function floorTarget(comfort: number, ascension: number, floor: number, shift = 0): number {
  return Math.max(1, comfort + (FLOOR_OFFSETS[floor - 1] ?? 0) + ascension + shift);
}

/** A chart a floor can offer */
export interface ChartChoice {
  entry: SongEntry;
  chart: ChartMeta;
  /** Personal level when known, the chart's otherwise */
  level: number;
  /** Personal level, when known */
  mine?: number;
}

/** The first chart of each difficulty, in the song's order: the one `song.charts.find` plays */
export function firstOfEachDifficulty<C extends { difficulty: string }>(charts: readonly C[]): C[] {
  const seen = new Set<string>();
  return charts.filter((c) => {
    if (seen.has(c.difficulty)) return false;
    seen.add(c.difficulty);
    return true;
  });
}

/** Every chart of the library that can be played, with notes, at the level that counts for this player */
export function chartChoices(songs: readonly SongEntry[], personal: (songId: string, difficulty: ChartMeta['difficulty']) => number | undefined): ChartChoice[] {
  return songs.flatMap((entry) =>
    firstOfEachDifficulty(entry.charts)
      .filter((chart) => chart.steps > 0)
      .map((chart): ChartChoice => {
        const mine = personal(entry.id, chart.difficulty);
        return mine === undefined ? { entry, chart, level: chart.level } : { entry, chart, level: mine, mine };
      })
  );
}

export interface Routes {
  /** Two charts of two different songs (one when the library has a single song, none when it is empty) */
  routes: ChartChoice[];
  /**
   * Why no route is at the target level, null when one is: 'none', the library has nothing there;
   * 'played', what it has there is in songs already played this run
   */
  off: 'none' | 'played' | null;
}

/**
 * The two charts nearest the target, from two songs not yet played in this run. With one such song
 * left it comes first, beside the nearest of the songs already played; with none, every song is back.
 * Ties are drawn at random, so two runs at the same R differ.
 */
export function pickRoutes(choices: readonly ChartChoice[], target: number, played: ReadonlySet<string>, random: () => number): Routes {
  const distance = (c: ChartChoice) => Math.abs(Math.round(c.level) - target);
  const fresh = (c: ChartChoice) => !played.has(c.entry.id);
  const freshSongs = new Set(choices.filter(fresh).map((c) => c.entry.id)).size;
  // Sorting is stable: within a distance the shuffled order stays, and a filter keeps the ranking
  const ranked = shuffle(choices, random).sort((a, b) => distance(a) - distance(b));
  const first = ranked.find((c) => freshSongs === 0 || fresh(c));
  if (!first) return { routes: [], off: 'none' };
  const second = ranked.find((c) => c.entry.id !== first.entry.id && (freshSongs < 2 || fresh(c)));
  const routes = second ? [first, second] : [first];
  if (routes.some((c) => distance(c) === 0)) return { routes, off: null };
  return { routes, off: choices.some((c) => distance(c) === 0) ? 'played' : 'none' };
}
