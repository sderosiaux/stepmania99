import { describe, it, expect } from 'vitest';
import {
  ANNOUNCE_MS,
  ANSWER_TIMEOUT_MS,
  CLEAR_PAUSE_MS,
  END_PAUSE_MS,
  EXPIRY_GRACE_MS,
  FIRST_ROUND_MS,
  GROUP_GAP_MS,
  IDIOM_CHANCE,
  JUMP_CHANCE,
  JUMP_WINDOW_MS,
  LIT_SHARE,
  MISTAKE_PAUSE_MS,
  MemoryAttempt,
  STEP_MS,
  allowedLanes,
  answerOrder,
  bestRun,
  callRate,
  callSchedule,
  idiomCompletions,
  isReverse,
  litLanes,
  maxStart,
  newSequence,
  nextStep,
  parseMemoryRun,
  reversesPassed,
  roundOf,
  type MemoryEvent,
  type MemoryRun,
  type Step,
  MAX_SAVED_LENGTH,
} from '../../../../src/arcade/memory/rules';

/** Seeded random (mulberry32): the same seed, the same attempt */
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

/** A fixed sequence of values, cycled */
const cycle =
  (...values: number[]) =>
  () => {
    const v = values.shift()!;
    values.push(v);
    return v;
  };

const singles = (...lanes: number[]): Step[] => lanes.map((l) => [l]);
const hasTriple = (seq: readonly Step[], upTo = seq.length): boolean =>
  seq.slice(0, upTo).some((s, i) => i >= 2 && s.length === 1 && seq[i - 1]!.length === 1 && seq[i - 2]!.length === 1 && s[0] === seq[i - 1]![0] && s[0] === seq[i - 2]![0]);

/** Presses the round's expected steps from `t`, `gap` apart (both keys of a jump at once); returns every event and the time after */
function answer(a: MemoryAttempt, t: number, gap = 300, steps = a.round.expected): { events: MemoryEvent[]; t: number } {
  const events: MemoryEvent[] = [];
  for (const s of steps) {
    for (const lane of s) events.push(...a.press(lane, t));
    t += gap;
  }
  return { events, t };
}
const types = (events: MemoryEvent[]) => events.map((e) => e.type);

describe('sequence growth', () => {
  it('the first round has 3 single arrows, and each addition is one more step at the end', () => {
    const random = seeded(1);
    const seq = newSequence(3, random);
    expect(seq).toHaveLength(3);
    expect(seq.every((s) => s.length === 1 && s[0]! >= 0 && s[0]! < 4)).toBe(true);
    const longer = [...seq, nextStep(seq, random).step];
    expect(longer.slice(0, 3)).toEqual(seq);
  });

  it('round n plays n + 2 arrows', () => {
    expect(roundOf(3)).toBe(1);
    expect(roundOf(10)).toBe(8);
  });

  it('no lane three times in a row before round 8 (length 10); after, it can happen', () => {
    let later = 0;
    for (let seed = 0; seed < 400; seed++) {
      const seq = newSequence(40, seeded(seed));
      expect(hasTriple(seq, 9)).toBe(false);
      if (hasTriple(seq)) later++;
    }
    expect(later).toBeGreaterThan(0);
  });

  it('the triple rule is decided by the length the new arrow makes', () => {
    expect(allowedLanes(singles(1, 2, 3, 0, 1, 2, 3, 3))).toEqual([0, 1, 2]);
    expect(allowedLanes(singles(1, 2, 3, 0, 1, 2, 3, 0, 0))).toEqual([0, 1, 2, 3]);
    // A lane that came only once is always allowed
    expect(allowedLanes(singles(0, 1))).toEqual([0, 1, 2, 3]);
  });

  it('random additions cover every lane', () => {
    const seen = new Set<number>();
    const random = seeded(7);
    for (let i = 0; i < 200; i++) seen.add(nextStep(singles(0, 2), random).step[0]!);
    expect([...seen].sort()).toEqual([0, 1, 2, 3]);
  });
});

describe('idioms', () => {
  it('a staircase goes on the way it started, inside the four lanes', () => {
    expect(idiomCompletions(singles(0, 1))).toEqual([{ idiom: 'staircase', lane: 2 }]);
    expect(idiomCompletions(singles(3, 2))).toEqual([{ idiom: 'staircase', lane: 1 }]);
    expect(idiomCompletions(singles(2, 3))).toEqual([]);
    expect(idiomCompletions(singles(0, 2))).toEqual([]);
  });

  it('a trill a b a completes with b', () => {
    expect(idiomCompletions(singles(0, 3, 0))).toContainEqual({ idiom: 'trill', lane: 3 });
  });

  it('a reversal comes back the way it went: a b b → a, a b c b → a', () => {
    expect(idiomCompletions(singles(0, 3, 3))).toContainEqual({ idiom: 'reversal', lane: 0 });
    expect(idiomCompletions(singles(0, 1, 2, 1))).toContainEqual({ idiom: 'reversal', lane: 0 });
    // a b a b is a trill, not a reversal
    expect(idiomCompletions(singles(0, 1, 0, 1)).map((o) => o.idiom)).not.toContain('reversal');
  });

  it('idioms are single-arrow figures: a jump in the tail stops them', () => {
    expect(idiomCompletions([[0], [1, 3]])).toEqual([]);
  });

  it('a drawn idiom completes the figure; one addition in five is an idiom when the tail allows one', () => {
    // First draw under 1/5: an idiom; the tail (← ↓) only allows the staircase
    expect(nextStep(singles(0, 1), cycle(0.1, 0))).toEqual({ step: [2], kind: 'idiom', idiom: 'staircase' });
    const random = seeded(42);
    let idioms = 0;
    const n = 20000;
    for (let i = 0; i < n; i++) if (nextStep(singles(0, 1), random).kind === 'idiom') idioms++;
    expect(idioms / n).toBeGreaterThan(IDIOM_CHANCE - 0.015);
    expect(idioms / n).toBeLessThan(IDIOM_CHANCE + 0.015);
  });

  it('when the tail allows no idiom, the addition is random', () => {
    const random = seeded(3);
    for (let i = 0; i < 500; i++) expect(nextStep(singles(2, 2), random).kind).toBe('random');
  });
});

describe('progression by length', () => {
  it('the call is 10 % faster from length 8, and again every 4 lengths', () => {
    expect(callRate(7)).toBe(1);
    expect(callRate(8)).toBeCloseTo(1.1);
    expect(callRate(11)).toBeCloseTo(1.1);
    expect(callRate(12)).toBeCloseTo(1.21);
    expect(callRate(16)).toBeCloseTo(1.331);
  });

  it('reverse rounds from length 10, every third round', () => {
    expect([8, 9, 10, 11, 12, 13, 14, 15, 16].filter(isReverse)).toEqual([10, 13, 16]);
    expect(answerOrder(singles(0, 1, 2), true)).toEqual(singles(2, 1, 0));
    expect(answerOrder(singles(0, 1, 2), false)).toEqual(singles(0, 1, 2));
    expect(reversesPassed(3, 9)).toBe(0);
    expect(reversesPassed(3, 13)).toBe(2);
    expect(reversesPassed(11, 15)).toBe(1);
  });

  it('jumps from length 14: the 14th arrow always is one, later ones about one in four, never before', () => {
    const later: Step[] = [];
    for (let seed = 0; seed < 100; seed++) {
      const seq = newSequence(60, seeded(seed));
      expect(seq.slice(0, 13).every((s) => s.length === 1)).toBe(true);
      const jump = seq[13]!;
      expect(jump).toHaveLength(2);
      expect(jump[0]!).toBeLessThan(jump[1]!);
      later.push(...seq.slice(14));
    }
    const share = later.filter((s) => s.length === 2).length / later.length;
    expect(share).toBeGreaterThan(JUMP_CHANCE - 0.03);
    expect(share).toBeLessThan(JUMP_CHANCE + 0.03);
  });

  it('the call leaves a longer gap after every 4 arrows; each light lasts a share of the step', () => {
    const call = callSchedule(singles(0, 1, 2, 3, 0, 1), 1000);
    expect(call.steps.map((s) => s.at)).toEqual([1000, 1600, 2200, 2800, 3400 + GROUP_GAP_MS, 4000 + GROUP_GAP_MS]);
    expect(call.litMs).toBe(STEP_MS * LIT_SHARE);
    expect(call.end).toBe(4000 + GROUP_GAP_MS + STEP_MS * LIT_SHARE);
    expect(litLanes(call, 1000)).toEqual([0]);
    expect(litLanes(call, 1000 + call.litMs)).toEqual([]);
    const faster = callSchedule(newSequence(8, seeded(1)), 0);
    expect(faster.steps[1]!.at).toBeCloseTo(STEP_MS / 1.1);
  });

  it('a jump lights both its lanes at once', () => {
    const call = callSchedule([[0], [1, 3]], 0);
    expect(litLanes(call, STEP_MS + 1)).toEqual([1, 3]);
  });
});

describe('an attempt', () => {
  it('the first round starts after a breath, with the start length, played forward', () => {
    const a = new MemoryAttempt(3, 0, seeded(1));
    expect(a.round.at).toBe(FIRST_ROUND_MS);
    expect(a.round.length).toBe(3);
    expect(a.round.reverse).toBe(false);
    expect(a.round.call.steps[0]!.at).toBe(FIRST_ROUND_MS);
    expect(a.round.expected).toEqual(a.sequence);
    expect(a.lives).toBe(3);
  });

  it('keys during the call are ignored; the answer opens when the last light goes out', () => {
    const a = new MemoryAttempt(3, 0, seeded(1));
    const end = a.round.call.end;
    expect(a.press(a.round.expected[0]![0]!, FIRST_ROUND_MS + 10)).toEqual([]);
    expect(a.press(0, end - 1)).toEqual([]);
    expect(a.tick(end - 1)).toEqual([]);
    expect(a.tick(end)).toEqual([{ type: 'answer', at: end }]);
    expect(a.lives).toBe(3);
  });

  it('the right keys, at any pace under 3 s, clear the round; the next one adds one arrow', () => {
    const a = new MemoryAttempt(3, 0, seeded(2));
    const before = [...a.sequence];
    const { events, t } = answer(a, a.round.call.end + 100, 2900);
    expect(types(events)).toEqual(['answer', 'press', 'press', 'press', 'clear', 'round']);
    expect(a.best).toBe(3);
    expect(a.sequence).toHaveLength(4);
    expect(a.sequence.slice(0, 3)).toEqual(before);
    expect(a.round.length).toBe(4);
    expect(a.round.at).toBe(t - 2900 + CLEAR_PAUSE_MS);
  });

  it('a wrong arrow costs a life, says which was due, and the same round plays again', () => {
    const a = new MemoryAttempt(3, 0, seeded(3));
    const seq = [...a.sequence];
    const due = a.round.expected[0]!;
    const wrong = (due[0]! + 1) % 4;
    const t = a.round.call.end + 200;
    const events = a.press(wrong, t);
    expect(events[1]).toEqual({ type: 'mistake', kind: 'wrong', due, pressed: wrong, lives: 2, at: t });
    expect(events[2]!.type).toBe('round');
    expect(a.lives).toBe(2);
    expect(a.sequence).toEqual(seq);
    expect(a.round.expected).toEqual(seq);
    expect(a.round.at).toBe(t + MISTAKE_PAUSE_MS);
    // Keys in the pause are ignored
    expect(a.press(due[0]!, t + 100)).toEqual([]);
    expect(a.mistakes).toEqual([{ length: 3, kind: 'wrong' }]);
  });

  it('3 s without a key costs a life, decided at the deadline; a frame waits a little before saying so', () => {
    const a = new MemoryAttempt(3, 0, seeded(4));
    const end = a.round.call.end;
    a.tick(end);
    const deadline = end + ANSWER_TIMEOUT_MS;
    expect(a.tick(deadline + EXPIRY_GRACE_MS)).toEqual([]);
    const events = a.tick(deadline + EXPIRY_GRACE_MS + 1);
    expect(events[0]).toMatchObject({ type: 'mistake', kind: 'late', pressed: null, at: deadline });
  });

  it('a key at its own time decides: right at 3 s is in time, after it the key comes too late', () => {
    const a = new MemoryAttempt(3, 0, seeded(5));
    const end = a.round.call.end;
    const [first, second] = a.round.expected as [Step, Step];
    expect(types(a.press(first[0]!, end + ANSWER_TIMEOUT_MS))).toEqual(['answer', 'press']);
    const late = a.press(second[0]!, end + 2 * ANSWER_TIMEOUT_MS + 1);
    expect(late).toHaveLength(2);
    expect(late[0]).toMatchObject({ type: 'mistake', kind: 'late', at: end + 2 * ANSWER_TIMEOUT_MS });
  });

  it('two keys at once: a stray second finger is a double; the next right step, however fast, is just right', () => {
    const a = new MemoryAttempt(3, 0, seeded(6));
    const [first, second] = a.round.expected as [Step, Step];
    const t = a.round.call.end + 100;
    a.press(first[0]!, t);
    const stray = [0, 1, 2, 3].find((l) => !second.includes(l))!;
    expect(a.press(stray, t + JUMP_WINDOW_MS)[0]).toMatchObject({ type: 'mistake', kind: 'double', due: second, pressed: stray });
    // The due step 60 ms after the last one: order is right, timing never counts
    const b = new MemoryAttempt(3, 0, seeded(6));
    b.press(first[0]!, t);
    expect(b.press(second[0]!, t + 60)[0]).toMatchObject({ type: 'press', done: true });
    // A wrong key long after the last step is a plain wrong
    const c = new MemoryAttempt(3, 0, seeded(6));
    c.press(first[0]!, t);
    expect(c.press(stray, t + JUMP_WINDOW_MS + 1)[0]).toMatchObject({ type: 'mistake', kind: 'wrong' });
  });

  it('a reverse round is announced before its call, and is answered backwards', () => {
    const a = new MemoryAttempt(10, 0, seeded(8));
    expect(a.round.reverse).toBe(true);
    expect(a.round.call.steps[0]!.at).toBe(a.round.at + ANNOUNCE_MS);
    expect(a.round.expected).toEqual([...a.sequence].reverse());
    const { events } = answer(a, a.round.call.end + 100);
    expect(events.filter((e) => e.type === 'clear')).toEqual([expect.objectContaining({ length: 10, reverse: true })]);
    expect(a.reverses).toBe(1);
    // The next round goes forward again
    expect(a.round.reverse).toBe(false);
    expect(a.round.expected).toEqual(a.sequence);
  });

  it('a reverse round answered forward is a mistake (unless the sequence reads the same both ways)', () => {
    let seed = 0;
    let a = new MemoryAttempt(10, 0, seeded(seed));
    while (JSON.stringify(a.sequence[0]) === JSON.stringify(a.sequence.at(-1))) a = new MemoryAttempt(10, 0, seeded(++seed));
    const { events } = answer(a, a.round.call.end + 100, 300, a.sequence);
    expect(events.find((e) => e.type === 'mistake')).toMatchObject({ kind: 'wrong', due: a.sequence.at(-1) });
  });

  it('a jump needs both its keys within 80 ms, in any order', () => {
    const a = new MemoryAttempt(14, 0, seeded(9));
    const jump = a.sequence[13]!;
    const steps = a.round.expected;
    let { t } = answer(a, a.round.call.end + 100, 300, steps.slice(0, 13));
    const first = a.press(jump[1]!, t);
    expect(first).toEqual([{ type: 'press', lane: jump[1], done: false, index: 13, at: t }]);
    const second = a.press(jump[0]!, t + JUMP_WINDOW_MS);
    expect(types(second)).toEqual(['press', 'clear', 'round']);
    expect(a.best).toBe(14);
  });

  it('a jump pressed 81 ms apart, or left half-pressed, costs a life', () => {
    const a = new MemoryAttempt(14, 0, seeded(9));
    const jump = a.sequence[13]!;
    let { t } = answer(a, a.round.call.end + 100, 300, a.round.expected.slice(0, 13));
    a.press(jump[0]!, t);
    expect(a.press(jump[1]!, t + JUMP_WINDOW_MS + 1)[0]).toMatchObject({ type: 'mistake', kind: 'jump', due: jump, at: t + JUMP_WINDOW_MS });

    const b = new MemoryAttempt(14, 0, seeded(9));
    ({ t } = answer(b, b.round.call.end + 100, 300, b.round.expected.slice(0, 13)));
    b.press(jump[0]!, t);
    expect(b.tick(t + JUMP_WINDOW_MS + EXPIRY_GRACE_MS)).toEqual([]);
    expect(b.tick(t + JUMP_WINDOW_MS + EXPIRY_GRACE_MS + 1)[0]).toMatchObject({ type: 'mistake', kind: 'jump', pressed: null });
  });

  it('a wrong key on a jump is a wrong arrow', () => {
    const a = new MemoryAttempt(14, 0, seeded(9));
    const jump = a.sequence[13]!;
    const { t } = answer(a, a.round.call.end + 100, 300, a.round.expected.slice(0, 13));
    const other = [0, 1, 2, 3].find((l) => !jump.includes(l))!;
    expect(a.press(other, t)[0]).toMatchObject({ type: 'mistake', kind: 'wrong', due: jump, pressed: other });
  });

  it('the third mistake ends the attempt once it has been shown; the run says how far and how it ended', () => {
    const a = new MemoryAttempt(3, 0, seeded(10));
    answer(a, a.round.call.end + 100);
    expect(a.best).toBe(3);
    let t = 0;
    for (let i = 0; i < 3; i++) {
      const due = a.round.expected[0]![0]!;
      t = a.round.call.end + 50;
      a.press((due + 2) % 4, t);
    }
    expect(a.over).toBe(true);
    expect(a.done).toBe(false);
    expect(a.press(0, t + 10)).toEqual([]);
    expect(a.tick(t + END_PAUSE_MS - 1)).toEqual([]);
    expect(a.tick(t + END_PAUSE_MS)).toEqual([{ type: 'end', at: t + END_PAUSE_MS }]);
    expect(a.done).toBe(true);
    const run = a.run(1234);
    expect(run).toEqual({ date: 1234, start: 3, best: 3, mistakes: [[4, 'wrong'], [4, 'wrong'], [4, 'wrong']] });
    expect(parseMemoryRun(JSON.parse(JSON.stringify(run)))).toEqual(run);
  });

  it('an attempt with nothing repeated has 0 for its number', () => {
    const a = new MemoryAttempt(7, 0, seeded(11));
    for (let i = 0; i < 3; i++) {
      a.tick(a.round.call.end);
      a.tick(a.round.call.end + ANSWER_TIMEOUT_MS + EXPIRY_GRACE_MS + 1);
    }
    expect(a.run(1)).toEqual({ date: 1, start: 7, best: 0, mistakes: [[7, 'late'], [7, 'late'], [7, 'late']] });
    expect(parseMemoryRun(a.run(1))).not.toBeNull();
  });

  it('the same seed plays the same attempt', () => {
    expect(new MemoryAttempt(20, 0, seeded(99)).sequence).toEqual(new MemoryAttempt(20, 0, seeded(99)).sequence);
  });
});

describe('saved attempts', () => {
  const run = (over: Partial<MemoryRun> = {}): MemoryRun => ({ date: 1000, start: 3, best: 9, mistakes: [[7, 'wrong'], [10, 'late'], [10, 'jump']], ...over });

  it('refuses a length past any human span (damage), which would make the next start build a huge sequence', () => {
    expect(parseMemoryRun(run({ best: MAX_SAVED_LENGTH + 1, mistakes: [[7, 'wrong'], [10, 'late'], [MAX_SAVED_LENGTH + 2, 'jump']] }))).toBeNull();
    expect(parseMemoryRun(run({ start: 3, best: 1e9, mistakes: [[7, 'wrong'], [10, 'late'], [1e9 + 1, 'jump']] }))).toBeNull();
  });

  it('reads a well-formed attempt', () => {
    expect(parseMemoryRun(run())).toEqual(run());
    expect(parseMemoryRun(run({ start: 8, best: 0, mistakes: [[8, 'wrong'], [8, 'double'], [8, 'late']] }))).not.toBeNull();
  });

  it('drops anything this protocol cannot produce', () => {
    const bad: unknown[] = [
      null,
      [],
      'run',
      { ...run(), date: 'x' },
      { ...run(), date: Infinity },
      run({ start: 2 }),
      run({ start: 3.5 }),
      run({ best: -1 }),
      run({ start: 6, best: 4, mistakes: [[5, 'wrong'], [5, 'wrong'], [5, 'wrong']] }),
      run({ mistakes: [[10, 'wrong'], [10, 'wrong']] }),
      run({ mistakes: [[7, 'wrong'], [10, 'late'], [10, 'jump'], [10, 'jump']] }),
      run({ mistakes: [[7, 'oops' as never], [10, 'late'], [10, 'jump']] }),
      run({ mistakes: [[10, 'wrong'], [7, 'late'], [10, 'jump']] }),
      run({ mistakes: [[7, 'wrong'], [10, 'late'], [11, 'jump']] }),
      run({ mistakes: [[7, 'wrong'], [9, 'late'], [9, 'jump']] }),
      run({ mistakes: [[2, 'wrong'], [10, 'late'], [10, 'jump']] }),
      { ...run(), mistakes: 'wrong' },
    ];
    for (const b of bad) expect(parseMemoryRun(b)).toBeNull();
  });

  it('reaching length L unlocks starting at L − 4', () => {
    expect(maxStart([])).toBe(3);
    expect(maxStart([run({ best: 7, mistakes: [[8, 'wrong'], [8, 'wrong'], [8, 'wrong']] })])).toBe(3);
    expect(maxStart([run({ best: 8, mistakes: [[9, 'wrong'], [9, 'wrong'], [9, 'wrong']] })])).toBe(4);
    expect(maxStart([run(), run({ best: 18, mistakes: [[19, 'wrong'], [19, 'wrong'], [19, 'wrong']] }), run()])).toBe(14);
  });

  it('the best attempt is the first to reach the longest length', () => {
    const a = run({ date: 1 });
    const b = run({ date: 2 });
    expect(bestRun([a, b])).toBe(a);
    expect(bestRun([])).toBeNull();
  });
});
