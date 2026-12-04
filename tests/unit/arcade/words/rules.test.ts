import { beforeEach, describe, expect, it } from 'vitest';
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
  fallMs,
  maxCards,
  parseWordsRun,
  wordsMemory,
  wordsRuns,
  type Card,
  type WordsEvent,
  type WordsRun,
} from '../../../../src/arcade/words/rules';
import { boxOf, initialMemory, recordRight, type WordsMemory } from '../../../../src/arcade/words/memory';
import { REPEAT_GAP } from '../../../../src/arcade/words/memory';
import { ALREADY, HOUSE, TABLE, noun, plain, seq, vocabOf, word } from './fixtures';
import type { WordEntry } from '../../../../src/arcade/words/vocab';
import { AnswerIndex } from '../../../../src/arcade/words/match';

/** A seeded random (mulberry32): long runs that replay exactly */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Answer of a plain() word in a direction */
const answerOf = (c: Card): string => (c.dir === 'en' ? c.entry.fr[0]! : c.entry.en[0]!);

function session(entries: WordEntry[], over: { memory?: WordsMemory; mode?: 'en' | 'fr' | 'mix'; random?: () => number } = {}) {
  return new WordsSession(vocabOf(entries), over.memory ?? initialMemory(), over.mode ?? 'en', 0, over.random ?? seq(0.3, 0.6, 0.9, 0.1));
}

/** Clears `n` cards, each the moment it shows; returns the clock */
function clearMany(s: WordsSession, n: number, from = 0): number {
  let t = from;
  for (let i = 0; i < n; i++) {
    while (s.cards.length === 0) s.tick((t += 50), 1);
    const c = s.lowest(t)!;
    expect(s.submit(answerOf(c), t, 1)[0]!.type).toBe('clear');
  }
  return t;
}

describe('speed and density', () => {
  it('cards fall faster every 10 words', () => {
    expect(fallMs(0)).toBe(FALL_START_MS);
    expect(fallMs(9)).toBe(FALL_START_MS);
    expect(fallMs(10)).toBeCloseTo(FALL_START_MS / SPEEDUP);
    expect(fallMs(25)).toBeCloseTo(FALL_START_MS / SPEEDUP ** 2);
  });

  it('one card, two from word 10, three from word 20', () => {
    expect([0, 9, 10, 19, 20, 99].map(maxCards)).toEqual([1, 1, 2, 2, 3, 3]);
  });
});

describe('a run', () => {
  const entries = plain(40, 1);

  it('the first card comes after a breath, alone, focused, falling from the top', () => {
    const s = session(entries);
    expect(s.tick(BREATH_MS - 1, 1)).toEqual([]);
    const [e] = s.tick(BREATH_MS, 1);
    expect(e!.type).toBe('spawn');
    const card = (e as Extract<WordsEvent, { type: 'spawn' }>).card;
    expect(card.fallMs).toBe(FALL_START_MS);
    expect(card.isNew).toBe(true);
    expect(s.focus).toBe(card.id);
    expect(s.progress(card, BREATH_MS + FALL_START_MS / 2)).toBe(0.5);
    // one card at a time before word 10
    expect(s.tick(BREATH_MS + 5000, 1)).toEqual([]);
  });

  it('a Perfect clears the card, scores full points, moves its box up', () => {
    const s = session(entries);
    s.tick(BREATH_MS, 1);
    const card = s.cards[0]!;
    const [e] = s.submit(answerOf(card).toUpperCase() + ' ', 1000, 77);
    expect(e).toMatchObject({ type: 'clear', grade: 'perfect', points: POINTS.perfect, movedUp: true });
    expect(s.cards).toEqual([]);
    expect([s.cleared, s.points, s.perfect, s.movedUp]).toEqual([1, 100, 1, 1]);
    expect(s.memory.words.get(card.entry.id)).toEqual({ en: [1, 77] });
    expect(s.focus).toBeNull();
  });

  it('a Good scores half and shows the right spelling', () => {
    const s = session([ALREADY]);
    s.tick(BREATH_MS, 1);
    expect(s.submit('deja', 1000, 1)[0]).toMatchObject({ type: 'clear', grade: 'good', text: 'déjà', points: POINTS.good });
    expect([s.good, s.points]).toEqual([1, 50]);
  });

  it('Enter with no card on screen is no submit: no wrong, no accuracy lost', () => {
    const s = session(entries);
    expect(s.submit('mw1', 100, 1)).toEqual([]);
    expect(s.wrong).toBe(0);
    expect(accuracyOf(s.run(1))).toBeNull();
    s.tick(BREATH_MS, 1);
    s.submit(answerOf(s.cards[0]!), BREATH_MS, 1);
    // between two cards
    expect(s.cards).toEqual([]);
    expect(s.submit('anything', BREATH_MS + 10, 1)).toEqual([]);
    expect(s.wrong).toBe(0);
  });

  it('a wrong submit shakes the focused card, which keeps falling; the box does not move', () => {
    const s = session(entries);
    s.tick(BREATH_MS, 1);
    const card = s.cards[0]!;
    expect(s.submit('nope', 1000, 1)).toEqual([{ type: 'wrong', card }]);
    expect(s.cards).toEqual([card]);
    expect(s.wrong).toBe(1);
    expect(s.memory.words.size).toBe(0);
    // blank is not a submit
    expect(s.submit('   ', 1000, 1)).toEqual([]);
    expect(s.wrong).toBe(1);
  });

  it('a card that lands costs a life and goes back to box 0; three lives', () => {
    const memory = recordRight(recordRight(initialMemory(), 'w1', 'en', 1), 'w1', 'en', 1);
    const s = session([entries[0]!], { memory });
    s.tick(BREATH_MS, 1);
    const card = s.cards[0]!;
    const land = BREATH_MS + FALL_START_MS;
    expect(s.tick(land - 1, 1)).toEqual([]);
    expect(s.tick(land, 5)[0]).toEqual({ type: 'land', card, livesLeft: LIVES - 1 });
    expect(boxOf(s.memory, 'w1', 'en')).toBe(0);
    expect(s.missed).toEqual([{ entry: card.entry, dir: 'en' }]);
    // the next card after a breath from the landing
    expect(s.tick(land + BREATH_MS - 1, 1)).toEqual([]);
    expect(s.tick(land + BREATH_MS, 1)[0]!.type).toBe('spawn');
  });

  it('the third landing ends the run; cards still on screen are abandoned, back to 0', () => {
    const s = session(entries);
    let t = clearMany(s, 10);
    // two cards now: let the screen fill, land everything
    let over: WordsEvent | undefined;
    const lands: WordsEvent[] = [];
    while (!over && t < 200000) {
      for (const e of s.tick((t += 50), 9)) {
        if (e.type === 'land') lands.push(e);
        if (e.type === 'over') over = e;
      }
    }
    expect(lands).toHaveLength(3);
    expect(s.over).toBe(true);
    expect(s.lives).toBe(0);
    const abandoned = (over as Extract<WordsEvent, { type: 'over' }>).abandoned;
    expect(abandoned).toHaveLength(1);
    expect(boxOf(s.memory, abandoned[0]!.entry.id, 'en')).toBe(0);
    expect(s.cards).toEqual([]);
    expect(s.tick(t + 100000, 1)).toEqual([]);
    expect(s.submit('mw1', t, 1)).toEqual([]);
  });

  it('stopping early abandons the cards on screen and keeps what was learned', () => {
    const s = session(entries);
    const t = clearMany(s, 3);
    while (s.cards.length === 0) s.tick(t + 1000, 1);
    const left = s.cards[0]!;
    const e = s.stop(2);
    expect(e).toEqual({ type: 'over', abandoned: [left] });
    expect(boxOf(s.memory, left.entry.id, 'en')).toBe(0);
    expect([...s.memory.words.values()].filter((w) => w.en![0] === 1)).toHaveLength(3);
    expect(s.stop(3)).toBeNull();
  });

  it('from word 10 a second card follows half a fall later; from 20, a third a third of a fall later', () => {
    const s = session(entries);
    let t = clearMany(s, 10);
    while (s.cards.length === 0) s.tick((t += 10), 1);
    const first = s.cards[0]!;
    expect(first.fallMs).toBeCloseTo(FALL_START_MS / SPEEDUP);
    const half = first.spawnAt + first.fallMs / 2;
    s.tick(half - 1, 1);
    expect(s.cards).toHaveLength(1);
    s.tick(half, 1);
    expect(s.cards).toHaveLength(2);
    expect(new Set(s.cards.map((c) => c.slot)).size).toBe(2);
    // clear these two and eight more: 20
    for (const c of [...s.cards]) s.submit(answerOf(c), half, 1);
    t = clearMany(s, 8, half);
    while (s.cards.length === 0) s.tick((t += 10), 1);
    const a = s.cards[0]!;
    s.tick(a.spawnAt + a.fallMs / 3, 1);
    s.tick(a.spawnAt + (2 * a.fallMs) / 3, 1);
    expect(s.cards).toHaveLength(3);
    expect(new Set(s.cards.map((c) => c.slot))).toEqual(new Set([0, 1, 2]));
    expect(s.tick(a.spawnAt + a.fallMs - 1, 1)).toEqual([]);
  });

  it('Enter clears the lowest card the answer matches', () => {
    const twin1 = word('twin1', 1, 'adverb', ['one'], ['pareil']);
    const twin2 = word('twin2', 2, 'adverb', ['two'], ['pareil']);
    const s = session([twin1, twin2, ...plain(10, 10)]);
    const t = clearMany(s, 10);
    s.cards = [];
    // place the two twins by hand: the older one is lower
    const mk = (entry: WordEntry, spawnAt: number, slot: number): Card => ({ id: 100 + slot, entry, dir: 'en', slot, spawnAt, fallMs: 10000, answers: [{ text: 'pareil', exact: 'pareil', loose: 'pareil' }], isNew: false });
    const high = mk(twin2, t, 0);
    const low = mk(twin1, t - 3000, 2);
    s.cards = [high, low];
    expect(s.submit('pareil', t, 1)[0]).toMatchObject({ type: 'clear', card: low });
    expect(s.cards).toEqual([high]);
  });

  it('an exact match wins over an accent slip on a lower card', () => {
    const or = word('or', 1, 'conjunction', ['or'], ['ou']);
    const where = word('where', 2, 'adverb', ['where'], ['où']);
    const s = session([or, where]);
    const orA = [{ text: 'ou', exact: 'ou', loose: 'ou' }];
    const whereA = [{ text: 'où', exact: 'où', loose: 'ou' }];
    const lowOr: Card = { id: 1, entry: or, dir: 'en', slot: 0, spawnAt: 0, fallMs: 10000, answers: orA, isNew: false };
    const highWhere: Card = { id: 2, entry: where, dir: 'en', slot: 1, spawnAt: 4000, fallMs: 10000, answers: whereA, isNew: false };
    s.cards = [lowOr, highWhere];
    expect(s.submit('où', 5000, 1)[0]).toMatchObject({ type: 'clear', card: highWhere, grade: 'perfect' });
    s.cards = [lowOr, highWhere];
    expect(s.submit('ou', 5000, 1)[0]).toMatchObject({ type: 'clear', card: lowOr, grade: 'perfect' });
  });

  it('the glow speaks about the focused card, and the focus follows the typing to another card', () => {
    const s = session([HOUSE, ALREADY]);
    const house: Card = { id: 1, entry: HOUSE, dir: 'en', slot: 0, spawnAt: 0, fallMs: 10000, answers: [{ text: 'maison', exact: 'maison', loose: 'maison' }], isNew: false };
    const already: Card = { id: 2, entry: ALREADY, dir: 'en', slot: 2, spawnAt: 2000, fallMs: 10000, answers: [{ text: 'déjà', exact: 'déjà', loose: 'deja' }], isNew: false };
    s.cards = [house, already];
    s.focus = 1;
    expect(s.typed('', 3000)).toBeNull();
    expect(s.typed('mai', 3000)).toBe('right');
    expect(s.focus).toBe(1);
    expect(s.typed('d', 3000)).toBe('right');
    expect(s.focus).toBe(2);
    expect(s.typed('x', 3000)).toBe('wrong');
    expect(s.focus).toBe(2);
    // after Tab the focus stays where the player put it
    s.moveFocus(1);
    expect(s.focus).toBe(1);
    expect(s.typed('dé', 3000, false)).toBe('wrong');
    expect(s.focus).toBe(1);
  });

  it('Tab walks the cards left to right, round; ↑ back', () => {
    const s = session(entries);
    const mk = (id: number, slot: number): Card => ({ id, entry: entries[id]!, dir: 'en', slot, spawnAt: 0, fallMs: 10000, answers: [], isNew: false });
    s.cards = [mk(1, 2), mk(2, 0), mk(3, 1)];
    s.focus = 2;
    s.moveFocus(1);
    expect(s.focus).toBe(3);
    s.moveFocus(1);
    expect(s.focus).toBe(1);
    s.moveFocus(1);
    expect(s.focus).toBe(2);
    s.moveFocus(-1);
    expect(s.focus).toBe(1);
  });

  it('when the focused card goes, the focus moves to the lowest one left', () => {
    const s = session(entries);
    const t = clearMany(s, 20);
    let now = t;
    while (s.cards.length < 3) s.tick((now += 50), 1);
    const [lowest, , highest] = [...s.cards].sort((x, y) => x.spawnAt - y.spawnAt);
    s.focus = highest!.id;
    s.submit(answerOf(highest!), now, 1);
    expect(s.focus).toBe(lowest!.id);
  });

  it('a word is not drawn again within its next few cards', () => {
    const few = plain(REPEAT_GAP + 2, 1);
    const s = session(few, { random: seq(0.1) });
    const drawn: string[] = [];
    let t = 0;
    for (let i = 0; i < 20; i++) {
      while (s.cards.length === 0) s.tick((t += 50), 1);
      drawn.push(s.cards[0]!.entry.id);
      s.submit(answerOf(s.cards[0]!), t, 1);
    }
    for (let i = REPEAT_GAP; i < drawn.length; i++) expect(drawn.slice(i - REPEAT_GAP, i)).not.toContain(drawn[i]);
  });

  it('mixed mode: no card shows another card\'s answer, no word shows twice, and the gap holds per prompt group', () => {
    // Words that answer each other across directions (woman / femme), share a shown word (grand,
    // femme), or both: with plain words around them so the gap never runs dry
    const close = [
      noun('woman', 1, ['woman', 'wife'], ['femme'], 'f'),
      noun('wife', 2, ['wife', 'woman'], ['femme', 'épouse'], 'f'),
      noun('room', 3, ['room'], ['pièce', 'chambre'], 'f'),
      noun('bedroom', 4, ['bedroom', 'room'], ['chambre'], 'f'),
      word('big', 5, 'adjective', ['big'], ['grand', 'gros']),
      word('tall', 6, 'adjective', ['tall'], ['grand']),
      word('large', 7, 'adjective', ['large', 'big'], ['grand', 'large']),
      noun('chance_en', 8, ['chance'], ['occasion'], 'f'),
      noun('luck', 9, ['luck'], ['chance'], 'f'),
    ];
    const entries = [...close, ...plain(14, 20)];
    const index = new AnswerIndex(entries);
    const s = new WordsSession(vocabOf(entries), initialMemory(), 'mix', 0, seeded(7), index);
    const drawn: Card[] = [];
    let t = 0;
    let spawns = 0;
    while (spawns < 400) {
      for (const e of s.tick((t += 50), 1)) {
        if (e.type !== 'spawn') continue;
        spawns++;
        const card = e.card;
        for (const other of s.cards) if (other !== card) expect(index.near(card.entry, card.dir, other.entry, other.dir), `${card.entry.id}/${card.dir} with ${other.entry.id}/${other.dir} on screen`).toBe(false);
        for (const before of drawn.slice(-REPEAT_GAP)) expect(index.near(card.entry, card.dir, before.entry, before.dir), `${card.entry.id}/${card.dir} right after ${before.entry.id}/${before.dir}`).toBe(false);
        drawn.push(card);
      }
      // the screen fills up to its limit, then the lowest card is answered
      if (s.cards.length >= maxCards(s.cleared)) s.submit(answerOf(s.lowest(t)!), t, 1);
    }
    expect(s.lives).toBe(LIVES);
    // the close words did come, in both directions, and up to three cards shared the screen
    const seen = new Set(drawn.map((c) => `${c.entry.id}/${c.dir}`));
    for (const id of ['woman', 'wife', 'big', 'tall', 'room', 'bedroom']) for (const dir of ['en', 'fr']) expect(seen.has(`${id}/${dir}`), `${id}/${dir}`).toBe(true);
    expect(s.cleared).toBeGreaterThan(20);
  });

  it('a vocabulary smaller than the gap still deals cards', () => {
    const s = session(plain(2, 1));
    expect(() => clearMany(s, 6)).not.toThrow();
  });

  it('mixed mode deals both directions and never a word spelled the same in both', () => {
    const s = session([TABLE, ...plain(30, 1 + 10)], { mode: 'mix', random: Math.random });
    const dirs = new Set<string>();
    let t = 0;
    for (let i = 0; i < 30; i++) {
      while (s.cards.length === 0) s.tick((t += 50), 1);
      const c = s.cards[0]!;
      dirs.add(c.dir);
      expect(c.entry.id).not.toBe('table');
      s.submit(answerOf(c), t, 1);
    }
    expect(dirs).toEqual(new Set(['en', 'fr']));
  });

  it('a tier unlocks mid-run when its 80 % is reached', () => {
    const tier1 = plain(5, 1);
    const tier2 = plain(5, 301, 'x');
    // 3 words at box 3 already: one more word at box 3 is 80 %
    let memory = initialMemory();
    for (const e of tier1.slice(0, 3)) for (let i = 0; i < 3; i++) memory = recordRight(memory, e.id, 'en', 1);
    for (let i = 0; i < 2; i++) memory = recordRight(memory, 'w4', 'en', 1);
    const s = session([...tier1, ...tier2], { memory, random: seq(0) });
    const events: WordsEvent[] = [];
    let t = 0;
    for (let i = 0; i < 10 && s.memory.tier === 1; i++) {
      while (s.cards.length === 0) s.tick((t += 50), 1);
      events.push(...s.submit(answerOf(s.cards[0]!), t, 1));
    }
    expect(events.filter((e) => e.type === 'unlock')).toEqual([{ type: 'unlock', tier: 2 }]);
    expect(s.run(1).tier).toBe(1);
  });

  it('sums the run up', () => {
    const s = session(entries);
    let t = clearMany(s, 4);
    while (s.cards.length === 0) s.tick((t += 50), 1);
    s.submit('nope', t, 1);
    const r = s.run(123);
    // the fifth card, answered wrong, was met too
    expect(r).toEqual({ date: 123, mode: 'en', tier: 1, perfect: 4, good: 0, wrong: 1, newWords: 5, movedUp: 4, points: 400 });
    expect(accuracyOf(r)).toBe(0.8);
    expect(accuracyOf({ perfect: 0, good: 0, wrong: 0 })).toBeNull();
  });
});

describe('saved runs', () => {
  beforeEach(() => localStorage.clear());
  const run = (over: Partial<WordsRun> = {}): WordsRun => ({ date: 1000, mode: 'en', tier: 1, perfect: 10, good: 2, wrong: 3, newWords: 5, movedUp: 8, points: 1100, ...over });

  it('round trip; malformed runs dropped', () => {
    wordsRuns.add(run({ date: 2000 }));
    localStorage.setItem(RUNS_KEY, JSON.stringify([...JSON.parse(localStorage.getItem(RUNS_KEY)!), run({ date: 1 }), { ...run(), mode: 'de' }, { ...run(), tier: 4 }, { ...run(), perfect: -1 }, { ...run(), good: 1.5 }, { date: 5 }]));
    expect(wordsRuns.all()).toEqual([run({ date: 1 }), run({ date: 2000 })]);
    expect(parseWordsRun(run())).toEqual(run());
  });

  it('best per direction: most words, then points', () => {
    const runs = [run({ date: 1, perfect: 20 }), run({ date: 2, perfect: 20, points: 5000 }), run({ date: 3, mode: 'fr', perfect: 50 })];
    expect(bestRun(runs, 'en')!.date).toBe(2);
    expect(bestRun(runs, 'fr')!.date).toBe(3);
    expect(bestRun(runs, 'mix')).toBeNull();
  });

  it('the memory store: a Map in the game, an object on disk, malformed means a fresh start', () => {
    const m = recordRight(initialMemory(), 'house', 'en', 9);
    wordsMemory.set(m);
    expect(wordsMemory.get()).toEqual(m);
    localStorage.setItem('sm99.arcade.words.memory.v1', '{"tier":9}');
    expect(wordsMemory.get()).toEqual(initialMemory());
  });
});
