import { describe, expect, it, vi } from 'vitest';
import { VocabLoader, genderOf, parseEntry, parseVocabulary, pluralOf, tierOf } from '../../../../src/arcade/words/vocab';
import { rawFile } from './fixtures';

const good = { id: 'house', rank: 1, pos: 'noun', en: ['house', 'home'], fr: ['maison'], gender: 'f' };
const friend = { id: 'friend', rank: 3, pos: 'noun', en: ['friend'], fr: ['ami', 'amie'], gender: 'm', genders: ['m', 'f'] };
const advice = { id: 'advice', rank: 4, pos: 'noun', en: ['advice'], fr: ['conseil', 'conseils'], gender: 'm', genders: ['m', 'm'], plural: [false, true] };

describe('vocabulary entries', () => {
  it('reads a well-formed noun and verb', () => {
    expect(parseEntry(good)).toEqual(good);
    expect(parseEntry({ id: 'eat', rank: 2, pos: 'verb', en: ['to eat', 'eat'], fr: ['manger'] })).toEqual({ id: 'eat', rank: 2, pos: 'verb', en: ['to eat', 'eat'], fr: ['manger'] });
  });

  it.each([
    ['not an object', 'house'],
    ['an array', [good]],
    ['an uppercase id', { ...good, id: 'House' }],
    ['an id with a space', { ...good, id: 'ice cream' }],
    ['no id', { ...good, id: undefined }],
    ['rank 0', { ...good, rank: 0 }],
    ['rank 2001', { ...good, rank: 2001 }],
    ['a fractional rank', { ...good, rank: 1.5 }],
    ['an unknown part of speech', { ...good, pos: 'article' }],
    ['no English answer', { ...good, en: [] }],
    ['a blank French answer', { ...good, fr: ['maison', '  '] }],
    ['a non-string answer', { ...good, en: ['house', 3] }],
    ['answers not in a list', { ...good, fr: 'maison' }],
    ['a noun without gender', { ...good, gender: undefined }],
    ['a noun with another gender', { ...good, gender: 'n' }],
    ['two French forms and no genders', { ...friend, genders: undefined }],
    ['genders not aligned with the forms', { ...friend, genders: ['m'] }],
    ['a first gender that is not the gender', { ...friend, genders: ['f', 'f'] }],
    ['a gender that is neither m nor f', { ...friend, genders: ['m', 'x'] }],
    ['genders that are not a list', { ...friend, genders: 'mf' }],
    ['plural neither true nor a list', { ...good, plural: 'yes' }],
    ['plural false', { ...good, plural: false }],
    ['plural flags not aligned with the forms', { ...advice, plural: [true] }],
    ['plural flags that are not booleans', { ...advice, plural: [0, 1] }],
  ])('drops an entry with %s', (_, raw) => {
    expect(parseEntry(raw)).toBeNull();
  });

  it('reads the gender and the number of every French form', () => {
    const f = parseEntry(friend)!;
    expect(f).toEqual(friend);
    expect([genderOf(f, 0), genderOf(f, 1)]).toEqual(['m', 'f']);
    const a = parseEntry(advice)!;
    expect([pluralOf(a, 0), pluralOf(a, 1)]).toEqual([false, true]);
    const glasses = parseEntry({ id: 'glasses', rank: 5, pos: 'noun', en: ['glasses'], fr: ['lunettes'], gender: 'f', plural: true })!;
    expect(pluralOf(glasses, 0)).toBe(true);
    expect(pluralOf(parseEntry(good)!, 0)).toBe(false);
    // one form: genders may be left out, or say the same
    expect(genderOf(parseEntry(good)!, 0)).toBe('f');
    expect(parseEntry({ ...good, genders: ['f'] })).toEqual({ ...good, genders: ['f'] });
  });

  it('trims answers; a gender on a non-noun is ignored', () => {
    expect(parseEntry({ id: 'big', rank: 9, pos: 'adjective', en: [' big '], fr: ['grand'], gender: 'm', genders: ['m'], plural: true })).toEqual({
      id: 'big',
      rank: 9,
      pos: 'adjective',
      en: ['big'],
      fr: ['grand'],
    });
  });

  it('tiers: 1-300, 301-1000, 1001-2000', () => {
    expect([1, 300, 301, 1000, 1001, 2000].map(tierOf)).toEqual([1, 1, 2, 2, 3, 3]);
  });
});

describe('vocabulary file', () => {
  it('keeps the valid entries, sorted by rank, and counts the others', () => {
    const v = parseVocabulary(rawFile([{ ...good, id: 'b', rank: 5 }, { bad: true }, good, { ...good, rank: 7 }, { ...good, id: 'c', rank: 5 }]));
    expect(v!.entries.map((e) => [e.id, e.rank])).toEqual([
      ['house', 1],
      ['b', 5],
    ]);
    // the malformed one, the repeated id, the repeated rank
    expect(v!.dropped).toBe(3);
  });

  it('is unreadable when it is not version 1, has no list, or keeps no entry', () => {
    expect(parseVocabulary({ version: 2, entries: [good] })).toBeNull();
    expect(parseVocabulary({ version: 1 })).toBeNull();
    expect(parseVocabulary(rawFile([{ id: 'x' }]))).toBeNull();
    expect(parseVocabulary('<!doctype html>')).toBeNull();
    expect(parseVocabulary(null)).toBeNull();
  });
});

describe('vocabulary loader', () => {
  it('loads once and keeps it', async () => {
    const fetchJson = vi.fn(async () => rawFile([good]));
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
      .mockResolvedValueOnce(rawFile([good]));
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
