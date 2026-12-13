// Compare two charts *after* authoring. Same recording, same audio clock, no lane copying.
// From StepMania99: node --import tsx /path/compare-charts.mjs a.sm b.sm --reference Challenge
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

/** Group onsets before comparing: a jump is one attack, a release is none. */
export function attacks(notes, shiftMs = 0) {
  const rows = [];
  for (const note of notes) {
    if (note.type === 'mine') continue;
    const time = note.time + shiftMs;
    if (rows.at(-1)?.time !== time) rows.push({ time, keys: 0, tails: [], rolls: 0 });
    const row = rows.at(-1);
    row.keys++;
    if (note.type === 'roll') row.rolls++;
    else if (note.endTime != null) row.tails.push(note.endTime + shiftMs);
  }
  return rows;
}

// Maximize ordered, one-to-one matches, then minimize total timing error. A nearby
// single cannot take an exact match from a chord unless it yields more matches.
// Keep only alternatives whose last reference row can still be matched by a later strike.
export function matchAttacks(a, b, tolerance) {
  function better(x, y) {
    if (!y || x.shared > y.shared || (x.shared === y.shared && x.error < y.error)) return x;
    return y;
  }
  let first = 0, best = { shared: 0, sharedChords: 0, error: 0 };
  const recent = new Map();
  for (const row of a) {
    while (first < b.length && b[first].time < row.time - tolerance) {
      if (recent.has(first)) best = better(recent.get(first), best);
      recent.delete(first++);
    }
    let prefix = best;
    for (let j = first; j < b.length && b[j].time <= row.time + tolerance; j++) {
      const previous = recent.get(j);
      const match = {
        shared: prefix.shared + 1,
        sharedChords: prefix.sharedChords + Number(row.keys > 1 && b[j].keys > 1),
        error: prefix.error + Math.abs(row.time - b[j].time),
      };
      recent.set(j, better(match, previous));
      // Only the old state can precede another match for this candidate.
      if (previous) prefix = better(previous, prefix);
    }
  }
  for (const match of recent.values()) best = better(match, best);
  return { shared: best.shared, sharedChords: best.sharedChords };
}

export function stats(rows) {
  let keys = 0, chords = 0, largeChords = 0, holds = 0, rolls = 0, pairs = 0, run = 0, longestRun = 0;
  let prior = -Infinity, longestGapMs = 0;
  for (const row of rows) {
    keys += row.keys;
    if (row.keys > 1) chords++;
    if (row.keys > 2) largeChords++;
    holds += row.tails.length;
    rolls += row.rolls;
    if (row.keys === 2 && row.tails.length === 2 && row.tails[0] === row.tails[1]) pairs++;
    run = row.time - prior < 150 ? run + 1 : 1;
    longestRun = Math.max(longestRun, run);
    // Time between strikes, including any held sound. Do not count the cut's leading or trailing silence.
    if (Number.isFinite(prior)) longestGapMs = Math.max(longestGapMs, row.time - prior);
    prior = row.time;
  }
  return { attacks: rows.length, keys, chords, largeChords, holds, rolls, pairs, longestRun, longestGapMs: Math.round(longestGapMs) };
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    candidate: { type: 'string' }, reference: { type: 'string' },
    'tolerance-ms': { type: 'string', default: '35' }, 'shift-reference-ms': { type: 'string', default: '0' },
    from: { type: 'string', default: '0' }, to: { type: 'string' }, window: { type: 'string', default: '8' },
  } });
  if (positionals.length !== 2) throw new Error('Pass the candidate simfile and a reference simfile.');
  const tolerance = Number(values['tolerance-ms']);
  const shift = Number(values['shift-reference-ms']);
  const { parseSimfile } = await import(pathToFileURL(resolve('src/parser/simfile.ts')));
  function load(file, difficulty, shiftMs) {
    const { song, errors } = parseSimfile(readFileSync(file, 'utf8'), file);
    if (errors.length || !song) throw new Error(errors.map(e => e.message).join(', ') || 'No song in ' + file);
    const charts = song.charts.filter(c => !difficulty || c.difficulty === difficulty);
    if (charts.length !== 1) throw new Error('Specify the difficulty in ' + file + ': ' +
      song.charts.map(c => c.difficulty + ' ' + c.level).join(', '));
    const chart = charts[0];
    const audio = readFileSync(resolve(dirname(file), song.musicFile));
    return {
      name: song.title + ' · ' + chart.difficulty + ' ' + chart.level,
      hash: createHash('sha256').update(audio).digest('hex'),
      rows: attacks(chart.notes, shiftMs),
    };
  }
  const a = load(positionals[0], values.candidate, 0);
  const b = load(positionals[1], values.reference, shift);
  if (a.hash !== b.hash) throw new Error('Audio files differ. Check the edit and encoder delay before comparing.');
  const from = Number(values.from) * 1000, width = Number(values.window) * 1000;
  const to = values.to == null ? Math.max(a.rows.at(-1).time, b.rows.at(-1).time) + 1 : Number(values.to) * 1000;
  if (![from, to, width, shift, tolerance].every(Number.isFinite) || from < 0 || to <= from ||
      width < 1000 || (to-from)/width > 10000 || tolerance < 0 || tolerance > 100) {
    throw new Error('Check interval, window length in seconds, reference shift and tolerance (0–100 ms).');
  }
  const slice = (rows, lo, hi) => rows.filter(r => r.time >= lo && r.time < hi);
  const ours = slice(a.rows, from, to), theirs = slice(b.rows, from, to);
  if (!ours.length || !theirs.length) throw new Error('Choose a passage with attacks in both charts.');
  const windows = [];
  for (let k = 0; k < Math.ceil((to-from)/width); k++) {
    const lo = from + k*width;
    const hi = Math.min(lo+width, to);
    windows.push({ from: lo/1000, to: hi/1000,
      candidate: stats(slice(ours, lo, hi)), reference: stats(slice(theirs, lo, hi)) });
  }
  console.log(JSON.stringify({
    candidate: { name: a.name, ...stats(ours) }, reference: { name: b.name, ...stats(theirs) },
    toleranceMs: tolerance, shiftReferenceMs: shift, ...matchAttacks(ours, theirs, tolerance), windows
  }, null, 2));
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main().catch(error => {
    console.error('Comparison failed — ' + error.message);
    process.exitCode = 1;
  });
}
