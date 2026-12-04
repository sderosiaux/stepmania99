import { wordsOf, type Lang, type Vocabulary, type Word, type WordEntry } from '../../../../src/arcade/words/vocab';

// Test word lists in the words.json schema (the fields the game reads), written here so the tests never
// depend on the real file.

/** Deterministic random: a fixed sequence, cycled */
export const seq =
  (...values: number[]) =>
  () => {
    const v = values.shift()!;
    values.push(v);
    return v;
  };

/** A seeded random (mulberry32): long runs that replay exactly */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const entry = (id: string, rank: number, en: string[], fr: string[]): WordEntry => ({ id, rank, en, fr });

export const vocabOf = (entries: WordEntry[]): Vocabulary => ({ entries: [...entries].sort((a, b) => a.rank - b.rank), dropped: 0 });

/** `n` entries from rank `firstRank`: "w1" in English, "m1" in French; none starts another */
export function plain(n: number, firstRank = 1, prefix = 'w'): WordEntry[] {
  return Array.from({ length: n }, (_, i) => entry(`${prefix}${i + 1}`, firstRank + i, [`${prefix}${i + 1}x`], [`m${prefix}${i + 1}x`]));
}

/** The words of a language from entries */
export const poolOf = (entries: WordEntry[], lang: Lang = 'fr'): Word[] => wordsOf(vocabOf(entries), lang);

/** The raw file, as it is written */
export const rawFile = (entries: unknown[]): unknown => ({ version: 1, entries });
