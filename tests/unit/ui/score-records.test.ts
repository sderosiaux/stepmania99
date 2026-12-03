import { beforeEach, describe, expect, it } from 'vitest';
import { scoreRecords, submitScore, type ScoreRecord } from '../../../src/ui/storage';

// The score book read as a list (the arcade Run's comfort level): read only, malformed entries left out.

const KEY = 'sm99.scores.v2';
const record = (grade: ScoreRecord['grade'], date: number): ScoreRecord => ({ grade, score: 900_000, exScore: 100, maxCombo: 50, percentage: 90, fullCombo: false, date });

describe('scoreRecords', () => {
  beforeEach(() => localStorage.clear());

  it('lists every record with its song and difficulty, song ids with :: inside included', () => {
    submitScore('Pack/Song', 'Hard', record('AA', 10));
    submitScore('Odd::Name', 'Easy', record('B', 20));
    expect(scoreRecords()).toEqual([
      { songId: 'Pack/Song', difficulty: 'Hard', record: record('AA', 10) },
      { songId: 'Odd::Name', difficulty: 'Easy', record: record('B', 20) },
    ]);
  });

  it('changes nothing in storage', () => {
    submitScore('a', 'Hard', record('A', 1));
    const before = localStorage.getItem(KEY);
    scoreRecords();
    expect(localStorage.getItem(KEY)).toBe(before);
  });

  it('leaves out what it cannot read', () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        'ok::Hard': record('AAA', 5),
        nokey: record('A', 1),
        'bad::Hard': { ...record('A', 1), grade: 'S' },
        'nodate::Hard': { ...record('A', 1), date: 'yesterday' },
        'null::Hard': null,
      })
    );
    expect(scoreRecords().map((r) => r.songId)).toEqual(['ok']);
    localStorage.setItem(KEY, '[1,2]');
    expect(scoreRecords()).toEqual([]);
    localStorage.setItem(KEY, '{broken');
    expect(scoreRecords()).toEqual([]);
  });
});
