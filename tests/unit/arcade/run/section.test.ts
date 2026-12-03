import { describe, expect, it } from 'vitest';
import { cutSection, SECTION_MS } from '../../../../src/arcade/run/section';
import { buildTimingData } from '../../../../src/core/timing-data';
import { noteAt, stream, timing } from './fixtures';

// 120 BPM: a beat is 500 ms, a measure 2 s, 40 s is 20 measures
const t120 = buildTimingData(timing(120));
const measureMs = 2000;

describe('Run sections', () => {
  it('starts at the first measure whose density reaches the median, 40 s on measure boundaries', () => {
    // 8 sparse intro measures (1 note), then 40 dense ones (8 notes)
    const notes = [...stream(0, 32, 4), ...stream(32, 192, 0.5)];
    const s = cutSection(notes, t120)!;
    expect(s.from).toBe(16_000);
    expect(s.to).toBe(16_000 + SECTION_MS - 1);
    expect((s.to + 1 - s.from) % measureMs).toBe(0);
  });

  it('a note on the downbeat after the section is not in it', () => {
    const notes = stream(0, 200, 1);
    const s = cutSection(notes, t120)!;
    const inside = notes.filter((n) => n.time >= s.from && n.time <= s.to);
    expect(inside).toHaveLength(80);
    expect(inside.at(-1)!.beat).toBe(79);
  });

  it('the median reached late: the start moves back so 40 s remain', () => {
    // 15 sparse measures, then 15 dense ones: the median is reached at measure 15, 30 s before the end
    const notes = [...stream(0, 60, 4), ...stream(60, 120, 0.5)];
    const s = cutSection(notes, t120)!;
    expect(s).toEqual({ from: 20_000, to: 60_000 - 1 });
  });

  it('a chart shorter than 40 s is played whole', () => {
    const notes = stream(8, 40, 1);
    expect(cutSection(notes, t120)).toEqual({ from: 4000, to: 20_000 - 1 });
  });

  it('cuts at the last boundary within 40 s when measures do not divide it (BPM 150: 1.6 s a measure)', () => {
    const t150 = buildTimingData(timing(150));
    const notes = stream(0, 400, 1, 150);
    const s = cutSection(notes, t150)!;
    expect(s.from).toBe(0);
    expect(s.to + 1).toBeCloseTo(25 * 1600);
  });

  it('measures follow BPM changes and stops', () => {
    const tm = buildTimingData({ beat0Ms: 0, bpms: [{ beat: 0, bpm: 120 }, { beat: 40, bpm: 240 }], stops: [{ beat: 20, duration: 1 }], delays: [] });
    const notes = stream(0, 300, 1).map((n) => ({ ...n, time: tm.beatToTime(n.beat) }));
    const s = cutSection(notes, tm)!;
    // A note a beat everywhere: notes per second double at 240 BPM, the median is there, from beat 40
    // (10 measures of 2 s, plus the 1 s stop); then 40 measures of 1 s
    expect(tm.beatToTime(40)).toBe(21_000);
    expect(s).toEqual({ from: 21_000, to: 61_000 - 1 });
  });

  it('mines do not count, and a chart with nothing to press has no section', () => {
    expect(cutSection([noteAt(4, 0, 'mine'), noteAt(8, 1, 'mine')], t120)).toBeNull();
    expect(cutSection([], t120)).toBeNull();
  });
});
