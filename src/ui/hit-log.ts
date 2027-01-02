import { TIMING_WINDOWS, type Difficulty } from '../types';
import { landed, offsetStats } from './precision';

// ============================================================================
// Every arrow of every run, kept on this machine.
//
// The results screen worked all of it out, then it was gone. Kept, it answers
// what one run cannot: does the spread come down over the weeks, is a finger
// always late, do the hits follow a song that is out of sync (the ears lead) or
// its arrows (the eyes do).
//
// IndexedDB, not localStorage: that one is read and written whole, and a run is
// about 10 KB.
// ============================================================================

/** The arrows of a run in the order they were judged, tries of a drill and laps of a loop included */
export interface Hits {
  /** Where the arrow is in the song, ms */
  times: number[];
  lanes: number[];
  /** How late the press was, real ms (early: negative). NaN when it was missed */
  offsets: number[];
}

export interface HitRun {
  /** Identifies the run */
  date: number;
  songId: string;
  difficulty: Difficulty;
  /** Level of the chart, and its arrows as played: fewer judged than that, and the song was left before its end. Version 1.5.0 did not keep them */
  level?: number;
  steps?: number;
  /** Hidden: a practice whose arrows vanish. The player lands elsewhere without them */
  mode: 'song' | 'practice' | 'hidden' | 'drill' | 'battle';
  rate: number;
  // What the presses were measured against
  offsetMs: number;
  songOffsetMs: number;
  /** Where the judge was centered: added to `offsets`, where the presses were against the arrows */
  judgeMs: number;
  /** Name of the audio output, when it is known */
  output: string | null;
  /** How long the screen took to show a frame, and how far ahead of the judge arrows were drawn, ms */
  screenMs: number;
  leadMs: number;
  /** Hidden practice: how long before their time arrows vanished, once it had settled, ms. 0: they did not */
  hiddenMs: number;
  times: Float32Array;
  lanes: Uint8Array;
  offsets: Float32Array;
}

/** Fewer arrows than this, and the run was only a look */
const MIN_ARROWS = 20;
const STORE = 'runs';

let opening: Promise<IDBDatabase | null> | null = null;
/** Null where there is no database (private windows, tests): runs are then not kept */
const open = () =>
  (opening ??= new Promise((done) => {
    if (!globalThis.indexedDB) return done(null);
    const req = indexedDB.open('sm99', 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'date' });
    req.onsuccess = () => done(req.result);
    req.onerror = () => done(null);
  }));

export async function keepRun({ times, lanes, offsets }: Hits, run: Omit<HitRun, 'date' | keyof Hits>): Promise<void> {
  if (times.length < MIN_ARROWS) return;
  const db = await open();
  db?.transaction(STORE, 'readwrite')
    .objectStore(STORE)
    .put({ ...run, date: Date.now(), times: Float32Array.from(times), lanes: Uint8Array.from(lanes), offsets: Float32Array.from(offsets) } satisfies HitRun);
}

/** The last `count` runs that `wanted` keeps, latest first */
export async function lastRuns(count: number, wanted: (run: HitRun) => boolean): Promise<HitRun[]> {
  const db = await open();
  if (!db) return [];
  return new Promise((done) => {
    const runs: HitRun[] = [];
    const req = db.transaction(STORE).objectStore(STORE).openCursor(null, 'prev');
    req.onerror = () => done(runs);
    req.onsuccess = () => {
      const at = req.result;
      if (!at || runs.length === count) return done(runs);
      if (wanted(at.value as HitRun)) runs.push(at.value as HitRun);
      at.continue();
    };
  });
}

/** A run in a few numbers. Progress reads months of them, and they would weigh tens of megabytes as they are */
export interface RunSummary extends Pick<HitRun, 'date' | 'songId' | 'difficulty' | 'mode' | 'rate'> {
  steps: number | undefined;
  /** Arrows judged, those hit, and those hit Marvelous */
  arrows: number;
  hits: number;
  marvelous: number;
  /** Mean of the hits, and how far from the arrow they landed, ms */
  mean: number;
  distance: number;
}

function summarize({ date, songId, difficulty, mode, rate, steps, offsets }: HitRun): RunSummary {
  const hits = landed(offsets);
  const { mean, distance } = offsetStats(hits);
  const marvelous = hits.filter((ms) => Math.abs(ms) <= TIMING_WINDOWS.marvelous).length;
  return { date, songId, difficulty, mode, rate, steps, arrows: offsets.length, hits: hits.length, marvelous, mean, distance };
}

/** Every run, oldest first: about 80 ms for 2,000 of them */
export async function allRuns(): Promise<RunSummary[]> {
  const db = await open();
  if (!db) return [];
  return new Promise((done) => {
    const runs: RunSummary[] = [];
    const req = db.transaction(STORE).objectStore(STORE).openCursor();
    req.onerror = () => done(runs);
    req.onsuccess = () => {
      const at = req.result;
      if (!at) return done(runs);
      runs.push(summarize(at.value as HitRun));
      at.continue();
    };
  });
}
