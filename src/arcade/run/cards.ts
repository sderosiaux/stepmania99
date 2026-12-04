import type { NoteVisibility } from '../../types';
import type { ScoreRules } from '../../core/score';

// ============================================================================
// Run cards: what each one does, how long it lasts, what it multiplies, and
// which three are offered between floors (docs/arcade/GAME_SPEC.md, B6).
//
// A card is taken after a floor is cleared. "Now" cards act on the run state
// at once (rules.ts takeCard); "next floor" cards change only the floor that
// follows; "rest of the run" pacts change every floor after them. What a floor
// is played with is derived from the cards taken (floorEffects), never stored,
// so the interaction matrix is one function:
//   - Shield charges absorb what Glass does to a Great or a Good (score.ts),
//   - Steady Hands wins over Glass for its floor (comboFrom 'boo': its Great costs nothing),
//   - under No Regen, Vampire's Marvelous is the only judgment that heals.
//
// Glass and Steady Hands move the line that keeps the combo, but in this game
// the combo counts for neither the score nor the life: a combo rule alone
// would change nothing. So each carries a life cost (ScoreRules comboFrom):
// under Glass a Great or a Good breaks the combo and costs 5 life, like a Boo
// (a worse hit never costs less than a better one); under
// Steady Hands a Great, a Good or a Boo keeps the combo and costs nothing.
//
// No Regen: not only Marvelous and Perfect, in this game a Great (+0.5) and a
// held freeze (+1) heal too; the matrix needs Vampire to be the only judgment
// that heals under No Regen, so none other does. Cards still heal (Second
// Wind, Clean Sweep).
//
// Sudden and Hidden are StepMania's: Sudden shows notes only near the
// receptors, Hidden hides them there. Read literally, "bottom 55 %" and
// "top 40 %" would be the same card in either layout (receptors at the top in
// flat, at the bottom in tilted); distances are counted from the receptors.
// ============================================================================

export const CARD_IDS = [
  'second-wind',
  'shield',
  'steady-hands',
  'clean-sweep',
  'overdrive',
  'sudden',
  'no-regen',
  'glass',
  'vampire',
  'hidden',
  'all-in',
  'breather',
] as const;
export type CardId = (typeof CARD_IDS)[number];
export type CardKind = 'boon' | 'pact';
export type CardSpan = 'now' | 'until-used' | 'next-floor' | 'run';

export interface Card {
  id: CardId;
  name: string;
  kind: CardKind;
  /** The one line on the card */
  text: string;
  lasts: CardSpan;
  /** The run's multiplier is multiplied by this when the card is taken */
  multiplier: number;
  /** Offered at most once per run (rest-of-the-run pacts are anyway: one in force is not offered) */
  once?: true;
}

export const CARDS: Readonly<Record<CardId, Card>> = {
  'second-wind': { id: 'second-wind', name: 'Second Wind', kind: 'boon', text: '+25 life', lasts: 'now', multiplier: 1 },
  shield: { id: 'shield', name: 'Shield', kind: 'boon', text: 'Your next miss, boo, or Great or Good under Glass costs no life and keeps the combo', lasts: 'until-used', multiplier: 1 },
  'steady-hands': { id: 'steady-hands', name: 'Steady Hands', kind: 'boon', text: 'Great, Good and Boo cost no life and keep the combo', lasts: 'next-floor', multiplier: 1 },
  'clean-sweep': { id: 'clean-sweep', name: 'Clean Sweep', kind: 'boon', text: 'No mines; every 50 combo gives +5 life', lasts: 'next-floor', multiplier: 1 },
  overdrive: { id: 'overdrive', name: 'Overdrive', kind: 'pact', text: 'Music at 1.1×', lasts: 'next-floor', multiplier: 1.25 },
  sudden: { id: 'sudden', name: 'Sudden', kind: 'pact', text: 'Notes appear only in the 55 % of the field nearest the arrows', lasts: 'next-floor', multiplier: 1.2 },
  'no-regen': { id: 'no-regen', name: 'No Regen', kind: 'pact', text: 'Marvelous, Perfect, Great and freezes no longer give life', lasts: 'run', multiplier: 1.3 },
  glass: { id: 'glass', name: 'Glass', kind: 'pact', text: 'Only Perfect and better keep the combo; a Great or a Good costs 5 life', lasts: 'run', multiplier: 1.4 },
  vampire: { id: 'vampire', name: 'Vampire', kind: 'pact', text: 'Marvelous gives double life; a miss costs double', lasts: 'run', multiplier: 1.2 },
  hidden: { id: 'hidden', name: 'Hidden', kind: 'pact', text: 'Notes vanish in the 40 % of the field nearest the arrows', lasts: 'next-floor', multiplier: 1.2 },
  'all-in': { id: 'all-in', name: 'All In', kind: 'pact', text: 'The multiplier doubles; life drops to 30 if it is higher', lasts: 'now', multiplier: 2, once: true },
  breather: { id: 'breather', name: 'Breather', kind: 'boon', text: "The next floor's target level is one lower", lasts: 'next-floor', multiplier: 1 },
};

export const SPAN_LABEL: Readonly<Record<CardSpan, string>> = { now: 'Now', 'until-used': 'Until used', 'next-floor': 'Next floor', run: 'Rest of the run' };

/** The pool before any unlock */
export const STARTING_POOL: readonly CardId[] = ['second-wind', 'shield', 'steady-hands', 'overdrive', 'sudden', 'no-regen', 'glass', 'breather'];
/** One more card every STARS_PER_UNLOCK stars, in this order */
export const UNLOCK_ORDER: readonly CardId[] = ['clean-sweep', 'vampire', 'hidden', 'all-in'];
export const STARS_PER_UNLOCK = 10;
export const MAX_SHIELDS = 3;
export const OFFERED = 3;

export const OVERDRIVE_RATE = 1.1;
export const SUDDEN_APPEAR_AT = 0.55;
export const HIDDEN_VANISH_AT = 0.4;
export const SECOND_WIND_LIFE = 25;
export const ALL_IN_LIFE = 30;
export const CLEAN_SWEEP_HEAL = { every: 50, life: 5 } as const;

/** Cards unlocked by `stars` stars, in unlock order */
export function unlockedBy(stars: number): CardId[] {
  return UNLOCK_ORDER.slice(0, Math.min(UNLOCK_ORDER.length, Math.floor(Math.max(0, stars) / STARS_PER_UNLOCK)));
}

/** The cards a run can offer */
export function cardPool(stars: number): CardId[] {
  return [...STARTING_POOL, ...unlockedBy(stars)];
}

/** Stars still needed for the next unlock, null when all are unlocked */
export function starsToNextUnlock(stars: number): { card: CardId; stars: number } | null {
  const next = UNLOCK_ORDER[unlockedBy(stars).length];
  return next ? { card: next, stars: (unlockedBy(stars).length + 1) * STARS_PER_UNLOCK - stars } : null;
}

/** A card taken after clearing floor `after` (its next-floor effect is on floor after + 1) */
export interface TakenCard {
  card: CardId;
  after: number;
}

/**
 * Three cards out of the pool, in a random order, with at least one boon and one pact when the pool
 * has both: every pick is a real choice between safety and score. Left out: a rest-of-the-run pact
 * already in force (it would multiply for nothing), a once-per-run card already taken (All In: a
 * second ×2 would make it the card every run takes) and Shield at full charges.
 */
export function offerCards(pool: readonly CardId[], taken: readonly TakenCard[], shields: number, random: () => number): CardId[] {
  const spent = new Set(taken.filter((t) => CARDS[t.card].lasts === 'run' || CARDS[t.card].once).map((t) => t.card));
  const eligible = pool.filter((id) => !spent.has(id) && !(id === 'shield' && shields >= MAX_SHIELDS));
  const shuffled = shuffle(eligible, random);
  const picked = new Set<CardId>();
  for (const kind of ['boon', 'pact'] as const) {
    const first = shuffled.find((id) => CARDS[id].kind === kind);
    if (first) picked.add(first);
  }
  for (const id of shuffled) if (picked.size < OFFERED) picked.add(id);
  return shuffled.filter((id) => picked.has(id));
}

/** Fisher-Yates on a copy */
export function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** What floor `floor` is played with, from the cards taken before it */
export interface FloorEffects {
  /** Music rate: 1, or Overdrive's */
  rate: number;
  rules: ScoreRules;
  visibility: NoteVisibility | null;
  removeMines: boolean;
  /** Added to the floor's target level (Breather: −1) */
  targetShift: number;
  /** The cards changing this floor, in the order taken */
  active: CardId[];
}

export function floorEffects(taken: readonly TakenCard[], floor: number, shields: number): FloorEffects {
  const lasts = (t: TakenCard) => CARDS[t.card].lasts;
  const active = taken.filter((t) => (lasts(t) === 'run' && t.after < floor) || (lasts(t) === 'next-floor' && t.after === floor - 1)).map((t) => t.card);
  const on = (id: CardId) => active.includes(id);
  const rules: ScoreRules = { shields };
  // Steady Hands wins over Glass for its floor: its Great keeps the combo and costs nothing
  if (on('steady-hands')) rules.comboFrom = 'boo';
  else if (on('glass')) rules.comboFrom = 'perfect';
  if (on('no-regen')) rules.noRegen = true;
  if (on('vampire')) rules.vampire = true;
  if (on('clean-sweep')) rules.comboHeal = { ...CLEAN_SWEEP_HEAL };
  const visibility: NoteVisibility = {};
  if (on('sudden')) visibility.appearAt = SUDDEN_APPEAR_AT;
  if (on('hidden')) visibility.vanishAt = HIDDEN_VANISH_AT;
  return {
    rate: on('overdrive') ? OVERDRIVE_RATE : 1,
    rules,
    visibility: on('sudden') || on('hidden') ? visibility : null,
    removeMines: on('clean-sweep'),
    targetShift: on('breather') ? -1 : 0,
    active,
  };
}

/** "×1.25 for the run", "Next floor", … : how long and how much, on the card */
export function cardTerms(card: Card): string {
  if (card.id === 'all-in') return 'Now · multiplier ×2 · once a run';
  if (card.kind === 'pact') return card.lasts === 'run' ? `Rest of the run · ×${card.multiplier}` : `${SPAN_LABEL[card.lasts]} · ×${card.multiplier} for the run`;
  return card.id === 'shield' ? `Until used · up to ${MAX_SHIELDS} charges` : SPAN_LABEL[card.lasts];
}
