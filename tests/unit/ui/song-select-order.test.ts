import { beforeEach, describe, expect, it, vi } from 'vitest';

// The wheel order against everything that points the wheel at a song from outside:
// a shared link, the host of a battle room. Most played lists only the songs played.

const mp = vi.hoisted(() => ({
  room: null as object | null,
  host: false,
  sent: [] as { songId?: string }[],
  listener: null as ((e: { type: string; data?: unknown }) => void) | null,
}));

vi.mock('../../../src/audio', () => ({
  audio: { play1: vi.fn(), playMenuMusic: vi.fn(), stopMenuMusic: vi.fn(), playPreview: vi.fn(async () => {}), stopPreview: vi.fn() },
}));
vi.mock('../../../src/multiplayer', () => ({
  multiplayerClient: {
    getRoom: () => mp.room,
    isHost: () => mp.host,
    addEventListener: (fn: (e: { type: string; data?: unknown }) => void) => (mp.listener = fn),
    sendHostNavigation: (nav: { songId?: string }) => mp.sent.push(nav),
  },
}));
// The simfile never arrives: only the wheel is looked at
vi.mock('../../../src/core/loader', () => ({
  loadSong: () => new Promise(() => {}),
  loadPatterns: () => new Promise(() => {}),
  songDir: () => '/songs/x',
  assetUrl: () => null,
}));
vi.mock('../../../src/ui/multiplayer-ui', () => ({ openMultiplayerModal: vi.fn(), roomBarHtml: () => '', bindRoomBar: vi.fn() }));

import { SongSelectScreen } from '../../../src/ui/song-select';
import { DEFAULT_SETTINGS, type Difficulty } from '../../../src/types';
import type { ChartMeta, SongEntry } from '../../../src/core/manifest';

const chart = (difficulty: Difficulty, level: number): ChartMeta => ({ difficulty, level, steps: 100 });
const song = (id: string, pack: string, charts: ChartMeta[]): SongEntry => ({
  id,
  pack,
  path: `${pack}/${id}`,
  file: `${id}.sm`,
  title: id,
  artist: 'A',
  musicFile: `${id}.ogg`,
  previewStart: 0,
  previewLength: 12,
  bpmMin: 120,
  bpmMax: 120,
  timing: { offset: 0, bpms: [{ beat: 0, bpm: 120 }], stops: [] } as unknown as SongEntry['timing'],
  charts,
});

const library = [
  song('Alpha', 'P1', [chart('Easy', 2), chart('Hard', 12)]),
  song('Bravo', 'P1', [chart('Medium', 9)]),
  song('Charlie', 'P2', [chart('Medium', 7), chart('Challenge', 15)]),
];

const SORT_KEY = 'sm99.wheel.sort.v1';
const played = (plays: Record<string, number>) =>
  localStorage.setItem('sm99.plays.v1', JSON.stringify(Object.fromEntries(Object.entries(plays).map(([id, count]) => [id, { count, last: count }]))));

function open(): SongSelectScreen {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const screen = new SongSelectScreen(parent, { ...DEFAULT_SETTINGS }, { onPlay: vi.fn(), onCalibrate: vi.fn(), onPadSetup: vi.fn(), onSettings: vi.fn(), onJukebox: vi.fn() });
  screen.show(library, { ...DEFAULT_SETTINGS });
  return screen;
}
const press = (code: string, times = 1) => {
  for (let i = 0; i < times; i++) window.dispatchEvent(new KeyboardEvent('keydown', { code }));
};
const order = () => document.querySelector('.sort-toggle b')!.textContent;
const on = (screen: SongSelectScreen) => screen.current?.entry.id;
const hostGoesTo = (songId: string, difficulty: Difficulty) => mp.listener!({ type: 'host-navigation', data: { packIndex: 0, songIndex: 0, songId, difficulty } });

describe('song select: the wheel order', () => {
  let screen: SongSelectScreen | null = null;

  beforeEach(() => {
    screen?.hide();
    screen = null;
    localStorage.clear();
    document.body.innerHTML = '';
    mp.room = null;
    mp.host = false;
    mp.sent = [];
  });

  it('G to Level and My level keeps the song; to Most played, the cursor goes to the most played', () => {
    played({ Alpha: 3, Bravo: 1 });
    screen = open();
    press('ArrowDown', 2);
    expect(on(screen)).toBe('Charlie');
    press('KeyG');
    expect([order(), on(screen)]).toEqual(['Level', 'Charlie']);
    press('KeyG');
    expect([order(), on(screen)]).toEqual(['My level', 'Charlie']);
    press('KeyG');
    expect([order(), on(screen)]).toEqual(['Most played', 'Alpha']);
    expect(new URL(window.location.href).searchParams.get('song')).toBe('Alpha');
  });

  it('a link to a song never played opens it by pack when the wheel was left on Most played; the saved order stays', () => {
    localStorage.setItem(SORT_KEY, 'played');
    played({ Alpha: 3 });
    screen = open();
    expect(order()).toBe('Most played');
    expect(screen.focusSong('Charlie', 'Challenge')).toBe(true);
    expect([order(), on(screen), screen.current?.meta.difficulty]).toEqual(['Pack', 'Charlie', 'Challenge']);
    expect(localStorage.getItem(SORT_KEY)).toBe('played');
  });

  it('a link to a song already played keeps Most played', () => {
    localStorage.setItem(SORT_KEY, 'played');
    played({ Alpha: 3, Charlie: 1 });
    screen = open();
    expect(screen.focusSong('Charlie', 'Challenge')).toBe(true);
    expect([order(), on(screen)]).toEqual(['Most played', 'Charlie']);
  });

  it('a link to a song the library does not have is still refused', () => {
    localStorage.setItem(SORT_KEY, 'played');
    played({ Alpha: 3 });
    screen = open();
    expect(screen.focusSong('Nowhere', 'Hard')).toBe(false);
    expect(order()).toBe('Most played');
  });

  it('host: the guests are told the song the cursor lands on after G', () => {
    played({ Alpha: 3 });
    mp.room = {};
    mp.host = true;
    screen = open();
    press('ArrowDown', 2);
    expect(mp.sent.at(-1)?.songId).toBe('Charlie');
    press('KeyG', 3);
    expect([order(), on(screen)]).toEqual(['Most played', 'Alpha']);
    expect(mp.sent.at(-1)?.songId).toBe('Alpha');
  });

  it('guest: follows the host to a song never played here, though its own wheel is on Most played', () => {
    localStorage.setItem(SORT_KEY, 'played');
    played({ Alpha: 3 });
    mp.room = {};
    screen = open();
    hostGoesTo('Charlie', 'Challenge');
    expect([order(), on(screen), screen.current?.meta.difficulty]).toEqual(['Pack', 'Charlie', 'Challenge']);
  });

  it("guest: G reorders the wheel around the host's song, and Most played gives way when it does not list it", () => {
    played({ Alpha: 3 });
    mp.room = {};
    screen = open();
    hostGoesTo('Charlie', 'Medium');
    press('KeyG');
    expect([order(), on(screen)]).toEqual(['Level', 'Charlie']);
    press('KeyG', 2);
    expect([order(), on(screen)]).toEqual(['Pack', 'Charlie']);
    expect(localStorage.getItem(SORT_KEY)).toBe('pack');
  });

  it("guest: Most played stays on the host's song when it lists it", () => {
    played({ Alpha: 3, Charlie: 1 });
    mp.room = {};
    screen = open();
    hostGoesTo('Charlie', 'Medium');
    press('KeyG', 3);
    expect([order(), on(screen)]).toEqual(['Most played', 'Charlie']);
  });

  it('plays of songs this library does not have: Most played is not offered, a saved one opens by pack', () => {
    localStorage.setItem(SORT_KEY, 'played');
    played({ 'Gone/Song': 7 });
    screen = open();
    expect([order(), on(screen)]).toEqual(['Pack', 'Alpha']);
    press('KeyG', 3);
    expect([order(), on(screen)]).toEqual(['Pack', 'Alpha']);
  });
});
