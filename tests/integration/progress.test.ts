import { afterEach, expect, it, vi } from 'vitest';
import { audio } from '../../src/audio';
import { Drill } from '../../src/core/drill';
import { GameController } from '../../src/core/game';
import { loadManifest, loadPatterns, loadSong } from '../../src/core/loader';
import type { SongEntry } from '../../src/core/manifest';
import { buildTimingData } from '../../src/core/timing-data';
import { keepRun } from '../../src/ui/hit-log';
import { DIRECTIONS, type Note, type ResultsData } from '../../src/types';

// Progress in the app: from the list and back, and an exercise leads back to it however it ends.
const stage = vi.hoisted(() => ({ renderMenu: vi.fn() }));
vi.mock('../../src/audio');
vi.mock('../../src/render/stage', () => ({ Stage: vi.fn(() => ({ background: { setImage: vi.fn(), slam: vi.fn() }, overlay: { children: [], clear: vi.fn() }, listenTo: vi.fn(), setNight: vi.fn(), setFocus: vi.fn(), setPerspective: vi.fn(), resize: vi.fn(), ...stage })) }));
vi.mock('../../src/core/game');
vi.mock('../../src/core/loader');
vi.mock('../../src/ui/hit-log', async (real) => ({ ...(await real<typeof import('../../src/ui/hit-log')>()), keepRun: vi.fn() }));
const tempo = vi.hoisted(() => ({ leave: () => {} }));
vi.mock('../../src/arcade/tempo/screen', () => ({
  TempoScreen: class {
    constructor(_root: unknown, _stage: unknown, cb: { onClose: () => void }) {
      tempo.leave = cb.onClose;
    }
    show() {}
    close() {}
  },
}));

const timing = { beat0Ms: 0, bpms: [{ beat: 0, bpm: 120 }], stops: [], delays: [] };
const notes: Note[] = Array.from({ length: 130 }, (_, i) => ({ id: i, time: i * 500, beat: i, lane: i % 4, direction: DIRECTIONS[i % 4]!, type: 'tap', quant: 4 }));
const library: SongEntry[] = ['Solo', 'Other'].map((title) => ({
  title, id: `Pack/${title}`, pack: 'Pack', path: `Pack/${title}`, file: 'song.sm', artist: 'Artist', musicFile: 'song.mp3',
  previewStart: 0, previewLength: 10, bpmMin: 120, bpmMax: 120, timing, charts: [{ difficulty: 'Beginner', level: 3, steps: title === 'Solo' ? 130 : 140 }],
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('opens from the list, every exercise leads back to it however it ends, and Esc to the list', async () => {
  vi.useFakeTimers();
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame));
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
  const shown = () => ['select', 'progress', 'arcade', 'results'].filter((c) => document.querySelector(`.${c}:not(.hidden)`));
  /** On the page, with the music of the menus and the city moving behind */
  const back = () => {
    expect(shown()).toEqual(['progress']);
    expect(vi.mocked(audio.playMenuMusic).mock.calls.length).toBeGreaterThan(0);
    vi.mocked(audio.playMenuMusic).mockClear();
    stage.renderMenu.mockClear();
    frames.at(-1)!(0);
    expect(stage.renderMenu).toHaveBeenCalledOnce();
  };
  const start = vi.mocked(GameController.prototype.start);
  const game = () => vi.mocked(GameController).mock.instances.at(-1)!;
  Object.defineProperty(GameController.prototype, 'isPaused', { value: true, configurable: true });
  /** The exercise at this place, from wherever the page has the focus */
  const begin = async (at: number) => {
    for (let i = 0; i < 5; i++) await press('ArrowLeft');
    for (let i = 0; i < at; i++) await press('ArrowRight');
    await press('Enter');
  };
  const started = () => {
    const [song, chart, { practice, drill, section, showPossible }] = start.mock.calls.at(-1)!;
    return { song: song.title, difficulty: chart.difficulty, practice, grade: drill?.grade, section, showPossible };
  };
  const plain = { difficulty: 'Beginner', practice: undefined, grade: undefined, section: undefined, showPossible: true };
  await press('Enter');
  await vi.advanceTimersByTimeAsync(600);
  expect(shown()).toEqual(['select']);

  await press('KeyE');
  back();
  await begin(0);
  expect(shown()).toEqual(['arcade']);
  tempo.leave();
  await vi.advanceTimersByTimeAsync(0);
  back();
  expect(document.querySelector('.arc-mosaic:not(.hidden) .arc-tile')).toBeNull();

  for (const [at, expected] of [
    [1, { ...plain, song: 'Solo', practice: { from: -Infinity, to: Infinity, hidden: true }, showPossible: undefined }],
    [2, { ...plain, song: 'Solo', grade: 'AAAA', showPossible: undefined }],
    [3, { ...plain, song: 'Solo' }],
    [4, { ...plain, song: 'Other' }],
  ] as const) {
    await begin(at);
    expect(shown()).toEqual([]);
    expect(started()).toEqual(expected);
    // What tells a whole song from one left before its end, and an easy one from a hard one
    start.mock.calls.at(-1)![2].keepHits!({ times: [0], lanes: [0], offsets: [4] }, { steps: 130, leadMs: 20, hiddenMs: 0 });
    expect(keepRun).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ songId: `Pack/${expected.song}`, level: 3, steps: 130, leadMs: 20, mode: ['hidden', 'drill', 'song', 'song'][at - 1] }));
    await press('Escape');
    back();
  }

  // A song played to the end, by way of its results: a full storage loses them, not the way back
  await begin(4);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError');
  });
  const [song, chart] = start.mock.calls.at(-1)!;
  const side = { count: 0, avgTiming: 0 };
  game().onFinish!({
    song, chart, grade: 'AAAA', score: 1, exScore: 390, maxExScore: 390, maxCombo: 130, percentage: 100, isFullCombo: true, judgmentCounts: { marvelous: 130, perfect: 0, great: 0, good: 0, boo: 0, miss: 0 }, holdCounts: { ok: 0, ng: 0 }, minesHit: 0,
    offsets: [], hits: [], errors: [], lifeHistory: [], lossCurve: [], directionStats: { left: side, down: side, up: side, right: side }, rate: 1, autoplay: false, failed: false,
  } as unknown as ResultsData);
  expect(shown()).toEqual(['results']);
  expect(document.querySelector('.res-record')!.classList.contains('hidden')).toBe(true);
  await press('Enter');
  back();
  expect(warn).toHaveBeenCalled();
  full.mockRestore();
  warn.mockRestore();

  // The drill, by way of its own
  await begin(2);
  const drill = new Drill(notes, 'AAAA', buildTimingData(timing), 1, null);
  drill.judge({ kind: 'tap', note: notes[0]!, grade: 'perfect', offset: 30, time: 30 });
  drill.end();
  Object.defineProperty(GameController.prototype, 'drillReport', { value: { song, chart, drill }, configurable: true });
  await press('Escape');
  expect(shown()).toEqual(['results']);
  await press('Escape');
  back();
  Object.defineProperty(GameController.prototype, 'drillReport', { value: null, configurable: true });

  // And a song that cannot start, which says so
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  start.mockRejectedValueOnce(new Error('no audio'));
  await begin(3);
  back();
  expect(document.querySelector('.toast')!.textContent).toBe('"Solo" could not start');
  expect(error).toHaveBeenCalledOnce();

  await press('Escape');
  expect(shown()).toEqual(['select']);
  // From the list, a song leads back to the list
  await press('Enter');
  await press('Escape');
  expect(shown()).toEqual(['select']);
});
