import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RunSummary } from '../../../src/ui/hit-log';
import type { ChartMeta, SongEntry } from '../../../src/core/manifest';
import type { Note } from '../../../src/types';

const log = vi.hoisted(() => ({ runs: [] as unknown[], fail: false }));
/** Arrows that come on top of a chart's own, and the songs whose file is gone */
const files = vi.hoisted(() => ({ extra: {} as Record<string, unknown[]>, gone: new Set<string>(), read: [] as string[] }));
vi.mock('../../../src/audio', () => ({ audio: { play1: vi.fn(), playMenuMusic: vi.fn() } }));
vi.mock('../../../src/ui/hit-log', () => ({ allRuns: () => (log.fail ? Promise.reject(new Error('closed')) : Promise.resolve(log.runs)) }));
vi.mock('../../../src/core/loader', () => ({
  loadSong: async (e: { id: string; charts: { difficulty: string; steps: number }[] }) => {
    files.read.push(e.id);
    if (files.gone.has(e.id)) throw new Error('404');
    const extra = files.extra[e.id] ?? [];
    return { charts: e.charts.map((c) => ({ ...c, notes: [...extra, ...Array.from({ length: c.steps - extra.length }, (_, i) => ({ id: i, time: 10_000 + i * 500, lane: i % 4, type: 'tap' }))] })) };
  },
}));

import { audio } from '../../../src/audio';
import { ProgressScreen } from '../../../src/ui/progress';
import { getStepsPassed, saveDrill, saveHidden, saveLastRunErrors, saveSongSync, submitScore } from '../../../src/ui/storage';
import { tempoRuns, tempoState, type TierId } from '../../../src/arcade/tempo/rules';
import { DEFAULT_SETTINGS } from '../../../src/types';

const song = (title: string, level: number, steps: number, over: Partial<SongEntry> = {}): SongEntry => ({
  id: `P/${title}`, pack: 'P', path: title, file: 's.sm', title, artist: 'A', musicFile: 'a.ogg', previewStart: 0, previewLength: 1, bpmMin: 120, bpmMax: 120,
  timing: { beat0Ms: 0, bpms: [{ beat: 0, bpm: 120 }], stops: [], delays: [] }, charts: [{ difficulty: 'Medium', level, steps } satisfies ChartMeta], ...over,
});
const library = [song('Long', 3, 300), song('Busy', 3, 130), song('Plain', 3, 136), song('Short', 2, 110), song('Tiny', 1, 50), song('Wobbly', 4, 130, { bpmMax: 180 }), song('Off', 4, 130), song('Six', 6, 258), song('Eleven', 11, 1000), song('Twelve', 12, 900)];

const now = new Date(2027, 0, 20, 20).getTime();
const daysAgo = (n: number, minutes = 0) => new Date(2027, 0, 20 - n, 19, minutes).getTime();
/** A run of a whole song, its hits this far from the arrow */
const run = (title: string, date: number, distance: number, over: Partial<RunSummary> = {}): RunSummary => {
  const arrows = library.find((s) => s.title === title)!.charts[0]!.steps;
  return { date, songId: `P/${title}`, difficulty: 'Medium', mode: 'song', rate: 1, steps: arrows, arrows, hits: arrows, marvelous: arrows - 9, mean: -4, distance, ...over };
};
/** An attempt at Tempo that held this many beats */
const held = (tier: TierId, beats: number, date = daysAgo(2)) =>
  tempoRuns.add({ date, tier, source: 'keyboard', held: beats, taps: Array.from({ length: beats }, (_, i) => [i, 0]), end: { kind: 'missed', beat: beats } });

describe('Progress', () => {
  const cb = { onClose: vi.fn(), onTempo: vi.fn(), onPlay: vi.fn() };
  let screen: ProgressScreen;
  const key = (code: string, over: KeyboardEventInit = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { code, cancelable: true, ...over }));
  const text = (q: string) => document.querySelector(q)!.textContent!.replace(/\s+/g, ' ').trim();
  const all = (q: string) => [...document.querySelectorAll<HTMLElement>(q)];
  const tiles = () => all('.prog-tile');
  const songOf = (i: number) => tiles()[i]!.querySelector('strong')!.textContent;
  const sofar = (i: number) => tiles()[i]!.querySelector('small')!.textContent;
  const done = () => tiles().map((t) => t.classList.contains('done'));
  const focused = () => tiles().findIndex((t) => t.classList.contains('on'));
  const focus = (i: number) => {
    for (let n = 0; n < 5; n++) key('ArrowLeft');
    for (let n = 0; n < i; n++) key('ArrowRight');
  };
  const visible = () => !document.querySelector('.progress')!.classList.contains('hidden');
  /** The game is closed and opened again */
  const restart = () => {
    screen?.hide();
    document.body.innerHTML = '';
    screen = new ProgressScreen(document.body, cb);
  };
  const open = (songs = library, settings = {}) => {
    screen.hide();
    return screen.show(songs, { ...DEFAULT_SETTINGS, ...settings });
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    localStorage.clear();
    log.runs = [];
    files.gone.clear();
    files.read = [];
    // As long as the one to learn should be, but every other arrow makes a jump
    files.extra = { 'P/Busy': Array.from({ length: 60 }, (_, i) => ({ id: 1000 + i, time: 10_000 + i * 500, lane: 3, type: 'tap' }) as Note) };
    for (const { id, title } of library) saveSongSync(id, { ms: 0, sure: title !== 'Off', size: 1, timing: 1 });
    restart();
  });
  afterEach(() => {
    screen.hide();
    vi.useRealTimers();
  });

  describe('the levels', () => {
    it('a first visit: the first step, its conditions, and what to do to see something', async () => {
      await open();
      expect(text('.prog-level header')).toBe('Level 1–5Step 1 of 5In a row0/3days at 12 ms or lessTempo, Slow0/64beats held in silence, after Pulse and Fast');
      expect(text('.prog-plot p')).toBe('Play one song of level 1–5 to the end, and it lands here.');
      expect(all('.prog-ms').map((e) => e.textContent)).toEqual(['–12 ms to hold', '–8 ms to hold', '–7 ms to hold', '–6.5 ms to hold', '–for fun']);
      expect(text('.prog-band.on .prog-name')).toBe('Level1–5Now');
      expect(audio.playMenuMusic).toHaveBeenCalled();
    });

    it('says how many get away from Marvelous at the distance to hold', async () => {
      await open();
      const odds = all('.prog-band').map((band) => {
        band.click();
        return /one in ([\d,]+) /.exec(text('.prog-level footer'))?.[1];
      });
      // Two-sided tail of the normal law beyond 22.5 ms, two digits of it
      expect(odds).toEqual(['16', '200', '760', '1,900', undefined]);
    });

    it('↑ and ↓ go through them, and stop at the ends', async () => {
      await open();
      const seen = ['ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp'].map((code) => {
        key(code);
        return `${text('.prog-level h2')} ${all('.prog-band').findIndex((b) => b.classList.contains('on'))}`;
      });
      expect(seen).toEqual(['Level 1–5 0', 'Level 6–7 1', 'Level 8–9 2', 'Level 10–11 3', 'Level 12+ 4', 'Level 12+ 4', 'Level 10–11 3']);
    });

    it('the curve has a dot per song, a bigger one per day, and the distance to hold', async () => {
      held(3, 70);
      log.runs = [
        run('Busy', daysAgo(4), 13), run('Short', daysAgo(3), 11, { mean: 6 }), run('Busy', daysAgo(3, 20), 12), run('Short', daysAgo(1), 10),
        // None of these counts
        run('Long', daysAgo(1, 10), 30, { arrows: 299 }), run('Short', daysAgo(1, 20), 9, { mode: 'hidden' }), run('Short', daysAgo(1, 30), 9, { rate: 1.1 }), run('Short', daysAgo(1, 40), 9, { songId: 'P/Gone' }),
      ];
      await open();
      const [songs, days] = [all('.prog-plot i:not(.day)'), all('.prog-plot i.day')];
      expect(songs.map((e) => e.dataset.tip)).toEqual(['Busy · 16 Jan · 13.0 ms, 4 early · 93% Marvelous', 'Short · 17 Jan · 11.0 ms, 6 late · 92% Marvelous', 'Busy · 17 Jan · 12.0 ms, 4 early · 93% Marvelous', 'Short · 19 Jan · 10.0 ms, 4 early · 92% Marvelous']);
      expect(days.map((e) => e.textContent)).toEqual(['', '', '10.0']);
      // The axis is read from its own figures: 10 ms is where the last day is, 12 where the line to hold is
      const bottom = (e: HTMLElement) => parseFloat(e.style.bottom);
      const axis = new Map(all('.prog-plot u:not(.hold)').map((u) => [parseInt(u.textContent!), bottom(u)]));
      expect([...axis.keys()]).toEqual([8, 10, 12, 14]);
      expect(bottom(days[2]!)).toBeCloseTo(axis.get(10)!);
      expect(bottom(days[1]!)).toBeCloseTo((axis.get(10)! * 0.5 + axis.get(12)! * 1.5) / 2, 1);
      expect(bottom(all('.prog-plot u.hold')[0]!)).toBeCloseTo(axis.get(12)!);
      // So are the dates: a tick a week, the first one on the first day
      const left = (e: HTMLElement) => parseFloat(e.style.left);
      const ticks = all('.prog-plot s');
      expect(ticks.map((e) => e.textContent)).toEqual(['16 Jan', '23 Jan', '30 Jan', '6 Feb']);
      expect(left(days[0]!)).toBeCloseTo(left(ticks[0]!));
      expect(left(days[2]!)).toBeCloseTo(left(ticks[0]!) + ((left(ticks[1]!) - left(ticks[0]!)) * 3) / 7, 1);
      // And the line goes through the days
      const line = document.querySelector('.prog-plot path')!.getAttribute('d')!.match(/[\d.]+ [\d.]+/g)!.map((point) => point.split(' ').map(Number));
      expect(line.map(([x]) => x)).toEqual(days.map((d) => left(d)));
      line.forEach(([, y], i) => expect(100 - y!).toBeCloseTo(bottom(days[i]!), 1));
      expect(text('.prog-band .prog-ms')).toBe('10.012 ms to hold');
      expect(all('.prog-band')[0]!.querySelector('path')!.getAttribute('d')).toMatch(/^M0\.00 .*L33\.33 .*L100\.00 /);
      expect(all('.prog-band')[1]!.querySelector('path')).toBeNull();
    });

    it('months of songs fit in it, and the tip of each stays within it', async () => {
      log.runs = [run('Short', daysAgo(60), 14), run('Busy', daysAgo(30), 13), run('Short', daysAgo(0), 12)];
      await open();
      const dots = all('.prog-plot i:not(.day)');
      const left = dots.map((e) => parseFloat(e.style.left));
      expect(left[0]).toBeGreaterThan(0);
      expect(left[1]).toBeCloseTo(50, 0);
      expect(left[2]).toBeLessThan(100);
      // As far along itself as the dot is along the curve
      expect(dots.map((e) => e.style.getPropertyValue('--x'))).toEqual(['1%', '50%', '99%']);
    });
  });

  describe('the steps', () => {
    it('one opens the day after the third in a row: until then the day is not over', async () => {
      held(3, 70);
      log.runs = [run('Busy', daysAgo(2), 11), run('Busy', daysAgo(1), 11.5), run('Busy', daysAgo(0), 11)];
      await open();
      expect(text('.prog-level header')).toBe('Level 1–5Step 1 of 5In a row3/3the next step opens tomorrowTempo, Slow64/64beats held in silence');
      // A worse one the same evening: nothing had been given, nothing is taken back
      log.runs.push(run('Short', daysAgo(0, 30), 14));
      await open();
      expect(text('.prog-figures')).toContain('In a row0/3days at 12 ms or less');
      log.runs.pop();
      vi.setSystemTime(daysAgo(-1));
      await open();
      expect(text('.prog-level header')).toBe('Level 1–5Step 2 of 5In a row0/3days at 9 ms or less');
    });

    it('does not say it opens when Tempo is still to do, nor after the last one', async () => {
      held(3, 31);
      log.runs = [run('Busy', daysAgo(4), 11), run('Busy', daysAgo(3), 11.5), run('Busy', daysAgo(2), 11), run('Busy', daysAgo(1), 15)];
      await open();
      expect(text('.prog-figures')).toBe('In a row3/3days at 12 ms or lessTempo, Slow31/64beats held in silence, after Pulse and Fast');
      held(3, 64, daysAgo(0));
      await open();
      expect(text('.prog-level header')).toContain('Step 2 of 5');
      log.runs = [2, 1, 0].map((n) => run('Eleven', daysAgo(n), 6));
      await open();
      all('.prog-band')[3]!.click();
      expect(text('.prog-figures')).toBe('In a row3/3days at 6.5 ms or less');
    });

    it('once passed it stays so, whatever becomes of its songs', async () => {
      log.runs = [3, 2, 1].map((n) => run('Six', daysAgo(n), 7.5));
      await open();
      expect(getStepsPassed()).toBe(3);
      log.runs = [];
      await open();
      all('.prog-band')[1]!.click();
      expect(text('.prog-level header')).toBe('Level 6–7Step 3 of 5 · passed');
      // And proves those before it
      expect(all('.prog-band.passed .prog-ms').map((e) => e.textContent)).toEqual(['–✓ 9 ms held', '–✓ 8 ms held']);
      // Saved by something else, or not at all
      for (const broken of ['{broken', '{}', '"x"', '-2']) {
        localStorage.setItem('sm99.steps.v1', broken);
        await open();
        expect(text('.prog-level h2')).toBe('Level 1–5');
      }
    });

    it('the one under way is where there are songs to play: the next that has some, or the last that did', async () => {
      log.runs = [3, 2, 1].map((n) => run('Six', daysAgo(n), 7.5));
      await open();
      // Nothing on levels 8 and 9
      expect(text('.prog-band.on .prog-name')).toBe('Level10–11Now');
      expect(songOf(1)).toBe('Eleven 11');
      expect(text('.prog-today header p')).toBe('On level 10–11, for lack of easier songs with a steady tempo, then play what you like.');
      all('.prog-band')[2]!.click();
      expect(text('.prog-plot p')).toBe('This library has no song of level 8–9 long enough to land here.What you have played so far is under 6–7.');
      await open([library[2]!]);
      expect(text('.prog-band.on .prog-name')).toBe('Level1–5');
      expect(text('.prog-today header p')).toContain('On level 1–5, for lack of harder songs');
      // One whose tempo changes is not proposed, and counts all the same
      await open([...library, song('Turns', 8, 400, { bpmMax: 180 })]);
      expect(text('.prog-band.on .prog-name')).toBe('Level10–11Now');
      all('.prog-band')[2]!.click();
      expect(text('.prog-plot p')).toContain('Play one song of level 8–9 to the end');
    });

    it('all passed, the last one goes on', async () => {
      log.runs = [3, 2, 1].map((n) => run('Eleven', daysAgo(n), 6));
      await open();
      expect(text('.prog-head')).toContain('All five steps passed');
      expect(text('.prog-level header')).toBe('Level 10–11Step 5 of 5 · passed');
      expect(songOf(2)).toBe('Eleven 11');
      expect(text('.prog-today header p')).toBe('On level 10–11, then play what you like.');
    });
  });

  describe('what was played before the log', () => {
    /** A record as the game saves it, and the marks its run left */
    const record = (title: string, date: number, judged: { marvelous: number; perfect: number; great: number; miss?: number }, steps: number, markedAt = date) => {
      const { marvelous, perfect, great, miss = 0 } = judged;
      vi.setSystemTime(markedAt);
      saveLastRunErrors(`P/${title}`, 'Medium', Array.from({ length: miss }, () => ({ time: 0, kind: 'miss' })));
      vi.setSystemTime(now);
      submitScore(`P/${title}`, 'Medium', { grade: 'A', score: 1, maxCombo: 1, fullCombo: false, date, exScore: 3 * marvelous + 2 * perfect + great, percentage: (100 * marvelous + 98 * perfect + 65 * great) / steps });
    };
    const november = new Date(2026, 10, 5, 20).getTime();

    it('comes from the records, as far as their runs can be told', async () => {
      record('Eleven', november, { marvelous: 560, perfect: 340, great: 90, miss: 10 }, 1000);
      record('Twelve', november + 40 * 86_400_000, { marvelous: 600, perfect: 250, great: 50 }, 900);
      // The song was played again since: what this record missed is not known
      record('Long', november, { marvelous: 200, perfect: 90, great: 10 }, 300, now);
      await open();
      expect(text('.prog-plot p')).toBe('Play one song of level 1–5 to the end, and it lands here.What you have played so far is under 10–11 and 12+.');
      all('.prog-band')[3]!.click();
      const [dot] = all('.prog-plot i:not(.day)');
      expect(dot!.className).toBe('old');
      // Root mean square: 560 hits about 12 ms off, 340 about 32 and 90 about 59
      expect(dot!.dataset.tip).toBe('Eleven · 5 Nov · about 27 ms · 56% Marvelous');
      expect(text('.prog-legend')).toBe('one from your records the day');
      expect(all('.prog-plot s')[0]!.textContent).toBe('5 Nov');
      all('.prog-band')[4]!.click();
      expect(all('.prog-plot i:not(.day)').map((e) => e.dataset.tip)).toEqual(['Twelve · 15 Dec · about 24 ms · 67% Marvelous']);
    });

    it('with the hands that were in the chart, or without: the one that adds up', async () => {
      // Two rows of three arrows: No hands takes one out of each
      files.extra = { 'P/Eleven': [0, 1, 2, 4, 5, 6].map((n) => ({ id: 2000 + n, time: n < 3 ? 0 : 500, lane: n % 4, type: 'tap' })) };
      for (const steps of [1000, 998]) {
        localStorage.clear();
        restart();
        record('Eleven', november, { marvelous: steps - 380, perfect: 340, great: 40 }, steps);
        await open();
        all('.prog-band')[3]!.click();
        expect(all('.prog-plot i.old').map((e) => e.dataset.tip), `${steps}`).toEqual(['Eleven · 5 Nov · about 24 ms · 62% Marvelous']);
      }
    });

    it('passes no step, and is not counted twice once the log has begun', async () => {
      for (const [i, title] of ['Six', 'Busy', 'Plain', 'Short'].entries()) record(title, daysAgo(9 - i), { marvelous: library.find((s) => s.title === title)!.charts[0]!.steps, perfect: 0, great: 0 }, library.find((s) => s.title === title)!.charts[0]!.steps);
      await open();
      expect(text('.prog-level header')).toContain('Step 1 of 5In a row0/3');
      expect(getStepsPassed()).toBe(0);
      expect(all('.prog-plot i.old')).toHaveLength(3);
      restart();
      // The log starts with the third, whose record was saved a moment before its run
      log.runs = [run('Plain', daysAgo(7) + 30, 5)];
      await open();
      expect(all('.prog-plot i:not(.day)').map((e) => [e.className, e.dataset.tip!.split(' · ')[0]])).toEqual([['old', 'Busy'], ['', 'Plain']]);
    });

    it('a log that could not be read once does not turn its songs into older ones', async () => {
      record('Busy', daysAgo(1), { marvelous: 100, perfect: 30, great: 0 }, 130);
      log.runs = [run('Busy', daysAgo(1) + 30, 14)];
      log.fail = true;
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      await open();
      log.fail = false;
      warn.mockRestore();
      expect(all('.prog-plot i.old')).toHaveLength(1);
      await open();
      expect([all('.prog-plot i.old').length, all('.prog-plot i:not(.day)').length]).toEqual([0, 1]);
    });

    it('is written down the first time: playing a song again does not take it away', async () => {
      record('Twelve', november, { marvelous: 600, perfect: 250, great: 50 }, 900);
      files.gone.add('P/Eleven');
      record('Eleven', november, { marvelous: 1000, perfect: 0, great: 0 }, 1000);
      await open();
      saveLastRunErrors('P/Twelve', 'Medium', []);
      restart();
      await open();
      expect(files.read.filter((id) => id === 'P/Twelve')).toHaveLength(1);
      // A file that was not there gets another chance
      expect(text('.prog-plot p')).toContain('is under 12+.');
      files.gone.clear();
      await open();
      expect(text('.prog-plot p')).toContain('is under 10–11 and 12+.');
      all('.prog-band')[4]!.click();
      expect(all('.prog-plot i.old').map((e) => e.dataset.tip)).toEqual(['Twelve · 5 Nov · about 24 ms · 67% Marvelous']);
      for (const broken of ['{broken', '[]', '{"P/Twelve::Medium":{"date":5}}']) {
        localStorage.setItem('sm99.earlier.v1', broken);
        await open();
        expect(text('.prog-plot p')).toContain('is under 10–11.');
      }
    });
  });

  describe('the songs it proposes', () => {
    it('a plain chart of the right length to learn: steady tempo, in sync with its audio. And a new one beside it', async () => {
      await open();
      expect([1, 2, 3].map(songOf)).toEqual(['Plain 3', 'Plain 3', 'Plain 3']);
      // Of a length close enough, the closest first
      expect(songOf(4)).toBe('Busy 3');
      expect(sofar(4)).toBe('Medium, 130 arrows');
    });

    it('songs not read yet are as good as others, those that may be off their audio come last', async () => {
      localStorage.removeItem('sm99.sync.v1');
      saveSongSync('P/Busy', { ms: 0, sure: true, size: 1, timing: 1 });
      await open();
      expect(songOf(1)).toBe('Off 4');
      for (const title of ['Off', 'Plain', 'Short', 'Busy', 'Long']) saveSongSync(`P/${title}`, { ms: 0, sure: false, size: 1, timing: 1 });
      await open();
      expect(songOf(1)).toBe('Off 4');
    });

    it('neither one whose file is gone, nor one too short to count', async () => {
      files.gone.add('P/Plain').add('P/Busy');
      await open();
      expect([songOf(1), songOf(4)]).toEqual(['Short 2', 'Long 3']);
      await open([song('Tiny', 1, 50)]);
      expect(songOf(1)).toBe('No song yet');
      expect(text('.prog-plot p')).toBe('This library has no song of level 1–5 long enough to land here.');
    });

    it('another chart of the song one learns is no new song', async () => {
      await open([song('Plain', 3, 130, { charts: [{ difficulty: 'Beginner', level: 2, steps: 130 }, { difficulty: 'Easy', level: 4, steps: 131 }] }), song('Short', 2, 110)]);
      expect([songOf(3), songOf(4)]).toEqual(['Plain 2', 'Short 2']);
    });

    it('C picks another one to learn, never the one shown as new, and it stays from day to day', async () => {
      await open();
      // Tempo has no song to change
      key('KeyC');
      expect(songOf(1)).toBe('Plain 3');
      const hint = () => document.querySelector('.prog-foot .swap')!.classList.contains('off');
      expect(hint()).toBe(true);
      const seen = new Set<string>();
      for (let i = 0; i < 5; i++) {
        focus(1 + (i % 3));
        expect(hint()).toBe(false);
        key('KeyC');
        expect(new Set([1, 2, 3].map(songOf)).size).toBe(1);
        expect(songOf(4)).not.toBe(songOf(1));
        seen.add(songOf(1)!);
      }
      expect(seen.size).toBe(4);
      const picked = songOf(1);
      await open();
      expect(songOf(1)).toBe(picked);
      // It may be off its audio after all: not one to propose any more, and still there after a full turn
      saveSongSync(`P/${picked!.split(' ')[0]}`, { ms: 0, sure: false, size: 1, timing: 1 });
      await open();
      focus(1);
      for (let i = 0; i < 4; i++) key('KeyC');
      expect(songOf(1)).toBe(picked);
    });

    it('a new song turned down does not come back, until all of them were', async () => {
      await open();
      focus(4);
      const seen = [songOf(4)];
      for (let i = 0; i < 3; i++) {
        tiles()[4]!.querySelector<HTMLElement>('.prog-swap')!.click();
        seen.push(songOf(4));
        await open();
        focus(4);
        expect(songOf(4)).toBe(seen.at(-1));
      }
      expect(seen).toEqual(['Busy 3', 'Short 2', 'Long 3', 'Busy 3']);
      expect(songOf(1)).toBe('Plain 3');
    });

    it('the new one is the one left aside the longest', async () => {
      log.runs = [run('Short', daysAgo(5), 14), run('Busy', daysAgo(3), 14)];
      await open();
      expect(songOf(4)).toBe('Short 2');
    });

    it('once started, a song stays the one to learn, even if a better one joins the library', async () => {
      const better = [...library, song('Ideal', 3, 130)];
      for (const [started, expected] of [[false, 'Ideal 3'], [true, 'Plain 3']] as const) {
        await open();
        if (started) tiles()[1]!.querySelector<HTMLElement>('.prog-go')!.click();
        await open(better);
        expect(songOf(1)).toBe(expected);
      }
    });

    it('a library without a song to measure anyone on: nothing to start but Tempo', async () => {
      await open([song('Silent', 11, 1000, { silent: true })]);
      expect([songOf(1), sofar(1)]).toEqual(['No song yet', 'It takes one with a steady tempo']);
      focus(1);
      key('Enter');
      key('KeyC');
      expect(cb.onPlay).not.toHaveBeenCalled();
      expect(visible()).toBe(true);
      focus(0);
      key('Enter');
      expect(cb.onTempo).toHaveBeenCalledOnce();
    });
  });

  describe('the exercises of the day', () => {
    it("ticks off what was done today at the step's level, and waits on the next one", async () => {
      held(1, 10, daysAgo(0));
      saveHidden('P/Plain', 'Medium', 250);
      saveDrill('P/Plain', 'Medium', 'AAAA', { best: { arrows: 30, ms: 12_300 }, last: null });
      log.runs = [run('Plain', daysAgo(1), 14, { mode: 'drill' }), run('Twelve', daysAgo(0), 14, { mode: 'hidden' }), run('Twelve', daysAgo(0, 1), 17)];
      await open();
      expect(done()).toEqual([true, false, false, false, false]);
      log.runs[1] = run('Plain', daysAgo(0), 14, { mode: 'hidden', arrows: 40, hits: 20 });
      await open();
      expect(done()).toEqual([true, true, false, false, false]);
      expect(focused()).toBe(2);
      expect([0, 1, 2].map(sofar)).toEqual(['Best 10 of 64 beats', 'Best 250 ms unseen', 'Longest hold 12.3 s']);
      // The song one learns is no new song, and the other way round
      for (const [title, ticked] of [['Plain', [true, true, false, true, false]], ['Short', [true, true, false, false, true]]] as const) {
        log.runs = [...log.runs.slice(0, 3), run(title, daysAgo(0, 2), 14)];
        await open();
        expect(done(), title).toEqual(ticked);
      }
    });

    it('all done: says so, and Enter still starts one', async () => {
      held(1, 10, daysAgo(0));
      log.runs = [run('Plain', daysAgo(0), 14, { mode: 'hidden' }), run('Plain', daysAgo(0, 1), 14, { mode: 'drill' }), run('Busy', daysAgo(0, 2), 14), run('Plain', daysAgo(0, 3), 14)];
      await open();
      expect(text('.prog-today header p')).toBe('All done. The rest of the day is for what you like to play.');
      expect([focused(), sofar(1), sofar(2)]).toEqual([0, 'No best yet', 'No best yet']);
      key('Enter');
      expect(cb.onTempo).toHaveBeenCalledOnce();
    });

    it('a rate other than 1 is told: its songs do not count', async () => {
      await open(library, { rate: 1.1 });
      expect(text('.prog-today header p')).toBe('The rate is 1.1×: only songs at 1× count.');
    });

    it('says how far the song to learn is from AAAA, from its best run. Done, C goes on to the next', async () => {
      const short = async (...marvelous: number[]) => {
        log.runs = marvelous.map((m, i) => run('Plain', daysAgo(0, i), 12, { marvelous: m }));
        await open();
        return sofar(3);
      };
      expect(await short()).toBe('No best yet');
      expect(await short(120, 133, 101)).toBe('3 short at best');
      // All Marvelous, and a freeze let go
      expect(await short(120, 136)).toBe('1 short at best');
      // Left ten arrows before its end, it had nothing but Marvelous
      log.runs = [run('Plain', daysAgo(0), 9, { arrows: 126, hits: 126, marvelous: 126 })];
      await open();
      expect([sofar(3), done()[3]]).toEqual(['No best yet', false]);
      submitScore('P/Plain', 'Medium', { grade: 'AAAA', score: 1, exScore: 1, maxCombo: 1, fullCombo: true, percentage: 100, date: now });
      expect(await short(120, 136)).toBe('Done! C picks the next one');
      focus(3);
      key('KeyC');
      expect(sofar(3)).toBe('No best yet');
    });

    it('Enter starts one and gets out of the way', async () => {
      for (const [i, how, title] of [[1, 'hidden', 'Plain'], [2, 'drill', 'Plain'], [3, 'song', 'Plain'], [4, 'song', 'Busy']] as const) {
        await open();
        focus(i);
        key('Enter');
        expect(cb.onPlay).toHaveBeenLastCalledWith(how, library.find((s) => s.title === title), 'Medium');
        expect(visible()).toBe(false);
        key('Enter');
        expect(cb.onPlay).toHaveBeenCalledTimes(i);
      }
      // Held down since the results screen, it is not meant for this one
      await open();
      key('Enter', { repeat: true });
      expect([visible(), cb.onTempo.mock.calls.length]).toEqual([true, 0]);
    });

    it('Tempo opens on the tier that comes next, and its best is out of 64 until it is past them', async () => {
      held(1, 64);
      held(2, 90);
      held(3, 27);
      await open();
      expect(tiles()[0]!.textContent!.replace(/\s+/g, ' ')).toContain('Slow Keep the beat in silence. Best 27 of 64 beats');
      expect(text('.prog-figures')).toContain('Tempo, Slow27/64beats held in silence');
      key('Enter');
      expect(tempoState.get()).toEqual({ tier: 3, unlocked: 3 });
      tempoState.set({ tier: 8, unlocked: 8 });
      held(8, 100);
      await open();
      expect(sofar(0)).toBe('Best 100 beats');
    });

    it('the pointer picks one when it moves, not when the page comes up under it', async () => {
      await open();
      const over = (type: string, movementX: number) => tiles()[3]!.dispatchEvent(new MouseEvent(type, { bubbles: true, movementX }));
      for (const type of ['mouseenter', 'mouseover', 'mousemove']) over(type, 0);
      expect(focused()).toBe(0);
      over('mousemove', 2);
      expect(focused()).toBe(3);
    });
  });

  describe('coming and going', () => {
    it('Esc and E go back to the songs, and the page lets go of the keyboard', async () => {
      for (const code of ['Escape', 'KeyE']) {
        await open();
        key(code, { repeat: true });
        expect(visible()).toBe(true);
        key(code);
        expect(visible()).toBe(false);
      }
      expect(cb.onClose).toHaveBeenCalledTimes(2);
      key('Escape');
      expect(cb.onClose).toHaveBeenCalledTimes(2);
    });

    it('left before the runs are read, it stays away', async () => {
      const opening = screen.show(library, DEFAULT_SETTINGS);
      key('ArrowDown');
      key('Enter');
      key('Escape');
      await opening;
      expect(visible()).toBe(false);
      expect(document.querySelector('.progress')!.innerHTML).toBe('');
      expect(cb.onPlay).not.toHaveBeenCalled();
    });

    it('a hit log that cannot be read leaves the page standing', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      log.fail = true;
      await open();
      log.fail = false;
      expect(text('.prog-level header')).toContain('Step 1 of 5');
      expect(songOf(1)).toBe('Plain 3');
      expect(warn).toHaveBeenCalledOnce();
      warn.mockRestore();
    });
  });
});
