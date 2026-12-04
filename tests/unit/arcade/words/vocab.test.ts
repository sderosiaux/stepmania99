/**
 * Schema of public/arcade/words.json, the Words vocabulary.
 * The game drops malformed entries at load; this test keeps the file from shipping any,
 * so the tiers (1-300, 301-1000, 1001-2000) always hold the counts they promise.
 * It also keeps what a card accepts true to what the card shows: its word and part of speech.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AnswerIndex, cardKey, fold, judge, type Direction } from '../../../../src/arcade/words/match';
import { genderOf, parseEntry, pluralOf, type WordEntry } from '../../../../src/arcade/words/vocab';

const POS = ['noun', 'verb', 'adjective', 'adverb', 'pronoun', 'preposition', 'conjunction', 'determiner', 'number', 'interjection'];
const ARTICLES = ['le ', 'la ', "l'", 'les ', 'un ', 'une '];

interface Entry {
  id: unknown;
  rank: unknown;
  pos: unknown;
  en: unknown;
  fr: unknown;
  gender?: unknown;
  genders?: unknown;
  plural?: unknown;
}

const file = JSON.parse(readFileSync(resolve(process.cwd(), 'public/arcade/words.json'), 'utf8')) as { version: unknown; entries: Entry[] };
const entries = file.entries;
const strings = (e: Entry, k: 'en' | 'fr'): string[] => e[k] as string[];
/** The entries as the game reads them (every one parses: see 'the game keeps every entry') */
const parsed = entries.map((e) => parseEntry(e)).filter((e): e is WordEntry => e !== null);
const byId = new Map(parsed.map((e) => [e.id, e]));
const index = new AnswerIndex(parsed);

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

  it('the game keeps every entry', () => {
    expect(parsed).toHaveLength(2000);
  });

  it('gender, genders and plural on nouns only; gender m or f on every noun', () => {
    const bad = entries.filter((e) => (e.pos === 'noun' ? e.gender !== 'm' && e.gender !== 'f' : 'gender' in e || 'genders' in e || 'plural' in e));
    expect(bad.map((e) => e.id)).toEqual([]);
  });

  it('a noun with more than one French form gives the gender of each, the first being its gender', () => {
    const bad = entries.filter((e) => {
      if (e.pos !== 'noun' || strings(e, 'fr').length === 1) return false;
      const g = e.genders;
      return !Array.isArray(g) || g.length !== strings(e, 'fr').length || g.some((x) => x !== 'm' && x !== 'f') || g[0] !== e.gender;
    });
    expect(bad.map((e) => e.id)).toEqual([]);
  });

  it('two spellings of one word (coeur, cœur) have one gender', () => {
    const bad = parsed.filter((e) => e.pos === 'noun' && e.fr.some((f, i) => e.fr.some((o, j) => j > i && fold(o) === fold(f) && genderOf(e, i) !== genderOf(e, j))));
    expect(bad.map((e) => e.id)).toEqual([]);
  });

  it('plural is true (every form plural) or one flag per form, mixing both', () => {
    const bad = entries.filter((e) => {
      if (!('plural' in e)) return false;
      const p = e.plural;
      if (p === true) return false;
      return !Array.isArray(p) || p.length !== strings(e, 'fr').length || !p.every((x) => typeof x === 'boolean') || p.every(Boolean) || !p.some(Boolean);
    });
    expect(bad.map((e) => e.id)).toEqual([]);
  });

  it('nouns plural in French are marked so, form by form', () => {
    const plural = (id: string, form: string): boolean => {
      const e = byId.get(id)!;
      return pluralOf(e, e.fr.indexOf(form));
    };
    for (const [id, form] of [
      ['glasses', 'lunettes'],
      ['clothes', 'vêtements'],
      ['scissors', 'ciseaux'],
      ['fries', 'frites'],
      ['business', 'affaires'],
      ['stuff', 'affaires'],
      ['seafood', 'fruits de mer'],
      ['advice', 'conseils'],
      ['stairs', 'escaliers'],
    ])
      expect(plural(id!, form!), `${id} ${form}`).toBe(true);
    for (const [id, form] of [
      ['business', 'entreprise'],
      ['advice', 'conseil'],
      ['stairs', 'escalier'],
      ['country', 'pays'],
      ['price', 'prix'],
      ['mouse', 'souris'],
    ])
      expect(plural(id!, form!), `${id} ${form}`).toBe(false);
  });

  it('second forms carry their own gender', () => {
    const gender = (id: string, form: string) => {
      const e = byId.get(id)!;
      return genderOf(e, e.fr.indexOf(form));
    };
    expect(gender('friend', 'amie')).toBe('f');
    expect(gender('friend', 'copain')).toBe('m');
    expect(gender('heart', 'coeur')).toBe('m');
    expect(gender('sister', 'soeur')).toBe('f');
    expect(gender('customer', 'cliente')).toBe('f');
    expect(gender('game', 'partie')).toBe('f');
    expect(gender('way', 'chemin')).toBe('m');
    expect(gender('post_office', 'poste')).toBe('f');
    expect(gender('job', 'poste')).toBe('m');
  });

  it('English verbs read "to eat" first and accept the bare "eat"', () => {
    const bad = entries.filter((e) => {
      if (e.pos !== 'verb') return false;
      const [head] = strings(e, 'en');
      return !head?.startsWith('to ') || !strings(e, 'en').includes(head.slice(3));
    });
    expect(bad.map((e) => e.id)).toEqual([]);
  });

  // A card shows its word, its part of speech, and on FR→EN nouns the gender: entries that show the
  // same card (the key the game groups answers by) must accept the same answers, or the card would take
  // one entry's answers under the other's id. Entries showing the same word as another part of speech
  // are another card: "light" the noun and "light" the adjective keep apart.
  it('entries that show the same card accept the same answers', () => {
    const bad: string[] = [];
    const answers = (e: WordEntry, dir: Direction): string =>
      [...new Set(dir === 'en' ? e.fr.map((f, i) => `${f}:${genderOf(e, i) ?? ''}${pluralOf(e, i) ? ':pl' : ''}`) : e.en.map((a) => a.toLowerCase()))].sort().join('|');
    for (const dir of ['en', 'fr'] as const) {
      const groups = new Map<string, WordEntry[]>();
      for (const e of parsed) groups.set(cardKey(e, dir), [...(groups.get(cardKey(e, dir)) ?? []), e]);
      for (const [key, group] of groups) if (new Set(group.map((e) => answers(e, dir))).size > 1) bad.push(`${key}: ${group.map((e) => e.id).join(', ')}`);
    }
    expect(bad).toEqual([]);
  });

  // The second pass once made entries sharing a shown word accept each other's answers across parts of
  // speech; these were among them, or came with the same mistake
  it.each([
    ['light_noun', 'en', 'légère'],
    ['light_noun', 'en', 'la légère'],
    ['light_adj', 'en', 'lumière'],
    ['kind_noun', 'en', 'gentil'],
    ['kind_adj', 'en', 'sorte'],
    ['right_noun', 'en', 'bonne'],
    ['right_noun', 'en', 'juste'],
    ['about_adv', 'en', 'sur'],
    ['about_prep', 'en', 'environ'],
    ['so_adv', 'en', 'donc'],
    ['so_conj', 'en', 'tellement'],
    ['second_noun', 'en', 'deuxième'],
    ['can', 'fr', 'power'],
    ['power', 'fr', 'can'],
    ['his', 'fr', 'sound'],
    ['sound', 'fr', 'his'],
    ['person', 'fr', 'nobody'],
    ['nobody', 'fr', 'person'],
    ['death', 'fr', 'dead'],
    ['dead', 'fr', 'death'],
    ['smile_noun', 'fr', 'to smile'],
    ['health', 'fr', 'cheers'],
    ['cheers', 'fr', 'health'],
    ['flat', 'fr', 'dish'],
    ['dish', 'fr', 'flat'],
    ['personal', 'fr', 'staff'],
    ['staff', 'fr', 'personal'],
    ['public', 'fr', 'audience'],
    ['married', 'fr', 'groom'],
    ['groom', 'fr', 'married'],
    ['foreign', 'fr', 'foreigner'],
    ['foreigner', 'fr', 'foreign'],
    ['unknown', 'fr', 'stranger'],
    ['stranger', 'fr', 'unknown'],
    ['high', 'fr', 'top'],
    ['top', 'fr', 'high'],
    ['not', 'fr', 'step'],
    ['ready', 'fr', 'loan'],
    ['badly', 'fr', 'evil'],
    ['badly', 'fr', 'harm'],
    ['straight', 'fr', 'law'],
    ['nine', 'fr', 'new'],
    ['their', 'fr', 'them'],
    ['if', 'fr', 'so'],
    ['east', 'fr', 'is'],
    ['all', 'fr', 'everything'],
    ['tower', 'fr', 'turn'],
    ['wave', 'fr', 'vague'],
  ] as const)('%s (%s) does not accept "%s"', (id, dir, typed) => {
    expect(judge(index.answers(byId.get(id)!, dir), typed)).toBeNull();
  });

  it('a word keeps every sense of its own part of speech', () => {
    // "temps" the noun is time and weather; "encore" the adverb is still and again
    expect(judge(index.answers(byId.get('time')!, 'fr'), 'weather')!.grade).toBe('perfect');
    expect(judge(index.answers(byId.get('still')!, 'fr'), 'again')!.grade).toBe('perfect');
    expect(judge(index.answers(byId.get('right_noun')!, 'en'), 'le droit')!.grade).toBe('perfect');
    expect(judge(index.answers(byId.get('right_noun')!, 'en'), 'la droite')!.grade).toBe('perfect');
  });

  it('no French noun answer starts with an article', () => {
    const bad = entries.filter((e) => e.pos === 'noun' && strings(e, 'fr').some((a) => ARTICLES.some((art) => a.startsWith(art))));
    expect(bad.map((e) => e.id)).toEqual([]);
  });
});
