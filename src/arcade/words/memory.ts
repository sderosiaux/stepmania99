import { isCount, isFiniteNumber, isObject } from '../storage';
import type { Direction } from './match';
import { TIERS, tierOf, type Tier, type WordEntry } from './vocab';

// ============================================================================
// Words: the memory of each word (spec B9, Memory of words and Progression).
//
// Leitner boxes: each word has a box 0 to 5 per direction, with the date it
// was last seen. Right: up one box. Landed or abandoned (still on screen when
// the run ends): back to 0. A card is a due word 70 % of the time (the lowest
// box first, then the longest unseen) and a new word from the current tier
// 30 % of the time, so missed words come back soon and known ones rarely.
//
// Tiers unlock for good: the next one opens when 80 % of the current one sits
// at box 3 or more in at least one direction. Losing boxes later does not lock
// it again: an unlock is an event, not a live reading.
//
// Pure functions over an immutable state; the screen saves it after every
// card, so a run's learning is kept even when the run ends early.
// ============================================================================

export const MAX_BOX = 5;
/** A word counts as mastered for its tier from this box, in either direction */
export const MASTERED_BOX = 3;
/** Share of a tier mastered to open the next one */
export const UNLOCK_SHARE = 0.8;
/** Share of cards drawn from the words already met */
export const DUE_SHARE = 0.7;
/** A word is not drawn again until this many other cards have come (it would test the last 2 s, not memory). rules.ts applies it per prompt group */
export const REPEAT_GAP = 4;

/** [box, last seen (Date.now())] */
export type BoxRecord = readonly [box: number, seen: number];
export interface WordMemory {
  en?: BoxRecord;
  fr?: BoxRecord;
}
export interface WordsMemory {
  /** Highest tier unlocked */
  tier: Tier;
  words: ReadonlyMap<string, WordMemory>;
}

export const initialMemory = (): WordsMemory => ({ tier: 1, words: new Map() });

export const recordOf = (m: WordsMemory, id: string, dir: Direction): BoxRecord | undefined => m.words.get(id)?.[dir];
export const boxOf = (m: WordsMemory, id: string, dir: Direction): number | null => recordOf(m, id, dir)?.[0] ?? null;

function withRecord(m: WordsMemory, id: string, dir: Direction, rec: BoxRecord): WordsMemory {
  const words = new Map(m.words);
  words.set(id, { ...m.words.get(id), [dir]: rec });
  return { ...m, words };
}

/** Answered right: up one box (5 stays 5). A word never met counts as box 0: it goes to 1 */
export const recordRight = (m: WordsMemory, id: string, dir: Direction, date: number): WordsMemory =>
  withRecord(m, id, dir, [Math.min(MAX_BOX, (boxOf(m, id, dir) ?? 0) + 1), date]);

/** Landed or abandoned: back to box 0 */
export const recordMiss = (m: WordsMemory, id: string, dir: Direction, date: number): WordsMemory => withRecord(m, id, dir, [0, date]);

// ----------------------------------------------------------------------------
// Tiers
// ----------------------------------------------------------------------------

const bestBox = (m: WordsMemory, id: string): number => Math.max(boxOf(m, id, 'en') ?? -1, boxOf(m, id, 'fr') ?? -1);

/** Share of a tier's words at box 3+ in at least one direction (0 for an empty tier) */
export function mastery(m: WordsMemory, entries: readonly WordEntry[], tier: Tier): number {
  const mine = entries.filter((e) => tierOf(e.rank) === tier);
  if (mine.length === 0) return 0;
  return mine.filter((e) => bestBox(m, e.id) >= MASTERED_BOX).length / mine.length;
}

/** The memory with every tier its mastery now opens (one after the other) */
export function unlockTiers(m: WordsMemory, entries: readonly WordEntry[]): WordsMemory {
  let tier = m.tier;
  while (tier < TIERS.length && mastery(m, entries, tier) >= UNLOCK_SHARE) tier = (tier + 1) as Tier;
  return tier === m.tier ? m : { ...m, tier };
}

// ----------------------------------------------------------------------------
// Which word comes next
// ----------------------------------------------------------------------------

export interface PickRequest {
  entries: readonly WordEntry[];
  memory: WordsMemory;
  dir: Direction;
  /** Mixed mode: ids of the words spelled the same in both languages, skipped (AnswerIndex.sameInBoth). null otherwise */
  sameInBoth: ReadonlySet<string> | null;
  /** Kept out of this draw: rules.ts keeps out the words too close to a card on screen or to one drawn lately */
  excluded: (e: WordEntry) => boolean;
  random: () => number;
}

/** Asked only of words the tier and the record let through (most fail there): these checks cost more */
const allowed = (r: PickRequest, e: WordEntry): boolean => !r.sameInBoth?.has(e.id) && !r.excluded(e);

/** Met in this direction, in an unlocked tier: lowest box first, then the longest unseen, then the most frequent */
export function pickDue(r: PickRequest): WordEntry | null {
  let best: { e: WordEntry; rec: BoxRecord } | null = null;
  for (const e of r.entries) {
    if (tierOf(e.rank) > r.memory.tier) continue;
    const rec = recordOf(r.memory, e.id, r.dir);
    if (!rec) continue;
    const better = !best || rec[0] < best.rec[0] || (rec[0] === best.rec[0] && (rec[1] < best.rec[1] || (rec[1] === best.rec[1] && e.rank < best.e.rank)));
    if (better && allowed(r, e)) best = { e, rec };
  }
  return best?.e ?? null;
}

/** Never met in this direction: from the current tier, at random; then from the tiers below once it is all met */
export function pickNew(r: PickRequest): WordEntry | null {
  for (let tier = r.memory.tier; tier >= 1; tier--) {
    const fresh = r.entries.filter((e) => tierOf(e.rank) === tier && !recordOf(r.memory, e.id, r.dir) && allowed(r, e));
    if (fresh.length) return fresh[Math.floor(r.random() * fresh.length)]!;
  }
  return null;
}

/** The next card's word: due 70 % of the time, new 30 %; either one when the other has none left */
export function pickWord(r: PickRequest): { entry: WordEntry; isNew: boolean } | null {
  const due = r.random() < DUE_SHARE;
  const first = due ? pickDue(r) : pickNew(r);
  if (first) return { entry: first, isNew: !due };
  const other = due ? pickNew(r) : pickDue(r);
  return other ? { entry: other, isNew: due } : null;
}

// ----------------------------------------------------------------------------
// Saved memory: `{ tier, words: { id: { en?: [box, seen], fr?: [box, seen] } } }`
// A malformed word is dropped like a malformed attempt; a malformed envelope is the initial state
// ----------------------------------------------------------------------------

const isRecord = (v: unknown): v is BoxRecord => Array.isArray(v) && v.length === 2 && isCount(v[0]) && (v[0] as number) <= MAX_BOX && isFiniteNumber(v[1]) && v[1] >= 0;

function parseWord(raw: unknown): WordMemory | null {
  if (!isObject(raw)) return null;
  const out: WordMemory = {};
  for (const dir of ['en', 'fr'] as const) {
    if (raw[dir] === undefined) continue;
    if (!isRecord(raw[dir])) return null;
    const [box, seen] = raw[dir] as BoxRecord;
    out[dir] = [box, seen];
  }
  return out.en || out.fr ? out : null;
}

export function parseMemory(raw: unknown): WordsMemory | null {
  if (!isObject(raw) || !isObject(raw.words)) return null;
  if (raw.tier !== 1 && raw.tier !== 2 && raw.tier !== 3) return null;
  const words = new Map<string, WordMemory>();
  for (const [id, w] of Object.entries(raw.words)) {
    const parsed = parseWord(w);
    if (parsed) words.set(id, parsed);
  }
  return { tier: raw.tier, words };
}

/** What stateStore writes */
export const serializeMemory = (m: WordsMemory): unknown => ({ tier: m.tier, words: Object.fromEntries(m.words) });
