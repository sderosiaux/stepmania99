import { afterEach, expect, it, vi } from 'vitest';
import { GameController } from '../../src/core/game';
import { Drill } from '../../src/core/drill';
import { buildTimingData } from '../../src/core/timing-data';
import { loadManifest, loadPatterns, loadSong } from '../../src/core/loader';
import type { SongEntry } from '../../src/core/manifest';
import { DIRECTIONS, type Note } from '../../src/types';

// A hold drill from the song list and back: what it is given, what it leaves behind, and nothing in the records.
vi.mock('../../src/audio');
vi.mock('../../src/render/stage');
vi.mock('../../src/core/game');
vi.mock('../../src/core/loader');

const timing = { beat0Ms: 0, bpms: [{ beat: 0, bpm: 120 }], stops: [], delays: [] };
const notes: Note[] = Array.from({ length: 12 }, (_, i) => ({ id: i, time: i * 500, beat: i, lane: i % 4, direction: DIRECTIONS[i % 4]!, type: 'tap', quant: 4 }));
const library: SongEntry[] = [{
  title: 'Solo', id: 'Pack/Solo', pack: 'Pack', path: 'Pack/Solo', file: 'song.sm', artist: 'Artist', musicFile: 'song.mp3',
  previewStart: 0, previewLength: 10, bpmMin: 120, bpmMax: 120, timing, charts: [{ difficulty: 'Medium', level: 7, steps: 12 }],
}];

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('from Practice, leaving shows what it was worth, and only the hold is saved', async () => {
  vi.useFakeTimers();
  document.body.innerHTML = '<canvas id="stage"></canvas><div id="ui"></div><div id="loading"></div>';
  history.replaceState(null, '', '/');
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(new Proxy({}, { get: (_, k) => (k === 'createLinearGradient' ? () => ({ addColorStop: vi.fn() }) : vi.fn()), set: () => true }) as never);
  vi.mocked(loadManifest).mockResolvedValue(library);
  vi.mocked(loadPatterns).mockResolvedValue(new Map());
  vi.mocked(loadSong).mockImplementation(async (e) => ({ ...e, bpm: 120, charts: e.charts.map((c) => ({ ...c, timing, notes })) }));
  await import('../../src/main');
  await vi.advanceTimersByTimeAsync(0);
  const press = async (code: string) => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code }));
    await vi.advanceTimersByTimeAsync(0);
  };
  const opts = () => vi.mocked(GameController.prototype.start).mock.calls.at(-1)![2];
  Object.defineProperty(GameController.prototype, 'isPaused', { value: true, configurable: true });
  await press('Enter');
  await vi.advanceTimersByTimeAsync(600);
  localStorage.clear();

  await press('KeyS');
  await press('Enter');
  expect(opts().drill).toMatchObject({ grade: 'AAA' });
  // The run is not the song: no best grade to show, no holds of the normal game to keep
  expect([opts().showPossible, opts().heldBook, opts().section]).toEqual([undefined, undefined, undefined]);
  opts().drill!.keep({ arrows: 9, ms: 4000 });
  expect(opts().drill!.best()).toEqual({ arrows: 9, ms: 4000 });

  const drill = new Drill(notes, 'AAA', buildTimingData(timing), 1, { arrows: 9, ms: 4000 });
  drill.judge({ kind: 'tap', note: notes[0]!, grade: 'great', offset: 60, time: 60 });
  drill.end();
  Object.defineProperty(GameController.prototype, 'drillReport', { value: { song: { ...library[0]!, bpm: 120, charts: [] }, chart: { ...library[0]!.charts[0]!, timing, notes }, drill }, configurable: true });
  await press('Escape');
  expect(document.querySelector('.results:not(.hidden) .drill-nums')).not.toBeNull();
  expect(Object.keys(localStorage).sort()).toEqual(['sm99.drill.v1', 'sm99.practice.v1']);
  expect(JSON.parse(localStorage.getItem('sm99.drill.v1')!)).toEqual({ 'Pack/Solo::Medium::AAA': { best: { arrows: 9, ms: 4000 }, last: { arrows: 1, slips: 1 } } });

  // Again, on the same song; leaving once more leads back to the list
  await press('KeyR');
  expect(vi.mocked(GameController.prototype.start)).toHaveBeenCalledTimes(2);
  expect(opts()).toMatchObject({ drill: { grade: 'AAA' }, initialLife: 100 });
  expect(opts().section).toBeUndefined();

  // Three slips in the same bars of a longer chart: Enter drills those bars
  const long: Note[] = Array.from({ length: 80 }, (_, i) => ({ ...notes[0]!, id: i, time: i * 500, beat: i, lane: i % 4, direction: DIRECTIONS[i % 4]! }));
  const worst = new Drill(long, 'AAA', buildTimingData(timing), 1, { arrows: 9, ms: 4000 });
  for (const i of [60, 61, 62]) worst.judge({ kind: 'tap', note: long[i]!, grade: 'great', offset: 60, time: 0 });
  Object.defineProperty(GameController.prototype, 'drillReport', { value: { song: { ...library[0]!, bpm: 120, charts: [] }, chart: { ...library[0]!.charts[0]!, timing, notes: long }, drill: worst }, configurable: true });
  const last = () => JSON.parse(localStorage.getItem('sm99.drill.v1')!)['Pack/Solo::Medium::AAA'].last;
  await press('Escape');
  expect(document.querySelectorAll('.drill-nums small')[1]!.textContent).toBe('arrows · 1 last time');
  expect(last()).toEqual({ arrows: 3, slips: 3 });
  await press('Enter');
  expect(opts().section).toEqual({ from: worst.worst!.from, to: worst.worst!.to });
  // Its slips are those of a hard section: neither compared with the song's, nor kept for the next time
  await press('Escape');
  expect(document.querySelectorAll('.drill-nums small')[1]!.textContent).toBe('arrows');
  expect(last()).toEqual({ arrows: 3, slips: 3 });
  await press('Escape');
  expect(document.querySelector('.select:not(.hidden)')).not.toBeNull();

  // At another speed it is another exercise
  await press('Comma');
  await press('KeyS');
  await press('ArrowRight');
  await press('Enter');
  expect(opts().drill!.grade).toBe('AAAA');
  expect(opts().drill!.best()).toBeNull();
  const saved = localStorage.getItem('sm99.drill.v1');
  opts().drill!.keep({ arrows: 99, ms: 99_000 });
  expect(localStorage.getItem('sm99.drill.v1')).toBe(saved);
});
