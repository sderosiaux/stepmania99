import { describe, expect, it, vi } from 'vitest';
import { VocabLoader, englishWord, parseEntry, parseVocabulary, wordsOf } from '../../../../src/arcade/words/vocab';
import { entry, rawFile, vocabOf } from './fixtures';

const house = { id: 'house', rank: 1, pos: 'noun', en: ['house', 'home'], fr: ['maison'], gender: 'f' };

describe('word list entries', () => {
  it('keeps what the game shows: id, rank, the English and French words', () => {
    expect(parseEntry(house)).toEqual({ id: 'house', rank: 1, en: ['house', 'home'], fr: ['maison'] });
    expect(parseEntry({ id: 'eat', rank: 2, en: ['to eat', 'eat'], fr: ['manger'] })).toEqual({ id: 'eat', rank: 2, en: ['to eat', 'eat'], fr: ['manger'] });
  });

  it('trims the words; fields it does not show are not read, so they cannot drop an entry', () => {
    expect(parseEntry({ id: 'big', rank: 9, pos: 'whatever', en: [' big '], fr: ['grand'], gender: 'x', plural: 'yes' })).toEqual({ id: 'big', rank: 9, en: ['big'], fr: ['grand'] });
  });

  it.each([
    ['not an object', 'house'],
    ['an array', [house]],
    ['an uppercase id', { ...house, id: 'House' }],
    ['an id with a space', { ...house, id: 'ice cream' }],
    ['no id', { ...house, id: undefined }],
    ['rank 0', { ...house, rank: 0 }],
    ['rank 2001', { ...house, rank: 2001 }],
    ['a fractional rank', { ...house, rank: 1.5 }],
    ['no English word', { ...house, en: [] }],
    ['a blank French word', { ...house, fr: ['  ', 'maison'] }],
    ['a word that is not a string', { ...house, en: ['house', 3] }],
    ['words not in a list', { ...house, fr: 'maison' }],
  ])('drops an entry with %s', (_, raw) => {
    expect(parseEntry(raw)).toBeNull();
  });
});

describe('word list file', () => {
  it('keeps the valid entries, sorted by rank, and counts the others', () => {
    const v = parseVocabulary(rawFile([{ ...house, id: 'b', rank: 5 }, { bad: true }, house, { ...house, rank: 7 }, { ...house, id: 'c', rank: 5 }]));
    expect(v!.entries.map((e) => [e.id, e.rank])).toEqual([
      ['house', 1],
      ['b', 5],
    ]);
    // the malformed one, the repeated id, the repeated rank
    expect(v!.dropped).toBe(3);
  });

  it('is unreadable when it is not version 1, has no list, or keeps no entry', () => {
    expect(parseVocabulary({ version: 2, entries: [house] })).toBeNull();
    expect(parseVocabulary({ version: 1 })).toBeNull();
    expect(parseVocabulary(rawFile([{ id: 'x' }]))).toBeNull();
    expect(parseVocabulary('<!doctype html>')).toBeNull();
    expect(parseVocabulary(null)).toBeNull();
  });
});

describe('the words of a language', () => {
  it('English shows the headword without its "to "; French shows fr[0]', () => {
    expect(englishWord('to eat')).toBe('eat');
    expect(englishWord('To  be able to')).toBe('be able to');
    expect(englishWord('today')).toBe('today');
    expect(englishWord('tomato')).toBe('tomato');
    // the preposition itself stays
    expect(englishWord('to')).toBe('to');
    const v = vocabOf([entry('eat', 2, ['to eat', 'eat'], ['manger']), entry('house', 1, ['house', 'home'], ['maison', 'domicile'])]);
    expect(wordsOf(v, 'en').map((w) => w.text)).toEqual(['house', 'eat']);
    expect(wordsOf(v, 'fr').map((w) => w.text)).toEqual(['maison', 'manger']);
  });

  it('a word met again further down the list is skipped: the most frequent entry keeps it', () => {
    const v = vocabOf([entry('light_noun', 10, ['light'], ['lumière']), entry('light_adj', 20, ['light'], ['léger']), entry('light_other', 30, ['LIGHT '], ['clair']), entry('table', 40, ['table'], ['table'])]);
    expect(wordsOf(v, 'en').map((w) => [w.text, w.rank])).toEqual([
      ['light', 10],
      ['table', 40],
    ]);
    expect(wordsOf(v, 'fr').map((w) => w.text)).toEqual(['lumière', 'léger', 'clair', 'table']);
  });

  it('each word carries its key and its folded form', () => {
    const [w] = wordsOf(vocabOf([entry('party', 1, ['party'], ['Fête'])]), 'fr');
    expect(w).toEqual({ text: 'Fête', rank: 1, key: 'fête', bare: 'fete' });
  });
});

describe('word list loader', () => {
  it('loads once and keeps it', async () => {
    const fetchJson = vi.fn(async () => rawFile([house]));
    const loader = new VocabLoader('/w.json', fetchJson);
    expect(loader.state.kind).toBe('idle');
    const [a, b] = await Promise.all([loader.load(), loader.load()]);
    expect(a).toBe(b);
    expect(fetchJson).toHaveBeenCalledTimes(1);
    expect(loader.state).toEqual({ kind: 'ready', vocab: a });
    await loader.load();
    expect(fetchJson).toHaveBeenCalledTimes(1);
  });

  it('a network error or a malformed file leaves it failed; the next load tries again', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchJson = vi
      .fn<(url: string) => Promise<unknown>>()
      .mockRejectedValueOnce(new Error('404'))
      .mockResolvedValueOnce({ version: 1, entries: 'nope' })
      .mockResolvedValueOnce(rawFile([house]));
    const loader = new VocabLoader('/w.json', fetchJson);
    expect(await loader.load()).toBeNull();
    expect(loader.state.kind).toBe('failed');
    expect(await loader.load()).toBeNull();
    expect(loader.state.kind).toBe('failed');
    expect((await loader.load())!.entries).toHaveLength(1);
    expect(loader.state.kind).toBe('ready');
    warn.mockRestore();
  });
});
