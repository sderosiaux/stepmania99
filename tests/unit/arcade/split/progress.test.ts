import { beforeEach, describe, expect, it } from 'vitest';
import {
  chartOfSlot,
  chartPool,
  isBetter,
  nextLevel,
  nextTrack,
  parseLadder,
  parseSplitAttempt,
  pickChart,
  sameSlot,
  splitLadder,
  splitRuns,
  syncLadder,
  totalStars,
  withAttempt,
  type LadderTrack,
  type PoolChart,
  type SplitAttempt,
  type SplitLadder,
} from '../../../../src/arcade/split/progress';
import type { SongEntry } from '../../../../src/core/manifest';
import type { Difficulty } from '../../../../src/types';

const entry = (id: string, charts: [Difficulty, number, number][]): SongEntry => ({
  id,
  pack: 'P',
  path: `P/${id}`,
  file: `${id}.sm`,
  title: id,
  artist: 'A',
  musicFile: 'm.ogg',
  previewStart: 0,
  previewLength: 10,
  bpmMin: 120,
  bpmMax: 120,
  timing: { beat0Ms: 0, bpms: [{ beat: 0, bpm: 120 }], stops: [], delays: [] },
  charts: charts.map(([difficulty, level, steps]) => ({ difficulty, level, steps })),
});

const first = () => 0;
/** A best the game can make: 1 star under 90 % of the gems, 2 or 3 at 90 % or more */
const cleared = (t: LadderTrack, stars = 1): LadderTrack => ({ ...t, best: { stars, gems: stars >= 2 ? 10 : 5, total: 10, sharp: 0 } });

describe('the pool of charts', () => {
  it('every chart with steps and a level, from every song', () => {
    const pool = chartPool([entry('a', [['Easy', 2, 50], ['Hard', 9, 300]]), entry('b', [['Beginner', 0, 10], ['Medium', 5, 0]])]);
    expect(pool).toEqual([
      { songId: 'a', difficulty: 'Easy', level: 2 },
      { songId: 'a', difficulty: 'Hard', level: 9 },
    ]);
  });

  it('the next level is the cleared one + 1 when the library has it, else the next one above, else the top', () => {
    const pool: PoolChart[] = [3, 4, 6, 9].map((level) => ({ level, songId: `s${level}`, difficulty: 'Easy' }));
    expect(nextLevel(pool, null)).toBe(3);
    expect(nextLevel(pool, 3)).toBe(4);
    expect(nextLevel(pool, 4)).toBe(6);
    expect(nextLevel(pool, 9)).toBe(9);
    expect(nextLevel([], 1)).toBeNull();
  });

  it('a chart of the level from a song no track uses yet; the nearest level (higher on a tie) when missing', () => {
    const pool: PoolChart[] = [
      { level: 5, songId: 'a', difficulty: 'Easy' },
      { level: 5, songId: 'b', difficulty: 'Medium' },
      { level: 7, songId: 'c', difficulty: 'Hard' },
      { level: 3, songId: 'd', difficulty: 'Easy' },
    ];
    expect(pickChart(pool, 5, new Set(['a']), first)!.songId).toBe('b');
    expect(pickChart(pool, 5, new Set(['a', 'b']), first)!.level).toBe(5);
    expect(pickChart(pool, 6, new Set(), first)!.songId).toBe('c');
    expect(pickChart(pool, 4, new Set(), first)!.songId).toBe('a');
    expect(pickChart([], 4, new Set(), first)).toBeNull();
  });
});

describe('the ladder', () => {
  const pool = chartPool([entry('one', [['Easy', 1, 20], ['Medium', 4, 80]]), entry('two', [['Easy', 2, 30], ['Hard', 10, 400]]), entry('three', [['Easy', 4, 50]])]);

  it('starts with track 1 at the lowest level', () => {
    expect(syncLadder({ tracks: [] }, pool, first)).toEqual({ tracks: [{ level: 1, songId: 'one', difficulty: 'Easy', best: null }] });
  });

  it('a cleared track opens the next level; a lost one opens nothing', () => {
    let l = syncLadder({ tracks: [] }, pool, first);
    l = withAttempt(l, 1, { stars: 0, gems: 3, total: 20, sharp: 0 });
    expect(syncLadder(l, pool, first).tracks).toHaveLength(1);
    l = syncLadder(withAttempt(l, 1, { stars: 2, gems: 19, total: 20, sharp: 1 }), pool, first);
    expect(l.tracks.map((t) => t.level)).toEqual([1, 2]);
    expect(nextTrack(l)).toBe(2);
    l = syncLadder(withAttempt(l, 2, { stars: 1, gems: 5, total: 30, sharp: 0 }), pool, first);
    // Level 3 missing: track 3 is the next level up, a song not used yet
    expect(l.tracks[2]).toEqual({ level: 4, songId: 'three', difficulty: 'Easy', best: null });
    l = syncLadder(withAttempt(l, 3, { stars: 1, gems: 5, total: 50, sharp: 0 }), pool, first);
    l = syncLadder(withAttempt(l, 4, { stars: 3, gems: 400, total: 400, sharp: 9 }), pool, first);
    // Past the top level, tracks stay there
    expect(l.tracks.map((t) => t.level)).toEqual([1, 2, 4, 10, 10]);
    expect(totalStars(l)).toBe(2 + 1 + 1 + 3);
  });

  it('a track keeps its best: a worse attempt or a loss changes nothing', () => {
    const l = syncLadder({ tracks: [] }, pool, first);
    const good = withAttempt(l, 1, { stars: 2, gems: 19, total: 20, sharp: 4 });
    expect(withAttempt(good, 1, { stars: 0, gems: 20, total: 20, sharp: 9 })).toEqual(good);
    expect(withAttempt(good, 1, { stars: 2, gems: 18, total: 20, sharp: 9 })).toEqual(good);
    expect(withAttempt(good, 1, { stars: 2, gems: 19, total: 20, sharp: 5 }).tracks[0]!.best!.sharp).toBe(5);
    expect(isBetter({ stars: 1, gems: 0, total: 5, sharp: 0 }, null)).toBe(true);
  });

  it('a chart that left the library is replaced by one of the same level; the best stays with the track', () => {
    const l: SplitLadder = { tracks: [cleared({ level: 4, songId: 'gone', difficulty: 'Hard', best: null }, 3), { level: 10, songId: 'two', difficulty: 'Hard', best: null }] };
    const synced = syncLadder(l, pool, first);
    expect(synced.tracks[0]).toMatchObject({ level: 4, songId: 'one', difficulty: 'Medium', best: { stars: 3 } });
    expect(synced.tracks[1]).toBe(l.tracks[1]);
  });

  it('an empty library leaves the ladder as it is', () => {
    const l: SplitLadder = { tracks: [cleared({ level: 1, songId: 'x', difficulty: 'Easy', best: null })] };
    expect(syncLadder(l, [], first)).toBe(l);
  });

  it('a song with two charts of one difficulty (an Edit reads as Medium): a track is its song, difficulty and level', () => {
    const dual = chartPool([entry('dual', [['Medium', 5, 80], ['Medium', 12, 400]]), entry('other', [['Hard', 9, 200]])]);
    expect(dual.filter((c) => c.songId === 'dual').map((c) => c.level)).toEqual([5, 12]);
    // The level-12 track stays on the level-12 chart
    const kept: SplitLadder = { tracks: [cleared({ level: 12, songId: 'dual', difficulty: 'Medium', best: null }, 2)] };
    expect(syncLadder(kept, dual, first).tracks[0]).toBe(kept.tracks[0]);
    // A level the song no longer has is another chart, the best kept
    const gone: SplitLadder = { tracks: [cleared({ level: 9, songId: 'dual', difficulty: 'Medium', best: null }, 2)] };
    expect(syncLadder(gone, dual, first).tracks[0]).toMatchObject({ level: 9, songId: 'other', difficulty: 'Hard', best: { stars: 2 } });
    // The chart played is the one of the track's level, not the first of its difficulty
    const charts = [
      { difficulty: 'Medium' as Difficulty, level: 5, id: 'a' },
      { difficulty: 'Medium' as Difficulty, level: 12, id: 'b' },
    ];
    expect(chartOfSlot(charts, { songId: 'dual', difficulty: 'Medium', level: 12 })?.id).toBe('b');
    expect(chartOfSlot(charts, { songId: 'dual', difficulty: 'Medium', level: 7 })).toBeUndefined();
    expect(sameSlot({ songId: 's', difficulty: 'Medium', level: 5 }, { songId: 's', difficulty: 'Medium', level: 12 })).toBe(false);
  });
});

describe('saved data', () => {
  const attempt = (date: number, over: Partial<SplitAttempt> = {}): SplitAttempt => ({
    date,
    track: 3,
    level: 3,
    songId: 'P/song',
    difficulty: 'Easy',
    stars: 2,
    gems: 40,
    total: 42,
    sharp: 5,
    hits: 1,
    finished: true,
    source: 'keyboard',
    ...over,
  });

  beforeEach(() => localStorage.clear());

  it('an attempt round-trips through storage, oldest first', () => {
    splitRuns.add(attempt(2000));
    splitRuns.add(attempt(1000, { stars: 0, finished: false, hits: 3, source: 'gamepad' }));
    expect(splitRuns.all()).toEqual([attempt(1000, { stars: 0, finished: false, hits: 3, source: 'gamepad' }), attempt(2000)]);
    expect(localStorage.getItem('sm99.arcade.split.v1')).not.toBeNull();
  });

  it('malformed attempts are dropped, never repaired', () => {
    const bad: unknown[] = [
      null,
      [],
      { ...attempt(1), date: 'x' },
      { ...attempt(1), track: 0 },
      { ...attempt(1), level: 1.5 },
      { ...attempt(1), songId: '' },
      { ...attempt(1), difficulty: 'Expert' },
      { ...attempt(1), stars: 4 },
      { ...attempt(1), gems: 50 },
      { ...attempt(1), sharp: 41 },
      { ...attempt(1), hits: -1 },
      { ...attempt(1), finished: 'yes' },
      { ...attempt(1), source: 'mouse' },
      // Stars without finishing, a finish without stars
      { ...attempt(1), finished: false },
      { ...attempt(1), stars: 0 },
    ];
    for (const b of bad) expect(parseSplitAttempt(b)).toBeNull();
    localStorage.setItem('sm99.arcade.split.v1', JSON.stringify([attempt(5), ...bad, attempt(6)]));
    expect(splitRuns.all().map((a) => a.date)).toEqual([5, 6]);
  });

  it('attempts the game can’t produce are dropped: the stars must add up, the lives too', () => {
    const impossible: unknown[] = [
      // 2 stars under 90 % of the gems
      attempt(1, { stars: 2, gems: 30, total: 42 }),
      // 3 stars with a wall hit
      attempt(1, { stars: 3, gems: 42, total: 42, hits: 1 }),
      // Finished with no life left
      attempt(1, { hits: 3 }),
      // Out of lives with a life left: leaving a track is not saved
      attempt(1, { stars: 0, finished: false, hits: 2 }),
      // 1 star at 90 % of the gems, 2 without a wall hit: both are worth more
      attempt(1, { stars: 1 }),
      attempt(1, { stars: 2, hits: 0 }),
    ];
    for (const b of impossible) expect(parseSplitAttempt(b)).toBeNull();
    const possible = [
      attempt(1, { stars: 3, gems: 42, total: 42, sharp: 9, hits: 0 }),
      attempt(1, { stars: 1, gems: 10, total: 42, hits: 2 }),
      attempt(1, { stars: 0, gems: 41, total: 42, hits: 3, finished: false }),
      // No gem at all: the gems ask for nothing
      attempt(1, { stars: 3, gems: 0, total: 0, sharp: 0, hits: 0 }),
    ];
    for (const a of possible) expect(parseSplitAttempt(a)).toEqual(a);
  });

  it('the ladder round-trips; anything malformed reads as a fresh ladder', () => {
    expect(splitLadder.get()).toEqual({ tracks: [] });
    const l: SplitLadder = {
      tracks: [cleared({ level: 1, songId: 'a', difficulty: 'Easy', best: null }, 3), { level: 2, songId: 'b', difficulty: 'Medium', best: { stars: 0, gems: 3, total: 9, sharp: 0 } }],
    };
    splitLadder.set(l);
    expect(splitLadder.get()).toEqual(l);
    expect(localStorage.getItem('sm99.arcade.split.tracks.v1')).not.toBeNull();
    const broken: unknown[] = [
      null,
      { tracks: 'no' },
      { tracks: [{ ...l.tracks[0], level: 0 }] },
      { tracks: [{ ...l.tracks[0], songId: 7 }] },
      { tracks: [{ ...l.tracks[0], difficulty: 'Hardest' }] },
      { tracks: [{ ...l.tracks[0], best: { stars: 1, gems: 5, total: 4, sharp: 0 } }] },
      { tracks: [{ ...l.tracks[0], best: 'three' }] },
      // Bests the game can't make: 2 stars at half the gems, 1 star with all of them
      { tracks: [{ ...l.tracks[0], best: { stars: 2, gems: 5, total: 10, sharp: 0 } }] },
      { tracks: [{ ...l.tracks[0], best: { stars: 1, gems: 10, total: 10, sharp: 0 } }] },
      // A track not cleared before the last one: not a ladder this game builds
      { tracks: [l.tracks[1], l.tracks[0]] },
    ];
    for (const b of broken) expect(parseLadder(b)).toBeNull();
    localStorage.setItem('sm99.arcade.split.tracks.v1', JSON.stringify(broken[2]));
    expect(splitLadder.get()).toEqual({ tracks: [] });
    localStorage.setItem('sm99.arcade.split.tracks.v1', '{oops');
    expect(splitLadder.get()).toEqual({ tracks: [] });
  });
});
