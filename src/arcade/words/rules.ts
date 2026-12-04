import { arcadeKey, isCount, isObject, runStore, stateStore, type StateStore } from '../storage';
import { bestOf } from '../history';
import { AnswerIndex, judge, onTheWay, type AnswerSet, type Direction, type Grade } from './match';
import { REPEAT_GAP, initialMemory, parseMemory, pickWord, recordMiss, recordOf, recordRight, serializeMemory, unlockTiers, type WordsMemory } from './memory';
import type { Tier, Vocabulary, WordEntry } from './vocab';

// ============================================================================
// Words: one run (spec B9, Loop, Rules, Failure).
//
// Cards fall in three slots. Typing goes to one hidden text field; Enter
// clears the lowest card the answer matches (an exact match before an accent
// slip: "où" clears "where" even under "or"). An answer no card takes is a
// wrong submit: the focused card shakes and keeps falling. A card that lands
// costs one of 3 lives. Every 10 words cleared the cards fall faster; two
// can be on screen from word 10, three from word 20.
//
// The focus is the card the glow speaks about. Tab or ↓ moves it; it also
// follows the typing when what was typed fits another card and no longer the
// focused one, so a green glow and an accepted Enter never disagree.
//
// A new card keeps clear of the cards on screen and of the last few drawn,
// by prompt group rather than by word id: never the same word shown twice,
// and never a card whose word is another's answer ("woman" over "femme" would
// give both away). Enter with no card on screen does nothing.
//
// Driven by explicit times on the game's own clock (ms, stopped while paused)
// and a seeded random, so tests replay any run. Words is not a measurement
// game: card positions follow frame time, nothing is judged on time.
// ============================================================================

export const LIVES = 3;
export const SLOTS = 3;
/** Fall time from the top to the floor at the start; divided by SPEEDUP every WORDS_PER_STEP words cleared */
export const FALL_START_MS = 12000;
export const SPEEDUP = 1.1;
export const WORDS_PER_STEP = 10;
/** Word count from which two, then three cards share the screen */
export const TWO_CARDS_FROM = 10;
export const THREE_CARDS_FROM = 20;
/** The screen is empty: the next card comes after this */
export const BREATH_MS = 700;
export const POINTS: Record<Grade, number> = { perfect: 100, good: 50 };

export type Mode = Direction | 'mix';
export const MODES: readonly Mode[] = ['en', 'fr', 'mix'];
export const MODE_LABEL: Record<Mode, string> = { en: 'EN → FR', fr: 'FR → EN', mix: 'Mixed' };

export const speedStep = (cleared: number): number => Math.floor(cleared / WORDS_PER_STEP);
export const fallMs = (cleared: number): number => FALL_START_MS / SPEEDUP ** speedStep(cleared);
export const maxCards = (cleared: number): number => (cleared >= THREE_CARDS_FROM ? 3 : cleared >= TWO_CARDS_FROM ? 2 : 1);

export interface Card {
  /** Unique within the run */
  id: number;
  entry: WordEntry;
  dir: Direction;
  slot: number;
  spawnAt: number;
  fallMs: number;
  answers: AnswerSet;
  /** First time this word is met in this direction */
  isNew: boolean;
}

export type WordsEvent =
  | { type: 'spawn'; card: Card }
  | { type: 'clear'; card: Card; grade: Grade; text: string; points: number; movedUp: boolean }
  | { type: 'wrong'; card: Card | null }
  | { type: 'land'; card: Card; livesLeft: number }
  | { type: 'unlock'; tier: Tier }
  | { type: 'over'; abandoned: Card[] };

export interface WordsRun {
  /** Date.now() when the run ended */
  date: number;
  mode: Mode;
  /** Highest tier unlocked when the run started */
  tier: Tier;
  perfect: number;
  good: number;
  /** Submits no card took */
  wrong: number;
  /** Words met for the first time (in the card's direction) */
  newWords: number;
  /** Right answers that raised a box */
  movedUp: number;
  points: number;
}

export const clearedOf = (r: Pick<WordsRun, 'perfect' | 'good'>): number => r.perfect + r.good;
/** Right submits over all submits; null before any */
export const accuracyOf = (r: Pick<WordsRun, 'perfect' | 'good' | 'wrong'>): number | null => {
  const n = r.perfect + r.good + r.wrong;
  return n ? clearedOf(r) / n : null;
};

export class WordsSession {
  cards: Card[] = [];
  /** Id of the focused card */
  focus: number | null = null;
  lives = LIVES;
  perfect = 0;
  good = 0;
  wrong = 0;
  newWords = 0;
  movedUp = 0;
  points = 0;
  /** The words that landed, in order */
  readonly missed: { entry: WordEntry; dir: Direction }[] = [];
  over = false;
  readonly startTier: Tier;
  private nextId = 1;
  private lastSpawnAt = -Infinity;
  private emptySince: number;
  /** Cards drawn lately, newest last */
  private readonly recent: { entry: WordEntry; dir: Direction }[] = [];
  private readonly answersIndex: AnswerIndex;

  constructor(
    private readonly vocab: Vocabulary,
    public memory: WordsMemory,
    readonly mode: Mode,
    start: number,
    private readonly random: () => number = Math.random,
    index?: AnswerIndex
  ) {
    this.startTier = memory.tier;
    this.emptySince = start;
    this.answersIndex = index ?? new AnswerIndex(vocab.entries);
  }

  get cleared(): number {
    return this.perfect + this.good;
  }

  /** 0 at the top, 1 on the floor */
  progress(card: Card, t: number): number {
    return Math.max(0, (t - card.spawnAt) / card.fallMs);
  }

  /** The card nearest the floor */
  lowest(t: number, among: readonly Card[] = this.cards): Card | null {
    let best: Card | null = null;
    for (const c of among) if (!best || this.progress(c, t) > this.progress(best, t)) best = c;
    return best;
  }

  get focused(): Card | null {
    return this.cards.find((c) => c.id === this.focus) ?? null;
  }

  /** The clock reached `t`: cards land (in the order they reach the floor), then new ones come */
  tick(t: number, date: number): WordsEvent[] {
    if (this.over) return [];
    const out: WordsEvent[] = [];
    const landing = this.cards.filter((c) => t - c.spawnAt >= c.fallMs).sort((a, b) => a.spawnAt + a.fallMs - (b.spawnAt + b.fallMs));
    for (const card of landing) {
      this.remove(card, card.spawnAt + card.fallMs, t);
      this.lives--;
      this.missed.push({ entry: card.entry, dir: card.dir });
      this.memory = recordMiss(this.memory, card.entry.id, card.dir, date);
      out.push({ type: 'land', card, livesLeft: this.lives });
      if (this.lives <= 0) {
        out.push(this.finish(date));
        return out;
      }
    }
    while (this.canSpawn(t)) {
      const card = this.spawn(t);
      if (!card) break;
      out.push({ type: 'spawn', card });
    }
    return out;
  }

  private canSpawn(t: number): boolean {
    const n = this.cards.length;
    if (n >= Math.min(SLOTS, maxCards(this.cleared))) return false;
    if (n === 0) return t >= this.emptySince + BREATH_MS;
    return t >= this.lastSpawnAt + fallMs(this.cleared) / maxCards(this.cleared);
  }

  private spawn(t: number): Card | null {
    const dir: Direction = this.mode === 'mix' ? (this.random() < 0.5 ? 'en' : 'fr') : this.mode;
    const index = this.answersIndex;
    const nearOneOf =
      (cards: readonly { entry: WordEntry; dir: Direction }[]) =>
      (e: WordEntry): boolean =>
        cards.some((c) => index.near(e, dir, c.entry, c.dir));
    const request = { entries: this.vocab.entries, memory: this.memory, dir, sameInBoth: this.mode === 'mix' ? index.sameInBoth : null, random: this.random };
    // A vocabulary smaller than the gap would run dry: only the cards on screen are kept out then
    const pick = pickWord({ ...request, excluded: nearOneOf([...this.cards, ...this.recent]) }) ?? pickWord({ ...request, excluded: nearOneOf(this.cards) });
    if (!pick) return null;
    const used = new Set(this.cards.map((c) => c.slot));
    const free = Array.from({ length: SLOTS }, (_, i) => i).filter((s) => !used.has(s));
    const slot = free[Math.floor(this.random() * free.length)]!;
    const isNew = !recordOf(this.memory, pick.entry.id, dir);
    const card: Card = { id: this.nextId++, entry: pick.entry, dir, slot, spawnAt: t, fallMs: fallMs(this.cleared), answers: this.answersIndex.answers(pick.entry, dir), isNew };
    this.cards.push(card);
    this.recent.push({ entry: pick.entry, dir });
    if (this.recent.length > REPEAT_GAP) this.recent.shift();
    if (isNew) this.newWords++;
    this.lastSpawnAt = t;
    if (this.focus === null) this.focus = card.id;
    return card;
  }

  /** Enter with `text` at `t`; with no card on screen it is no submit at all (no wrong, no accuracy lost) */
  submit(text: string, t: number, date: number): WordsEvent[] {
    if (this.over || !text.trim() || this.cards.length === 0) return [];
    let hit: { card: Card; grade: Grade; text: string } | null = null;
    for (const card of this.cards) {
      const j = judge(card.answers, text);
      if (!j) continue;
      const better = !hit || (j.grade === 'perfect' && hit.grade === 'good') || (j.grade === hit.grade && this.progress(card, t) > this.progress(hit.card, t));
      if (better) hit = { card, grade: j.grade, text: j.text };
    }
    if (!hit) {
      this.wrong++;
      return [{ type: 'wrong', card: this.focused }];
    }
    const { card, grade } = hit;
    const before = recordOf(this.memory, card.entry.id, card.dir)?.[0] ?? null;
    this.memory = recordRight(this.memory, card.entry.id, card.dir, date);
    const movedUp = recordOf(this.memory, card.entry.id, card.dir)![0] !== before;
    if (movedUp) this.movedUp++;
    if (grade === 'perfect') this.perfect++;
    else this.good++;
    const points = POINTS[grade];
    this.points += points;
    this.remove(card, t, t);
    const out: WordsEvent[] = [{ type: 'clear', card, grade, text: hit.text, points, movedUp }];
    const tier = this.memory.tier;
    this.memory = unlockTiers(this.memory, this.vocab.entries);
    if (this.memory.tier !== tier) out.push({ type: 'unlock', tier: this.memory.tier });
    return out;
  }

  /**
   * The glow for what is typed, about the focused card (null: nothing typed). With `follow` (the text
   * just changed), a text that no longer fits the focused card but fits another moves the focus
   * there (the lowest such card); after Tab it does not, or Tab could never leave a card
   */
  typed(text: string, t: number, follow = true): 'right' | 'wrong' | null {
    const f = this.focused;
    const fits = f ? onTheWay(f.answers, text) : onTheWay([], text);
    if (fits === null) return null;
    if (fits) return 'right';
    if (!follow) return 'wrong';
    const other = this.lowest(
      t,
      this.cards.filter((c) => c !== f && onTheWay(c.answers, text))
    );
    if (!other) return 'wrong';
    this.focus = other.id;
    return 'right';
  }

  /** Tab or ↓ (step 1), Shift+Tab or ↑ (step -1): the next card from left to right, round */
  moveFocus(step: 1 | -1): void {
    if (this.cards.length === 0) return;
    const order = [...this.cards].sort((a, b) => a.slot - b.slot);
    const at = order.findIndex((c) => c.id === this.focus);
    this.focus = order[(at + step + order.length) % order.length]!.id;
  }

  /** The run stops early (Esc, focus lost for good): cards on screen are abandoned, back to box 0 */
  stop(date: number): WordsEvent | null {
    return this.over ? null : this.finish(date);
  }

  private finish(date: number): WordsEvent {
    const abandoned = this.cards;
    for (const c of abandoned) this.memory = recordMiss(this.memory, c.entry.id, c.dir, date);
    this.cards = [];
    this.focus = null;
    this.over = true;
    return { type: 'over', abandoned };
  }

  private remove(card: Card, at: number, t: number): void {
    this.cards = this.cards.filter((c) => c !== card);
    if (this.cards.length === 0) {
      this.emptySince = at;
      this.focus = null;
    } else if (this.focus === card.id) this.focus = this.lowest(t)!.id;
  }

  run(date: number): WordsRun {
    return {
      date,
      mode: this.mode,
      tier: this.startTier,
      perfect: this.perfect,
      good: this.good,
      wrong: this.wrong,
      newWords: this.newWords,
      movedUp: this.movedUp,
      points: this.points,
    };
  }
}

// ----------------------------------------------------------------------------
// History: best and last runs per direction
// ----------------------------------------------------------------------------

/** Most words cleared; points break a tie */
export const bestRun = (runs: readonly WordsRun[], mode: Mode): WordsRun | null =>
  bestOf(
    runs.filter((r) => r.mode === mode),
    (r) => clearedOf(r) * 1e6 + r.points,
    false
  );

// ----------------------------------------------------------------------------
// Saved data, checked on load: a malformed run is dropped
// ----------------------------------------------------------------------------

export function parseWordsRun(raw: unknown): WordsRun | null {
  if (!isObject(raw)) return null;
  const r = raw;
  if (typeof r.date !== 'number' || !Number.isFinite(r.date)) return null;
  if (!MODES.includes(r.mode as Mode)) return null;
  if (r.tier !== 1 && r.tier !== 2 && r.tier !== 3) return null;
  const counts = ['perfect', 'good', 'wrong', 'newWords', 'movedUp', 'points'] as const;
  if (!counts.every((k) => isCount(r[k]))) return null;
  return {
    date: r.date,
    mode: r.mode as Mode,
    tier: r.tier,
    perfect: r.perfect as number,
    good: r.good as number,
    wrong: r.wrong as number,
    newWords: r.newWords as number,
    movedUp: r.movedUp as number,
    points: r.points as number,
  };
}

export const RUNS_KEY = arcadeKey('words');
export const MEMORY_KEY = arcadeKey('words.memory');

export const wordsRuns = runStore(RUNS_KEY, parseWordsRun);

const memoryStore = stateStore(MEMORY_KEY, parseMemory, initialMemory);
/** The boxes and the tier: a Map inside, a plain object in storage */
export const wordsMemory: StateStore<WordsMemory> = {
  get: () => memoryStore.get(),
  set: (m) => {
    try {
      localStorage.setItem(MEMORY_KEY, JSON.stringify(serializeMemory(m)));
      return true;
    } catch {
      return false;
    }
  },
};
