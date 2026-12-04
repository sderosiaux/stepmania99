import { beforeEach, describe, expect, it } from 'vitest';
import {
  BREAK_MS,
  CLEAR_BEATS,
  INTRO_BEATS,
  LATE_LIMIT_MS,
  TEMPO_TIERS,
  TempoSession,
  UNLOCK_BEATS,
  beatLabel,
  beatTimes,
  bestHeld,
  clearedTiers,
  driftText,
  endText,
  heldByDayPart,
  initialTempoState,
  introSounds,
  meanOffset,
  parseTempoRun,
  parseTempoState,
  runsOn,
  silenceAt,
  silentBeat,
  summarize,
  tempoDrift,
  tempoRuns,
  tempoState,
  tendencyText,
  tierGrid,
  tierOf,
  unlockedTier,
  usualHeld,
  type TempoEvent,
  type TempoRun,
  type TierId,
} from '../../../../src/arcade/tempo/rules';

const grid = (id: TierId) => tierGrid(tierOf(id));
/** Time of the k-th silent beat (0-based) */
const silent = (id: TierId, k: number) => silentBeat(tierOf(id), k)!.time;
const types = (events: TempoEvent[]) => events.map((e) => (e.type === 'break' ? `break:${e.end.kind}` : e.type));

/** Taps every silent beat from `from` to `to` (exclusive) right on time, on lane 0 */
function holdBeats(s: TempoSession, id: TierId, from: number, to: number, offset = 0): void {
  for (let k = from; k < to; k++) {
    const t = silent(id, k) + offset;
    expect(s.advance(t)).toEqual([]);
    const out = s.tap(t, 0);
    expect(out[0]).toMatchObject({ type: 'tap', counted: true });
  }
}

const run = (over: Partial<TempoRun> = {}): TempoRun => ({
  date: 1000,
  tier: 1,
  source: 'keyboard',
  held: 3,
  taps: [
    [0, 1.5],
    [1, -4],
    [2, 12.3],
  ],
  end: { kind: 'late', beat: 3, offset: 96.4 },
  ...over,
});

describe('tiers', () => {
  it('eight tiers, in the order of the spec', () => {
    expect(TEMPO_TIERS.map((t) => `${t.id} ${t.name}`)).toEqual(['1 Pulse', '2 Fast', '3 Slow', '4 Eighths', '5 Offbeat', '6 Accelerando', '7 Swing', '8 Three over two']);
  });

  it('every tier has 128 silent beats to hold, plus a few past them to match taps against', () => {
    for (const t of TEMPO_TIERS) {
      const g = tierGrid(t);
      const silentBeats = g.filter((b) => b.silent >= 0);
      expect(silentBeats.length).toBeGreaterThan(CLEAR_BEATS);
      expect(silentBeats.map((b) => b.silent)).toEqual(silentBeats.map((_, i) => i));
      // Sorted by time; intro first, then silence from beat 9
      for (let i = 1; i < g.length; i++) expect(g[i]!.time).toBeGreaterThanOrEqual(g[i - 1]!.time);
      for (const b of g) expect(b.silent >= 0).toBe(b.time >= silenceAt(t) - 1e-6);
      expect(silentBeats[0]!.pos).toBeGreaterThanOrEqual(INTRO_BEATS + 1);
    }
  });

  it('Pulse, Fast, Slow: every beat at 100, 150, 60 BPM; silence from beat 9', () => {
    for (const [id, ms] of [
      [1, 600],
      [2, 400],
      [3, 1000],
    ] as const) {
      const g = grid(id);
      expect(g.slice(0, 10).map((b) => b.time)).toEqual(Array.from({ length: 10 }, (_, i) => i * ms));
      expect(silenceAt(tierOf(id))).toBe(8 * ms);
      expect(silentBeat(tierOf(id), 0)).toMatchObject({ time: 8 * ms, pos: 9 });
      expect(silentBeat(tierOf(id), 32)).toMatchObject({ time: 40 * ms, pos: 41 });
    }
  });

  it('Eighths: clicks on the beats, a grid point on every eighth', () => {
    expect(grid(4).slice(0, 4).map((b) => b.time)).toEqual([0, 300, 600, 900]);
    expect([silentBeat(tierOf(4), 0), silentBeat(tierOf(4), 1)].map((b) => [b!.time, beatLabel(b!.pos)])).toEqual([
      [4800, '9'],
      [5100, '9½'],
    ]);
    expect(introSounds(tierOf(4)).map((s) => s.time)).toEqual([0, 600, 1200, 1800, 2400, 3000, 3600, 4200]);
  });

  it('Offbeat: only the points between the clicks; 8½ is still the intro, 9½ the first silent one', () => {
    const g = grid(5);
    expect(g.slice(0, 3).map((b) => b.time)).toEqual([300, 900, 1500]);
    expect(g.find((b) => b.time === 4500)!.silent).toBe(-1);
    expect(silentBeat(tierOf(5), 0)).toMatchObject({ time: 5100, pos: 9.5 });
  });

  it('Accelerando: clicks from 100 to 120 BPM, the last two intervals at 120, then 120 on', () => {
    const t = tierOf(6);
    const beats = beatTimes(t, 11);
    const gaps = beats.slice(1).map((b, i) => b - beats[i]!);
    expect(gaps.map((g) => Math.round((60000 / g) * 100) / 100)).toEqual([100, 104, 108, 112, 116, 120, 120, 120, 120, 120]);
    expect(silenceAt(t)).toBeCloseTo(beats[8]!, 6);
    expect(silentBeat(t, 1)!.time - silentBeat(t, 0)!.time).toBeCloseTo(500, 6);
    expect(introSounds(t).map((s) => s.time)).toEqual(beats.slice(0, 8).map((b) => expect.closeTo(b, 6)));
  });

  it('Swing: swung eighths at 2:1, heard as soft clicks in the intro', () => {
    const t = tierOf(7);
    expect(grid(7).slice(0, 4).map((b) => b.time)).toEqual([0, 400, 600, 1000]);
    expect(beatLabel(silentBeat(t, 1)!.pos)).toBe('9⅔');
    const sounds = introSounds(t);
    expect(sounds.filter((s) => s.kind === 'click')).toHaveLength(8);
    expect(sounds.filter((s) => s.kind === 'ghost').map((s) => s.time)).toEqual([400, 1000, 1600, 2200, 2800, 3400, 4000, 4600]);
  });

  it('Three over two: the left hand three per bar of two beats, the right hand two, with a lane tone each in the intro', () => {
    const t = tierOf(8);
    const g = grid(8);
    expect(g.filter((b) => b.stream === 0).slice(0, 4).map((b) => b.time)).toEqual([0, 400, 800, 1200]);
    expect(g.filter((b) => b.stream === 1).slice(0, 3).map((b) => b.time)).toEqual([0, 600, 1200]);
    // On the downbeat, the left hand's point comes first
    expect(g.slice(0, 2).map((b) => b.stream)).toEqual([0, 1]);
    const tones = introSounds(t).filter((s) => s.kind === 'tone');
    expect(tones.filter((s) => s.lane === 0)).toHaveLength(12);
    expect(tones.filter((s) => s.lane === 3)).toHaveLength(8);
    expect(tones.every((s) => s.kind === 'tone' && s.lane === (s.stream === 0 ? 0 : 3))).toBe(true);
    // Silence starts on a bar: beat 9 for both hands
    expect([silentBeat(t, 0), silentBeat(t, 1)].map((b) => [b!.pos, b!.stream])).toEqual([
      [9, 0],
      [9, 1],
    ]);
  });

  it('eight clicks, accents on beats 1 and 5, and nothing at all from beat 9 on', () => {
    for (const t of TEMPO_TIERS) {
      const sounds = introSounds(t);
      const clicks = sounds.filter((s) => s.kind === 'click');
      expect(clicks.map((c) => c.kind === 'click' && c.beat)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
      expect(clicks.filter((c) => c.kind === 'click' && c.accent).map((c) => c.kind === 'click' && c.beat)).toEqual([0, 4]);
      expect(Math.max(...sounds.map((s) => s.time))).toBeLessThan(silenceAt(t));
      expect(sounds.some((s) => s.kind === 'tone')).toBe(t.id === 8);
      expect(sounds.some((s) => s.kind === 'ghost')).toBe(t.id === 7);
    }
  });
});

describe('an attempt', () => {
  it('taps on the silent grid hold beats, judged with the game windows', () => {
    const s = new TempoSession(tierOf(1));
    const out = s.tap(silent(1, 0) + 10, 2);
    expect(out).toEqual([{ type: 'tap', beat: silentBeat(tierOf(1), 0), offset: 10, grade: 'marvelous', counted: true }]);
    expect(s.tap(silent(1, 1) - 40, 1)[0]).toMatchObject({ grade: 'perfect', counted: true });
    expect(s.tap(silent(1, 2) + 80, 3)[0]).toMatchObject({ grade: 'great', counted: true });
    expect(s.count).toBe(3);
    expect(s.over).toBe(false);
  });

  it('intro taps are judged and shown, never counted, never a break, even far off or twice', () => {
    const s = new TempoSession(tierOf(1));
    expect(s.tap(-500, 0)[0]).toMatchObject({ type: 'tap', grade: 'miss', counted: false });
    expect(s.tap(600 + 150, 0)[0]).toMatchObject({ type: 'tap', offset: 150, grade: 'boo', counted: false });
    expect(s.tap(600 + 160, 0)[0]).toMatchObject({ counted: false });
    // Between beat 8 (4200) and 9 (4800), nearer to 8: still the intro
    expect(s.tap(4500, 0)[0]).toMatchObject({ counted: false, offset: 300 });
    expect(s.count).toBe(0);
    expect(s.over).toBe(false);
  });

  it('90 ms off still holds; past it, the tap breaks, early or late', () => {
    const late = new TempoSession(tierOf(1));
    expect(late.tap(silent(1, 0) + BREAK_MS, 0)[0]).toMatchObject({ counted: true });
    expect(late.tap(silent(1, 1) + 96, 0)).toEqual([{ type: 'break', end: { kind: 'late', beat: 1, offset: 96 }, beat: silentBeat(tierOf(1), 1), offset: 96 }]);
    expect(late.over).toBe(true);
    expect(late.tap(silent(1, 2), 0)).toEqual([]);

    const early = new TempoSession(tierOf(1));
    expect(early.tap(silent(1, 0) - BREAK_MS, 0)[0]).toMatchObject({ counted: true });
    expect(early.tap(silent(1, 1) - 90.5, 0)[0]).toMatchObject({ type: 'break', end: { kind: 'early', beat: 1, offset: -90.5 } });
  });

  it('a break a hair past 90 ms is stored past 90 ms, so the saved attempt still loads', () => {
    for (const off of [90.04, -90.03]) {
      const s = new TempoSession(tierOf(1));
      s.tap(silent(1, 0), 0);
      const [e] = s.tap(silent(1, 1) + off, 0);
      expect(e).toMatchObject({ type: 'break', end: { offset: off > 0 ? 90.1 : -90.1 } });
      expect(parseTempoRun(JSON.parse(JSON.stringify(s.run(1000))))).not.toBeNull();
    }
  });

  it('a late tap is reported as late up to the Boo window, even once the beat is past its 90 ms; later, the beat had no tap', () => {
    const s = new TempoSession(tierOf(1));
    expect(s.tap(silent(1, 0) + LATE_LIMIT_MS, 0)[0]).toMatchObject({ type: 'break', end: { kind: 'late', beat: 0, offset: 180 } });
    const t = new TempoSession(tierOf(1));
    expect(t.tap(silent(1, 0) + 200, 0)).toEqual([{ type: 'break', end: { kind: 'missed', beat: 0 }, beat: silentBeat(tierOf(1), 0), offset: null }]);
    // Early has no such limit: nothing else can claim an early tap first
    expect(new TempoSession(tierOf(1)).tap(silent(1, 0) - 250, 0)[0]).toMatchObject({ end: { kind: 'early', offset: -250 } });
  });

  it('a second tap matched to a beat already tapped breaks: taps faster than the pattern', () => {
    const s = new TempoSession(tierOf(1));
    holdBeats(s, 1, 0, 3);
    // 250 ms after beat 11: still nearer to it than to beat 12
    expect(s.tap(silent(1, 2) + 250, 0)[0]).toMatchObject({ type: 'break', end: { kind: 'double', beat: 2 }, offset: 250 });
    expect(s.count).toBe(3);
  });

  it('a silent beat that goes 90 ms without a tap breaks', () => {
    const s = new TempoSession(tierOf(1));
    holdBeats(s, 1, 0, 5);
    expect(s.advance(silent(1, 5) + 90)).toEqual([]);
    expect(s.advance(silent(1, 5) + 90.01)).toEqual([{ type: 'break', end: { kind: 'missed', beat: 5 }, beat: silentBeat(tierOf(1), 5), offset: null }]);
    expect(s.count).toBe(5);
  });

  it('no tap at all after the intro: the break is beat 9, at 9 + 90 ms', () => {
    const s = new TempoSession(tierOf(1));
    expect(s.advance(4800 + 90)).toEqual([]);
    const out = s.advance(4800 + 91);
    expect(out[0]).toMatchObject({ type: 'break', end: { kind: 'missed', beat: 0 } });
    expect(endText(1, (out[0] as Extract<TempoEvent, { type: 'break' }>).end)).toBe('Beat 9, no tap');
  });

  it('a tap that comes after a skipped beat reports the skipped beat', () => {
    const s = new TempoSession(tierOf(1));
    holdBeats(s, 1, 0, 2);
    const out = s.tap(silent(1, 3), 0);
    expect(types(out)).toEqual(['break:missed']);
    expect(out[0]).toMatchObject({ end: { beat: 2 } });
    expect(s.count).toBe(2);
  });

  it('128 silent beats held clear the tier and end the attempt', () => {
    const s = new TempoSession(tierOf(2));
    holdBeats(s, 2, 0, CLEAR_BEATS - 1, -5);
    expect(types(s.tap(silent(2, CLEAR_BEATS - 1), 0))).toEqual(['tap', 'clear']);
    expect(s.over).toBe(true);
    expect(s.end).toEqual({ kind: 'clear' });
    expect(s.advance(silent(2, CLEAR_BEATS + 1) + 500)).toEqual([]);
    const r = s.run(5000);
    expect(r.held).toBe(CLEAR_BEATS);
    expect(r.taps).toHaveLength(CLEAR_BEATS);
    expect(parseTempoRun(r)).toEqual(r);
  });

  it('Offbeat: a tap on the click it heard, out of habit, is 300 ms off: a break', () => {
    const s = new TempoSession(tierOf(5));
    holdBeats(s, 5, 0, 4);
    const out = s.tap(silent(5, 4) - 300, 0);
    expect(out[0]).toMatchObject({ type: 'break' });
  });

  it('Eighths and Swing: every subdivision is a beat to hold', () => {
    const e = new TempoSession(tierOf(4));
    holdBeats(e, 4, 0, 6);
    expect(e.count).toBe(6);
    const s = new TempoSession(tierOf(7));
    // An even eighth (300 ms after the beat) on a swung grid (400) is 100 ms early
    holdBeats(s, 7, 0, 3);
    expect(s.tap(silent(7, 2) + 300, 0)[0]).toMatchObject({ type: 'break', end: { kind: 'early', beat: 3, offset: -100 } });
  });

  it('Three over two: ← ↓ tap the left clock, ↑ → the right one; a downbeat needs both hands', () => {
    const t = tierOf(8);
    const s = new TempoSession(t);
    const [l0, r0] = [silentBeat(t, 0)!, silentBeat(t, 1)!];
    expect(s.streamOf(0)).toBe(0);
    expect(s.streamOf(1)).toBe(0);
    expect(s.streamOf(2)).toBe(1);
    expect(s.streamOf(3)).toBe(1);
    expect(s.tap(l0.time + 5, 1)[0]).toMatchObject({ counted: true, beat: { stream: 0 } });
    expect(s.tap(r0.time - 5, 3)[0]).toMatchObject({ counted: true, beat: { stream: 1 } });
    // Left at +400, right at +600: a right key at +400 is 200 ms early for the right hand
    expect(s.tap(l0.time + 400, 2)[0]).toMatchObject({ type: 'break', end: { kind: 'early' } });

    const one = new TempoSession(t);
    one.tap(l0.time, 0);
    const out = one.advance(l0.time + 91);
    expect(out[0]).toMatchObject({ type: 'break', end: { kind: 'missed', beat: 1 } });
    expect(endText(8, (out[0] as Extract<TempoEvent, { type: 'break' }>).end)).toBe('Beat 9 (right hand), no tap');
  });

  it('Three over two: both hands in time hold five beats a bar', () => {
    const t = tierOf(8);
    const s = new TempoSession(t);
    for (let k = 0; k < 10; k++) {
      const b = silentBeat(t, k)!;
      expect(s.tap(b.time + (k % 2 ? 7 : -7), b.stream === 0 ? 0 : 3)[0]).toMatchObject({ counted: true });
    }
    expect(s.count).toBe(10);
    expect(s.advance(silentBeat(t, 9)!.time + 89)).toEqual([]);
  });

  it('the attempt is filed under the input most taps came from', () => {
    const s = new TempoSession(tierOf(1), 'gamepad');
    s.advance(4891);
    expect(s.run(1).source).toBe('gamepad');
    const k = new TempoSession(tierOf(1), 'gamepad');
    k.tap(silent(1, 0), 0, 'keyboard');
    k.tap(silent(1, 1), 0, 'keyboard');
    k.tap(silent(1, 2), 0, 'gamepad');
    k.advance(silent(1, 3) + 91);
    expect(k.run(1).source).toBe('keyboard');
  });

  it('is saved only once over, with each held beat and its offset to 0.1 ms', () => {
    const s = new TempoSession(tierOf(1));
    s.tap(silent(1, 0) + 12.345, 0);
    s.tap(silent(1, 1) - 3.21, 0);
    expect(() => s.run(1)).toThrow();
    s.tap(silent(1, 2) + 120, 0);
    expect(s.run(77)).toEqual({
      date: 77,
      tier: 1,
      source: 'keyboard',
      held: 2,
      taps: [
        [0, 12.3],
        [1, -3.2],
      ],
      end: { kind: 'late', beat: 2, offset: 120 },
    });
  });
});

describe('stats', () => {
  it('mean offset: the early or late tendency', () => {
    expect(meanOffset([])).toBeNull();
    expect(meanOffset([10, 20, -6])).toBe(8);
    expect(tendencyText(null)).toBe('—');
    expect(tendencyText(13.6)).toBe('+14 ms late');
    expect(tendencyText(-6.2)).toBe('−6 ms early');
    expect(tendencyText(0.3)).toBe('on the beat');
  });

  it('drift: a player 2.1 % slow on every interval is "slowing down 2.1 %"', () => {
    const slow = Array.from({ length: 8 }, (_, i) => ({ time: i * 600, offset: i * 600 * (1 / 0.979 - 1) }));
    const d = tempoDrift(slow)!;
    expect(d).toBeCloseTo(-2.1, 6);
    expect(driftText(d)).toBe('slowing down 2.1 %');
    const fast = Array.from({ length: 8 }, (_, i) => ({ time: i * 600, offset: -i * 6 }));
    expect(driftText(tempoDrift(fast))).toBe('speeding up 1.0 %');
    // A constant offset is a tendency, not a drift
    expect(driftText(tempoDrift(Array.from({ length: 8 }, (_, i) => ({ time: i * 600, offset: 25 }))))).toBe('steady');
    expect(tempoDrift(slow.slice(0, 3))).toBeNull();
    expect(driftText(null)).toBe('—');
  });

  it('a summary reads the drift over the last 8 held taps only', () => {
    const t = tierOf(1);
    // Twenty steady taps, then eight drifting later by 6 ms each
    const taps: [number, number][] = Array.from({ length: 28 }, (_, k) => [k, k < 20 ? 0 : (k - 19) * 6]);
    const sum = summarize({ tier: 1, taps });
    expect(sum.held).toBe(28);
    expect(sum.driftTaps).toBe(8);
    expect(sum.drift).toBeCloseTo((600 / 606 - 1) * 100, 6);
    expect(sum.mean).toBeCloseTo((6 * (1 + 2 + 3 + 4 + 5 + 6 + 7 + 8)) / 28, 6);
    expect(silentBeat(t, 27)!.time).toBe(4800 + 27 * 600);
    expect(summarize({ tier: 1, taps: [] })).toEqual({ held: 0, mean: null, drift: null, driftTaps: 0 });
  });

  it('says where it broke, in beats as counted from the first click', () => {
    expect(beatLabel(41)).toBe('41');
    expect(beatLabel(12.5)).toBe('12½');
    expect(beatLabel(9 + 1 / 3)).toBe('9⅓');
    expect(endText(1, { kind: 'late', beat: 32, offset: 96.4 })).toBe('Beat 41, 96 ms late');
    expect(endText(1, { kind: 'early', beat: 0, offset: -101 })).toBe('Beat 9, 101 ms early');
    expect(endText(5, { kind: 'double', beat: 3 })).toBe('Beat 12½, tapped twice');
    expect(endText(8, { kind: 'missed', beat: 2 })).toBe('Beat 9⅔ (left hand), no tap');
    expect(endText(3, { kind: 'clear' })).toBe('Cleared: 128 silent beats');
  });
});

describe('history and progression', () => {
  const at = (h: number, day = 1) => new Date(2026, 11, day, h, 0).getTime();

  it('best and usual per tier and per input; by time of day', () => {
    const runs = [run({ date: at(9), held: 3 }), run({ date: at(10), held: 3, source: 'gamepad' }), run({ date: at(20), held: 3, tier: 2 })];
    const mine = runsOn(runs, 1, 'keyboard');
    expect(mine).toHaveLength(1);
    expect(bestHeld(mine)!.date).toBe(at(9));
    expect(usualHeld(mine)).toBe(3);
    expect(heldByDayPart(mine).morning).toEqual({ runs: 1, median: 3 });
    expect(heldByDayPart(mine).evening).toEqual({ runs: 0, median: null });
    expect(usualHeld([])).toBeNull();
  });

  it('64 silent beats held on a tier open the next; the state keeps what was opened', () => {
    const base = initialTempoState();
    const taps = (n: number): [number, number][] => Array.from({ length: n }, (_, k) => [k, 0]);
    expect(unlockedTier([], base)).toBe(1);
    expect(unlockedTier([run({ held: UNLOCK_BEATS - 1, taps: taps(UNLOCK_BEATS - 1), end: { kind: 'missed', beat: 63 } })], base)).toBe(1);
    expect(unlockedTier([run({ held: UNLOCK_BEATS, taps: taps(UNLOCK_BEATS), end: { kind: 'missed', beat: 64 } })], base)).toBe(2);
    expect(unlockedTier([], { tier: 2, unlocked: 5 })).toBe(5);
    expect(unlockedTier([run({ tier: 8, held: 100, taps: taps(100), end: { kind: 'missed', beat: 100 } })], base)).toBe(8);
    const cleared = run({ tier: 3, held: CLEAR_BEATS, taps: taps(CLEAR_BEATS), end: { kind: 'clear' } });
    expect([...clearedTiers([cleared, run()])]).toEqual([3]);
  });
});

describe('saved data', () => {
  beforeEach(() => localStorage.clear());

  it('a well-formed attempt reads back as it was', () => {
    expect(parseTempoRun(run())).toEqual(run());
    expect(parseTempoRun(JSON.parse(JSON.stringify(run({ source: 'gamepad', tier: 8 }))))).toEqual(run({ source: 'gamepad', tier: 8 }));
    expect(parseTempoRun(run({ held: 0, taps: [], end: { kind: 'missed', beat: 0 } }))).not.toBeNull();
  });

  it('anything malformed is dropped, never repaired', () => {
    const bad: unknown[] = [
      null,
      [],
      { ...run(), date: 'x' },
      { ...run(), tier: 0 },
      { ...run(), tier: 9 },
      { ...run(), tier: 1.5 },
      { ...run(), source: 'mouse' },
      { ...run(), held: 4 },
      { ...run(), held: -1, taps: [] },
      { ...run(), taps: [[0, 1], [1, 2], [2, 91]] },
      { ...run(), taps: [[0, 1], [0, 2], [2, 3]] },
      { ...run(), taps: [[0, 1], [2, 2], [1, 3]] },
      { ...run(), taps: [[0, 1], [1, 2], [2]] },
      { ...run(), taps: [[0, 1], [1, 2], [2, null]] },
      { ...run(), end: { kind: 'clear' } },
      { ...run(), end: { kind: 'late', beat: 3, offset: -96 } },
      { ...run(), end: { kind: 'early', beat: 3, offset: 96 } },
      { ...run(), end: { kind: 'late', beat: 3, offset: 40 } },
      { ...run(), end: { kind: 'late', beat: 3 } },
      { ...run(), end: { kind: 'late', beat: 3, offset: 181 } },
      { ...run(), end: { kind: 'missed', beat: -1 } },
      { ...run(), end: { kind: 'paused', beat: 3 } },
      { ...run(), end: null },
      { ...run(), held: CLEAR_BEATS + 1, taps: Array.from({ length: CLEAR_BEATS + 1 }, (_, k) => [k, 0]), end: { kind: 'clear' } },
      { ...run(), held: CLEAR_BEATS, taps: Array.from({ length: CLEAR_BEATS }, (_, k) => [k, 0]), end: { kind: 'missed', beat: 200 } },
    ];
    for (const b of bad) expect(parseTempoRun(b)).toBeNull();
  });

  it('stored attempts: oldest first, malformed ones left out', () => {
    tempoRuns.add(run({ date: 2000 }));
    tempoRuns.add(run({ date: 1000 }));
    expect(tempoRuns.all().map((r) => r.date)).toEqual([1000, 2000]);
    localStorage.setItem('sm99.arcade.tempo.v1', JSON.stringify([run({ date: 5 }), { date: 6 }, run({ date: 7, tier: 12 as TierId })]));
    expect(tempoRuns.all().map((r) => r.date)).toEqual([5]);
    localStorage.setItem('sm99.arcade.tempo.v1', '{broken');
    expect(tempoRuns.all()).toEqual([]);
  });

  it('the progression state falls back to tier 1 when malformed', () => {
    expect(tempoState.get()).toEqual({ tier: 1, unlocked: 1 });
    tempoState.set({ tier: 2, unlocked: 3 });
    expect(localStorage.getItem('sm99.arcade.tempo.state.v1')).toBe('{"tier":2,"unlocked":3}');
    expect(tempoState.get()).toEqual({ tier: 2, unlocked: 3 });
    for (const bad of [{ tier: 4, unlocked: 3 }, { tier: 1, unlocked: 9 }, { tier: 0, unlocked: 1 }, { tier: '1', unlocked: 1 }, 'x', null]) {
      expect(parseTempoState(bad)).toBeNull();
      localStorage.setItem('sm99.arcade.tempo.state.v1', JSON.stringify(bad));
      expect(tempoState.get()).toEqual({ tier: 1, unlocked: 1 });
    }
  });
});
