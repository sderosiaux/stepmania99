import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { parseSimfile } from '../../../../src/parser/simfile';
import { buildTimingData, type TimingData } from '../../../../src/core/timing-data';
import type { Chart, Song } from '../../../../src/types';
import { START_COLUMNS, endTimeOf, halfOf, laneOf, swappedAt, type SplitTrack } from '../../../../src/arcade/split/rules';

// Split test fixtures: real charts, parsed by the game's own parser. A worktree's library is
// tiny, so the screen tests build their songs here; the tracked simfiles under public/songs
// give the generator real step patterns (streams, jacks, jumps, holds, one-sided rows).

interface SmOptions {
  bpm?: number;
  /** A whole #BPMS value ("0=120,8=60000,12=120"), instead of `bpm` */
  bpms?: string;
  offset?: number;
  difficulty?: string;
  level?: number;
  music?: string;
  stops?: string;
  /** More dance-single charts after the first one */
  more?: { measures: readonly string[]; difficulty: string; level: number }[];
}

const notesBlock = (measures: readonly string[], difficulty: string, level: number): string => `#NOTES:
     dance-single:
     :
     ${difficulty}:
     ${level}:
     0,0,0,0,0:
${measures.join('\n,\n')}
;`;

/** A .sm file with one dance-single chart (or more); `measures` are rows of four columns, ',' between measures */
export function sm(measures: readonly string[], opts: SmOptions = {}): string {
  return `#TITLE:Fixture;
#ARTIST:Tests;
#MUSIC:${opts.music ?? 'virtual'};
#OFFSET:${opts.offset ?? 0};
#BPMS:${opts.bpms ?? `0.000=${opts.bpm ?? 120}`};
#STOPS:${opts.stops ?? ''};
${[notesBlock(measures, opts.difficulty ?? 'Easy', opts.level ?? 1), ...(opts.more ?? []).map((c) => notesBlock(c.measures, c.difficulty, c.level))].join('\n')}`;
}

export function songOf(text: string, id = 'fixture'): Song {
  const { song } = parseSimfile(text, id, '');
  if (!song) throw new Error('fixture did not parse');
  return song;
}

export function chartOf(text: string): { chart: Chart; timing: TimingData } {
  const chart = songOf(text).charts[0]!;
  return { chart, timing: buildTimingData(chart.timing) };
}

/** A measure of `n` rows (4, 8, 16…) from a function of the row index; '0000' where it returns null */
export function measure(n: number, row: (i: number) => string | null): string {
  return Array.from({ length: n }, (_, i) => row(i) ?? '0000').join('\n');
}

const SONGS = path.resolve(__dirname, '../../../../public/songs');

/**
 * The tracked simfiles only. A local checkout often links whole packs into public/songs (symlinks to a
 * StepMania install): they differ from machine to machine, and some don't parse.
 */
function simfiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    const st = lstatSync(p);
    if (st.isSymbolicLink()) return [];
    if (st.isDirectory()) return simfiles(p);
    return name.endsWith('.sm') ? [p] : [];
  });
}

/** Every chart of every .sm tracked under public/songs */
export function trackedCharts(): { name: string; chart: Chart; timing: TimingData }[] {
  return simfiles(SONGS).flatMap((file) => {
    const song = songOf(readFileSync(file, 'utf8'), path.basename(file));
    return song.charts.map((chart) => ({ name: `${path.basename(file)} ${chart.difficulty} ${chart.level}`, chart, timing: buildTimingData(chart.timing) }));
  });
}

/**
 * The presses of a player who never misses: each move halfway between the last constraint and the
 * next, with the key the colors show for the object it is for (the key of its column when it
 * lands). A move whose span crossed a Swap edge would press the other mapping's key and send the
 * other orb: this player follows the colors, so the Swap's fairness is tested, not assumed.
 */
export function perfectPresses(track: SplitTrack): { lane: number; t: number }[] {
  const presses: { lane: number; t: number }[] = [];
  for (const h of [0, 1]) {
    let column = START_COLUMNS[h as 0 | 1];
    let free = -Infinity;
    for (const o of track.objects.filter((x) => halfOf(x.column) === h)) {
      const want = o.kind === 'gem' ? o.column : column === o.column ? o.column ^ 1 : column;
      if (want !== column) {
        const t = free === -Infinity ? o.time - 100 : (free + o.time) / 2;
        presses.push({ lane: laneOf(want, swappedAt(track.swaps, o.time)), t });
        column = want;
      }
      free = Math.max(free, endTimeOf(o));
    }
  }
  return presses.sort((a, b) => a.t - b.t);
}

