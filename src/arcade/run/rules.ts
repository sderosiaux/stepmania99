import { INITIAL_LIFE } from '../../core/score';
import { arcadeKey, isCount, isFiniteNumber, isObject, runStore, stateStore } from '../storage';
import { ALL_IN_LIFE, CARDS, CARD_IDS, MAX_SHIELDS, SECOND_WIND_LIFE, floorEffects, unlockedBy, type CardId, type FloorEffects, type TakenCard } from './cards';
import { FLOORS, floorTarget } from './library';

// ============================================================================
// Run: a roguelite of the main game (docs/arcade/GAME_SPEC.md, B6).
//
// Seven floors, one chart each: six 40 s sections, then a full chart as the
// boss. Life carries from floor to floor; a card is taken between floors. The
// run's score is the sum of the floors cleared times the run's multiplier, so
// a pact taken late multiplies every floor before it too.
//
// The run in progress lives in memory only (RunState, immutable): closing the
// app mid-run loses it. What is kept is the finished run (a death or the boss
// beaten) and the progression it feeds: stars, unlocked cards, Ascension.
// ============================================================================

export const BOSS_FLOOR = FLOORS;
export const MAX_ASCENSION = 5;
export const BOSS_STARS = 3;

export interface RunState {
  readonly ascension: number;
  /** The comfort level R the targets come from */
  readonly comfort: number;
  /** Score of each floor cleared, in order: the floor being played is floors.length + 1 */
  readonly floors: readonly number[];
  readonly life: number;
  readonly multiplier: number;
  readonly shields: number;
  readonly taken: readonly TakenCard[];
  /** Songs played so far: a floor offers others */
  readonly played: readonly string[];
}

export function startRun(ascension: number, comfort: number): RunState {
  return { ascension, comfort, floors: [], life: INITIAL_LIFE, multiplier: 1, shields: 0, taken: [], played: [] };
}

/** The floor being played or about to be (1-7) */
export const currentFloor = (r: RunState): number => r.floors.length + 1;

/** The cards in force on the current floor */
export const effectsNow = (r: RunState): FloorEffects => floorEffects(r.taken, currentFloor(r), r.shields);

/** The current floor's target level: R's offset, Ascension, Breather */
export const targetNow = (r: RunState): number => floorTarget(r.comfort, r.ascension, currentFloor(r), effectsNow(r).targetShift);

/** The floor's chart was finished alive: its score is banked, its life and shields carry on */
export function clearFloor(r: RunState, floor: { songId: string; score: number; life: number; shieldsLeft: number }): RunState {
  return {
    ...r,
    floors: [...r.floors, floor.score],
    life: floor.life,
    shields: Math.max(0, Math.min(MAX_SHIELDS, floor.shieldsLeft)),
    played: [...r.played, floor.songId],
  };
}

/** A card taken after the last floor cleared: its multiplier, and what it does now */
export function takeCard(r: RunState, id: CardId): RunState {
  const card = CARDS[id];
  const next: RunState = { ...r, taken: [...r.taken, { card: id, after: r.floors.length }], multiplier: r.multiplier * card.multiplier };
  switch (id) {
    case 'second-wind':
      return { ...next, life: Math.min(100, r.life + SECOND_WIND_LIFE) };
    case 'shield':
      return { ...next, shields: Math.min(MAX_SHIELDS, r.shields + 1) };
    case 'all-in':
      // Down to 30, never up: taken low, it is a free ×2 only once a run (offerCards)
      return { ...next, life: Math.min(r.life, ALL_IN_LIFE) };
    default:
      return next;
  }
}

/** One per floor cleared before the boss, three for the boss */
export function starsFor(cleared: number): number {
  return Math.min(cleared, BOSS_FLOOR - 1) + (cleared >= BOSS_FLOOR ? BOSS_STARS : 0);
}

export const runScore = (r: RunState): number => Math.round(r.floors.reduce((a, b) => a + b, 0) * r.multiplier);

/** The card that hurt most: the last pact taken */
export function lastPact(cards: readonly CardId[]): CardId | null {
  return [...cards].reverse().find((id) => CARDS[id].kind === 'pact') ?? null;
}

// ----------------------------------------------------------------------------
// Finished runs and progression, in storage
// ----------------------------------------------------------------------------

export interface RunRecord {
  date: number;
  ascension: number;
  comfort: number;
  score: number;
  /** Floors cleared, 0-7: 7 is the boss beaten, anything less a death on floor cleared + 1 */
  cleared: number;
  multiplier: number;
  /** Taken in order */
  cards: CardId[];
  stars: number;
  /** The death was Esc (pause menu or between floors), not an empty life bar */
  abandoned: boolean;
}

export function endRun(r: RunState, date: number, abandoned: boolean): RunRecord {
  const cleared = r.floors.length;
  return {
    date,
    ascension: r.ascension,
    comfort: r.comfort,
    score: runScore(r),
    cleared,
    multiplier: r.multiplier,
    cards: r.taken.map((t) => t.card),
    stars: starsFor(cleared),
    abandoned: cleared < BOSS_FLOOR && abandoned,
  };
}

const isAscension = (v: unknown): v is number => isCount(v) && v <= MAX_ASCENSION;
const isCardId = (v: unknown): v is CardId => (CARD_IDS as readonly unknown[]).includes(v);

/** A stored run, or null when anything in it is off */
export function parseRunRecord(raw: unknown): RunRecord | null {
  if (!isObject(raw)) return null;
  const { date, ascension, comfort, score, cleared, multiplier, cards, stars, abandoned } = raw;
  if (!isFiniteNumber(date) || !isAscension(ascension) || !isCount(comfort) || !isCount(score)) return null;
  if (!isCount(cleared) || cleared > BOSS_FLOOR || !isFiniteNumber(multiplier) || multiplier < 1) return null;
  if (!Array.isArray(cards) || !cards.every(isCardId) || cards.length > Math.min(cleared, BOSS_FLOOR - 1)) return null;
  if (stars !== starsFor(cleared) || typeof abandoned !== 'boolean' || (abandoned && cleared >= BOSS_FLOOR)) return null;
  return { date, ascension, comfort, score, cleared, multiplier, cards: [...cards], stars, abandoned };
}

export const runRuns = runStore<RunRecord>(arcadeKey('run'), parseRunRecord);

export interface RunProgress {
  /** Every star ever earned */
  stars: number;
  /** The highest Ascension unlocked, 0-5 */
  ascension: number;
}

export const initialProgress = (): RunProgress => ({ stars: 0, ascension: 0 });

export function parseProgress(raw: unknown): RunProgress | null {
  if (!isObject(raw) || !isCount(raw.stars) || !isAscension(raw.ascension)) return null;
  return { stars: raw.stars, ascension: raw.ascension };
}

export const runProgress = stateStore<RunProgress>(arcadeKey('run.progress'), parseProgress, initialProgress);

/** Progression after a finished run, and what it unlocked */
export function progressAfter(p: RunProgress, run: RunRecord): { progress: RunProgress; cards: CardId[]; ascension: number | null } {
  const stars = p.stars + run.stars;
  const won = run.cleared >= BOSS_FLOOR;
  const ascension = won ? Math.max(p.ascension, Math.min(MAX_ASCENSION, run.ascension + 1)) : p.ascension;
  const before = new Set(unlockedBy(p.stars));
  return {
    progress: { stars, ascension },
    cards: unlockedBy(stars).filter((id) => !before.has(id)),
    ascension: ascension > p.ascension ? ascension : null,
  };
}

/** Best run at each Ascension, by score */
export function bestByAscension(runs: readonly RunRecord[]): Map<number, RunRecord> {
  const best = new Map<number, RunRecord>();
  for (const r of runs) {
    const b = best.get(r.ascension);
    if (!b || r.score > b.score) best.set(r.ascension, r);
  }
  return best;
}
