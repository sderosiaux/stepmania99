import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attacks, matchAttacks, stats } from '../scripts/compare-charts.mjs';

test('the same gesture counts once and releases do not create attacks', () => {
  const notes = [
    { time: 0, type: 'mine' },
    { time: 100, endTime: 510 }, { time: 100, endTime: 510 },
    { time: 610 }, { time: 710, endTime: 1000 }, { time: 710, endTime: 1210 },
  ];
  assert.deepEqual(stats(attacks(notes)), { attacks: 3, keys: 5, chords: 2, largeChords: 0, holds: 4, rolls: 0, pairs: 1, longestRun: 2, longestGapMs: 510 });
  assert.equal(stats(attacks([{ time: 0 }, { time: 0 }, { time: 0 }])).largeChords, 1);
  assert.deepEqual(stats([]), { attacks: 0, keys: 0, chords: 0, largeChords: 0, holds: 0, rolls: 0, pairs: 0, longestRun: 0, longestGapMs: 0 });
});

test('matching is one to one, bounded and uses song time', () => {
  const a = attacks([{ time: 10 }, { time: 60 }, { time: 200 }, { time: 200 }, { time: 301 }]);
  const b = attacks([{ time: 50 }, { time: 250 }, { time: 250 }, { time: 364 }], -20);
  assert.deepEqual(matchAttacks(a, b, 30), { shared: 2, sharedChords: 1 });
  assert.deepEqual(matchAttacks(a, b, 0), { shared: 0, sharedChords: 0 });
  assert.deepEqual(matchAttacks(b, a, 30), { shared: 2, sharedChords: 1 });
});

import { compare, handRuns, holdGestures } from '../scripts/check-chart.mjs';

const chord = (beat, span) => [beat, [0, 3].map(lane => ({
  lane, time: beat*500, type: span ? 'hold' : 'tap',
  ...(span ? { endTime: (beat+span)*500, endBeat: beat+span } : {}),
}))];

test('returning on the same keys can still change the gesture or its duration', () => {
  const rows = [chord(0, 1), chord(1, .5), chord(2, 1), chord(4, 1), chord(5, .75), chord(6, 0)];
  const result = compare(rows, [0, 1, 1]);
  assert.equal(result.same, 3);
  assert.equal(result.sameGesture, 1);
  assert.equal(result.union, 3);
  assert.equal(result.mirrored, 3);
});

test('count a double hold once, distinguish a staggered release and warn about short holds', () => {
  const rows = [chord(0, .5), chord(1, .75), chord(3, 1), chord(5, 0)];
  rows[2][1][0].endTime += 50;
  const gestures = holdGestures(rows, 250);
  assert.equal(gestures.pairedHolds, 2);
  assert.equal(gestures.holdsPassWith40msTapAt1x.count, 2);
});

test('a split chord can continue a run, two keys on one side still count as one strike', () => {
  const rows = [[2], [3], [1, 2], [3], [0, 1], [0], [1], [3]].map((lanes, i) =>
    [i, lanes.map(lane => ({ lane, time: 100*i }))]);
  assert.deepEqual(handRuns(rows, 160), {
    count: 1, examples: [{ hand: 'KL', strikes: 4, startSec: 0, endSec: .3 }],
  });
  assert.equal(handRuns(rows, 100).count, 0);
});

test('a pair of rolls needs re-taps, not a sustained press', () => {
  const r = stats(attacks([{ type: 'roll', time: 0, endTime: 700 }, { type: 'roll', time: 0, endTime: 700 }]));
  assert.equal(r.rolls, 2);
  assert.equal(r.holds, 0);
  assert.equal(r.pairs, 0);
});

test('prefer closer strikes but never sacrifice the number of ordered matches', () => {
  const a = attacks([{ time: 0 }, { time: 32 }, { time: 32 }]);
  const b = attacks([{ time: 32 }, { time: 32 }]);
  const c = attacks([{ time: 32 }, { time: 32 }, { time: 62 }]);
  assert.deepEqual(matchAttacks(a, b, 35), { shared: 1, sharedChords: 1 });
  assert.deepEqual(matchAttacks(b, a, 35), { shared: 1, sharedChords: 1 });
  assert.deepEqual(matchAttacks(a, c, 35), { shared: 2, sharedChords: 0 });
});

test('both CLIs work through a linked skill and comparison checks the recording', async t => {
  const { mkdtempSync, rmSync, symlinkSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const { spawnSync } = await import('node:child_process');
  const work = mkdtempSync(join(tmpdir(), 'stepper-test-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  symlinkSync(fileURLToPath(new URL('../scripts', import.meta.url)), join(work, 'scripts'), 'junction');
  const run = (name, ...args) => spawnSync(process.execPath,
    ['--import', 'tsx', join(work, 'scripts', name + '.mjs'), ...args], { encoding: 'utf8' });
  const missing = run('check-chart');
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /From StepMania99/);

  const files = ['a', 'b'].map(name => {
    const file = join(work, name + '.sm');
    writeFileSync(join(work, name + '.ogg'), 'same recording');
    writeFileSync(file, `#TITLE:Fixture;#MUSIC:${name}.ogg;#BPMS:0=120;
#NOTES:dance-single::Hard:11:0,0,0,0,0:
1000
0000
0110
0000
;`);
    return file;
  });
  const ok = run('compare-charts', ...files);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(JSON.parse(ok.stdout).shared, 2);
  writeFileSync(join(work, 'b.ogg'), 'different edit');
  const wrong = run('compare-charts', ...files);
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /Audio files differ/);
});
