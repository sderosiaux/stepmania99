import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  BREATH_MS,
  FALL_START_MS,
  LIVES,
  POINTS,
  RUNS_KEY,
  SPEEDUP,
  WordsSession,
  accuracyOf,
  bestRun,
  bestWpm,
  charsOf,
  clash,
  fallMs,
  maxCards,
  parseWordsRun,
  rankLimit,
  wordsRuns,
  wpmOf,
  type Card,
  type WordsEvent,
  type WordsRun,
} from '../../../../src/arcade/words/rules';
import { clean, fold } from '../../../../src/arcade/words/match';
import { parseVocabulary, wordsOf, type Word } from '../../../../src/arcade/words/vocab';
import { plain, poolOf, seeded, seq } from './fixtures';

/** A word as the pool holds it */
const w = (text: string, rank = 1): Word => ({ text, rank, key: clean(text), bare: fold(text) });

const session = (pool: Word[], random: () => number = seq(0.3, 0.6, 0.9, 0.1)) => new WordsSession(pool, 'fr', 0, random);

/** A card put on screen by hand, to test what typing does with it */
const put = (s: WordsSession, text: string, spawnAt: number, slot = 0, fall = FALL_START_MS): Card => {
  const card: Card = { id: 100 + s.cards.length, word: w(text), slot, spawnAt, fallMs: fall };
  s.cards.push(card);
  return card;
};

/** Clears `n` cards, each the moment it shows, by typing it; returns the clock */
function clearMany(s: WordsSession, n: number, from = 0): number {
  let t = from;
  for (let i = 0; i < n; i++) {
    while (s.cards.length === 0) s.tick((t += 50));
    const c = s.lowest(t)!;
    expect(s.input(c.word.text, t)[0]!.type).toBe('clear');
  }
  return t;
}

const run = (over: Partial<WordsRun> = {}): WordsRun => ({ date: 1, lang: 'fr', perfect: 8, good: 2, wrong: 1, landed: 3, chars: 60, playMs: 60000, ...over });

describe('speed, density, rank bands', () => {
  it('cards fall faster every 10 words', () => {
    expect(fallMs(0)).toBe(FALL_START_MS);
    expect(fallMs(9)).toBe(FALL_START_MS);
    expect(fallMs(10)).toBeCloseTo(FALL_START_MS / SPEEDUP);
    expect(fallMs(25)).toBeCloseTo(FALL_START_MS / SPEEDUP ** 2);
  });

  it('one card, two from word 10, three from word 20', () => {
    expect([0, 9, 10, 19, 20, 99].map(maxCards)).toEqual([1, 1, 2, 2, 3, 3]);
  });

  it('ranks 1-300 at first, up to 1000 from word 15, up to 2000 from word 30', () => {
    expect([0, 14, 15, 29, 30, 500].map(rankLimit)).toEqual([300, 300, 1000, 1000, 2000, 2000]);
  });
});

describe('typing', () => {
  const pool = poolOf(plain(40));

  it('the first card comes after a breath, alone, falling from the top', () => {
    const s = session(pool);
    expect(s.tick(BREATH_MS - 1)).toEqual([]);
    const [e] = s.tick(BREATH_MS);
    expect(e!.type).toBe('spawn');
    const card = (e as Extract<WordsEvent, { type: 'spawn' }>).card;
    expect(card.fallMs).toBe(FALL_START_MS);
    expect(s.progress(card, BREATH_MS + FALL_START_MS / 2)).toBe(0.5);
    // one card at a time before word 10
    expect(s.tick(BREATH_MS + 5000)).toEqual([]);
  });

  it('typed exactly, the card clears at once: Perfect, full points, its letters counted', () => {
    const s = session([]);
    const card = put(s, 'fête', 0);
    expect(s.input('f', 500)).toEqual([]);
    expect(s.input('fêt', 600)).toEqual([]);
    expect(s.input(' FÊTE ', 700)).toEqual([{ type: 'clear', card, grade: 'perfect', points: POINTS.perfect }]);
    expect(s.cards).toEqual([]);
    expect([s.perfect, s.good, s.chars, s.points]).toEqual([1, 0, 4, POINTS.perfect]);
  });

  it('runs of spaces count as one, in the match and in the letters', () => {
    const s = session([]);
    put(s, 'tout le monde', 0);
    expect(s.input('tout  le  monde', 10)[0]).toMatchObject({ grade: 'perfect' });
    expect(s.chars).toBe(13);
  });

  it('an accent off does not clear by itself; Enter takes it as a Good, half points', () => {
    const s = session([]);
    const card = put(s, 'déjà', 0);
    expect(s.input('deja', 500)).toEqual([]);
    expect(s.cards).toHaveLength(1);
    expect(s.submit('deja', 500)).toEqual([{ type: 'clear', card, grade: 'good', points: POINTS.good }]);
    expect([s.perfect, s.good, s.chars, s.points]).toEqual([0, 1, 4, POINTS.good]);
    // a ligature typed open is an accent slip too
    put(s, 'cœur', 600);
    expect(s.submit('coeur', 700)[0]).toMatchObject({ grade: 'good' });
  });

  it('Enter on an exact text (a composition that ended with Enter) is a Perfect', () => {
    const s = session([]);
    put(s, 'fête', 0);
    expect(s.submit('fête', 10)[0]).toMatchObject({ grade: 'perfect' });
  });

  it('a wrong submit counts, and the cards keep falling', () => {
    const s = session([]);
    const card = put(s, 'maison', 0);
    expect(s.submit('maisn', 1000)).toEqual([{ type: 'wrong' }]);
    expect(s.submit('fête', 1000)).toEqual([{ type: 'wrong' }]);
    expect(s.wrong).toBe(2);
    expect(s.cards).toEqual([card]);
  });

  it('Enter with nothing typed or no card on screen is no submit', () => {
    const s = session([]);
    expect(s.submit('maison', 100)).toEqual([]);
    put(s, 'maison', 0);
    expect(s.submit('', 100)).toEqual([]);
    expect(s.submit('  ', 100)).toEqual([]);
    expect(s.wrong).toBe(0);
  });

  it('the glow: right and the lowest card targeted while a word starts with the text, accents folded', () => {
    const s = session([]);
    const high = put(s, 'manger', 3000, 0);
    const low = put(s, 'maison', 0, 1);
    const other = put(s, 'fête', 1000, 2);
    expect(s.aim('', 4000)).toEqual({ glow: null, target: null });
    expect(s.aim('ma', 4000)).toEqual({ glow: 'right', target: low });
    expect(s.aim('man', 4000)).toEqual({ glow: 'right', target: high });
    expect(s.aim('fe', 4000)).toEqual({ glow: 'right', target: other });
    expect(s.aim('mx', 4000)).toEqual({ glow: 'wrong', target: null });
  });

  it('the lowest is the nearest the floor, not the oldest: a faster card can pass a slower one', () => {
    const s = session([]);
    const slow = put(s, 'maison', 0, 0, 12000);
    const fast = put(s, 'manger', 2000, 1, 6000);
    // at 5 s: slow 5/12 down, fast 3/6
    expect(s.aim('ma', 5000).target).toBe(fast);
    expect(s.aim('ma', 1000).target).toBe(slow);
  });

  it('a card that lands costs a life; the third ends the run', () => {
    const s = session(pool);
    s.tick(BREATH_MS);
    const first = s.cards[0]!;
    const events = s.tick(BREATH_MS + FALL_START_MS);
    expect(events[0]).toEqual({ type: 'land', card: first, livesLeft: LIVES - 1 });
    expect(s.landed).toBe(1);
    let t = BREATH_MS + FALL_START_MS;
    const all: WordsEvent[] = [];
    while (!s.over) all.push(...s.tick((t += 100)));
    expect(all.filter((e) => e.type === 'land')).toHaveLength(2);
    expect(all.at(-1)).toEqual({ type: 'over' });
    expect(s.lives).toBe(0);
    expect(s.cards).toEqual([]);
    // nothing happens after the end
    expect(s.tick(t + 10000)).toEqual([]);
    expect(s.submit('mw1x', t)).toEqual([]);
    expect(s.input('mw1x', t)).toEqual([]);
  });

  it('from word 10 a second card follows half a fall later; from 20, a third a third of a fall later', () => {
    const s = session(pool);
    let t = clearMany(s, 10);
    while (s.cards.length === 0) s.tick((t += 10));
    const first = s.cards[0]!;
    expect(first.fallMs).toBeCloseTo(FALL_START_MS / SPEEDUP);
    const half = first.spawnAt + first.fallMs / 2;
    s.tick(half - 1);
    expect(s.cards).toHaveLength(1);
    s.tick(half);
    expect(s.cards).toHaveLength(2);
    expect(new Set(s.cards.map((c) => c.slot)).size).toBe(2);
    for (const c of [...s.cards]) s.input(c.word.text, half);
    t = clearMany(s, 8, half);
    while (s.cards.length === 0) s.tick((t += 10));
    const a = s.cards[0]!;
    s.tick(a.spawnAt + a.fallMs / 3);
    s.tick(a.spawnAt + (2 * a.fallMs) / 3);
    expect(s.cards).toHaveLength(3);
    expect(new Set(s.cards.map((c) => c.slot))).toEqual(new Set([0, 1, 2]));
  });

  it('the run: its counts, and its play time is the clock when it ended', () => {
    // words of four letters each: mw1x to mw9x
    const s = session(poolOf(plain(9)));
    let t = clearMany(s, 3);
    while (s.cards.length === 0) s.tick((t += 50));
    s.submit('nope', t);
    while (!s.over) s.tick((t += 100));
    expect(s.run(42)).toEqual({ date: 42, lang: 'fr', perfect: 3, good: 0, wrong: 1, landed: 3, chars: 3 * 4, playMs: t });
  });

  it('stopping early ends the run without a landing', () => {
    const s = session(pool);
    s.tick(BREATH_MS);
    s.stop();
    expect(s.over).toBe(true);
    expect(s.landed).toBe(0);
    expect(s.cards).toEqual([]);
  });
});

describe('the words a run draws', () => {
  it('rank bands: 1-300 first, 301-1000 from word 15, 1001-2000 from word 30', () => {
    const pool = poolOf(plain(2000));
    const s = session(pool, seeded(7));
    const seen: { cleared: number; rank: number }[] = [];
    let t = 0;
    while (s.cleared < 80) {
      for (const e of s.tick((t += 100))) if (e.type === 'spawn') seen.push({ cleared: s.cleared, rank: e.card.word.rank });
      for (const c of [...s.cards]) s.input(c.word.text, t);
    }
    const ranks = (from: number, to: number) => seen.filter((x) => x.cleared >= from && x.cleared < to).map((x) => x.rank);
    expect(Math.max(...ranks(0, 15))).toBeLessThanOrEqual(300);
    expect(Math.max(...ranks(15, 30))).toBeLessThanOrEqual(1000);
    expect(Math.max(...ranks(15, 30))).toBeGreaterThan(300);
    expect(Math.max(...ranks(30, 80))).toBeGreaterThan(1000);
  });

  it('no word twice until every word in play has come; then the pool starts over', () => {
    const pool = poolOf(plain(12));
    const s = session(pool, seeded(3));
    const shown: string[] = [];
    let t = 0;
    while (shown.length < 24) {
      for (const e of s.tick((t += 100))) if (e.type === 'spawn') shown.push(e.card.word.text);
      for (const c of [...s.cards]) s.input(c.word.text, t);
    }
    expect(new Set(shown.slice(0, 12)).size).toBe(12);
    expect(new Set(shown.slice(12, 24)).size).toBe(12);
  });

  it('a new card never clashes with one on screen: not the same word, not one that starts the other, accents aside', () => {
    const pool = ['ce', 'ceci', 'sale', 'salé', 'table', 'sur', 'sûr'].map((t, i) => w(t, i + 1));
    expect(clash(w('ce'), w('ceci'))).toBe(true);
    expect(clash(w('sale'), w('salé'))).toBe(true);
    expect(clash(w('sur'), w('sûr'))).toBe(true);
    expect(clash(w('table'), w('ceci'))).toBe(false);
    for (let i = 0; i < 50; i++) {
      const s = session(pool, seeded(i));
      put(s, 'ce', 0);
      put(s, 'salé', 0, 1);
      expect(s.pick()!.text).toMatch(/^(table|sur|sûr)$/);
    }
  });

  it('when every fresh word clashes, no card comes this time', () => {
    const s = session([w('ceci', 1), w('cela', 2)]);
    put(s, 'ce', 0);
    expect(s.pick()).toBeNull();
  });

  it('a pool smaller than the screen still deals what fits', () => {
    const s = session([w('un', 1)], seeded(1));
    let t = clearMany(s, 25);
    while (s.cards.length === 0) s.tick((t += 50));
    expect(s.cards.map((c) => c.word.text)).toEqual(['un']);
    s.tick(t + FALL_START_MS / 2);
    expect(s.cards).toHaveLength(1);
  });
});

describe('numbers', () => {
  it('words per minute: the letters of the words cleared over 5, per minute of play', () => {
    expect(wpmOf({ chars: 300, playMs: 60000 })).toBe(60);
    expect(wpmOf({ chars: 50, playMs: 30000 })).toBe(20);
    expect(wpmOf({ chars: 0, playMs: 30000 })).toBe(0);
    expect(wpmOf({ chars: 10, playMs: 0 })).toBe(0);
    expect(charsOf(w('tout  le monde'))).toBe(13);
    expect(charsOf(w('cœur'))).toBe(4);
  });

  it('accuracy: cleared over cleared, wrong submits and landed', () => {
    expect(accuracyOf({ perfect: 6, good: 2, wrong: 1, landed: 3 })).toBeCloseTo(8 / 12);
    expect(accuracyOf({ perfect: 0, good: 0, wrong: 0, landed: 3 })).toBe(0);
    expect(accuracyOf({ perfect: 0, good: 0, wrong: 0, landed: 0 })).toBeNull();
  });

  it('bests per language: most words (points break a tie), fastest words per minute', () => {
    const runs = [
      run({ date: 1, perfect: 10, good: 0, chars: 50, playMs: 60000 }),
      run({ date: 2, perfect: 6, good: 4, chars: 50, playMs: 30000 }),
      run({ date: 3, perfect: 5, good: 0, chars: 40, playMs: 10000 }),
      run({ date: 4, lang: 'en', perfect: 30, good: 0, chars: 150, playMs: 60000 }),
    ];
    expect(bestRun(runs, 'fr')!.date).toBe(1);
    expect(bestWpm(runs, 'fr')).toBe(48);
    expect(bestRun(runs, 'en')!.date).toBe(4);
    expect(bestWpm(runs, 'en')).toBe(30);
    expect(bestRun([], 'fr')).toBeNull();
    expect(bestWpm(runs.slice(3), 'fr')).toBeNull();
  });
});

describe('saved runs', () => {
  beforeEach(() => localStorage.clear());

  it('a new protocol, a new key; the translation game’s runs are not read', () => {
    expect(RUNS_KEY).toBe('sm99.arcade.words.v2');
    localStorage.setItem('sm99.arcade.words.v1', JSON.stringify([{ date: 1, mode: 'en', tier: 1, perfect: 3, good: 0, wrong: 0, newWords: 3, movedUp: 3, points: 300 }]));
    expect(wordsRuns.all()).toEqual([]);
  });

  it('round trip; malformed runs dropped', () => {
    expect(wordsRuns.add(run({ date: 2 }))).toBe(true);
    const raw = JSON.parse(localStorage.getItem(RUNS_KEY)!) as unknown[];
    localStorage.setItem(RUNS_KEY, JSON.stringify([...raw, { date: 3 }, null, run({ date: 1, lang: 'de' as never })]));
    expect(wordsRuns.all()).toEqual([run({ date: 2 })]);
  });

  it('parse keeps a well-formed run', () => {
    expect(parseWordsRun(run())).toEqual(run());
    expect(parseWordsRun({ ...run(), extra: true })).toEqual(run());
    expect(parseWordsRun(run({ perfect: 0, good: 0, chars: 0, playMs: 0 }))).toEqual(run({ perfect: 0, good: 0, chars: 0, playMs: 0 }));
  });

  it.each([
    ['not an object', 'run'],
    ['an array', [run()]],
    ['no date', { ...run(), date: undefined }],
    ['a date that is not a number', { ...run(), date: '2026-12-04' }],
    ['an infinite date', { ...run(), date: Infinity }],
    ['an unknown language', { ...run(), lang: 'de' }],
    ['the old direction field instead of a language', { ...run(), lang: undefined, mode: 'en' }],
    ['a negative count', { ...run(), wrong: -1 }],
    ['a fractional count', { ...run(), perfect: 1.5 }],
    ['a count that is a string', { ...run(), good: '2' }],
    ['no letters count', { ...run(), chars: undefined }],
    ['more landings than lives', { ...run(), landed: LIVES + 1 }],
    ['fewer letters than words cleared', { ...run(), perfect: 8, good: 2, chars: 9 }],
    ['no play time', { ...run(), playMs: undefined }],
    ['a negative play time', { ...run(), playMs: -5 }],
    ['an infinite play time', { ...run(), playMs: Infinity }],
  ])('parse rejects a run with %s', (_, raw) => {
    expect(parseWordsRun(raw)).toBeNull();
  });
});

describe('the real word list', () => {
  const vocab = parseVocabulary(JSON.parse(readFileSync(resolve(process.cwd(), 'public/arcade/words.json'), 'utf8')))!;

  it.each(['en', 'fr'] as const)('%s: each rank band brings its own words, none repeated', (lang) => {
    const pool = wordsOf(vocab, lang);
    expect(new Set(pool.map((x) => x.key)).size).toBe(pool.length);
    const band = (from: number, to: number) => pool.filter((x) => x.rank >= from && x.rank <= to).length;
    expect(band(1, 300)).toBeGreaterThan(250);
    expect(band(301, 1000)).toBeGreaterThan(600);
    expect(band(1001, 2000)).toBeGreaterThan(900);
  });

  it('English verbs show without "to"', () => {
    const en = wordsOf(vocab, 'en');
    expect(en.filter((x) => /^to /i.test(x.text))).toEqual([]);
    expect(en.map((x) => x.text)).toContain('eat');
    expect(en.map((x) => x.text)).toContain('be able to');
  });

  it.each(['en', 'fr'] as const)('%s: every word can be typed: letters, accents, spaces, apostrophes, hyphens', (lang) => {
    const odd = wordsOf(vocab, lang).filter((x) => !/^[\p{L}][\p{L} '-]*$/u.test(x.text) || x.text !== x.text.trim() || /\s{2}/.test(x.text));
    expect(odd.map((x) => x.text)).toEqual([]);
  });

  it('a long run with the real words never puts two clashing cards on screen', () => {
    const s = new WordsSession(wordsOf(vocab, 'fr'), 'fr', 0, seeded(11));
    let t = 0;
    while (s.cleared < 120 && !s.over) {
      s.tick((t += 100));
      const cards = s.cards;
      for (const a of cards) for (const b of cards) if (a !== b) expect(clash(a.word, b.word), `${a.word.text} / ${b.word.text}`).toBe(false);
      // clear the lowest only once the screen is full: three cards share it
      if (cards.length >= maxCards(s.cleared)) s.input(s.lowest(t)!.word.text, t);
    }
    expect(s.cleared).toBe(120);
  });
});

