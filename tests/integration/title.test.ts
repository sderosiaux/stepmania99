import { afterEach, expect, it, vi } from 'vitest';
import { audio } from '../../src/audio';
import { loadManifest, loadPatterns, loadSong } from '../../src/core/loader';
import type { SongEntry } from '../../src/core/manifest';
import { Stage } from '../../src/render/stage';
import { GameController } from '../../src/core/game';

// Run the ordinary title through the real keyboard and click handlers, with a slow sound bank.
vi.mock('../../src/audio');
vi.mock('../../src/render/stage');
vi.mock('../../src/core/game');
vi.mock('../../src/core/loader');

const library: SongEntry[] = ['One', 'Two', 'Three'].map((title) => ({
  title, id: `Pack/${title}`, pack: 'Pack', path: `Pack/${title}`, file: 'song.sm', artist: 'Artist', musicFile: 'song.mp3',
  previewStart: 0, previewLength: 10, bpmMin: 120, bpmMax: 120,
  timing: { beat0Ms: 0, bpms: [{ beat: 0, bpm: 120 }], stops: [], delays: [] },
  charts: [{ difficulty: 'Hard', level: 11, steps: 100 }],
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('lights the playable lanes and starts the intro only once while audio loads', async () => {
  vi.useFakeTimers();
  document.body.innerHTML = '<canvas id="stage"></canvas><div id="ui"></div><div id="loading"></div>';
  let reduced = false;
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduced && query.includes('prefers-reduced-motion') }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    setTransform: vi.fn(), createLinearGradient: () => ({ addColorStop: vi.fn() }),
    beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(), fill: vi.fn(), stroke: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.mocked(loadManifest).mockResolvedValue(library);
  vi.mocked(loadPatterns).mockResolvedValue(new Map());
  vi.mocked(loadSong).mockImplementation(async (e) => ({ ...e, bpm: 120, charts: e.charts.map((c) => ({ ...c, timing: e.timing, notes: [] })) }));
  let ready!: () => void;
  vi.mocked(audio.loadTitle).mockReturnValue(new Promise<void>((resolve) => { ready = resolve; }));
  await import('../../src/main');
  await vi.advanceTimersByTimeAsync(32);

  const title = document.querySelector('.title-screen')!;
  expect(title.textContent).toMatch(/\b3 songs\b/i);
  expect(audio.loadTitle).toHaveBeenCalledOnce();
  expect(audio.unlock).not.toHaveBeenCalled();
  expect(Stage.prototype.renderMenu).not.toHaveBeenCalled();
  const hits: string[] = [];
  for (const lane of title.querySelectorAll<HTMLElement>('[data-lane]')) {
    lane.querySelector('svg')!.animate = vi.fn(() => {
      hits.push(lane.dataset.lane!);
      return {} as Animation;
    });
  }
  const press = (code: string, init?: KeyboardEventInit) => window.dispatchEvent(new KeyboardEvent('keydown', { code, ...init }));
  press('ArrowLeft');
  press('KeyK');
  press('KeyK', { repeat: true });
  press('ArrowRight', { metaKey: true });
  reduced = true;
  press('ArrowDown');
  reduced = false;
  document.body.classList.add('night');
  press('ArrowRight');
  document.body.classList.remove('night');
  expect(hits).toEqual(['left', 'up']);
  expect(audio.unlock).toHaveBeenCalledOnce();

  press('Enter');
  await vi.advanceTimersByTimeAsync(32);
  title.querySelector<HTMLButtonElement>('.title-start')!.click();
  expect(title.getAttribute('aria-busy')).toBe('true');
  expect(Stage.prototype.renderMenu).toHaveBeenCalled();
  expect(audio.unlock).toHaveBeenCalledTimes(2);
  expect(audio.playIntro).not.toHaveBeenCalled();
  ready();
  await vi.advanceTimersByTimeAsync(500);
  expect(audio.loadSfx).toHaveBeenCalledOnce();
  expect(audio.playIntro).toHaveBeenCalledOnce();
  // A pending title gesture must not restart the theme after handing off to song select.
  expect(audio.playMenuMusic).toHaveBeenCalledOnce();
  expect(title.isConnected).toBe(false);
  expect(document.querySelector('.select:not(.hidden)')).not.toBeNull();

  // A slow download can be dismissed without starting the track when it eventually resolves.
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => { finish = resolve; });
  const [entry] = library;
  vi.mocked(loadSong).mockImplementationOnce(async () => {
    await pending;
    return { ...entry!, bpm: 120, charts: [] };
  });
  press('Enter');
  await vi.advanceTimersByTimeAsync(500);
  expect(document.querySelector('#loading:not(.hidden)')?.getAttribute('data-song')).toBeTruthy();
  press('Escape');
  finish();
  await vi.advanceTimersByTimeAsync(10);
  expect(document.querySelector('#loading:not(.hidden)')).toBeNull();
  expect(GameController.prototype.start).not.toHaveBeenCalled();
  expect(document.querySelector('.select:not(.hidden)')).not.toBeNull();
});
