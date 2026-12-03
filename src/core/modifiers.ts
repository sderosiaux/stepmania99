import type { Note } from '../types';

/**
 * No hands (StepMania's RemoveSimultaneousNotes): never more than `maxPressed` arrows down at once.
 * A hold still being held counts as one. Extra arrows on a row go, leftmost first, as StepMania does;
 * mines stay (nothing is pressed for them).
 */
export function removeHands(notes: readonly Note[], maxPressed = 2): Note[] {
  const kept: Note[] = [];
  /** Tail times of the holds and rolls kept so far */
  const holdEnds: number[] = [];
  for (let i = 0; i < notes.length; ) {
    const t = notes[i]!.time;
    const row: Note[] = [];
    while (i < notes.length && notes[i]!.time === t) row.push(notes[i++]!);
    const held = holdEnds.filter((end) => end > t).length;
    const presses = row.filter((n) => n.type !== 'mine').sort((a, b) => a.lane - b.lane);
    const drop = new Set(presses.slice(0, Math.max(0, held + presses.length - maxPressed)));
    for (const n of row) {
      if (drop.has(n)) continue;
      kept.push(n);
      if (n.endTime !== undefined) holdEnds.push(n.endTime);
    }
  }
  return kept;
}

/** No mines (StepMania's NoMines): the chart without its mines */
export function removeMines(notes: readonly Note[]): Note[] {
  return notes.filter((n) => n.type !== 'mine');
}

export interface ChartMods {
  noHands: boolean;
  noMines: boolean;
}

/**
 * The notes to play as the player's options leave them, and how many each option took out.
 * Mines go first: they are never pressed, so No hands sees the same rows either way.
 * `range` (practice) keeps the notes inside it and counts only what was taken out there, so a
 * section with no mines says nothing of the mines elsewhere. The options still read the whole
 * chart: a hold begun before the section still counts as held for No hands.
 */
export function applyChartMods(
  notes: readonly Note[],
  mods: ChartMods,
  range?: { from: number; to: number }
): { notes: Note[]; handsRemoved: number; minesRemoved: number } {
  const withoutMines = mods.noMines ? removeMines(notes) : [...notes];
  const playable = mods.noHands ? removeHands(withoutMines) : withoutMines;
  const inRange = (ns: readonly Note[]) => (range ? ns.filter((n) => n.time >= range.from && n.time <= range.to) : [...ns]);
  const [written, kept, played] = [notes, withoutMines, playable].map(inRange) as [Note[], Note[], Note[]];
  return { notes: played, minesRemoved: written.length - kept.length, handsRemoved: kept.length - played.length };
}
