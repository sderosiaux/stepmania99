import type { Chart, JudgmentGrade, HoldGrade, LetterGrade } from '../types';
import { JUDGMENT_SCORES, JUDGMENT_MAINTAINS_COMBO, LIFE_DELTA, GRADE_THRESHOLDS, EX_SCORES } from '../types';
import type { JudgeEvent } from './judge';

// ============================================================================
// Score state — immutable reducer over judge events.
//
// Every non-mine note is one "step"; every hold/roll is additionally one
// "freeze" judged OK/NG (DDR model). Percentage = weighted steps + OK freezes.
// Optional ScoreRules (the arcade Run's cards) change life and combo only:
// the judgments, the percentage and the score stay those of the normal game.
// ============================================================================

export const INITIAL_LIFE = 50;

/**
 * Changes to the life and combo rules for one chart: the arcade Run's cards (src/arcade/run/cards.ts).
 * Every field is optional; a state created without rules plays by the rules above, unchanged.
 */
export interface ScoreRules {
  /**
   * The lowest tap grade that keeps the combo, instead of Great. In this game the combo counts for
   * neither the score nor the life, so the rule carries a life cost both ways:
   *   - looser (Steady Hands: 'boo'): a tap it keeps costs no life (Great, Good and Boo; a miss still costs),
   *   - stricter (Glass: 'perfect'): a tap the normal game keeps but this breaks (Glass's Great) costs a
   *     Boo's life on top of the break. A tap the normal game breaks already (a Good) is unchanged.
   */
  comboFrom?: Exclude<JudgmentGrade, 'miss'>;
  /**
   * Shield charges at the start. A charge absorbs the next miss or boo, or a Great or Good the stricter
   * `comboFrom` (Glass) makes cost life: no life lost, combo kept. A plain Good, a freeze NG and a mine are not absorbed.
   */
  shields?: number;
  /** No Regen: taps and freezes no longer give life (losses stay) */
  noRegen?: boolean;
  /** Vampire: a Marvelous gives double life, under noRegen too; a miss costs double */
  vampire?: boolean;
  /** Clean Sweep: every `every` combo gives `life` */
  comboHeal?: { every: number; life: number };
}

export interface ScoreState {
  readonly totalSteps: number;
  readonly totalFreezes: number;
  readonly counts: Readonly<Record<JudgmentGrade, number>>;
  readonly holds: Readonly<Record<HoldGrade, number>>;
  readonly minesHit: number;
  readonly combo: number;
  readonly maxCombo: number;
  readonly life: number;
  readonly failed: boolean;
  readonly exScore: number;
  /** Present only when the chart is played with rules */
  readonly rules?: ScoreRules;
  /** Shield charges left (with rules) */
  readonly shields?: number;
}

export function chartTotals(chart: Pick<Chart, 'notes'>): { steps: number; freezes: number } {
  let steps = 0;
  let freezes = 0;
  for (const n of chart.notes) {
    if (n.type === 'mine') continue;
    steps++;
    if (n.type === 'hold' || n.type === 'roll') freezes++;
  }
  return { steps, freezes };
}

/** `life`: where the bar starts, the usual 50 unless an arcade run carries it over; `rules`: see ScoreRules */
export function createScoreState(totalSteps: number, totalFreezes: number, life = INITIAL_LIFE, rules?: ScoreRules): ScoreState {
  const state: ScoreState = {
    totalSteps,
    totalFreezes,
    counts: { marvelous: 0, perfect: 0, great: 0, good: 0, boo: 0, miss: 0 },
    holds: { ok: 0, ng: 0 },
    minesHit: 0,
    combo: 0,
    maxCombo: 0,
    life: clampLife(life),
    failed: false,
    exScore: 0,
  };
  return rules ? { ...state, rules, shields: Math.max(0, Math.floor(rules.shields ?? 0)) } : state;
}

const clampLife = (v: number) => Math.max(0, Math.min(100, v));

/** Best first: a grade keeps the combo when its rank is at most the threshold's */
const GRADE_RANK: Record<JudgmentGrade, number> = { marvelous: 0, perfect: 1, great: 2, good: 3, boo: 4, miss: 5 };

/** Life change of a judgment under the rules (none: LIFE_DELTA as is) */
function lifeDelta(grade: JudgmentGrade | HoldGrade, rules: ScoreRules | undefined): number {
  const base = LIFE_DELTA[grade];
  if (!rules) return base;
  if (rules.vampire && (grade === 'marvelous' || grade === 'miss')) return base * 2;
  return rules.noRegen && base > 0 ? 0 : base;
}

/** Clean Sweep: the combo just crossed a multiple of `every` */
function comboHeal(rules: ScoreRules | undefined, prev: number, combo: number): number {
  const h = rules?.comboHeal;
  if (!h || h.every <= 0 || combo <= prev) return 0;
  return Math.floor(combo / h.every) > Math.floor(prev / h.every) ? h.life : 0;
}

export function applyEvent(s: ScoreState, e: JudgeEvent, canFail = true): ScoreState {
  const rules = s.rules;
  let next: ScoreState;
  switch (e.kind) {
    case 'tap': {
      const normal = JUDGMENT_MAINTAINS_COMBO[e.grade];
      const keeps = rules?.comboFrom ? GRADE_RANK[e.grade] <= GRADE_RANK[rules.comboFrom] : normal;
      // Under a stricter combo rule (Glass), every hit that breaks the combo hurts at least like a Boo:
      // a Great and a Good both cost 5, or a worse hit would cost less than a better one
      const stricter = rules?.comboFrom !== undefined && GRADE_RANK[rules.comboFrom] < GRADE_RANK.great;
      const glassHit = stricter && !keeps && (e.grade === 'great' || e.grade === 'good');
      // A shield takes a miss, a boo, or what Glass does to a Great or a Good
      const shielded = !keeps && (s.shields ?? 0) > 0 && (e.grade === 'miss' || e.grade === 'boo' || glassHit);
      const combo = keeps ? s.combo + 1 : shielded ? s.combo + (normal ? 1 : 0) : 0;
      // A tap the rules keep never costs life (Steady Hands), a shielded one neither (a shielded Great
      // under Glass is a plain Great again)
      const own = lifeDelta(e.grade, rules);
      const delta = keeps || shielded ? Math.max(0, own) : glassHit ? Math.min(own, LIFE_DELTA.boo) : own;
      next = {
        ...s,
        counts: { ...s.counts, [e.grade]: s.counts[e.grade] + 1 },
        combo,
        maxCombo: Math.max(s.maxCombo, combo),
        life: clampLife(s.life + delta + comboHeal(rules, s.combo, combo)),
        exScore: s.exScore + EX_SCORES[e.grade],
        ...(shielded ? { shields: s.shields! - 1 } : {}),
      };
      break;
    }
    case 'hold': {
      const combo = e.grade === 'ok' ? s.combo + 1 : 0;
      next = {
        ...s,
        holds: { ...s.holds, [e.grade]: s.holds[e.grade] + 1 },
        combo,
        maxCombo: Math.max(s.maxCombo, combo),
        life: clampLife(s.life + lifeDelta(e.grade, rules) + comboHeal(rules, s.combo, combo)),
        exScore: s.exScore + EX_SCORES[e.grade],
      };
      break;
    }
    case 'mine':
      next = { ...s, minesHit: s.minesHit + 1, combo: 0, life: clampLife(s.life + LIFE_DELTA.mine) };
      break;
  }
  return canFail && next.life <= 0 ? { ...next, failed: true } : next;
}

/** Earned weight so far, relative to the whole chart (monotonic during play) */
export function calculatePercentage(s: ScoreState): number {
  const max = (s.totalSteps + s.totalFreezes) * 100;
  if (max === 0) return 0;
  const earned =
    (Object.keys(s.counts) as JudgmentGrade[]).reduce((acc, g) => acc + s.counts[g] * JUDGMENT_SCORES[g], 0) + s.holds.ok * 100;
  return (earned / max) * 100;
}

/** DDR-style money score, multiples of 10 */
export function calculateScore(s: ScoreState): number {
  return Math.floor((calculatePercentage(s) * 10000) / 10) * 10;
}

export function maxExScore(s: ScoreState): number {
  return s.totalSteps * EX_SCORES.marvelous + s.totalFreezes * EX_SCORES.ok;
}

/** Every step and freeze has been judged */
function isComplete(s: ScoreState): boolean {
  const judged = (Object.values(s.counts) as number[]).reduce((a, b) => a + b, 0);
  return s.totalSteps > 0 && judged === s.totalSteps && s.holds.ok + s.holds.ng === s.totalFreezes;
}

export function isFullCombo(s: ScoreState): boolean {
  return isComplete(s) && s.counts.good === 0 && s.counts.boo === 0 && s.counts.miss === 0 && s.holds.ng === 0 && s.minesHit === 0;
}

/** Highest full-combo tier reached at completion, or null */
export function fullComboTier(s: ScoreState): 'marvelous' | 'perfect' | 'great' | null {
  if (!isFullCombo(s)) return null;
  if (s.counts.great > 0) return 'great';
  if (s.counts.perfect > 0) return 'perfect';
  return 'marvelous';
}

/** Highest full-combo tier still alive mid-run (peripheral HUD lamp), or null once broken */
export function liveFullComboLamp(s: ScoreState): 'marvelous' | 'perfect' | 'great' | null {
  if (s.counts.good > 0 || s.counts.boo > 0 || s.counts.miss > 0 || s.holds.ng > 0 || s.minesHit > 0) return null;
  if (s.counts.great > 0) return 'great';
  if (s.counts.perfect > 0) return 'perfect';
  return s.counts.marvelous > 0 || s.holds.ok > 0 ? 'marvelous' : null;
}

export function calculateGrade(s: ScoreState): LetterGrade {
  if (s.failed) return 'E';
  const clean = isComplete(s) && s.holds.ng === 0 && s.minesHit === 0 && s.counts.great + s.counts.good + s.counts.boo + s.counts.miss === 0;
  if (clean && s.counts.perfect === 0) return 'AAAA';
  if (clean) return 'AAA';
  const pct = calculatePercentage(s);
  return GRADE_THRESHOLDS.find((g) => pct >= g.threshold)?.grade ?? 'D';
}

/** The grade a run ends with if every arrow left is a Marvelous: AAAA until the first Perfect, AAA until the first Great, then what the points allow */
export function possibleGrade(s: ScoreState): LetterGrade {
  if (s.failed) return 'E';
  if (s.holds.ng + s.minesHit + s.counts.great + s.counts.good + s.counts.boo + s.counts.miss === 0) return s.counts.perfect === 0 ? 'AAAA' : 'AAA';
  const pct = possiblePercentage(s);
  return GRADE_THRESHOLDS.find((g) => pct >= g.threshold)?.grade ?? 'D';
}

/** And its score */
export function possibleScore(s: ScoreState): number {
  return Math.floor((possiblePercentage(s) * 10000) / 10) * 10;
}

/** Counted from what is lost, which is exact: nothing lost is 100, not 99.999 */
function possiblePercentage(s: ScoreState): number {
  const max = (s.totalSteps + s.totalFreezes) * 100;
  if (max === 0) return 0;
  const lost = (Object.keys(s.counts) as JudgmentGrade[]).reduce((acc, g) => acc + s.counts[g] * (100 - JUDGMENT_SCORES[g]), 0) + s.holds.ng * 100;
  return ((max - lost) / max) * 100;
}

/** Fraction (0..1) of the chart's weight already judged */
export function judgedFraction(s: ScoreState): number {
  const total = s.totalSteps + s.totalFreezes;
  if (total === 0) return 0;
  const judged = (Object.values(s.counts) as number[]).reduce((a, b) => a + b, 0) + s.holds.ok + s.holds.ng;
  return Math.min(1, judged / total);
}

/** Points already lost, on the 1,000,000 scale */
export function lostPoints(s: ScoreState): number {
  return judgedFraction(s) * 1_000_000 - (calculatePercentage(s) / 100) * 1_000_000;
}

/** Expected points lost at `fraction` judged, from a stored curve (101 samples) or a flat target percentage */
export function referenceLoss(curve: number[] | null, targetPct: number, fraction: number): number {
  if (!curve || curve.length < 2) return fraction * (1 - targetPct / 100) * 1_000_000;
  const x = fraction * (curve.length - 1);
  const i = Math.floor(x);
  const a = curve[Math.min(i, curve.length - 1)]!;
  const b = curve[Math.min(i + 1, curve.length - 1)]!;
  return a + (b - a) * (x - i);
}
