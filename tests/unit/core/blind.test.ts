import { describe, expect, it } from 'vitest';
import { Blind } from '../../../src/core/blind';
import type { JudgeEvent } from '../../../src/core/judge';
import type { Note } from '../../../src/types';

// Hidden practice: the better it goes, the sooner arrows vanish. At C750 an arrow is in sight for 567 ms.

/** Plays arrows one after the other on a clock, as the game does: a press is known at once, a miss once its window has closed */
function player({ inSight = 567, gap = 200, rate = 1, best = 0 } = {}) {
  const blind = new Blind(inSight, best, rate);
  let now = 0;
  let next = 1000;
  let due: { at: number; e: JudgeEvent }[] = [];
  const at = (time: number, known: number, e: Partial<JudgeEvent>) => void due.push({ at: known, e: { kind: 'tap', note: { id: time, time, lane: 0 } as Note, offset: 0, time: known, ...e } as JudgeEvent });
  const tick = (until: number) => {
    for (; now < until; now += 5 * rate) {
      const known = due.filter((d) => d.at <= now);
      due = due.filter((d) => d.at > now);
      for (const d of known.sort((a, b) => a.at - b.at)) blind.judge(d.e);
      blind.reach(now - 250 * rate, now);
    }
  };
  return {
    blind,
    at,
    /** One letter per arrow: `.` Perfect, `x` Great, `m` missed. Returns where arrows vanish once everything is known */
    play(run: string): number {
      for (const c of run) {
        if (c === 'm') at(next, next + 205 * rate, { grade: 'miss' } as Partial<JudgeEvent>);
        else at(next, next, { grade: c === 'x' ? 'great' : 'perfect' } as Partial<JudgeEvent>);
        next += gap * rate;
      }
      return this.rest();
    },
    /** Long enough for what was on its way to go by */
    rest(): number {
      tick(next + 300 * rate);
      next = now + 1000 * rate;
      return blind.ms;
    },
    lap(): void {
      blind.lap();
      [now, next] = [0, 1000];
    },
    next: () => next,
  };
}
const count = '.'.repeat(16);

describe('Blind', () => {
  it('16 arrows in a row, and they vanish 50 ms sooner', () => {
    const p = player();
    expect([p.blind.ms, p.blind.best]).toEqual([100, 0]);
    expect(p.play('.'.repeat(15))).toBe(100);
    expect(p.play('.')).toBe(150);
    expect(p.blind.best).toBe(100);
    expect(p.play(count)).toBe(200);
    expect(p.blind.best).toBe(150);
  });

  it('a slip starts the count again, a second one too; the third within 16 brings them back, never to the receptors', () => {
    const p = player();
    p.play(count);
    expect(p.play(`${'.'.repeat(12)}x......x......`)).toBe(150);
    expect(p.play('x')).toBe(100);
    expect(p.play('xxx')).toBe(50);
    expect(p.play('xxxxxx')).toBe(50);
  });

  it('three slips far apart are not a lost thread', () => {
    const p = player();
    p.play(count);
    expect(p.play(`x${'.'.repeat(8)}x${'.'.repeat(7)}x${'.'.repeat(8)}x`)).toBe(150);
  });

  it('a miss is known late: arrows hit after it do not fill the count', () => {
    const p = player({ gap: 100 });
    expect(p.play(`${'.'.repeat(14)}m..`)).toBe(100);
    expect(p.blind.best).toBe(0);
  });

  it('a count once full is not undone by the arrow after it', () => {
    const p = player({ gap: 100 });
    expect(p.play(`${count}x`)).toBe(150);
  });

  it('one row is one slip, be it a jump or a freeze nobody caught', () => {
    const p = player();
    p.play(count);
    for (let i = 0; i < 2; i++) {
      const t = p.next();
      p.at(t, t, { grade: 'great' } as Partial<JudgeEvent>);
      p.at(t, t, { grade: 'great' } as Partial<JudgeEvent>);
      expect(p.rest()).toBe(150);
    }
    p.play(count);
    for (let i = 0; i < 2; i++) {
      const t = p.next();
      p.at(t, t + 205, { grade: 'miss' } as Partial<JudgeEvent>);
      p.at(t, t + 205, { kind: 'hold', grade: 'ng' } as Partial<JudgeEvent>);
      expect(p.rest()).toBe(200);
    }
  });

  it('a mine and a freeze let go are slips, when they happen and not at their arrow; a freeze held is nothing', () => {
    const p = player();
    const head = p.next();
    p.play(count);
    const late = (at: number, e: Partial<JudgeEvent>) => (p.at(at, p.next(), e), p.rest());
    expect(late(head - 1, { kind: 'hold', grade: 'ok' } as Partial<JudgeEvent>)).toBe(150);
    late(head - 2, { kind: 'hold', grade: 'ng' } as Partial<JudgeEvent>);
    late(head - 3, { kind: 'hold', grade: 'ok' } as Partial<JudgeEvent>);
    expect(late(p.next(), { kind: 'mine' } as Partial<JudgeEvent>)).toBe(150);
    expect(late(head - 4, { kind: 'hold', grade: 'ng' } as Partial<JudgeEvent>)).toBe(100);
  });

  it('arrows already on their way at a change say nothing of it', () => {
    // The count is known 250 ms after its last arrow. Until 100 ms after that, arrows vanish by the old rule
    expect(player({ gap: 25 }).play(`${count}${'.'.repeat(10)}xxx`)).toBe(150);
    expect(player({ gap: 25 }).play(`${count}${'.'.repeat(14)}xxx`)).toBe(100);
  });

  it('leaves 150 ms to read an arrow, whatever the speed, in whole steps', () => {
    const p = player();
    for (let i = 0; i < 9; i++) p.play(count);
    expect([p.blind.ms, p.blind.best]).toEqual([400, 400]);
    const first = (inSight: number) => player({ inSight }).blind.ms;
    expect([first(425), first(220), first(90)]).toEqual([100, 50, 0]);
    // Too fast to hide anything: it never does
    const fast = player({ inSight: 90 });
    expect([fast.play('xxx'), fast.play(count)]).toEqual([0, 0]);
  });

  it('at another rate the time without arrows is still real time', () => {
    // Known after 250 real ms, and on their way for 100 more: twice that in the song, where arrows are 50 ms apart
    expect(player({ rate: 2, gap: 25 }).play(`${count}${'.'.repeat(10)}xxx`)).toBe(150);
    expect(player({ rate: 2, gap: 25 }).play(`${count}${'.'.repeat(14)}xxx`)).toBe(100);
  });

  it('goes on from one lap to the next, where song times start over', () => {
    const p = player();
    for (let i = 0; i < 3; i++) p.play(count);
    p.lap();
    expect(p.play(count)).toBe(300);
    p.play('xx');
    p.lap();
    expect(p.play('x')).toBe(250);
  });

  it('settles where about one arrow in ten gets away, and does not fidget', () => {
    // What was measured on a real song: 9 % of slips 150 ms without the arrows, half as many more at 350, and one calls another
    let seed = 1;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const blind = new Blind(567);
    const [minutes, gap] = [20, 200];
    let [slips, moves, last, before, arrows] = [0, 0, blind.ms, false, 0];
    for (let now = 0; now < minutes * 60_000; now += gap, arrows++) {
      before = random() < 0.09 * 1.5 ** ((blind.ms - 150) / 200) + (before ? 0.15 : 0);
      if (before) slips++;
      blind.judge({ kind: 'tap', note: { id: now, time: now, lane: 0 } as Note, grade: before ? 'great' : 'marvelous', offset: 0, time: now });
      blind.reach(now - 250, now);
      if (blind.ms !== last) moves++;
      last = blind.ms;
    }
    expect(slips / arrows).toBeGreaterThan(0.08);
    expect(slips / arrows).toBeLessThan(0.13);
    expect(blind.usual).toBeGreaterThanOrEqual(100);
    expect(blind.usual).toBeLessThanOrEqual(250);
    expect(moves / minutes).toBeLessThan(18);
  });
});
