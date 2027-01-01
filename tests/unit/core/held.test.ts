import { beforeEach, describe, expect, it } from 'vitest';
import { applyEvent, calculateGrade, calculateScore, createScoreState, possibleGrade, possibleScore, type ScoreState } from '../../../src/core/score';
import { bestHeld, endHeld, heldClock, heldStory, heldUntil, loseGrades } from '../../../src/core/held';
import { getHeld, keepHeld } from '../../../src/ui/storage';
import type { JudgeEvent } from '../../../src/core/judge';
import { DIRECTIONS, type Held, type HoldGrade, type JudgmentGrade, type Note } from '../../../src/types';

/** A seeded draw, so that a run can be replayed */
const random = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

const note: Note = { id: 0, time: 0, beat: 0, lane: 0, direction: DIRECTIONS[0]!, type: 'tap', quant: 4 };
const tap = (grade: JudgmentGrade): JudgeEvent => ({ kind: 'tap', note, grade, offset: 0, time: 0 });
const freeze = (grade: HoldGrade) => ({ kind: 'hold', note, grade, time: 0 }) as JudgeEvent;
const mine = { kind: 'mine', note, time: 0 } as JudgeEvent;
const after = (s: ScoreState, ...events: JudgeEvent[]) => events.reduce((a, e) => applyEvent(a, e, false), s);
const many = (n: number, g: JudgmentGrade) => Array.from({ length: n }, () => tap(g));

describe('the best a run can still end with', () => {
  it('AAAA until the first Perfect, AAA until the first Great, a dropped freeze or a mine', () => {
    const s = createScoreState(1000, 10);
    expect([possibleGrade(s), possibleScore(s)]).toEqual(['AAAA', 1_000_000]);
    const clean = after(s, ...many(400, 'marvelous'), freeze('ok'));
    expect([possibleGrade(clean), possibleScore(clean)]).toEqual(['AAAA', 1_000_000]);
    const pfc = after(clean, ...many(300, 'perfect'));
    expect(possibleGrade(pfc)).toBe('AAA');
    for (const e of [tap('great'), tap('miss'), freeze('ng'), mine]) expect(possibleGrade(after(pfc, e))).toBe('AA');
  });

  it('then the points decide: AA down to 93 %, A down to 80 %', () => {
    const s = createScoreState(1000, 0);
    expect(possibleGrade(after(s, ...many(70, 'miss')))).toBe('AA');
    expect(possibleGrade(after(s, ...many(71, 'miss')))).toBe('A');
    expect(possibleGrade(after(s, ...many(200, 'miss')))).toBe('A');
    expect(possibleGrade(after(s, ...many(201, 'miss')))).toBe('B');
  });

  it('nothing is possible any more once the life bar is empty', () => {
    expect(possibleGrade({ ...createScoreState(100, 0), failed: true })).toBe('E');
  });

  it('never goes back up, and at the last arrow it is the result itself', () => {
    const rnd = random(5);
    const order = ['AAAA', 'AAA', 'AA', 'A', 'B', 'C', 'D', 'E'];
    for (let run = 0; run < 200; run++) {
      const [steps, freezes] = [20 + Math.floor(rnd() * 300), Math.floor(rnd() * 12)];
      const slip = rnd() * 0.5;
      let s = createScoreState(steps, freezes);
      let [grade, score] = [0, 1_000_000];
      const events = [...Array.from({ length: steps }, () => tap(rnd() > slip ? 'marvelous' : (['perfect', 'great', 'good', 'boo', 'miss'] as const)[Math.floor(rnd() * 5)]!)), ...Array.from({ length: freezes }, () => freeze(rnd() > slip / 4 ? 'ok' : 'ng'))];
      for (const e of events) {
        s = applyEvent(s, e, false);
        expect(possibleScore(s)).toBeLessThanOrEqual(score);
        expect(order.indexOf(possibleGrade(s))).toBeGreaterThanOrEqual(grade);
        [grade, score] = [order.indexOf(possibleGrade(s)), possibleScore(s)];
      }
      expect(possibleScore(s)).toBe(calculateScore(s));
      expect(possibleGrade(s)).toBe(calculateGrade(s));
    }
  });
});

describe('how far each grade was held', () => {
  it('a grade is lost at the arrow that costs it, and only once', () => {
    let held: Held = {};
    expect(loseGrades(held, 'AAAA', 900)).toBe(held);
    held = loseGrades(held, 'AAA', 1000);
    expect(held).toEqual({ AAAA: 1000 });
    expect(loseGrades(held, 'AAA', 1500)).toBe(held);
    // A miss in the middle of nothing but Marvelous costs two at once
    expect(loseGrades({}, 'AA', 700)).toEqual({ AAAA: 700, AAA: 700 });
    expect(endHeld(held, 4000)).toEqual({ AAAA: 1000, AAA: 4000, AA: 4000, A: 4000 });
  });

  it('two runs: the farthest of each, whichever it came from', () => {
    const [a, b] = [{ AAAA: 1000, AAA: 9000 }, { AAAA: 4000, AAA: 5000, AA: Infinity }];
    expect(bestHeld(a, b)).toEqual({ AAAA: 4000, AAA: 9000, AA: Infinity });
    expect(bestHeld(b, { AAAA: 4000, AAA: 100 })).toBe(b);
  });

  it('tells each grade down to the one held as far as the run went', () => {
    expect(heldStory({ AAAA: 1000, AAA: 9000, AA: Infinity, A: Infinity }).map((h) => h.grade)).toEqual(['AAAA', 'AAA', 'AA']);
    // Given up with the AAA still standing
    expect(heldStory({ AAAA: 1000, AAA: 5000, AA: 5000, A: 5000 }).map((h) => h.grade)).toEqual(['AAAA', 'AAA']);
    expect(heldStory({ AAAA: Infinity, AAA: Infinity, AA: Infinity, A: Infinity })).toEqual([{ grade: 'AAAA', until: Infinity }]);
    expect(heldStory({})).toEqual([]);
  });

  it('reads as a place in the song', () => {
    expect([heldClock(0), heldClock(41_900), heldClock(65_000)]).toEqual(['0:00', '0:41', '1:05']);
    expect([heldUntil(41_000), heldUntil(Infinity)]).toEqual(['until 0:41', 'to the end']);
  });
});

describe('kept per chart', () => {
  beforeEach(() => localStorage.clear());

  it('keeps the farthest of every run, to the end included, and nothing of another chart', () => {
    expect(getHeld('P/S', 'Hard')).toEqual({});
    keepHeld('P/S', 'Hard', { AAAA: 1000, AAA: 9000, AA: Infinity, A: Infinity });
    keepHeld('P/S', 'Hard', { AAAA: 4000, AAA: 5000, AA: 6000, A: 6000 });
    expect(getHeld('P/S', 'Hard')).toEqual({ AAAA: 4000, AAA: 9000, AA: Infinity, A: Infinity });
    expect(getHeld('P/S', 'Easy')).toEqual({});
  });

  it.each(['not json', '[]', 'null', '{"P/S::Hard":7}', '{"P/S::Hard":{"AAAA":"12","AAA":-4,"D":9}}', '{"P/S::Hard":null}'])('survives a damaged book: %s', (raw) => {
    localStorage.setItem('sm99.held.v1', raw);
    expect(getHeld('P/S', 'Hard')).toEqual({});
    keepHeld('P/S', 'Hard', { AAAA: 10 });
    expect(getHeld('P/S', 'Hard')).toEqual({ AAAA: 10 });
  });
});
