import { EFFECTS, type Effects } from '../../types';
import { bestOf, byDayPart, usualOf, type DayPart } from '../history';
import { arcadeKey, isCount, isFiniteNumber, isObject, runStore, stateStore } from '../storage';
import { END_REVERSALS, LEVELS, MAX_DISCARDED, MAX_TRIALS, MIN_HZ, UNLOCK_MS, thresholdMs, type VisionLevelId } from './rules';

// ============================================================================
// Vision's saved data: every finished attempt, and which levels are open.
//
// An attempt keeps what its threshold was computed from (the measured refresh
// interval, the reversals in frames, the last D) next to the threshold itself,
// so a stored number can be checked: on load, an attempt whose threshold does
// not follow from its own reversals, or that could not have ended under the
// protocol (8 reversals or 60 trials), is dropped. The effects setting is kept
// too: Night darkens the arrow's face and Focus turns bloom off, which changes
// the stimulus, so a surprising run can be told apart.
//
// History is per level (an instrument: by time of day); Vision is keyboard
// only, so there is no per-input split.
// ============================================================================

export interface VisionRun {
  /** Date.now() when the attempt ended */
  date: number;
  level: VisionLevelId;
  /** The display's refresh interval, measured before the first trial (median of 60 frames); the rate is 1000 / refreshMs */
  refreshMs: number;
  /** Mean display time over the last 6 reversals, ms, to 0.1 */
  threshold: number;
  /** Counted trials */
  trials: number;
  /** Trials replayed because a frame came late */
  discarded: number;
  /** D at each reversal, frames, in order */
  reversals: number[];
  /** D of the last trial, frames: the threshold when there was no reversal */
  endFrames: number;
  effects: Effects;
}

export interface VisionState {
  /** Highest level open */
  unlocked: VisionLevelId;
  /** Level chosen last, shown first on the card */
  level: VisionLevelId;
}

export const round1 = (v: number): number => Math.round(v * 10) / 10;

const isLevel = (v: unknown): v is VisionLevelId => v === 1 || v === 2 || v === 3 || v === 4;
const isFrames = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1;

export function parseVisionRun(raw: unknown): VisionRun | null {
  if (!isObject(raw)) return null;
  const { date, level, refreshMs, threshold, trials, discarded, reversals, endFrames, effects } = raw;
  if (!isFiniteNumber(date) || !isLevel(level)) return null;
  // A display under MIN_HZ never gets to a first trial
  if (!isFiniteNumber(refreshMs) || refreshMs <= 0 || refreshMs > 1000 / MIN_HZ) return null;
  if (!Number.isInteger(trials) || (trials as number) < 1 || (trials as number) > MAX_TRIALS) return null;
  if (!isCount(discarded) || discarded >= MAX_DISCARDED) return null;
  if (!Array.isArray(reversals) || reversals.length > END_REVERSALS || reversals.length > (trials as number) || !reversals.every(isFrames)) return null;
  // The protocol's end: 8 reversals, or 60 trials
  if (reversals.length !== END_REVERSALS && trials !== MAX_TRIALS) return null;
  if (!isFrames(endFrames) || !EFFECTS.includes(effects as Effects)) return null;
  if (!isFiniteNumber(threshold) || Math.abs(threshold - round1(thresholdMs(reversals as number[], endFrames, refreshMs))) > 0.051) return null;
  return { date, level, refreshMs, threshold, trials: trials as number, discarded, reversals: [...(reversals as number[])], endFrames, effects: effects as Effects };
}

export function parseVisionState(raw: unknown): VisionState | null {
  if (!isObject(raw) || !isLevel(raw.unlocked) || !isLevel(raw.level) || raw.level > raw.unlocked) return null;
  return { unlocked: raw.unlocked, level: raw.level };
}

export const VISION_KEY = arcadeKey('vision');
export const visionRuns = runStore(VISION_KEY, parseVisionRun);
export const visionState = stateStore(`${VISION_KEY}.state`, parseVisionState, (): VisionState => ({ unlocked: 1, level: 1 }));

// ----------------------------------------------------------------------------
// Stats, per level
// ----------------------------------------------------------------------------

export const onLevel = (runs: readonly VisionRun[], level: VisionLevelId): VisionRun[] => runs.filter((r) => r.level === level);

const thresholdOf = (r: VisionRun): number => r.threshold;

export const bestRun = (runs: readonly VisionRun[], level: VisionLevelId): VisionRun | null => bestOf(onLevel(runs, level), thresholdOf, true);

/** Median threshold of the last 10 attempts on the level */
export const usual = (runs: readonly VisionRun[], level: VisionLevelId): number | null => usualOf(onLevel(runs, level), thresholdOf);

export const byDayPartOn = (runs: readonly VisionRun[], level: VisionLevelId): Record<DayPart, { runs: number; median: number | null }> =>
  byDayPart(onLevel(runs, level), thresholdOf);

/** The highest open level: the saved one, or one past any level passed at UNLOCK_MS (the runs list is capped, the state is not) */
export function unlockedLevel(runs: readonly VisionRun[], state: VisionState): VisionLevelId {
  let top: number = state.unlocked;
  for (const r of runs) if (r.threshold <= UNLOCK_MS) top = Math.max(top, Math.min(LEVELS.length, r.level + 1));
  return top as VisionLevelId;
}
