// The playable pack uses local recordings. Exercise the published step data without those files.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { autoplayInputs, JudgeEngine } from '../../src/core/judge';
import { removeHands } from '../../src/core/modifiers';
import { applyEvent, calculateGrade, chartTotals, createScoreState } from '../../src/core/score';
import { parseSimfile } from '../../src/parser/simfile';

const pack = join(process.cwd(), 'charts', 'Astra');
const titles = ['Aci-L', 'Dont Stop', 'Falcon Heavy', 'My Console', 'Retrospective Kyoto'];

describe.each(titles)('Astra / %s', (title) => {
  const raw = readFileSync(join(pack, title, title + '.sm'), 'utf8');
  const { song, errors } = parseSimfile(raw, 'Astra/' + title);
  const chart = song!.charts[0]!;
  const { steps, freezes } = chartTotals(chart);
  const inputs = autoplayInputs(chart.notes);

  it('is playable on four keys without removing any notes', () => {
    expect(errors).toEqual([]);
    expect(song!.charts).toHaveLength(1);
    expect(chart.difficulty).toBe('Hard');
    expect(chart.level).toBe(11);
    expect(steps).toBeGreaterThan(0);
    expect(removeHands(chart.notes)).toHaveLength(chart.notes.length);
  });

  it('requires more than a centered 40 ms tap for each hold at 1x', () => {
    const judge = new JudgeEngine(chart.notes, 1);
    const taps = chart.notes.filter((n) => n.type !== 'mine').flatMap(({ lane, time }) => [
      { lane, time, pressed: true },
      { lane, time: time + 40, pressed: false },
    ]).sort((a, b) => a.time - b.time);
    const events = taps.flatMap(({ lane, time, pressed }) => pressed ? judge.press(lane, time) : judge.release(lane, time));
    events.push(...judge.advance(inputs.at(-1)!.time + 1000));
    expect(freezes).toBeGreaterThan(0);
    expect(events.filter((e) => e.kind === 'hold' && e.grade === 'ng')).toHaveLength(freezes);
  });

  it.each([0.8, 1, 1.2])('resolves every tap and hold at %sx', (rate) => {
    const judge = new JudgeEngine(chart.notes, rate);
    let score = createScoreState(steps, freezes);
    for (const input of inputs) {
      const events = input.pressed ? judge.press(input.lane, input.time) : judge.release(input.lane, input.time);
      for (const event of events) score = applyEvent(score, event);
    }
    for (const event of judge.advance(inputs.at(-1)!.time + 1000)) score = applyEvent(score, event);
    expect(judge.isComplete()).toBe(true);
    expect(calculateGrade(score)).toBe('AAAA');
    expect(score.maxCombo).toBe(steps + freezes);
  });
});

it('keeps the Falcon Heavy radio pickup and countdown aligned with the extended mix', () => {
  const raw = readFileSync(join(pack, 'Falcon Heavy', 'Falcon Heavy.sm'), 'utf8');
  const { song } = parseSimfile(raw, 'Astra/Falcon Heavy');
  const notes = song!.charts[0]!.notes;
  // The call starts a 32nd early. The countdown doubles its pace on “four”.
  const pickup = notes.find((n) => n.beat === 395.625);
  expect(pickup?.time).toBeCloseTo(172108, 0);
  const accents = notes.filter((n) => n.beat >= 408 && n.beat <= 424);
  const pairs = accents.filter((n, i) => n.beat === accents[i + 1]?.beat);
  expect(pairs.map((n) => n.beat)).toEqual([408, 410, 412, 416, 418, 420, 421, 422, 423, 424]);
  expect(pairs.at(-1)?.time).toBeCloseTo(184445, 0);
});
