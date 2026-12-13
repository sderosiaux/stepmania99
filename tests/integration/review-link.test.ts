import { afterEach, expect, it, vi } from 'vitest';
import { GameController } from '../../src/core/game';
import { loadManifest, loadPatterns, loadSong } from '../../src/core/loader';
import type { SongEntry } from '../../src/core/manifest';
import { getPlays, scoreRecords } from '../../src/ui/storage';

// Drive the real title and keyboard handlers up to the point where the engine starts a loop.
vi.mock('../../src/audio');
vi.mock('../../src/render/stage');
vi.mock('../../src/core/game');
vi.mock('../../src/core/loader');

const library: SongEntry[] = ['New', 'Old'].map((title) => ({
  title, id: `Pack/${title}`, pack: 'Pack', path: `Pack/${title}`, file: 'song.sm', artist: 'Artist', musicFile: 'song.mp3',
  previewStart: 0, previewLength: 10, bpmMin: 120, bpmMax: 120,
  timing: { beat0Ms: 0, bpms: [{ beat: 0, bpm: 120 }], stops: [], delays: [] },
  charts: [{ difficulty: title === 'New' ? 'Hard' : 'Challenge', level: 11, steps: 100 }],
}));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('plays only the linked passages, compares at the same time and leaves without recording a run', async () => {
  vi.useFakeTimers();
  document.body.innerHTML = '<canvas id="stage"></canvas><div id="ui"></div><div id="loading"></div>';
  history.replaceState(null, '', '?song=Pack%2FNew&diff=Hard&review=2.5-14,29-39&compare=Pack%2FOld&compareDiff=Challenge');
  // The HUD and song select's density graph share the same canvas API.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    setTransform: vi.fn(), createLinearGradient: () => ({ addColorStop: vi.fn() }),
    beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(), fill: vi.fn(), stroke: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.mocked(loadManifest).mockResolvedValue(library);
  vi.mocked(loadPatterns).mockResolvedValue(new Map());
  vi.mocked(loadSong).mockImplementation(async (e) => ({ ...e, bpm: 120, charts: e.charts.map((c) => ({ ...c, timing: e.timing, notes: [] })) }));
  await import('../../src/main');
  await vi.advanceTimersByTimeAsync(0);
  expect(document.querySelectorAll('[data-passage]')).toHaveLength(2);

  const press = (code: string, options?: KeyboardEventInit) => window.dispatchEvent(new KeyboardEvent('keydown', { code, ...options }));
  press('Enter');
  await vi.advanceTimersByTimeAsync(500); // Title fade
  press('Enter', { repeat: true });
  press('KeyR', { metaKey: true });
  for (const key of ['KeyB', 'KeyR', 'Enter', 'Digit1', 'Escape']) {
    press(key);
    await vi.advanceTimersByTimeAsync(0);
  }

  const calls = vi.mocked(GameController.prototype.start).mock.calls;
  const first = { from: 2500, to: 14000, review: true };
  const next = { from: 29000, to: 39000, review: true };
  expect(calls.map(([song, chart, opts]) => [song.title, chart.difficulty, opts.autoplay, opts.practice])).toEqual([
    ['New', 'Hard', false, first],
    ['Old', 'Challenge', false, first],
    ['Old', 'Challenge', false, first],
    ['New', 'Hard', false, next],
    ['New', 'Hard', false, first],
  ]);
  expect(GameController.prototype.stop).toHaveBeenCalledTimes(5);
  expect(document.querySelector('.review-key')).toBeNull();
  expect(document.querySelector('.select:not(.hidden)')).not.toBeNull();
  const params = new URLSearchParams(location.search);
  expect(params.has('review')).toBe(false);
  expect(params.has('compare')).toBe(false);
  expect(params.has('compareDiff')).toBe(false);
  expect(scoreRecords()).toEqual([]);
  expect(getPlays()).toEqual({});
});
