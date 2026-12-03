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
 * The chart as the player's options leave it, and how many notes each option took out.
 * Mines go first: they are never pressed, so No hands sees the same rows either way.
 */
export function applyChartMods(notes: readonly Note[], mods: ChartMods): { notes: Note[]; handsRemoved: number; minesRemoved: number } {
  const withoutMines = mods.noMines ? removeMines(notes) : [...notes];
  const playable = mods.noHands ? removeHands(withoutMines) : withoutMines;
  return { notes: playable, minesRemoved: notes.length - withoutMines.length, handsRemoved: withoutMines.length - playable.length };
}
