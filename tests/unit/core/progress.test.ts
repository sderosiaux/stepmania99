import { describe, expect, it } from 'vitest';
import { bandName, bandOf, counts, daysIn, heldDays, judgmentsIn, learnable, STEPS, stepsPassed } from '../../../src/core/progress';
import type { Note } from '../../../src/types';

const at = (day: number, hour = 20) => new Date(2027, 0, day, hour).getTime();
const midnight = (day: number) => at(day, 0);
const song = (date: number, level: number, distance: number) => ({ date, level, distance });
/** One song a day at this level, this far from the arrow, from January 1st. Null: nothing that day */
const played = (level: number, ...distances: (number | null)[]) => distances.flatMap((ms, i) => (ms === null ? [] : [song(at(i + 1), level, ms)]));

describe('levels', () => {
  it('each level has one band, and the names say which', () => {
    expect([1, 5, 6, 7, 8, 9, 10, 11, 12, 22].map(bandOf)).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4, 4]);
    expect([0, 1, 4].map(bandName)).toEqual(['1–5', '6–7', '12+']);
  });
});

describe('days', () => {
  it('a day is worth the median of its songs, each band apart', () => {
    const songs = [song(at(1, 9), 3, 14), song(at(1, 21), 4, 10), song(at(1, 22), 5, 30), song(at(1, 22), 11, 18), song(at(3), 3, 9), song(at(3), 3, 11)];
    expect(daysIn(0, songs)).toEqual([{ day: midnight(1), distance: 14 }, { day: midnight(3), distance: 10 }]);
    expect(daysIn(3, songs)).toEqual([{ day: midnight(1), distance: 18 }]);
  });

  it('a session that runs past midnight is one day', () => {
    expect(daysIn(0, [song(at(1, 23), 3, 10), song(at(2, 1), 3, 12), song(at(2, 6), 3, 9)])).toEqual([{ day: midnight(1), distance: 11 }, { day: midnight(2), distance: 9 }]);
  });

  it('in a row so far: back to none on a day above, until there were three', () => {
    const held = (...ms: (number | null)[]) => heldDays(12, daysIn(0, played(3, ...ms)));
    expect([held(), held(11), held(11, 12), held(11, 12, 13), held(13, 11), held(11, null, 11, null, null, 11), held(11, 11, 11, 20, 20)]).toEqual([0, 1, 2, 0, 1, 3, 3]);
  });

  it('is judged as it is shown, to a tenth', () => {
    expect([12.04, 12.06].map((ms) => heldDays(12, daysIn(0, played(3, ms))))).toEqual([1, 0]);
  });
});

describe('the steps', () => {
  it('none is passed by what is played on levels that have none', () => {
    expect(stepsPassed([], 64)).toBe(0);
    expect(stepsPassed(played(12, 5, 5, 5, 5), 64)).toBe(0);
  });

  it('the first takes the beat in silence too', () => {
    const songs = played(4, 11, 11.5, 12);
    expect([63, 64].map((beats) => stepsPassed(songs, beats))).toEqual([0, 1]);
  });

  it('one passed proves those before it', () => {
    expect(stepsPassed(played(4, 9, 9, 9), 0)).toBe(2);
    expect(stepsPassed(played(7, 8, 7.9, 6), 0)).toBe(3);
    expect(stepsPassed(played(10, 6.5, 6.5, 6.5), 0)).toBe(STEPS.length);
  });
});

describe('a song to learn', () => {
  const tap = (time: number, over: Partial<Note> = {}) => ({ id: time, time, lane: 0, type: 'tap', ...over }) as Note;
  const line = (n: number) => Array.from({ length: n }, (_, i) => tap(i * 500));

  it('is about the right length, one arrow at a time', () => {
    const plain = learnable(130, { notes: line(130) });
    expect(plain).toBe(0);
    for (const extra of [tap(0, { lane: 2 }), tap(250, { type: 'mine' })]) expect(learnable(130, { notes: [...line(129), extra] })).toBeGreaterThan(plain);
    expect(learnable(130, { notes: [...line(129), tap(99_000, { type: 'hold', endTime: 99_500 })] })).toBeGreaterThan(plain);
    expect(learnable(130, { notes: line(200) })).toBeGreaterThan(learnable(130, { notes: line(140) }));
  });
});

describe('a song that counts', () => {
  const run = (over = {}) => ({ mode: 'song', rate: 1, arrows: 124, hits: 122, steps: 124 as number | undefined, ...over });

  it('is played to its last arrow, at its own speed, and mostly hit', () => {
    // No hands took a few arrows of the chart out
    expect(counts(run(), 132)).toBe(true);
    for (const not of [{ mode: 'hidden' }, { mode: 'drill' }, { mode: 'practice' }, { rate: 1.1 }, { steps: 125 }, { hits: 99 }]) expect(counts(run(not), 132), JSON.stringify(not)).toBe(false);
  });

  it('of version 1.5.0, when how many there were to play was not kept: most of the chart', () => {
    expect([106, 105].map((arrows) => counts(run({ steps: undefined, arrows, hits: arrows }), 132))).toEqual([true, false]);
  });

  it('has enough arrows to say something', () => {
    expect([60, 59].map((n) => counts(run({ steps: n, arrows: n, hits: n }), n))).toEqual([true, false]);
  });
});

describe('the judgments a record was made of', () => {
  const judged = { marvelous: 500, perfect: 400, great: 60, good: 12, boo: 3, miss: 7 };
  const steps = Object.values(judged).reduce((a, b) => a + b, 0);
  const freezes = 40;
  const marks = [...Array(12).fill('good'), ...Array(3).fill('boo'), ...Array(7).fill('miss'), 'ng', 'ng', 'mine'].map((kind) => ({ kind }));
  /** What the game would have saved (core/score.ts) */
  const saved = { percentage: (100 * (500 + 38) + 98 * 400 + 65 * 60 + 25 * 12) / (steps + freezes), exScore: 3 * (500 + 38) + 2 * 400 + 60 };

  it('are all found, from its scores and the marks of its run', () => {
    expect(judgmentsIn(saved, marks, { steps, freezes })).toEqual(judged);
    expect(judgmentsIn({ percentage: 100, exScore: 3 * 137 }, [], { steps: 130, freezes: 7 })).toEqual({ marvelous: 130, perfect: 0, great: 0, good: 0, boo: 0, miss: 0 });
  });

  it('are not made up when the chart is not the one that was played, nor the marks those of its run', () => {
    for (const other of [{ steps: steps + 4, freezes }, { steps, freezes: freezes - 1 }, { steps: 0, freezes: 0 }]) expect(judgmentsIn(saved, marks, other), JSON.stringify(other)).toBeNull();
    expect(judgmentsIn(saved, marks.slice(3), { steps, freezes })).toBeNull();
    expect(judgmentsIn({} as never, marks, { steps, freezes })).toBeNull();
  });
});
