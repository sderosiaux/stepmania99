import type { Vocabulary, WordEntry } from '../../../../src/arcade/words/vocab';

// Test vocabularies in the words.json schema, written here so the tests never depend on the real file.

/** Deterministic random: a fixed sequence, cycled */
export const seq =
  (...values: number[]) =>
  () => {
    const v = values.shift()!;
    values.push(v);
    return v;
  };

export const noun = (id: string, rank: number, en: string[], fr: string[], gender: 'm' | 'f'): WordEntry => ({ id, rank, pos: 'noun', en, fr, gender });
export const verb = (id: string, rank: number, en: string[], fr: string[]): WordEntry => ({ id, rank, pos: 'verb', en, fr });
export const word = (id: string, rank: number, pos: WordEntry['pos'], en: string[], fr: string[]): WordEntry => ({ id, rank, pos, en, fr });

export const HOUSE = noun('house', 1, ['house', 'home'], ['maison'], 'f');
export const EAT = verb('eat', 2, ['to eat', 'eat'], ['manger']);
export const ALWAYS = word('always', 3, 'adverb', ['always'], ['toujours']);
export const ALREADY = word('already', 4, 'adverb', ['already'], ['déjà']);
export const WATER = noun('water', 5, ['water'], ['eau'], 'f');
export const TABLE = noun('table', 6, ['table'], ['table'], 'f');
export const HEART = noun('heart', 7, ['heart'], ['cœur'], 'm');
export const TODAY = word('today', 8, 'adverb', ['today'], ["aujourd'hui"]);

/** `n` plain words in tier order: w1 → m1 (rank i), answers distinct and unaccented */
export function plain(n: number, firstRank = 100, prefix = 'w'): WordEntry[] {
  return Array.from({ length: n }, (_, i) => word(`${prefix}${i + 1}`, firstRank + i, 'adverb', [`${prefix}${i + 1}`], [`m${prefix}${i + 1}`]));
}

export const vocabOf = (entries: WordEntry[]): Vocabulary => ({ entries: [...entries].sort((a, b) => a.rank - b.rank), dropped: 0 });

/** The raw file, as the other agent writes it */
export const rawFile = (entries: unknown[]): unknown => ({ version: 1, entries });
