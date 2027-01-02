import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/audio', () => ({ audio: { play1: vi.fn() } }));

import { Drill, type Slip } from '../../../src/core/drill';
import { buildTimingData } from '../../../src/core/timing-data';
import { DrillResultsScreen, tendency, type DrillReport } from '../../../src/ui/drill-results';
import { DIRECTIONS, type Chart, type Note, type Song } from '../../../src/types';

const many = (n: number, kind: Slip['kind'], ms = 0, lanes = 4): Slip[] => Array.from({ length: n }, (_, i) => ({ time: 0, lane: i % lanes, kind, ms }));

describe('what the slips have in common', () => {
  it('nothing to say about a few', () => expect(tendency(many(4, 'late', 60), 'AAA')).toBe(''));
  it('mostly late: by how much past the window, and which way to aim', () => {
    expect(tendency([...many(9, 'late', 57), ...many(3, 'early', 50)], 'AAA')).toBe('9 of 12 were late, 10 ms past the window on average. Aim a little earlier.');
    expect(tendency([...many(8, 'early', 32.5), ...many(1, 'late', 30)], 'AAAA')).toContain('8 of 9 were early, 10 ms past');
  });
  it('both ways alike: steadiness', () => expect(tendency([...many(6, 'late', 60), ...many(6, 'early', 60)], 'AAA')).toContain('a matter of steadiness'));
  it('not hit at all: reading, before timing', () => expect(tendency([...many(7, 'missed'), ...many(3, 'late', 60)], 'AAA')).toContain('7 of 10 were not hit at all'));
  it('freezes let go are not arrows missed, and mines say nothing of the timing', () => {
    expect(tendency(many(6, 'freeze'), 'AAA')).toBe('6 of 6 were freezes let go: keep them down to the tail.');
    expect(tendency(many(6, 'mine'), 'AAA')).toBe('');
  });
  it('one arrow that takes half of them is named', () => {
    expect(tendency([...many(4, 'late', 60, 1), ...many(4, 'late', 60)], 'AAA')).toContain('5 of 8 were on ←.');
    expect(tendency(many(8, 'late', 60), 'AAA')).not.toContain('were on');
  });
});

describe('after a drill', () => {
  let screen: DrillResultsScreen;
  const onBack = vi.fn();
  const onDrill = vi.fn();
  const text = (s: string) => document.querySelector(s)!.textContent!.replace(/\s+/g, ' ').trim();
  const key = (code: string) => window.dispatchEvent(new KeyboardEvent('keydown', { code, cancelable: true }));

  // 120 BPM, two arrows a second
  const notes: Note[] = Array.from({ length: 200 }, (_, i) => ({ id: i, time: i * 500, beat: i, lane: i % 4, direction: DIRECTIONS[i % 4]!, type: 'tap', quant: 4 }));
  const timing = { beat0Ms: 0, bpms: [{ beat: 0, bpm: 120 }], stops: [], delays: [] };
  const chart: Chart = { difficulty: 'Hard', level: 11, notes, timing };
  const report = (slips: number[], over: Partial<DrillReport> = {}): DrillReport => {
    const drill = new Drill(notes, 'AAA', buildTimingData(timing), 1, { arrows: 20, ms: 9000 });
    for (const n of notes) {
      drill.judge({ kind: 'tap', note: n, grade: slips.includes(n.id) ? 'great' : 'marvelous', offset: slips.includes(n.id) ? 60 : 0, time: n.time });
      if (slips.includes(n.id)) drill.retry();
    }
    drill.end();
    return { song: { title: 'S', artist: 'A' } as Song, chart, drill, last: null, saved: true, ...over };
  };

  beforeEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = '';
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(new Proxy({}, { get: () => vi.fn(), set: () => true }) as never);
    screen = new DrillResultsScreen(document.body, { onBack, onDrill });
  });
  afterEach(() => {
    screen.hide();
    vi.restoreAllMocks();
  });

  it('the longest hold against the best, how often an arrow gets away against last time', () => {
    screen.show(report([10, 90, 92, 95], { last: { arrows: 480, slips: 12 } }));
    const cells = [...document.querySelectorAll('.drill-nums > div')].map((d) => [...d.children].map((c) => c.textContent));
    // After arrow 95, all the way to the end
    expect(cells).toEqual([['Longest hold', '51.5 s', '104 arrows in a row', 'NEW BEST'], ['One slip every', '50', 'arrows · 40 last time'], ['Tries', '5', '200 arrows played']]);
  });

  it('at another speed there is no best to beat, and it says so', () => {
    screen.show(report([10, 90], { saved: false }));
    expect(text('.drill-nums > div')).toContain('104 arrows in a row · not saved at this speed'.replace('104', '109'));
    expect(document.querySelector('.drill-nums em')).toBeNull();
  });

  it('Enter drills the bars where most got away, R the same again, Esc goes back to the songs', () => {
    screen.show(report([10, 90, 92, 95]));
    // Arrows 90 to 95 are at 0:45 to 0:47, and it starts a bar before them
    expect(text('[data-act="next"]')).toBe('Enter Drill 0:42–0:58');
    key('Enter');
    const [{ from, to }] = onDrill.mock.calls[0] as [{ from: number; to: number }];
    expect([from <= 45_000, to >= 47_500]).toEqual([true, true]);
    screen.show(report([10, 90, 92, 95]));
    key('KeyR');
    expect(onDrill).toHaveBeenLastCalledWith(undefined);
    // Nothing stands out: the same again, once
    screen.show(report([10]));
    expect([text('[data-act="next"]'), document.querySelector('[data-act="again"]')]).toEqual(['Enter Again', null]);
    key('Escape');
    expect(onBack).toHaveBeenCalledOnce();
    // Hidden, it hears nothing
    key('Enter');
    expect(onDrill).toHaveBeenCalledTimes(2);
  });

  it('a section held from end to end leads back to the whole song', () => {
    screen.show(report([], { section: { from: 0, to: 20_000 } }));
    expect([text('.drill-goal'), text('.res-map-head span'), text('[data-act="next"]')]).toEqual(['HOLD PERFECT AAA · 0:00–0:20', 'AAA from end to end', 'Enter Whole song']);
    key('Enter');
    expect(onDrill).toHaveBeenCalledWith(undefined);
  });
});
