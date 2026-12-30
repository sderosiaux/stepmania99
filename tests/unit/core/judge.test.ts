import { describe, it, expect } from 'vitest';
import { JudgeEngine, gradeForOffset, autoplayInputs, type JudgeEvent } from '../../../src/core/judge';
import { createScoreState, applyEvent, calculateGrade, calculatePercentage, calculateScore, chartTotals, fullComboTier, liveFullComboLamp } from '../../../src/core/score';
import type { Note, NoteType } from '../../../src/types';
import { DIRECTIONS } from '../../../src/types';

let nextId = 0;
const note = (lane: number, time: number, type: NoteType = 'tap', endTime?: number): Note => ({
  id: nextId++,
  time,
  beat: time / 500,
  lane,
  direction: DIRECTIONS[lane]!,
  type,
  quant: 4,
  ...(endTime !== undefined ? { endTime, endBeat: endTime / 500 } : {}),
});

const kinds = (evs: JudgeEvent[]) =>
  evs.map((e) => (e.kind === 'tap' ? `${e.grade}` : e.kind === 'hold' ? `hold:${e.grade}` : 'mine'));

describe('gradeForOffset', () => {
  it('uses J4 windows symmetrically', () => {
    expect(gradeForOffset(0)).toBe('marvelous');
    expect(gradeForOffset(-22.5)).toBe('marvelous');
    expect(gradeForOffset(30)).toBe('perfect');
    expect(gradeForOffset(-90)).toBe('great');
    expect(gradeForOffset(135)).toBe('good');
    expect(gradeForOffset(-180)).toBe('boo');
    expect(gradeForOffset(181)).toBe('miss');
  });
});

describe('JudgeEngine taps', () => {
  it('judges a press against the nearest note in the lane', () => {
    const e = new JudgeEngine([note(0, 1000), note(0, 1150)]);
    const ev = e.press(0, 1140);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ kind: 'tap', grade: 'marvelous' });
    expect((ev[0] as { note: Note }).note.time).toBe(1150);
  });

  it('ignores presses outside the boo window and on other lanes', () => {
    const e = new JudgeEngine([note(0, 1000)]);
    expect(e.press(0, 700)).toEqual([]);
    expect(e.press(1, 1000)).toEqual([]);
  });

  it('records signed offsets: negative early, positive late', () => {
    const e = new JudgeEngine([note(0, 1000), note(1, 1000)]);
    expect(e.press(0, 960)[0]).toMatchObject({ grade: 'perfect', offset: -40 });
    expect(e.press(1, 1100)[0]).toMatchObject({ grade: 'good', offset: 100 });
  });

  it('misses a note once its window has fully passed, at the window edge', () => {
    const e = new JudgeEngine([note(2, 1000)]);
    expect(e.advance(1180)).toEqual([]);
    const ev = e.advance(1300);
    expect(ev[0]).toMatchObject({ kind: 'tap', grade: 'miss', time: 1180 });
    expect(e.isComplete()).toBe(true);
  });

  it('judges each note of a jump independently', () => {
    const e = new JudgeEngine([note(0, 1000), note(3, 1000)]);
    expect(kinds([...e.press(0, 1000), ...e.press(3, 1060)])).toEqual(['marvelous', 'great']);
  });

  it('a press is consumed by a single note (no double-hit on jacks)', () => {
    const e = new JudgeEngine([note(0, 1000), note(0, 1100)]);
    expect(e.press(0, 1050)).toHaveLength(1);
    expect(e.get(e.getNotes()[1]!).grade).toBeUndefined();
  });
});

describe('JudgeEngine holds', () => {
  it('OK when held to the end', () => {
    const e = new JudgeEngine([note(1, 1000, 'hold', 2000)]);
    expect(kinds(e.press(1, 1000))).toEqual(['marvelous']);
    expect(kinds(e.advance(2000))).toEqual(['hold:ok']);
  });

  it('survives a release shorter than 250ms and re-press', () => {
    const e = new JudgeEngine([note(1, 1000, 'hold', 2000)]);
    e.press(1, 1000);
    e.release(1, 1400);
    expect(e.press(1, 1600)).toEqual([]);
    expect(kinds(e.advance(2100))).toEqual(['hold:ok']);
  });

  it('NG 250ms after a release, at the exact death time', () => {
    const e = new JudgeEngine([note(1, 1000, 'hold', 2000)]);
    e.press(1, 1000);
    e.release(1, 1400);
    const ev = e.advance(1700);
    expect(ev[0]).toMatchObject({ kind: 'hold', grade: 'ng', time: 1650 });
    expect(e.get(e.getNotes()[0]!).hold!.droppedAt).toBe(1650);
  });

  it('releasing within 250ms of the tail is still OK', () => {
    const e = new JudgeEngine([note(1, 1000, 'hold', 2000)]);
    e.press(1, 1000);
    e.release(1, 1850);
    expect(kinds(e.advance(2050))).toEqual(['hold:ok']);
  });

  it('a missed head is a miss AND an NG', () => {
    const e = new JudgeEngine([note(1, 1000, 'hold', 2000)]);
    expect(kinds(e.advance(1500))).toEqual(['miss', 'hold:ng']);
  });
});

describe('JudgeEngine rolls', () => {
  it('must be re-tapped every 500ms even while held', () => {
    const e = new JudgeEngine([note(2, 1000, 'roll', 3000)]);
    e.press(2, 1000);
    expect(kinds(e.advance(1600))).toEqual(['hold:ng']);
  });

  it('OK when tapped regularly', () => {
    const e = new JudgeEngine([note(2, 1000, 'roll', 3000)]);
    e.press(2, 1000);
    for (let t = 1300; t < 3000; t += 300) {
      e.release(2, t - 50);
      e.press(2, t);
    }
    expect(kinds(e.advance(3000))).toEqual(['hold:ok']);
  });
});

describe('JudgeEngine mines', () => {
  it('explodes when the lane is held while it passes', () => {
    const e = new JudgeEngine([note(3, 1000, 'mine')]);
    e.press(3, 800);
    expect(kinds(e.advance(1010))).toEqual(['mine']);
  });

  it('explodes on a press inside its window', () => {
    const e = new JudgeEngine([note(3, 1000, 'mine')]);
    expect(kinds(e.press(3, 1050))).toEqual(['mine']);
  });

  it('is avoided silently otherwise', () => {
    const e = new JudgeEngine([note(3, 1000, 'mine')]);
    expect(e.advance(1200)).toEqual([]);
    expect(e.isComplete()).toBe(true);
  });
});

describe('autoplay', () => {
  it('earns AAAA on a mixed chart through the real judge path', () => {
    const notes = [
      note(0, 1000), note(1, 1000), note(0, 1062.5), note(0, 1125), note(2, 1200, 'hold', 2400),
      note(3, 1300, 'roll', 2500), note(1, 1500, 'mine'), note(1, 1600), note(0, 2600), note(2, 2600),
    ];
    const e = new JudgeEngine(notes);
    const t = chartTotals({ notes });
    let s = createScoreState(t.steps, t.freezes);
    for (const inp of autoplayInputs(notes)) {
      for (const ev of inp.pressed ? e.press(inp.lane, inp.time) : e.release(inp.lane, inp.time)) s = applyEvent(s, ev);
    }
    for (const ev of e.advance(10_000)) s = applyEvent(s, ev);
    expect(e.isComplete()).toBe(true);
    expect(s.counts.marvelous).toBe(t.steps);
    expect(s.holds.ok).toBe(2);
    expect(s.minesHit).toBe(0);
    expect(calculateGrade(s)).toBe('AAAA');
    expect(calculatePercentage(s)).toBe(100);
    expect(calculateScore(s)).toBe(1_000_000);
    expect(fullComboTier(s)).toBe('marvelous');
  });
});

describe('score', () => {
  const tap = (grade: 'marvelous' | 'perfect' | 'great' | 'good' | 'boo' | 'miss'): JudgeEvent => ({
    kind: 'tap', note: note(0, 0), grade, offset: 0, time: 0,
  });

  it('good breaks combo, great keeps it', () => {
    let s = createScoreState(10, 0);
    s = applyEvent(applyEvent(s, tap('marvelous')), tap('great'));
    expect(s.combo).toBe(2);
    s = applyEvent(s, tap('good'));
    expect(s.combo).toBe(0);
    expect(s.maxCombo).toBe(2);
  });

  it('holds count toward percentage; NG blocks AAA', () => {
    let s = createScoreState(1, 1);
    s = applyEvent(s, tap('marvelous'));
    s = applyEvent(s, { kind: 'hold', note: note(0, 0, 'hold', 1), grade: 'ng', time: 0 });
    expect(calculatePercentage(s)).toBe(50);
    expect(calculateGrade(s)).toBe('C');
    expect(fullComboTier(s)).toBeNull();
  });

  it('perfects give AAA, not AAAA', () => {
    let s = createScoreState(2, 0);
    s = applyEvent(applyEvent(s, tap('marvelous')), tap('perfect'));
    expect(calculateGrade(s)).toBe('AAA');
  });

  it('fails when life reaches 0, unless failing is disabled', () => {
    let s = createScoreState(10, 0);
    for (let i = 0; i < 5; i++) s = applyEvent(s, tap('miss'));
    expect(s.failed).toBe(true);
    expect(calculateGrade(s)).toBe('E');
    let s2 = createScoreState(10, 0);
    for (let i = 0; i < 5; i++) s2 = applyEvent(s2, tap('miss'), false);
    expect(s2.failed).toBe(false);
  });

  it('is immutable', () => {
    const s = createScoreState(1, 0);
    applyEvent(s, tap('marvelous'));
    expect(s.counts.marvelous).toBe(0);
  });
});

describe('score rules (the arcade Run cards)', () => {
  type Grade = 'marvelous' | 'perfect' | 'great' | 'good' | 'boo' | 'miss';
  const tap = (grade: Grade): JudgeEvent => ({ kind: 'tap', note: note(0, 0), grade, offset: 0, time: 0 });
  const hold = (grade: 'ok' | 'ng'): JudgeEvent => ({ kind: 'hold', note: note(0, 0, 'hold', 1), grade, time: 0 });
  const mine: JudgeEvent = { kind: 'mine', note: note(0, 0, 'mine'), time: 0 };
  const play = (s: ReturnType<typeof createScoreState>, events: JudgeEvent[]) => events.reduce((acc, e) => applyEvent(acc, e), s);
  const mixed = (): JudgeEvent[] => [tap('marvelous'), tap('perfect'), tap('great'), tap('good'), tap('boo'), tap('miss'), hold('ok'), hold('ng'), mine, tap('marvelous')];

  it('without rules the state is the plain one, with no rule fields', () => {
    const s = createScoreState(10, 1, 40);
    expect('rules' in s).toBe(false);
    expect('shields' in s).toBe(false);
    expect(play(s, mixed())).toMatchObject({ life: 40 + 1 + 1 + 0.5 + 0 - 5 - 10 + 1 - 8 - 10 + 1, combo: 1, maxCombo: 3 });
  });

  it('an empty rule set plays exactly like no rules', () => {
    const plain = play(createScoreState(10, 1), mixed());
    const ruled = play(createScoreState(10, 1, undefined, {}), mixed());
    expect({ ...ruled, rules: undefined, shields: undefined }).toEqual({ ...plain, rules: undefined, shields: undefined });
    expect(ruled.shields).toBe(0);
  });

  it('Glass: only Perfect and better keep the combo, and a Great costs a Boo\'s life', () => {
    const s = play(createScoreState(10, 0, 50, { comboFrom: 'perfect' }), [tap('marvelous'), tap('perfect'), tap('great')]);
    expect(s.combo).toBe(0);
    expect(s.maxCombo).toBe(2);
    expect(s.life).toBe(50 + 1 + 1 - 5);
    // A Great that breaks no combo still costs: the combo is not the point, the life is
    expect(applyEvent(createScoreState(10, 0, 50, { comboFrom: 'perfect' }), tap('great')).life).toBe(45);
  });

  it('under Glass a Good costs 5 like a Great (a worse hit never costs less than a better one); Boo and miss are as usual', () => {
    const glass = play(createScoreState(10, 0, 50, { comboFrom: 'perfect' }), [tap('good'), tap('boo'), tap('miss')]);
    const plain = play(createScoreState(10, 0, 50), [tap('good'), tap('boo'), tap('miss')]);
    expect(glass.life).toBe(plain.life - 5);
    expect(glass.combo).toBe(0);
    const great = applyEvent(createScoreState(10, 0, 50, { comboFrom: 'perfect' }), tap('great'));
    const good = applyEvent(createScoreState(10, 0, 50, { comboFrom: 'perfect' }), tap('good'));
    expect(good.life).toBeLessThanOrEqual(great.life);
  });

  it('Glass with No Regen: the Great still costs 5, nothing heals', () => {
    const s = play(createScoreState(10, 0, 50, { comboFrom: 'perfect', noRegen: true }), [tap('marvelous'), tap('great'), tap('great')]);
    expect(s.life).toBe(40);
  });

  it('Glass can fail the chart on Greats alone', () => {
    let s = createScoreState(20, 0, 10, { comboFrom: 'perfect' });
    s = applyEvent(s, tap('great'));
    expect(s).toMatchObject({ life: 5, failed: false });
    s = applyEvent(s, tap('great'));
    expect(s).toMatchObject({ life: 0, failed: true });
  });

  it('Steady Hands: Great, Good and Boo keep the combo and cost no life; a miss still costs', () => {
    let s = play(createScoreState(10, 0, 50, { comboFrom: 'boo' }), [tap('great'), tap('good'), tap('boo'), tap('marvelous')]);
    expect(s.combo).toBe(4);
    expect(s.life).toBe(50 + 0.5 + 0 + 0 + 1);
    s = applyEvent(s, tap('miss'));
    expect(s).toMatchObject({ combo: 0, life: 41.5 });
    // Freezes and mines are not taps: they cost as usual
    s = play(s, [hold('ng'), mine]);
    expect(s.life).toBe(41.5 - 8 - 10);
  });

  it('Shield: a miss or a boo costs no life and keeps the combo, one charge each', () => {
    let s = play(createScoreState(10, 0, 50, { shields: 2 }), [tap('marvelous'), tap('marvelous')]);
    s = applyEvent(s, tap('miss'));
    expect(s).toMatchObject({ life: 52, combo: 2, shields: 1 });
    expect(s.counts.miss).toBe(1);
    s = applyEvent(s, tap('boo'));
    expect(s).toMatchObject({ life: 52, combo: 2, shields: 0 });
    s = applyEvent(s, tap('miss'));
    expect(s).toMatchObject({ life: 42, combo: 0, shields: 0 });
  });

  it('Shield leaves a Good, a freeze NG and a mine alone', () => {
    const s = play(createScoreState(10, 1, 50, { shields: 3 }), [tap('marvelous'), tap('good'), hold('ng'), mine]);
    expect(s).toMatchObject({ shields: 3, combo: 0, life: 51 - 8 - 10 });
  });

  it('Shield with Glass: a charge takes what Glass does to a Great (the 5 life and the break)', () => {
    let s = play(createScoreState(10, 0, 50, { comboFrom: 'perfect', shields: 1 }), [tap('marvelous'), tap('great')]);
    // The shielded Great is a plain Great again: +0.5, combo on
    expect(s).toMatchObject({ combo: 2, shields: 0, life: 51.5 });
    s = applyEvent(s, tap('great'));
    expect(s).toMatchObject({ combo: 0, shields: 0, life: 46.5 });
  });

  it('Shield with Glass: a charge takes a Good as it takes a Great (no life lost, the combo goes on); a plain Good spends none', () => {
    const s = play(createScoreState(10, 0, 50, { comboFrom: 'perfect', shields: 1 }), [tap('marvelous'), tap('good')]);
    expect(s).toMatchObject({ combo: 1, shields: 0, life: 51 });
    const plain = play(createScoreState(10, 0, 50, { shields: 1 }), [tap('marvelous'), tap('good')]);
    expect(plain).toMatchObject({ combo: 0, shields: 1, life: 51 });
  });

  it('Steady Hands beats Glass: its Great costs nothing, no charge is spent on a Great, a Good or a Boo', () => {
    const s = play(createScoreState(10, 0, 50, { comboFrom: 'boo', shields: 1 }), [tap('great'), tap('good'), tap('boo')]);
    expect(s).toMatchObject({ combo: 3, shields: 1, life: 50.5 });
    // The miss is the shield's
    expect(applyEvent(s, tap('miss'))).toMatchObject({ combo: 3, shields: 0, life: 50.5 });
  });

  it('No Regen: no judgment gives life, losses stay', () => {
    const s = play(createScoreState(10, 2, 50, { noRegen: true }), [tap('marvelous'), tap('perfect'), tap('great'), hold('ok'), tap('boo'), hold('ng')]);
    expect(s.life).toBe(50 - 5 - 8);
  });

  it('Vampire: Marvelous gives double, a miss costs double', () => {
    expect(play(createScoreState(10, 0, 50, { vampire: true }), [tap('marvelous'), tap('perfect')]).life).toBe(53);
    expect(play(createScoreState(10, 0, 50, { vampire: true }), [tap('miss'), tap('boo')]).life).toBe(25);
  });

  it('No Regen with Vampire: the Marvelous is the only life source', () => {
    const s = play(createScoreState(10, 1, 50, { noRegen: true, vampire: true }), [tap('marvelous'), tap('perfect'), tap('great'), hold('ok'), tap('marvelous')]);
    expect(s.life).toBe(54);
  });

  it('Vampire with a Shield: the doubled miss is absorbed too', () => {
    expect(applyEvent(createScoreState(10, 0, 50, { vampire: true, shields: 1 }), tap('miss')).life).toBe(50);
  });

  it('Clean Sweep: every 50 combo gives +5 life, freezes included', () => {
    let s = createScoreState(200, 1, 20, { comboHeal: { every: 50, life: 5 }, noRegen: true });
    for (let i = 0; i < 49; i++) s = applyEvent(s, tap('marvelous'));
    expect(s.life).toBe(20);
    s = applyEvent(s, hold('ok'));
    expect(s).toMatchObject({ combo: 50, life: 25 });
    for (let i = 0; i < 50; i++) s = applyEvent(s, tap('great'));
    expect(s.life).toBe(30);
  });

  it('a rule set can still fail the chart', () => {
    let s = createScoreState(10, 0, 30, { vampire: true, shields: 1 });
    s = play(s, [tap('miss'), tap('miss')]);
    expect(s).toMatchObject({ life: 10, failed: false });
    s = applyEvent(s, tap('miss'));
    expect(s.failed).toBe(true);
  });
});

describe('JudgeEngine at a music rate', () => {
  it('keeps windows in real time and reports real-ms offsets', () => {
    // At 0.5x, 20 ms of song time is 40 ms of real time: a Perfect, not a Marvelous
    const e = new JudgeEngine([note(0, 1000)], 0.5);
    expect(e.press(0, 1020)[0]).toMatchObject({ grade: 'perfect', offset: 40 });
  });

  it('misses after the real-time boo window, scaled into song time', () => {
    const e = new JudgeEngine([note(0, 1000)], 1.5);
    expect(e.advance(1000 + 180 * 1.5 - 1)).toEqual([]);
    expect(kinds(e.advance(1000 + 180 * 1.5 + 1))).toEqual(['miss']);
  });

  it('scales the hold release window too', () => {
    const e = new JudgeEngine([note(1, 1000, 'hold', 3000)], 0.5);
    e.press(1, 1000);
    e.release(1, 1200);
    // 250 ms real = 125 ms of song time at 0.5x
    expect(kinds(e.advance(1330))).toEqual(['hold:ng']);
  });
});

describe('full combo needs the whole chart', () => {
  it('is not a full combo while notes remain unjudged', () => {
    const s = applyEvent(createScoreState(3, 0), { kind: 'tap', note: note(0, 0), grade: 'marvelous', offset: 0, time: 0 });
    expect(fullComboTier(s)).toBeNull();
  });
});

describe('review regressions', () => {
  it('a press judges the closest note: the tap, not a mine 62 ms later', () => {
    const e = new JudgeEngine([note(0, 1000), note(0, 1062, 'mine')]);
    expect(kinds(e.press(0, 1000))).toEqual(['marvelous']);
  });

  it('a press closer to a mine than to any tap explodes the mine only', () => {
    const e = new JudgeEngine([note(0, 1000, 'mine'), note(0, 1150)]);
    expect(kinds(e.press(0, 1010))).toEqual(['mine']);
  });

  it('a mine crossed while held explodes even behind a pending tap', () => {
    const e = new JudgeEngine([note(0, 1000), note(0, 1100, 'mine')]);
    e.press(0, 700);
    expect(kinds(e.advance(1300))).toEqual(['mine', 'miss']);
  });

  it('roll re-taps do not steal the next tap', () => {
    const e = new JudgeEngine([note(2, 1000, 'roll', 1500), note(2, 1650)]);
    e.press(2, 1000);
    e.release(2, 1440);
    expect(e.press(2, 1450)).toEqual([]);
    expect(kinds(e.advance(1500))).toEqual(['hold:ok']);
    e.release(2, 1600);
    expect(kinds(e.press(2, 1650))).toEqual(['marvelous']);
  });

  it('autoplay is perfect around mines and after rolls', () => {
    const notes = [note(0, 1000), note(0, 1060, 'mine'), note(1, 2000, 'roll', 2500), note(1, 2650)];
    const e = new JudgeEngine(notes);
    const evs: JudgeEvent[] = [];
    for (const i of autoplayInputs(notes)) evs.push(...(i.pressed ? e.press(i.lane, i.time) : e.release(i.lane, i.time)));
    evs.push(...e.advance(5000));
    expect(kinds(evs)).toEqual(['marvelous', 'marvelous', 'hold:ok', 'marvelous']);
  });
});

describe('dismiss: a note taken out of play without a judgment', () => {
  it('no press lands on it: the next note gets the press, even when the dismissed one is closer', () => {
    const notes = [note(2, 1000), note(2, 1150), note(2, 1300)];
    const e = new JudgeEngine(notes);
    expect(kinds(e.press(2, 1000))).toEqual(['marvelous']);
    e.dismiss(notes[1]!);
    // 70 ms from the dismissed note, 80 ms early for the next one
    const ev = e.press(2, 1220);
    expect(kinds(ev)).toEqual(['great']);
    expect((ev[0] as { note: Note }).note.time).toBe(1300);
  });

  it('it is never missed, and the chart completes without it', () => {
    const notes = [note(0, 1000), note(0, 2000), note(1, 1500)];
    const e = new JudgeEngine(notes);
    e.dismiss(notes[0]!);
    expect(kinds(e.advance(1900))).toEqual(['miss']);
    expect(e.get(notes[0]!)).toEqual({ resolved: true });
    expect(kinds(e.press(0, 2000))).toEqual(['marvelous']);
    expect(e.isComplete()).toBe(true);
  });

  it('a dismissed hold gives no head and no tail', () => {
    const notes = [note(3, 1000, 'hold', 2000)];
    const e = new JudgeEngine(notes);
    e.dismiss(notes[0]!);
    expect(e.press(3, 1000)).toEqual([]);
    expect(e.advance(3000)).toEqual([]);
    expect(e.isComplete()).toBe(true);
  });

  it('dismissed behind a pending one on its lane is skipped when the clock gets there', () => {
    const notes = [note(1, 1000), note(1, 1100), note(1, 1200)];
    const e = new JudgeEngine(notes);
    e.dismiss(notes[1]!);
    expect(kinds(e.advance(1500))).toEqual(['miss', 'miss']);
    expect(e.isComplete()).toBe(true);
    // Dismissing a note already judged changes nothing
    e.dismiss(notes[0]!);
    expect(e.get(notes[0]!).grade).toBe('miss');
  });
});

describe('per-lane grace, hold re-grip, Tight windows and live FC lamp', () => {
  it('pressing one lane does not strip the 25 ms input grace from another lane', () => {
    // Frame 1 at songNow = 1000 (grace horizon = 975): lane 1 has a note at 812 (misses after 992).
    // Lane 0 is pressed at 998; lane 1 must stay alive at advance(975) so an event at 990 still hits!
    const e = new JudgeEngine([note(0, 1000), note(1, 812)]);
    expect(kinds(e.press(0, 998))).toEqual(['marvelous']);
    expect(e.advance(975)).toEqual([]);
    expect(kinds(e.press(1, 990))).toEqual(['boo']);
  });

  it('a pad bounce / re-grip inside an active hold never early-Boos a tap past the tail', () => {
    const e = new JudgeEngine([note(1, 1000, 'hold', 2000), note(1, 2030)]);
    expect(kinds(e.press(1, 1000))).toEqual(['marvelous']);
    // Brief 30 ms release + re-press 120 ms before tail (-150 ms from the 2030 tap)
    e.release(1, 1850);
    expect(e.press(1, 1880)).toEqual([]);
    expect(e.get(e.getNotes()[1]!).grade).toBeUndefined();
    expect(kinds(e.advance(2000))).toEqual(['hold:ok']);
    e.release(1, 2010);
    expect(kinds(e.press(1, 2030))).toEqual(['marvelous']);
  });

  it('an intentional early lift near a hold tail can still hit an immediate post-tail tap Marvelous', () => {
    const e = new JudgeEngine([note(1, 1000, 'hold', 2000), note(1, 2015)]);
    e.press(1, 1000);
    e.release(1, 1940);
    expect(kinds(e.press(1, 1995))).toEqual(['marvelous']);
    expect(kinds(e.advance(2000))).toEqual(['hold:ok']);
  });

  it('Tight (noBoo) window ignores stray taps 135–180 ms early instead of chain-breaking streams', () => {
    const e = new JudgeEngine([note(0, 1000), note(1, 1000)], 1, { noBoo: true });
    // -160 ms stray press is ignored; the note remains available for an on-time Marvelous
    expect(e.press(0, 840)).toEqual([]);
    expect(kinds(e.press(0, 1000))).toEqual(['marvelous']);
    // Unhit note on lane 1 misses right past +135 ms
    expect(e.advance(1135)).toEqual([]);
    const missed = e.advance(1136);
    expect(missed[0]).toMatchObject({ kind: 'tap', grade: 'miss', offset: 135, time: 1135 });
  });

  it('liveFullComboLamp tracks MFC → PFC → FC → broken mid-run', () => {
    let s = createScoreState(10, 1);
    expect(liveFullComboLamp(s)).toBeNull();
    s = applyEvent(s, { kind: 'tap', note: note(0, 0), grade: 'marvelous', offset: 0, time: 0 });
    expect(liveFullComboLamp(s)).toBe('marvelous');
    s = applyEvent(s, { kind: 'tap', note: note(0, 0), grade: 'perfect', offset: 30, time: 0 });
    expect(liveFullComboLamp(s)).toBe('perfect');
    s = applyEvent(s, { kind: 'tap', note: note(0, 0), grade: 'great', offset: 60, time: 0 });
    expect(liveFullComboLamp(s)).toBe('great');
    s = applyEvent(s, { kind: 'tap', note: note(0, 0), grade: 'good', offset: 110, time: 0 });
    expect(liveFullComboLamp(s)).toBeNull();
  });
});
