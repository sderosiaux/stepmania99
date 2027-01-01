import { afterEach, expect, it, vi } from 'vitest';
import { GameController } from '../../src/core/game';
import { loadManifest, loadPatterns, loadSong } from '../../src/core/loader';
import type { SongEntry } from '../../src/core/manifest';
import { multiplayerClient } from '../../src/multiplayer';

// Whose holds are kept: whole songs played alone, by the rule of the records. A demo or a battle shows none, another rate keeps none.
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

it('alone: shown, kept, and marked in the list; faster: shown; a demo and a battle: neither', async () => {
  vi.useFakeTimers();
  document.body.innerHTML = '<canvas id="stage"></canvas><div id="ui"></div><div id="loading"></div>';
  history.replaceState(null, '', '/');
  const fillText = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    fillRect: vi.fn(), fillText,
    setTransform: vi.fn(), createLinearGradient: () => ({ addColorStop: vi.fn() }),
    beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(), fill: vi.fn(), stroke: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.mocked(loadManifest).mockResolvedValue(library);
  vi.mocked(loadPatterns).mockResolvedValue(new Map());
  vi.mocked(loadSong).mockImplementation(async (e) => ({ ...e, bpm: 120, charts: e.charts.map((c) => ({ ...c, timing: e.timing, notes: [] })) }));
  await import('../../src/main');
  await vi.advanceTimersByTimeAsync(0);
  const press = async (code: string) => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code }));
    await vi.advanceTimersByTimeAsync(0);
  };
  const opts = () => vi.mocked(GameController.prototype.start).mock.calls.at(-1)![2];
  // So that Escape leaves the song instead of pausing it
  Object.defineProperty(GameController.prototype, 'isPaused', { value: true, configurable: true });
  await press('Enter');
  await vi.advanceTimersByTimeAsync(600);

  await press('Enter');
  expect(opts().showPossible).toBe(true);
  opts().heldBook!.keep({ AAAA: 1000, AAA: 5000 });
  opts().heldBook!.keep({ AAAA: 3000, AAA: 3000 });
  expect(opts().heldBook!.best()).toEqual({ AAAA: 3000, AAA: 5000 });
  expect(JSON.parse(localStorage.getItem('sm99.held.v1')!)).toEqual({ 'Pack/Solo::Medium': { AAAA: 3000, AAA: 5000 } });
  await press('Escape');
  // Back in the list, the chart says where to get to, in words and on its curve
  await vi.advanceTimersByTimeAsync(400);
  expect(document.querySelector('.density-legend')!.textContent!.replace(/\s+/g, ' ')).toContain('HeldAAAA until 0:03AAA until 0:05');
  expect(fillText.mock.calls.map(([t]) => t as string)).toEqual(expect.arrayContaining(['AAAA', 'AAA']));

  // A faster song is not the one the holds were measured on
  await press('Period');
  await press('Enter');
  expect(opts()).toMatchObject({ autoplay: false, showPossible: true });
  expect(opts().heldBook).toBeUndefined();
  await press('Escape');
  await press('Comma');

  await press('KeyA');
  expect(opts().autoplay).toBe(true);
  expect([opts().showPossible, opts().heldBook]).toEqual([undefined, undefined]);
  await press('Escape');

  const room = { songId: 'Pack/Solo', difficulty: 'Medium', players: [] } as unknown as ReturnType<typeof multiplayerClient.getRoom>;
  vi.spyOn(multiplayerClient, 'getRoom').mockReturnValue(room);
  (multiplayerClient as unknown as { emit(e: { type: string }): void }).emit({ type: 'game-started' });
  await vi.advanceTimersByTimeAsync(0);
  expect(opts().multiplayer).toBe(true);
  expect([opts().showPossible, opts().heldBook]).toEqual([undefined, undefined]);
});
