import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Drill, type DrillGrade } from '../../../src/core/drill';
import { buildTimingData } from '../../../src/core/timing-data';
import { getDrill, keepHeld, saveDrill } from '../../../src/ui/storage';
import type { JudgeEvent } from '../../../src/core/judge';
import { DIRECTIONS, type JudgmentGrade, type Note } from '../../../src/types';

// 120 BPM: a half bar, where checkpoints stand, is one second. Two arrows in each
const timing = buildTimingData({ beat0Ms: 0, bpms: [{ beat: 0, bpm: 120 }], stops: [], delays: [] });
const note = (i: number): Note => ({ id: i, time: i * 500, beat: i, lane: i % 4, direction: DIRECTIONS[i % 4]!, type: 'tap', quant: 4 });
const chart = (n: number) => Array.from({ length: n }, (_, i) => note(i));
const tap = (n: Note, grade: JudgmentGrade, offset = 0): JudgeEvent => ({ kind: 'tap', note: n, grade, offset, time: n.time + offset });

/** Plays until something slips or the end comes, as the controller does; `slipAt`: the arrows missed this time */
function play(d: Drill, slipAt: readonly number[] = []): boolean {
  for (const n of d.ahead) {
    d.reach(n.time - 250);
    if (d.judge(tap(n, slipAt.includes(n.id) ? 'great' : 'perfect', slipAt.includes(n.id) ? 60 : 30))) {
      d.end();
      d.retry();
      return false;
    }
  }
  return true;
}

describe('what costs the grade', () => {
  const kept = (grade: DrillGrade, e: JudgeEvent) => !new Drill(chart(4), grade, timing).judge(e);
  const n = note(0);

  it('AAA takes a Perfect, AAAA only a Marvelous; neither takes a dropped freeze or a mine', () => {
    const of = (grade: DrillGrade) => (['marvelous', 'perfect', 'great', 'good', 'boo', 'miss'] as const).filter((g) => kept(grade, tap(n, g)));
    expect(of('AAA')).toEqual(['marvelous', 'perfect']);
    expect(of('AAAA')).toEqual(['marvelous']);
    for (const g of ['AAA', 'AAAA'] as const) {
      expect(kept(g, { kind: 'hold', note: n, grade: 'ok', time: 0 })).toBe(true);
      expect(kept(g, { kind: 'hold', note: n, grade: 'ng', time: 0 })).toBe(false);
      expect(kept(g, { kind: 'mine', note: n, time: 0 })).toBe(false);
    }
  });

  it('a slip says by how much it was off, when that is what it was', () => {
    const d = new Drill(chart(4), 'AAA', timing);
    d.judge(tap(note(1), 'great', -52));
    d.judge(tap(note(2), 'miss', 180));
    d.judge({ kind: 'mine', note: note(3), time: 0 });
    d.judge({ kind: 'hold', note: note(0), grade: 'ng', time: 0 });
    d.judge(tap(note(2), 'great', 61));
    expect(d.slips.map((s) => [s.kind, s.ms])).toEqual([['early', 52], ['missed', 0], ['mine', 0], ['freeze', 0], ['late', 61]]);
  });
});

describe('checkpoints', () => {
  it('the next try starts from the last one passed, with time to see it come', () => {
    const d = new Drill(chart(40), 'AAA', timing);
    expect(d.ahead).toHaveLength(40);
    // 2 bars first: 4 s, 8 arrows. The ninth is past it
    play(d, [10]);
    expect(d.ahead[0]!.id).toBe(8);
    expect(d.ahead[0]!.time - d.start).toBe(1250);
  });

  it('before the first one, it starts again from the top', () => {
    const d = new Drill(chart(40), 'AAA', timing);
    play(d, [5]);
    expect(d.ahead[0]!.id).toBe(0);
  });

  it('held at the first try, the next one is twice as far, up to 8 bars; stuck, it comes back half way', () => {
    const d = new Drill(chart(200), 'AAA', timing);
    const gap = () => (d.checkpoint - d.ahead[0]!.time) / 1000;
    expect(gap()).toBe(4);
    play(d, [9]);
    expect([d.ahead[0]!.id, gap()]).toEqual([8, 8]);
    play(d, [25]);
    // That passage had a slip: held, but not at the first try
    expect([d.ahead[0]!.id, gap()]).toEqual([24, 8]);
    play(d, [41]);
    expect([d.ahead[0]!.id, gap()]).toEqual([40, 8]);
    for (let i = 0; i < 3; i++) play(d, [41]);
    expect([d.ahead[0]!.id, gap()]).toEqual([40, 4]);
    for (let i = 0; i < 9; i++) play(d, [41]);
    // Half a bar at least, as many times as it takes
    expect([d.ahead[0]!.id, gap()]).toEqual([40, 1]);
    const clean = new Drill(chart(200), 'AAA', timing);
    play(clean, [199]);
    expect((clean.checkpoint - clean.ahead[0]!.time) / 1000).toBeLessThanOrEqual(16);
  });

  it('a slip never sends back before a checkpoint already passed', () => {
    let seed = 5;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const d = new Drill(chart(300), 'AAA', timing);
    let from = 0;
    for (let i = 0; i < 400 && !play(d, chart(300).filter(() => rnd() < 1 / 15).map((n) => n.id)); i++) {
      expect(d.ahead[0]!.id).toBeGreaterThanOrEqual(from);
      from = d.ahead[0]!.id;
    }
    // One arrow in 15 gets away, and the song is still crossed
    expect(from).toBeGreaterThan(250);
  });

  it('the end is not a checkpoint: there is always an arrow to start from', () => {
    const d = new Drill(chart(17), 'AAA', timing);
    for (const n of d.ahead) d.judge(tap(n, 'perfect'));
    d.reach(60_000);
    expect(d.ahead.length).toBeGreaterThan(0);
  });

  it('a slip on the first arrow of a passage does not cost the one before, held to its end', () => {
    const d = new Drill(chart(40), 'AAA', timing);
    for (const n of d.ahead.slice(0, 8)) d.judge(tap(n, 'perfect'));
    d.reach(3750);
    // Arrow 8 is the checkpoint itself
    d.judge(tap(note(8), 'great', 60));
    d.retry();
    expect(d.ahead[0]!.id).toBe(8);
  });

  it('unless an arrow of it is still unhit: it may be a miss that is not known yet', () => {
    const d = new Drill(chart(40), 'AAA', timing);
    for (const n of d.ahead.slice(0, 7)) d.judge(tap(n, 'perfect'));
    d.judge(tap(note(8), 'great', -60));
    d.retry();
    expect(d.ahead[0]!.id).toBe(0);
  });

  it('a freeze held across the line keeps the checkpoint from being taken: dropped after it, it has to be played again', () => {
    // Arrow 7, half a second before the checkpoint at 4 s, is a freeze down to 7 s
    const notes = chart(40).map((n) => (n.id === 7 ? { ...n, type: 'hold' as const, endTime: 7000, endBeat: 14 } : n));
    const upTo = (d: Drill, last: number) => d.ahead.filter((n) => n.id <= last).forEach((n) => d.judge(tap(n, 'perfect')));
    const dropped = new Drill(notes, 'AAA', timing);
    upTo(dropped, 8);
    dropped.reach(4300);
    dropped.judge({ kind: 'hold', note: notes[7]!, grade: 'ng', time: 4700 });
    dropped.retry();
    expect(dropped.ahead.map((n) => n.id)).toContain(7);
    const kept = new Drill(notes, 'AAA', timing);
    upTo(kept, 14);
    kept.reach(6900);
    expect(kept.passed).toBe(0);
    kept.judge({ kind: 'hold', note: notes[7]!, grade: 'ok', time: 7000 });
    kept.reach(7000);
    expect(kept.passed).toBe(4000);
  });

  it('a break is not a passage held: it does not push the next checkpoint away', () => {
    const late = chart(40).map((n) => (n.id < 8 ? n : { ...n, time: n.time + 30_000, beat: n.beat + 60 }));
    const d = new Drill(late, 'AAA', timing);
    for (const n of d.ahead.slice(0, 8)) d.judge(tap(n, 'perfect'));
    d.reach(33_999);
    expect(d.checkpoint - 34_000).toBeLessThanOrEqual(8000);
  });
});

describe('the streak', () => {
  it('counts arrows and time from its first arrow, in real ms; the longest is kept', () => {
    const d = new Drill(chart(40), 'AAA', timing, 2, { arrows: 3, ms: 400 });
    expect(d.before).toEqual({ arrows: 3, ms: 400 });
    play(d, [7]);
    // Arrows 0 to 6 at double speed
    expect(d.longest).toEqual({ arrows: 7, ms: 1500 });
    play(d, [2]);
    expect(d.longest.arrows).toBe(7);
    expect(d.best).toEqual(d.longest);
    expect(d.arrows).toBe(11);
  });

  it('stops at an arrow that was missed, which is known only once the next ones are hit', () => {
    const d = new Drill(chart(40), 'AAA', timing);
    for (const i of [0, 1, 2, 3, 5, 6]) d.judge(tap(note(i), 'perfect'));
    d.judge(tap(note(4), 'miss', 180));
    d.end();
    expect(d.longest).toEqual({ arrows: 4, ms: 1500 });
  });

  it('goes on through a checkpoint, and is whole only from the first arrow to the last', () => {
    const d = new Drill(chart(20), 'AAA', timing);
    play(d, [12]);
    expect(play(d)).toBe(true);
    expect([d.streak.arrows, d.whole]).toEqual([12, false]);
    // The end was reached in pieces: once more, from the top
    d.retry();
    expect(d.ahead).toHaveLength(20);
    play(d);
    expect(d.whole).toBe(true);
  });
});

describe('the take', () => {
  const ids = (d: Drill) => d.take.map((e) => e.note.id);

  it('goes back to what it was at the checkpoint, and is complete once the end is reached, in however many tries', () => {
    const d = new Drill(chart(20), 'AAA', timing);
    play(d, [12]);
    // The checkpoint at 4 s was passed with arrows 0 to 7, in one try
    expect(ids(d)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    play(d, [10]);
    expect(ids(d)).toHaveLength(8);
    expect(d.complete).toBe(false);
    play(d);
    expect([ids(d).length, d.complete, d.whole]).toEqual([20, true, false]);
  });

  it('a second time from the top starts a new one', () => {
    const d = new Drill(chart(20), 'AAA', timing);
    play(d);
    d.retry();
    expect(d.take).toEqual([]);
  });
});

describe('the worst bars', () => {
  it('the 8 where most arrows got away; none when nothing stands out or the drill is that short', () => {
    const d = new Drill(chart(200), 'AAA', timing);
    expect(d.worst).toBeNull();
    for (const i of [3, 90, 92, 92, 95, 160]) d.judge(tap(note(i), 'great', 60));
    const w = d.worst!;
    expect(w.slips).toBe(4);
    expect(w.from).toBeLessThanOrEqual(45_000);
    expect(w.to).toBeGreaterThan(47_500);
    expect(w.to - w.from).toBeLessThanOrEqual(16_000);
    const short = new Drill(chart(30), 'AAA', timing);
    for (let i = 0; i < 5; i++) short.judge(tap(note(4), 'great', 60));
    expect(short.worst).toBeNull();
  });
});

describe('kept per chart and grade', () => {
  beforeEach(() => localStorage.clear());
  const record = { best: { arrows: 214, ms: 31_000 }, last: { arrows: 900, slips: 14 } };

  it('apart for AAA and AAAA', () => {
    saveDrill('P/S', 'Hard', 'AAA', record);
    expect(getDrill('P/S', 'Hard', 'AAA')).toEqual(record);
    expect([getDrill('P/S', 'Hard', 'AAAA'), getDrill('P/S', 'Easy', 'AAA')]).toEqual([null, null]);
  });

  it('a full storage loses the record and nothing else', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    expect(() => saveDrill('P/S', 'Hard', 'AAA', record)).not.toThrow();
    expect(() => keepHeld('P/S', 'Hard', { AAA: 1000 })).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(2);
    full.mockRestore();
    warn.mockRestore();
  });

  it('damaged data is no record', () => {
    for (const raw of ['{', '[]', 'null', '{"P/S::Hard::AAA":7}', '{"P/S::Hard::AAA":{"best":{"arrows":"x","ms":1}}}']) {
      localStorage.setItem('sm99.drill.v1', raw);
      expect(getDrill('P/S', 'Hard', 'AAA')).toBeNull();
    }
    localStorage.setItem('sm99.drill.v1', '{"P/S::Hard::AAA":{"best":{"arrows":1,"ms":1},"last":{"arrows":-1}}}');
    expect(getDrill('P/S', 'Hard', 'AAA')).toEqual({ best: { arrows: 1, ms: 1 }, last: null });
  });
});
