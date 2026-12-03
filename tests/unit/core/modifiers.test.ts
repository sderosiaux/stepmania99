import { describe, it, expect } from 'vitest';
import { applyChartMods, removeHands, removeMines } from '../../../src/core/modifiers';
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

const rows = (notes: readonly Note[]) => notes.map((n) => `${n.time}:${n.lane}${n.type === 'tap' ? '' : n.type[0]}`);

describe('removeHands', () => {
  it('keeps singles and jumps as they are', () => {
    const chart = [note(0, 0), note(1, 500), note(2, 500), note(3, 1000)];
    expect(removeHands(chart)).toEqual(chart);
  });

  it('turns hands and quads into jumps, dropping the leftmost arrows', () => {
    const chart = [note(0, 0), note(1, 0), note(3, 0), note(0, 500), note(1, 500), note(2, 500), note(3, 500)];
    expect(rows(removeHands(chart))).toEqual(['0:1', '0:3', '500:2', '500:3']);
  });

  it('counts a hold still held as a pressed arrow', () => {
    const chart = [note(0, 0, 'hold', 2000), note(1, 1000), note(2, 1000), note(3, 3000)];
    expect(rows(removeHands(chart))).toEqual(['0:0h', '1000:2', '3000:3']);
  });

  it('frees the lane once the hold has ended', () => {
    const chart = [note(0, 0, 'hold', 1000), note(1, 1000), note(2, 1000)];
    expect(rows(removeHands(chart))).toEqual(['0:0h', '1000:1', '1000:2']);
  });

  it('does not count a hold that was removed', () => {
    // Row 0 is a hand: the hold on lane 0 goes, so it doesn't hold lane 0 down at 500
    const chart = [note(0, 0, 'hold', 2000), note(1, 0), note(2, 0), note(1, 500), note(3, 500)];
    expect(rows(removeHands(chart))).toEqual(['0:1', '0:2', '500:1', '500:3']);
  });

  it('leaves mines alone: they are not pressed', () => {
    const chart = [note(0, 0, 'mine'), note(1, 0), note(2, 0), note(3, 0, 'mine')];
    expect(removeHands(chart)).toEqual(chart);
  });
});

describe('removeMines', () => {
  it('takes the mines out and leaves every other note as it is', () => {
    const chart = [note(0, 0, 'mine'), note(1, 0), note(2, 500, 'hold', 1500), note(3, 1000, 'mine'), note(0, 1000, 'roll', 2000)];
    expect(rows(removeMines(chart))).toEqual(['0:1', '500:2h', '1000:0r']);
  });
});

describe('applyChartMods', () => {
  const chart = [note(0, 0, 'mine'), note(1, 0), note(2, 0), note(3, 0), note(0, 500), note(3, 500, 'mine')];

  it('options off: the chart as written, nothing counted', () => {
    const r = applyChartMods(chart, { noHands: false, noMines: false });
    expect(r).toEqual({ notes: chart, handsRemoved: 0, minesRemoved: 0 });
  });

  it('No mines counts the mines it took out', () => {
    const r = applyChartMods(chart, { noHands: false, noMines: true });
    expect([rows(r.notes), r.minesRemoved, r.handsRemoved]).toEqual([['0:1', '0:2', '0:3', '500:0'], 2, 0]);
  });

  it('both on: each option counts only what it took out', () => {
    const r = applyChartMods(chart, { noHands: true, noMines: true });
    expect([rows(r.notes), r.minesRemoved, r.handsRemoved]).toEqual([['0:2', '0:3', '500:0'], 2, 1]);
  });

  it('a practice section counts only what it lost, and keeps only its notes', () => {
    // Mines at 0 and 500; the section 400-600 holds one of them and the tap at 500
    const r = applyChartMods(chart, { noHands: true, noMines: true }, { from: 400, to: 600 });
    expect([rows(r.notes), r.minesRemoved, r.handsRemoved]).toEqual([['500:0'], 1, 0]);
    const clean = applyChartMods(chart, { noHands: false, noMines: true }, { from: 100, to: 400 });
    expect([clean.notes, clean.minesRemoved]).toEqual([[], 0]);
  });

  it('in a section, No hands still sees a hold begun before it', () => {
    // The hold on lane 0 runs through 1000: the jump at 1000 becomes a single, as in the whole run
    const held = [note(0, 0, 'hold', 2000), note(1, 1000), note(2, 1000)];
    const r = applyChartMods(held, { noHands: true, noMines: false }, { from: 500, to: 1500 });
    expect([rows(r.notes), r.handsRemoved]).toEqual([['1000:2'], 1]);
  });

  it('a chart without mines: No mines takes nothing, so the run still counts', () => {
    const plain = [note(0, 0), note(1, 500)];
    expect(applyChartMods(plain, { noHands: false, noMines: true }).minesRemoved).toBe(0);
  });
});
