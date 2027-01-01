import { afterEach, expect, it, vi } from 'vitest';
import { GameController } from '../../src/core/game';
import { loadManifest, loadPatterns, loadSong } from '../../src/core/loader';
import type { SongEntry } from '../../src/core/manifest';

// The game is four arrows. The big keys under the thumbs and the little finger do nothing in a song.
vi.mock('../../src/audio');
vi.mock('../../src/render/stage');
vi.mock('../../src/core/game');
vi.mock('../../src/core/loader');

const library: SongEntry[] = [{
  title: 'Solo', id: 'Pack/Solo', pack: 'Pack', path: 'Pack/Solo', file: 'song.sm', artist: 'Artist', musicFile: 'song.mp3',
  previewStart: 0, previewLength: 10, bpmMin: 120, bpmMax: 120,
  timing: { beat0Ms: 0, bpms: [{ beat: 0, bpm: 120 }], stops: [], delays: [] },
  charts: [{ difficulty: 'Medium', level: 7, steps: 100 }],
}];

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('Space and Enter reach nothing while a song plays', async () => {
  vi.useFakeTimers();
  document.body.innerHTML = '<canvas id="stage"></canvas><div id="ui"></div><div id="loading"></div>';
  history.replaceState(null, '', '/');
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    setTransform: vi.fn(), createLinearGradient: () => ({ addColorStop: vi.fn() }),
    beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(), fill: vi.fn(), stroke: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.mocked(loadManifest).mockResolvedValue(library);
  vi.mocked(loadPatterns).mockResolvedValue(new Map());
  vi.mocked(loadSong).mockImplementation(async (e) => ({ ...e, bpm: 120, charts: e.charts.map((c) => ({ ...c, timing: e.timing, notes: [] })) }));
  await import('../../src/main');
  await vi.advanceTimersByTimeAsync(0);
  const press = (code: string) => window.dispatchEvent(new KeyboardEvent('keydown', { code }));
  press('Enter');
  await vi.advanceTimersByTimeAsync(600);

  press('Enter');
  await vi.advanceTimersByTimeAsync(0);
  expect(GameController.prototype.start).toHaveBeenCalledOnce();
  Object.defineProperty(GameController.prototype, 'isPlaying', { value: true, configurable: true });
  const calls = () => Object.values(vi.mocked(GameController.prototype)).reduce((n: number, f) => n + (vi.isMockFunction(f) ? f.mock.calls.length : 0), 0);
  const before = calls();
  press('Space');
  press('Enter');
  await vi.advanceTimersByTimeAsync(0);
  expect(calls()).toBe(before);
});
