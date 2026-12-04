import { describe, expect, it, vi } from 'vitest';
import {
  MAX_BOX,
  boxOf,
  initialMemory,
  mastery,
  parseMemory,
  pickDue,
  pickNew,
  pickWord,
  recordMiss,
  recordRight,
  serializeMemory,
  unlockTiers,
  type PickRequest,
  type WordsMemory,
} from '../../../../src/arcade/words/memory';
import { HOUSE, TABLE, plain, seq } from './fixtures';
import type { WordEntry } from '../../../../src/arcade/words/vocab';

/** An exclusion that keeps these ids out */
const out =
  (...ids: string[]) =>
  (e: WordEntry): boolean =>
    ids.includes(e.id);

const withBoxes = (boxes: Record<string, [number, number]>, dir: 'en' | 'fr' = 'en', tier: 1 | 2 | 3 = 1): WordsMemory => ({
  tier,
  words: new Map(Object.entries(boxes).map(([id, rec]) => [id, { [dir]: rec }])),
});

describe('boxes', () => {
  it('right: up one box, from 0 for a word never met, never past 5', () => {
    let m = recordRight(initialMemory(), 'house', 'en', 100);
    expect(m.words.get('house')).toEqual({ en: [1, 100] });
    for (let i = 0; i < 10; i++) m = recordRight(m, 'house', 'en', 200 + i);
    expect(boxOf(m, 'house', 'en')).toBe(MAX_BOX);
    expect(m.words.get('house')!.en![1]).toBe(209);
  });

  it('landed or abandoned: back to 0; each direction keeps its own box', () => {
    let m = recordRight(recordRight(recordRight(initialMemory(), 'house', 'en', 1), 'house', 'en', 2), 'house', 'fr', 3);
    m = recordMiss(m, 'house', 'en', 4);
    expect(m.words.get('house')).toEqual({ en: [0, 4], fr: [1, 3] });
  });

  it('never changes the memory it was given', () => {
    const before = initialMemory();
    recordRight(before, 'house', 'en', 1);
    expect(before.words.size).toBe(0);
  });
});

describe('tiers', () => {
  const tier1 = plain(10, 1);
  const tier2 = plain(5, 301, 'x');
  const entries = [...tier1, ...tier2];
  const mastered = (ids: string[], dir: 'en' | 'fr' = 'en') => withBoxes(Object.fromEntries(ids.map((id) => [id, [3, 1]])), dir);

  it('mastery: share of the tier at box 3+ in at least one direction', () => {
    expect(mastery(initialMemory(), entries, 1)).toBe(0);
    expect(mastery(mastered(['w1', 'w2', 'w3']), entries, 1)).toBeCloseTo(0.3);
    expect(mastery(mastered(['w1', 'w2'], 'fr'), entries, 1)).toBeCloseTo(0.2);
    expect(mastery(withBoxes({ w1: [2, 1] }), entries, 1)).toBe(0);
    expect(mastery(initialMemory(), entries, 3)).toBe(0);
  });

  it('the next tier opens at 80 %, and stays open', () => {
    const seven = mastered(tier1.slice(0, 7).map((e) => e.id));
    expect(unlockTiers(seven, entries).tier).toBe(1);
    const eight = unlockTiers(mastered(tier1.slice(0, 8).map((e) => e.id)), entries);
    expect(eight.tier).toBe(2);
    // boxes falling back later do not lock it again
    let fallen = eight;
    for (const e of tier1) fallen = recordMiss(fallen, e.id, 'en', 9);
    expect(unlockTiers(fallen, entries).tier).toBe(2);
  });

  it('opens one tier after the other when both are mastered', () => {
    const m = mastered([...tier1, ...tier2].map((e) => e.id));
    // tier 3 has no words here: it opens, nothing past it
    expect(unlockTiers(m, entries).tier).toBe(3);
  });
});

describe('the next word', () => {
  const entries = [...plain(6, 1), ...plain(3, 301, 'x'), TABLE];
  const req = (memory: WordsMemory, over: Partial<PickRequest> = {}): PickRequest => ({ entries, memory, dir: 'en', sameInBoth: null, excluded: () => false, random: seq(0.5), ...over });

  it('due: the lowest box first, then the longest unseen, then the most frequent', () => {
    const m = withBoxes({ w1: [2, 10], w2: [0, 50], w3: [0, 20], w4: [0, 20], w5: [1, 1] });
    expect(pickDue(req(m))!.id).toBe('w3');
    expect(pickDue(req(m, { excluded: out('w3') }))!.id).toBe('w4');
    expect(pickDue(req(m, { excluded: out('w2', 'w3', 'w4') }))!.id).toBe('w5');
  });

  it('due words are per direction', () => {
    const m = withBoxes({ w1: [0, 1] }, 'fr');
    expect(pickDue(req(m))).toBeNull();
    expect(pickDue(req(m, { dir: 'fr' }))!.id).toBe('w1');
  });

  it('new: never met in this direction, from the current tier only', () => {
    const m = withBoxes({ w1: [0, 1], w2: [0, 1], w3: [0, 1], w4: [0, 1], w5: [0, 1] });
    const seen = new Set<string>();
    for (let i = 0; i < 20; i++) seen.add(pickNew(req(m, { random: seq(i / 20) }))!.id);
    expect([...seen].sort()).toEqual(['table', 'w6']);
    const tier2 = { ...m, tier: 2 as const };
    expect(pickNew(req(tier2, { random: seq(0) }))!.id).toBe('x1');
  });

  it('new words of the tiers below once the current one is all met', () => {
    const m = withBoxes({ x1: [0, 1], x2: [0, 1], x3: [0, 1] }, 'en', 2);
    expect(pickNew(req(m, { random: seq(0) }))!.id).toBe('w1');
    const all = withBoxes(Object.fromEntries(entries.map((e) => [e.id, [0, 1]])), 'en', 2);
    expect(pickNew(req(all))).toBeNull();
  });

  it('70 % due, 30 % new; either one when the other has none', () => {
    const m = withBoxes({ w1: [0, 1] });
    expect(pickWord(req(m, { random: seq(0.69, 0) }))).toEqual({ entry: entries[0], isNew: false });
    const fresh = pickWord(req(m, { random: seq(0.7, 0) }))!;
    expect(fresh.isNew).toBe(true);
    expect(fresh.entry.id).not.toBe('w1');
    // first run: nothing is due, every card is new
    expect(pickWord(req(initialMemory(), { random: seq(0.1, 0) }))!.isNew).toBe(true);
    // everything met: a draw for new gives a due word
    const all = withBoxes(Object.fromEntries(entries.map((e) => [e.id, [1, 1]])));
    expect(pickWord(req(all, { random: seq(0.9) }))!.isNew).toBe(false);
  });

  it('mixed mode skips words spelled the same in both languages', () => {
    const onlyTable = [TABLE, HOUSE];
    const m = withBoxes({ table: [0, 1], house: [3, 5] });
    expect(pickDue(req(m, { entries: onlyTable }))!.id).toBe('table');
    expect(pickDue(req(m, { entries: onlyTable, sameInBoth: new Set(['table']) }))!.id).toBe('house');
    expect(pickNew(req(initialMemory(), { entries: [TABLE], sameInBoth: new Set(['table']) }))).toBeNull();
  });

  it('the costly checks only run on words the tier and the record let through', () => {
    // w1 and w2 met; the others never
    const m = withBoxes({ w1: [0, 1], w2: [1, 1] });
    const same = new Set<string>();
    const has = vi.spyOn(same, 'has');
    const excluded = vi.fn((_e: WordEntry) => false);
    expect(pickDue(req(m, { sameInBoth: same, excluded }))!.id).toBe('w1');
    // due: only words met in this direction are asked about; w2 never beats w1, so it is not asked either
    expect(has.mock.calls.map(([id]) => id)).toEqual(['w1']);
    expect(excluded.mock.calls.map(([e]) => e.id)).toEqual(['w1']);
    has.mockClear();
    excluded.mockClear();
    pickNew(req(m, { sameInBoth: same, excluded }));
    // new: only tier-1 words never met
    expect(has.mock.calls.map(([id]) => id)).toEqual(['w3', 'w4', 'w5', 'w6', 'table']);
    expect(excluded).toHaveBeenCalledTimes(5);
  });
});

describe('saved memory', () => {
  it('round trip', () => {
    const m = recordRight(recordMiss(initialMemory(), 'house', 'fr', 5), 'house', 'en', 6);
    const back = parseMemory(JSON.parse(JSON.stringify(serializeMemory({ ...m, tier: 2 }))));
    expect(back).toEqual({ tier: 2, words: new Map([['house', { fr: [0, 5], en: [1, 6] }]]) });
  });

  it('a malformed word is dropped, the others kept', () => {
    const raw = {
      tier: 1,
      words: {
        ok: { en: [2, 10] },
        box6: { en: [6, 10] },
        negative: { fr: [-1, 10] },
        noDate: { en: [1] },
        badDir: { en: [1, 2], fr: 'x' },
        empty: {},
        notObject: 3,
      },
    };
    expect([...parseMemory(raw)!.words.keys()]).toEqual(['ok']);
  });

  it('a malformed envelope is no memory (the store then starts over)', () => {
    expect(parseMemory(null)).toBeNull();
    expect(parseMemory({ tier: 4, words: {} })).toBeNull();
    expect(parseMemory({ tier: 1, words: [] })).toBeNull();
    expect(parseMemory({ words: {} })).toBeNull();
  });
});
