/**
 * Schema of public/arcade/words.json, the Words vocabulary.
 * The game drops malformed entries at load; this test keeps the file from shipping any,
 * so the tiers (1-300, 301-1000, 1001-2000) always hold the counts they promise.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const POS = ['noun', 'verb', 'adjective', 'adverb', 'pronoun', 'preposition', 'conjunction', 'determiner', 'number', 'interjection'];
const ARTICLES = ['le ', 'la ', "l'", 'les ', 'un ', 'une '];

interface Entry {
  id: unknown;
  rank: unknown;
  pos: unknown;
  en: unknown;
  fr: unknown;
  gender?: unknown;
}

const file = JSON.parse(readFileSync(resolve(process.cwd(), 'public/arcade/words.json'), 'utf8')) as { version: unknown; entries: Entry[] };
const entries = file.entries;
const strings = (e: Entry, k: 'en' | 'fr'): string[] => e[k] as string[];

describe('words vocabulary', () => {
  it('version 1, exactly 2000 entries', () => {
    expect(file.version).toBe(1);
    expect(Array.isArray(entries)).toBe(true);
    expect(entries).toHaveLength(2000);
  });

  it('ids are unique lowercase ascii', () => {
    const bad = entries.filter((e) => typeof e.id !== 'string' || !/^[a-z][a-z0-9_]*$/.test(e.id));
    expect(bad.map((e) => e.id)).toEqual([]);
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
  });

  it('ranks are unique and cover 1..2000', () => {
    const ranks = entries.map((e) => e.rank);
    expect(ranks.every((r) => Number.isInteger(r))).toBe(true);
    expect([...ranks].sort((a, b) => (a as number) - (b as number))).toEqual(Array.from({ length: 2000 }, (_, i) => i + 1));
  });

  it('every pos is an allowed one', () => {
    expect(entries.filter((e) => !POS.includes(e.pos as string)).map((e) => e.id)).toEqual([]);
  });

  it('en and fr are non-empty lists of trimmed, non-empty, distinct strings', () => {
    const bad: string[] = [];
    for (const e of entries) {
      for (const k of ['en', 'fr'] as const) {
        const list = e[k];
        const ok =
          Array.isArray(list) &&
          list.length > 0 &&
          list.every((a) => typeof a === 'string' && a.length > 0 && a === a.trim()) &&
          new Set(list).size === list.length;
        if (!ok) bad.push(`${String(e.id)}.${k}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('answers hold no notes: no parentheses, French in lowercase', () => {
    const bad = entries.filter(
      (e) => [...strings(e, 'en'), ...strings(e, 'fr')].some((a) => /[()[\]]/.test(a)) || strings(e, 'fr').some((a) => a !== a.toLowerCase()),
    );
    expect(bad.map((e) => e.id)).toEqual([]);
  });

  it('gender m or f on nouns, and on nouns only', () => {
    const bad = entries.filter((e) => (e.pos === 'noun' ? e.gender !== 'm' && e.gender !== 'f' : 'gender' in e));
    expect(bad.map((e) => e.id)).toEqual([]);
  });

  it('English verbs read "to eat" first and accept the bare "eat"', () => {
    const bad = entries.filter((e) => {
      if (e.pos !== 'verb') return false;
      const [head] = strings(e, 'en');
      return !head?.startsWith('to ') || !strings(e, 'en').includes(head.slice(3));
    });
    expect(bad.map((e) => e.id)).toEqual([]);
  });

  // A card shows only the bare word (en[0] or fr[0]): when two entries show the same word,
  // the player cannot tell which sense is meant, so both must accept the same answers.
  it('entries that show the same word accept the same answers', () => {
    const bad: string[] = [];
    const check = (shown: (e: Entry) => string, answers: 'en' | 'fr') => {
      const groups = new Map<string, Entry[]>();
      for (const e of entries) groups.set(shown(e), [...(groups.get(shown(e)) ?? []), e]);
      for (const [word, group] of groups) {
        const sets = group.map((e) => [...new Set(strings(e, answers).map((a) => a.toLowerCase()))].sort().join('|'));
        if (new Set(sets).size > 1) bad.push(`${word}: ${group.map((e) => String(e.id)).join(', ')}`);
      }
    };
    check((e) => (strings(e, 'en')[0] ?? '').toLowerCase(), 'fr');
    check((e) => strings(e, 'fr')[0] ?? '', 'en');
    expect(bad).toEqual([]);
  });

  it('no French noun answer starts with an article', () => {
    const bad = entries.filter((e) => e.pos === 'noun' && strings(e, 'fr').some((a) => ARTICLES.some((art) => a.startsWith(art))));
    expect(bad.map((e) => e.id)).toEqual([]);
  });
});
