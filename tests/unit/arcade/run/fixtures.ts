import type { ChartMeta, SongEntry } from '../../../../src/core/manifest';
import { DIRECTIONS, type Chart, type Difficulty, type Note, type NoteType, type Song, type TimingSource } from '../../../../src/types';

// Test library for Run: a worktree only has a handful of tracked songs, so charts and levels are built here.

/** Seeded random (mulberry32): the same draws every run */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const timing = (bpm = 120, beat0Ms = 0): TimingSource => ({ beat0Ms, bpms: [{ beat: 0, bpm }], stops: [], delays: [] });

/** A song entry with one chart per [difficulty, level] */
export function entry(id: string, charts: [Difficulty, number][], title = id): SongEntry {
  return {
    id,
    pack: 'Test',
    path: `Test/${id}`,
    file: `${id}.sm`,
    title,
    artist: `${title} artist`,
    musicFile: `${id}.ogg`,
    previewStart: 0,
    previewLength: 10,
    bpmMin: 120,
    bpmMax: 120,
    timing: timing(),
    charts: charts.map(([difficulty, level]): ChartMeta => ({ difficulty, level, steps: 100 })),
  };
}

let nextId = 0;
/** A note on `beat` at 120 BPM from 0 ms (500 ms a beat) */
export function noteAt(beat: number, lane = 0, type: NoteType = 'tap', bpm = 120): Note {
  return { id: nextId++, time: (beat * 60000) / bpm, beat, lane, direction: DIRECTIONS[lane]!, type, quant: 4 };
}

/** Notes every `step` beats over [from, to) */
export function stream(from: number, to: number, step: number, bpm = 120): Note[] {
  const out: Note[] = [];
  for (let b = from; b < to - 1e-9; b += step) out.push(noteAt(b, out.length % 4, 'tap', bpm));
  return out;
}

/** A parsed song whose charts are the entry's, each with `notes` */
export function songOf(e: SongEntry, notes: Note[]): Song {
  const t = timing();
  const charts: Chart[] = e.charts.map((c) => ({ difficulty: c.difficulty, level: c.level, notes, timing: t }));
  return { id: e.id, title: e.title, artist: e.artist, bpm: 120, musicFile: e.musicFile, previewStart: 0, previewLength: 10, charts, timing: t };
}
