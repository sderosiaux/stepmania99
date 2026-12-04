import { arcadeKey, isCount, isFiniteNumber, isObject, runStore } from '../storage';
import { bestOf } from '../history';
import { clean, exact, loose, onTheWay } from './match';
import type { Lang, Word } from './vocab';

// ============================================================================
// Words: one run (spec B9, Rules, Failure, Numbers).
//
// Cards fall in three slots, each with one word of the run's language. The
// text typed so far is checked on every change: equal to a card's word, that
// card clears at once (Perfect). Enter submits the text: the same letters
// with an accent off clear the card as a Good; anything else is a wrong
// submit, and the cards keep falling. A card that lands costs one of 3
// lives. Every 10 words cleared the cards fall faster; two can be on screen
// from word 10, three from word 20.
//
// The run draws from the most frequent words first: ranks 1-300, then
// 301-1000 join from word 15 and 1001-2000 from word 30, so rarer and
// longer words come as the run goes on. No word comes twice before every
// word in play has come once, and a new card never clashes with one on
// screen (the same word, or one that starts the other).
//
// Driven by explicit times on the game's own clock (ms, stopped while
// paused) and a seeded random, so tests replay any run. Card positions
// follow frame time; what is judged is spelling, never timing.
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
export type Grade = 'perfect' | 'good';
export const POINTS: Record<Grade, number> = { perfect: 100, good: 50 };
/** The ranks in play, by words cleared: the rarer words join as the run goes on */
export const RANK_BANDS: readonly { from: number; upTo: number }[] = [
  { from: 0, upTo: 300 },
  { from: 15, upTo: 1000 },
  { from: 30, upTo: 2000 },
];
/** Words per minute count 5 characters as a word, as typing tests do */
export const CHARS_PER_WORD = 5;

export const LANGS: readonly Lang[] = ['en', 'fr'];
export const LANG_LABEL: Record<Lang, string> = { en: 'English', fr: 'Français' };
export const LANG_CODE: Record<Lang, string> = { en: 'EN', fr: 'FR' };

export const speedStep = (cleared: number): number => Math.floor(cleared / WORDS_PER_STEP);
export const fallMs = (cleared: number): number => FALL_START_MS / SPEEDUP ** speedStep(cleared);
export const maxCards = (cleared: number): number => (cleared >= THREE_CARDS_FROM ? 3 : cleared >= TWO_CARDS_FROM ? 2 : 1);
/** The highest rank in play after `cleared` words */
export const rankLimit = (cleared: number): number => RANK_BANDS.filter((b) => cleared >= b.from).at(-1)!.upTo;

export interface Card {
  /** Unique within the run */
  id: number;
  word: Word;
  slot: number;
  spawnAt: number;
  fallMs: number;
}

export type WordsEvent =
  | { type: 'spawn'; card: Card }
  | { type: 'clear'; card: Card; grade: Grade; points: number }
  | { type: 'wrong' }
  | { type: 'land'; card: Card; livesLeft: number }
  | { type: 'over' };

/** What the glow says about the text typed so far, and the card it points at */
export interface Aim {
  /** null: nothing typed */
  glow: 'right' | 'wrong' | null;
  target: Card | null;
}

export interface WordsRun {
  /** Date.now() when the run ended */
  date: number;
  lang: Lang;
  perfect: number;
  good: number;
  /** Submits no card took */
  wrong: number;
  /** Cards that reached the floor */
  landed: number;
  /** Characters of the words cleared */
  chars: number;
  /** Time in play, pauses excluded */
  playMs: number;
}

export const clearedOf = (r: Pick<WordsRun, 'perfect' | 'good'>): number => r.perfect + r.good;
export const pointsOf = (r: Pick<WordsRun, 'perfect' | 'good'>): number => r.perfect * POINTS.perfect + r.good * POINTS.good;
/** Characters of the words cleared over 5, per minute of play; 0 before any play */
export const wpmOf = (r: Pick<WordsRun, 'chars' | 'playMs'>): number => (r.playMs > 0 ? r.chars / CHARS_PER_WORD / (r.playMs / 60000) : 0);
/** Cleared over everything the run asked: cleared, wrong submits, landed; null before any */
export const accuracyOf = (r: Pick<WordsRun, 'perfect' | 'good' | 'wrong' | 'landed'>): number | null => {
  const n = clearedOf(r) + r.wrong + r.landed;
  return n ? clearedOf(r) / n : null;
};
/** Characters a cleared word counts for: as shown, its spaces as one */
export const charsOf = (w: Word): number => [...w.key].length;

/**
 * Two words that must not share the screen: one is the other, or starts it, accents folded. Typing "ce"
 * would clear "ce" on the way to "ceci", and "sale" and "salé" would take each other's Enter
 */
export const clash = (a: Word, b: Word): boolean => a.bare.startsWith(b.bare) || b.bare.startsWith(a.bare);

export class WordsSession {
  cards: Card[] = [];
  lives = LIVES;
  perfect = 0;
  good = 0;
  wrong = 0;
  landed = 0;
  chars = 0;
  over = false;
  /** The latest time the run was told about: its play time */
  clock: number;
  private nextId = 1;
  private lastSpawnAt = -Infinity;
  private emptySince: number;
  /** Keys of the words shown since the pool last started over */
  private used = new Set<string>();

  constructor(
    /** The language's words, by rank */
    private readonly pool: readonly Word[],
    readonly lang: Lang,
    start: number,
    private readonly random: () => number = Math.random
  ) {
    this.emptySince = start;
    this.clock = start;
  }

  get cleared(): number {
    return this.perfect + this.good;
  }

  get points(): number {
    return pointsOf(this);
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

  /** The clock reached `t`: cards land (in the order they reach the floor), then new ones come */
  tick(t: number): WordsEvent[] {
    if (this.over) return [];
    this.clock = Math.max(this.clock, t);
    const out: WordsEvent[] = [];
    const landing = this.cards.filter((c) => t - c.spawnAt >= c.fallMs).sort((a, b) => a.spawnAt + a.fallMs - (b.spawnAt + b.fallMs));
    for (const card of landing) {
      this.remove(card, card.spawnAt + card.fallMs);
      this.lives--;
      this.landed++;
      out.push({ type: 'land', card, livesLeft: this.lives });
      if (this.lives <= 0) {
        out.push(this.finish());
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

  /**
   * The next word: one of the words in play not shown yet (all of them shown: the pool starts over), never
   * one that clashes with a card on screen. None fits: no card this time, the next tick tries again
   */
  pick(): Word | null {
    const limit = rankLimit(this.cleared);
    const inPlay = this.pool.filter((w) => w.rank <= limit);
    let fresh = inPlay.filter((w) => !this.used.has(w.key));
    if (fresh.length === 0) {
      this.used = new Set(this.cards.map((c) => c.word.key));
      fresh = inPlay.filter((w) => !this.used.has(w.key));
    }
    const fits = fresh.filter((w) => !this.cards.some((c) => clash(c.word, w)));
    if (fits.length === 0) return null;
    return fits[Math.floor(this.random() * fits.length)]!;
  }

  private spawn(t: number): Card | null {
    const word = this.pick();
    if (!word) return null;
    const used = new Set(this.cards.map((c) => c.slot));
    const free = Array.from({ length: SLOTS }, (_, i) => i).filter((s) => !used.has(s));
    const slot = free[Math.floor(this.random() * free.length)]!;
    const card: Card = { id: this.nextId++, word, slot, spawnAt: t, fallMs: fallMs(this.cleared) };
    this.cards.push(card);
    this.used.add(word.key);
    this.lastSpawnAt = t;
    return card;
  }

  /** The text changed to `text` at `t`: typed exactly, a card's word clears it at once */
  input(text: string, t: number): WordsEvent[] {
    if (this.over) return [];
    const card = this.cards.find((c) => exact(text, c.word.text));
    return card ? this.clear(card, 'perfect', t) : [];
  }

  /**
   * Enter with `text` at `t`: exact is Perfect, accents off is Good (the lowest such card), anything else is
   * wrong. Nothing typed, or no card on screen: no submit at all (no wrong, no accuracy lost)
   */
  submit(text: string, t: number): WordsEvent[] {
    if (this.over || clean(text) === '' || this.cards.length === 0) return [];
    const perfect = this.cards.find((c) => exact(text, c.word.text));
    if (perfect) return this.clear(perfect, 'perfect', t);
    const good = this.lowest(
      t,
      this.cards.filter((c) => loose(text, c.word.text))
    );
    if (good) return this.clear(good, 'good', t);
    this.wrong++;
    return [{ type: 'wrong' }];
  }

  /** The glow: right while a card's word starts with the text (accents folded), the lowest such card targeted */
  aim(text: string, t: number): Aim {
    if (clean(text) === '') return { glow: null, target: null };
    const target = this.lowest(
      t,
      this.cards.filter((c) => onTheWay(text, c.word.text))
    );
    return { glow: target ? 'right' : 'wrong', target };
  }

  /** The run stops early (Esc twice, the game left): nothing more happens, the run is not saved */
  stop(): void {
    if (!this.over) this.finish();
  }

  private clear(card: Card, grade: Grade, t: number): WordsEvent[] {
    this.clock = Math.max(this.clock, t);
    if (grade === 'perfect') this.perfect++;
    else this.good++;
    this.chars += charsOf(card.word);
    this.remove(card, t);
    return [{ type: 'clear', card, grade, points: POINTS[grade] }];
  }

  private finish(): WordsEvent {
    this.cards = [];
    this.over = true;
    return { type: 'over' };
  }

  private remove(card: Card, at: number): void {
    this.cards = this.cards.filter((c) => c !== card);
    if (this.cards.length === 0) this.emptySince = at;
  }

  run(date: number): WordsRun {
    return {
      date,
      lang: this.lang,
      perfect: this.perfect,
      good: this.good,
      wrong: this.wrong,
      landed: this.landed,
      chars: this.chars,
      playMs: this.clock,
    };
  }
}

// ----------------------------------------------------------------------------
// History: per language, the best words, the best WPM, the last runs
// ----------------------------------------------------------------------------

/** Most words cleared; points break a tie */
export const bestRun = (runs: readonly WordsRun[], lang: Lang): WordsRun | null =>
  bestOf(
    runs.filter((r) => r.lang === lang),
    (r) => clearedOf(r) * 1e6 + pointsOf(r),
    false
  );

/** The best words per minute in a language, rounded; null before any run */
export function bestWpm(runs: readonly WordsRun[], lang: Lang): number | null {
  const best = bestOf(
    runs.filter((r) => r.lang === lang),
    wpmOf,
    false
  );
  return best ? Math.round(wpmOf(best)) : null;
}

// ----------------------------------------------------------------------------
// Saved data, checked on load: a malformed run is dropped
// ----------------------------------------------------------------------------

export function parseWordsRun(raw: unknown): WordsRun | null {
  if (!isObject(raw)) return null;
  const r = raw;
  if (!isFiniteNumber(r.date)) return null;
  if (!LANGS.includes(r.lang as Lang)) return null;
  const counts = ['perfect', 'good', 'wrong', 'landed', 'chars'] as const;
  if (!counts.every((k) => isCount(r[k]))) return null;
  const run: WordsRun = {
    date: r.date,
    lang: r.lang as Lang,
    perfect: r.perfect as number,
    good: r.good as number,
    wrong: r.wrong as number,
    landed: r.landed as number,
    chars: r.chars as number,
    playMs: r.playMs as number,
  };
  if (!isFiniteNumber(run.playMs) || run.playMs < 0) return null;
  // A run ends when its lives are gone: no more landings than lives. Every word cleared has a letter
  if (run.landed > LIVES || run.chars < clearedOf(run)) return null;
  return run;
}

/** Version 2: the typing game. Version 1 held the translation game's runs, a protocol no longer read */
export const RUNS_KEY = arcadeKey('words', 2);

export const wordsRuns = runStore(RUNS_KEY, parseWordsRun);
