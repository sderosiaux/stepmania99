// Read-only. Run from StepMania99 so the parser and scoring rules are the ones the player uses.
// node --import tsx /path/check-chart.mjs song.sm [--compare 24,56,16] [--close-ms 160] [--rows --difficulty Hard]
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const game = module => import(pathToFileURL(resolve(process.cwd(), 'src', module + '.ts')));
const keys = 'SDKL';
const seconds = ms => +(ms / 1000).toFixed(3);
function check(ok, message) {
  if (!ok) throw new Error(message);
}

function duration(audio) {
  check(statSync(audio).isFile(), 'Expected an audio file at ' + audio);
  const meta = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0',
    '-show_entries', 'stream=codec_type:format=duration', '-of', 'json', audio], { encoding: 'utf8' }));
  const ms = Number(meta.format?.duration) * 1000;
  check(meta.streams?.length && Number.isFinite(ms) && ms > 0, 'No usable audio duration for ' + audio);
  return ms;
}

// Match notes pressed together on the same relative beat. Do not reward shared silence.
// Keep lane agreement separate from gesture agreement: a jump and a held pair use the same keys.
export function compare(rows, [a, b, bars]) {
  const phrase = start => new Map(rows
    .filter(([beat]) => beat >= start * 4 && beat < (start + bars) * 4)
    .map(([beat, notes]) => [(beat - start * 4).toFixed(6), {
      keys: notes.map(n => keys[n.lane]).join(''),
      gestures: notes.map(n => n.type + ':' + ((n.endBeat ?? beat) - beat).toFixed(6)).join(','),
    }]));
  const first = phrase(a), second = phrase(b);
  check(first.size && second.size, 'Empty phrase in --compare. Check zero-based bar numbers.');
  let shared = 0, same = 0, mirrored = 0, sameGesture = 0;
  for (const [beat, chord] of first) {
    const other = second.get(beat);
    if (!other) continue;
    shared++;
    if (other.keys === chord.keys) {
      same++;
      if (other.gestures === chord.gestures) sameGesture++;
    }
    if (other.keys === [...chord.keys].reverse().map(k => keys[3 - keys.indexOf(k)]).join('')) mirrored++;
  }
  return { a, b, bars, union: first.size + second.size - shared, shared, same, sameGesture, mirrored };
}

// A 40 ms tap is how autoplay plays a normal arrow. The release window can hide very short holds.
export function holdGestures(rows, releaseWindowMs) {
  let pairs = 0;
  const short = [];
  for (const [, notes] of rows) {
    const holds = notes.filter(n => n.type === 'hold');
    if (notes.length === 2 && holds.length === 2 && holds[0].endTime === holds[1].endTime) pairs++;
    for (const n of holds) {
      const duration = n.endTime - n.time;
      if (duration < releaseWindowMs + 40) short.push({ key: keys[n.lane], atSec: seconds(n.time), durationMs: Math.round(duration) });
    }
  }
  return { pairedHolds: pairs, holdsPassWith40msTapAt1x: { count: short.length, examples: short.slice(0, 5) } };
}

// A chord can extend a run on one hand even if the other hand has just taken over the melody.
// Count strikes on that hand, not keys: D+K affects both, S+D counts once on the left.
export function handRuns(rows, closeMs) {
  const hands = [[], []];
  for (const [, group] of rows) {
    for (const side of new Set(group.map(n => Math.floor(n.lane / 2)))) hands[side].push(group[0].time);
  }
  const runs = [];
  for (const [side, times] of hands.entries()) {
    let start = 0;
    for (let i = 0; i < times.length; i++) {
      if (times[i + 1] - times[i] < closeMs) continue;
      const strikes = i - start + 1;
      if (strikes >= 4) runs.push({ hand: side ? 'KL' : 'SD', strikes, startSec: seconds(times[start]), endSec: seconds(times[i]) });
      start = i + 1;
    }
  }
  runs.sort((a, b) => b.strikes - a.strikes || a.startSec - b.startSec);
  return { count: runs.length, examples: runs.slice(0, 6) };
}

function movement(rows, closeMs) {
  const lanes = [0, 0, 0, 0], last = Array(4).fill(null);
  const repeats = [], releases = [], threeOrMore = [], pinned = [];
  for (const [beat, notes] of rows) {
    const t = notes[0].time;
    const held = last.map(n => n?.endTime > t);
    if (notes.length + held.filter(Boolean).length >= 3) threeOrMore.push(seconds(t));
    for (const { lane } of notes) {
      lanes[lane]++;
      if (held[lane ^ 1]) pinned.push(seconds(t));
      const prev = last[lane];
      if (!prev) continue;
      const gap = t - (prev.endTime ?? prev.time);
      check(gap > 0, 'Overlap on ' + keys[lane] + ' at beat ' + beat);
      if (gap < closeMs) (prev.endTime != null ? releases : repeats).push({
        key: keys[lane], atSec: seconds(t), gapMs: +gap.toFixed(1)
      });
    }
    // A chord struck now does not count as a finger already pinned by a hold.
    for (const note of notes) last[note.lane] = note;
  }
  const sample = items => ({ count: items.length, examples: items.slice(0, 5) });
  const shortest = events => sample(events.sort((a, b) => a.gapMs - b.gapMs));
  return { SDKL: lanes, closeMs, handRuns: handRuns(rows, closeMs), repeats: shortest(repeats), releaseToPress: shortest(releases),
    pinnedPressesSec: sample(pinned), threeOrMoreKeysSec: sample(threeOrMore) };
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    compare: { type: 'string' }, 'close-ms': { type: 'string', default: '160' },
    rows: { type: 'boolean' }, difficulty: { type: 'string' }
  }});
  const closeMs = Number(values['close-ms']);
  check(positionals.length === 1 && Number.isFinite(closeMs) && closeMs > 0,
    'From StepMania99 run node --import tsx ' + process.argv[1] + ' song.sm [--compare A,B,bars] [--close-ms 160]');
  const span = values.compare?.split(',').map(Number);
  if (span) check(/^\d+,\d+,\d+$/.test(values.compare) && span.every(Number.isSafeInteger) && span[2] > 0,
    'Expected --compare startBarA,startBarB,barCount in zero-based 4/4 bars');
  const file = resolve(positionals[0]);
  const { parseSimfile } = await game('parser/simfile');
  const { JudgeEngine, autoplayInputs } = await game('core/judge');
  const { HOLD_RELEASE_WINDOW_MS } = await game('types/index');
  const { chartStats } = await game('ui/chart-stats');
  const { createScoreState, applyEvent, calculateGrade } = await game('core/score');

  const { song, errors } = parseSimfile(readFileSync(file, 'utf8'), file);
  check(!errors.length && song, errors.map(e => e.message).join('\n') || 'No playable song');
  const audio = resolve(dirname(file), song.musicFile);
  const audioMs = duration(audio);
  for (const asset of [song.jacket, song.banner, song.background].filter(Boolean)) {
    check(statSync(resolve(dirname(file), asset)).isFile(), 'Expected image file ' + asset);
  }
  const reports = [];
  const selected = song.charts.filter(c => !values.difficulty || c.difficulty === values.difficulty);
  check(selected.length, 'No chart with this difficulty');
  check(!values.rows || selected.length === 1, 'Select a single chart with --difficulty Hard (or another slot)');
  for (const chart of selected) {
    const label = chart.difficulty + ' ' + chart.level;
    for (const n of chart.notes) {
      const end = n.endTime ?? n.time;
      check(Number.isFinite(n.time) && Number.isFinite(end) && (n.endTime == null || end > n.time),
        label + ' invalid timing at beat ' + n.beat);
      check(end <= audioMs, label + ' beat ' + n.beat + ' ends at ' + seconds(end) + 's past audio length ' + seconds(audioMs) + 's');
    }
    const presses = chart.notes.filter(n => n.type !== 'mine');
    check(presses.length, label + ' has no playable steps');
    const rows = [];
    for (const note of presses) {
      if (rows.at(-1)?.[0] !== note.beat) rows.push([note.beat, []]);
      rows.at(-1)[1].push(note);
    }
    if (values.rows) {
      // Retain the player's exact times, including stops and tempo changes, for clap playback.
      const hits = rows.map(([, group]) => [group[0].time / 1000, group.length]).sort((a,b) => a[0]-b[0]);
      console.log(JSON.stringify({ audio, label, rows: hits }));
      return;
    }
    const diagnostics = movement(rows, closeMs);
    const { steps, jumps, holds, rolls, mines, startMs, endMs, avgNps, peakNps } = chartStats(chart);
    // A sliding ten-second window reflects sustained pressure even across bar boundaries.
    let left = 0, peak10s = 0;
    for (let right = 0; right < presses.length; right++) {
      while (presses[right].time - presses[left].time >= 10000) left++;
      peak10s = Math.max(peak10s, right - left + 1);
    }
    const inputs = autoplayInputs(chart.notes);
    const autoplay = {};
    for (const rate of [0.8, 1, 1.2]) {
      const judge = new JudgeEngine(chart.notes, rate);
      let score = createScoreState(steps, holds + rolls);
      const count = events => { for (const e of events) score = applyEvent(score, e); };
      for (const i of inputs) count(i.pressed ? judge.press(i.lane, i.time) : judge.release(i.lane, i.time));
      count(judge.advance(audioMs + 1000)); // resolve avoided mines after the last press
      check(judge.isComplete() && calculateGrade(score) === 'AAAA' && score.maxCombo === steps + holds + rolls,
        label + ' autoplay failed at ' + rate + 'x ' + JSON.stringify(score));
      autoplay[rate] = 'AAAA × ' + score.maxCombo;
    }
    reports.push({ label, steps, rows: rows.length, jumps, holds, rolls, mines, firstSec: seconds(startMs),
      lastSec: seconds(endMs), avgNps: +avgNps.toFixed(2), peak2sNps: peakNps, peak10sNps: peak10s / 10, ...diagnostics,
      ...holdGestures(rows, HOLD_RELEASE_WINDOW_MS), compare: span && compare(rows, span), autoplay });
  }
  console.log(JSON.stringify({ title: song.title, durationSec: seconds(audioMs), charts: reports }, null, 2));
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main().catch(error => {
    console.error('Chart check failed — ' + error.message);
    process.exitCode = 1;
  });
}
