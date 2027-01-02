import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The wheel order against everything that points the wheel at a song from outside:
// a shared link, the host of a battle room. Most played lists only the songs played,
// Favorites only the songs marked with F. At the end, the options bar under the wheel.

const mp = vi.hoisted(() => ({
  room: null as object | null,
  host: false,
  sent: [] as { songId?: string }[],
  listener: null as ((e: { type: string; data?: unknown }) => void) | null,
}));

vi.mock('../../../src/audio', () => ({
  audio: {
    play1: vi.fn(), muffle: vi.fn(), playMenuMusic: vi.fn(), stopMenuMusic: vi.fn(), playPreview: vi.fn(async () => true),
    stopPreview: vi.fn(), cancelPreviewLoad: vi.fn(), previewTimeAt: vi.fn(() => 1000),
  },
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

import { audio } from '../../../src/audio';
import { saveHidden } from '../../../src/ui/storage';
import { SongSelectScreen } from '../../../src/ui/song-select';
import { resetKeyLabels } from '../../../src/arcade/keys';
import { DEFAULT_SETTINGS, type Difficulty, type Settings } from '../../../src/types';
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
  timing: { beat0Ms: 0, bpms: [{ beat: 0, bpm: 120 }], stops: [], delays: [] },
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

function open(songs = library): SongSelectScreen {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const screen = new SongSelectScreen(parent, { ...DEFAULT_SETTINGS }, { onPlay: vi.fn(), onCalibrate: vi.fn(), onPadSetup: vi.fn(), onSettings: vi.fn(), onJukebox: vi.fn(), onArcade: vi.fn(), onProgress: vi.fn() });
  screen.show(songs, { ...DEFAULT_SETTINGS });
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
    localStorage.clear();
    document.body.innerHTML = '';
    mp.room = null;
    mp.host = false;
    mp.sent = [];
  });

  afterEach(() => {
    screen?.hide();
    screen = null;
    vi.useRealTimers();
  });

  it('keeps music under a shared link, cancels stale decodes at once and cancels queued previews on exit', () => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    screen = open();
    screen.focusSong('Bravo');
    expect(audio.playMenuMusic).toHaveBeenCalledOnce();
    expect(audio.stopMenuMusic).not.toHaveBeenCalled();
    vi.advanceTimersByTime(300);
    expect(audio.playPreview).toHaveBeenCalledOnce();
    vi.mocked(audio.cancelPreviewLoad).mockClear();
    press('ArrowDown');
    expect(audio.cancelPreviewLoad).toHaveBeenCalledOnce();
    screen.hide();
    expect(audio.stopPreview).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(300);
    expect(audio.playPreview).toHaveBeenCalledOnce();
  });

  it('changes the skyline beat when the new track is audible, not while it is loading', async () => {
    vi.useFakeTimers();
    const fast = { ...library[1]!, timing: { ...library[1]!.timing, bpms: [{ beat: 0, bpm: 180 }] } };
    screen = open([library[0]!, fast]);
    screen.focusSong('Alpha');
    await vi.advanceTimersByTimeAsync(300);
    expect(screen.previewBeatAt(0)).toBe(2);
    let ready!: (ok: boolean) => void;
    vi.mocked(audio.playPreview).mockReturnValueOnce(new Promise((r) => { ready = r; }));
    press('ArrowDown');
    await vi.advanceTimersByTimeAsync(300);
    expect(screen.previewBeatAt(0)).toBe(2);
    ready(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(screen.previewBeatAt(0)).toBe(3);
  });

  it('identifies a silent drill next to the title only while that song is selected', () => {
    screen = open([{ ...library[0]!, silent: true }, library[1]!]);
    const heading = () => document.querySelector('.detail-head')!.textContent;
    expect(heading()).toContain('Silent drill');
    press('ArrowDown');
    expect(heading()).toContain('Bravo');
    expect(heading()).not.toContain('Silent drill');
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

const FAV_KEY = 'sm99.favorites.v1';
const marked = () => JSON.parse(localStorage.getItem(FAV_KEY) ?? '[]') as string[];
const mark = (ids: string[]) => localStorage.setItem(FAV_KEY, JSON.stringify(ids));
const key = (code: string, init: KeyboardEventInit = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { code, ...init }));
const listed = () => document.querySelector('.search-count')!.textContent;
const starred = () => [...document.querySelectorAll('.wheel-item.fav .wi-title')].map((e) => e.textContent!.replace('★', '')).sort();
const favButton = () => document.querySelector('.detail [data-act="fav"]')!.getAttribute('aria-pressed');

describe('song select: favorites', () => {
  let screen: SongSelectScreen | null = null;

  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '';
    mp.room = null;
    mp.host = false;
    mp.sent = [];
  });

  afterEach(() => {
    screen?.hide();
    screen = null;
  });

  it('F marks the song looked at, F again unmarks it: the star on the wheel and the button follow', () => {
    screen = open();
    press('ArrowDown');
    press('KeyF');
    expect([marked(), starred(), favButton()]).toEqual([['Bravo'], ['Bravo'], 'true']);
    press('KeyF');
    expect([marked(), starred(), favButton()]).toEqual([[], [], 'false']);
  });

  it('Ctrl+F and Cmd+F still go to the search', () => {
    screen = open();
    key('KeyF', { ctrlKey: true });
    key('KeyF', { metaKey: true });
    expect(document.activeElement).toBe(document.querySelector('.search input'));
    expect(marked()).toEqual([]);
  });

  it('Favorites is offered once a song is marked, and Shift+G from by pack goes straight to it', () => {
    screen = open();
    press('KeyG', 3);
    expect(order()).toBe('Pack');
    press('ArrowDown', 2);
    press('KeyF');
    press('ArrowUp', 2);
    key('KeyG', { shiftKey: true });
    // Alpha is not one: the wheel opens on the first favorite
    expect([order(), on(screen), listed()]).toEqual(['Favorites', 'Charlie', '1']);
    expect(localStorage.getItem(SORT_KEY)).toBe('favorites');
  });

  it('to Favorites, the song looked at stays when it is one', () => {
    mark(['Alpha', 'Charlie']);
    screen = open();
    press('ArrowDown', 2);
    key('KeyG', { shiftKey: true });
    expect([order(), on(screen), listed()]).toEqual(['Favorites', 'Charlie', '2']);
  });

  it('a song unmarked in Favorites stays listed so F can mark it back, and goes once back from a run', () => {
    localStorage.setItem(SORT_KEY, 'favorites');
    mark(['Alpha', 'Charlie']);
    screen = open();
    expect([order(), on(screen), listed()]).toEqual(['Favorites', 'Alpha', '2']);
    press('KeyF');
    expect([on(screen), listed(), marked()]).toEqual(['Alpha', '2', ['Charlie']]);
    press('KeyF');
    expect(marked()).toEqual(['Charlie', 'Alpha']);
    press('KeyF');
    screen.hide();
    screen.show(library, { ...DEFAULT_SETTINGS });
    expect([order(), on(screen), listed()]).toEqual(['Favorites', 'Charlie', '1']);
  });

  it('back on a song unmarked on the results screen: the cursor lands on another, and the address bar follows', () => {
    localStorage.setItem(SORT_KEY, 'favorites');
    mark(['Alpha', 'Charlie']);
    screen = open();
    screen.hide();
    window.history.replaceState(null, '', '/?song=Alpha');
    mark(['Charlie']);
    screen.show(library, { ...DEFAULT_SETTINGS });
    expect([on(screen), new URL(window.location.href).searchParams.get('song')]).toEqual(['Charlie', 'Charlie']);
  });

  it('host: back on a song unmarked on the results screen, the guests are told where the cursor went', () => {
    localStorage.setItem(SORT_KEY, 'favorites');
    mark(['Alpha', 'Charlie']);
    mp.room = {};
    mp.host = true;
    screen = open();
    expect(on(screen)).toBe('Alpha');
    screen.hide();
    mark(['Charlie']);
    screen.show(library, { ...DEFAULT_SETTINGS });
    expect([on(screen), mp.sent.at(-1)?.songId]).toEqual(['Charlie', 'Charlie']);
  });

  it("guest: back on the host's song unmarked on the results screen, the wheel stays on it, by pack", () => {
    localStorage.setItem(SORT_KEY, 'favorites');
    mark(['Alpha', 'Charlie']);
    mp.room = {};
    screen = open();
    hostGoesTo('Alpha', 'Hard');
    expect([order(), on(screen)]).toEqual(['Favorites', 'Alpha']);
    screen.hide();
    mark(['Charlie']);
    screen.show(library, { ...DEFAULT_SETTINGS });
    expect([order(), on(screen), screen.current?.meta.difficulty]).toEqual(['Pack', 'Alpha', 'Hard']);
  });

  it('a song marked on the results screen or in the jukebox is listed on the way back', () => {
    localStorage.setItem(SORT_KEY, 'favorites');
    mark(['Alpha']);
    screen = open();
    screen.hide();
    mark(['Alpha', 'Bravo']);
    screen.show(library, { ...DEFAULT_SETTINGS });
    expect([listed(), starred()]).toEqual(['2', ['Alpha', 'Bravo']]);
  });

  it('the last favorite unmarked elsewhere: a wheel left on Favorites opens by pack', () => {
    localStorage.setItem(SORT_KEY, 'favorites');
    mark(['Alpha']);
    screen = open();
    screen.hide();
    mark([]);
    screen.show(library, { ...DEFAULT_SETTINGS });
    expect([order(), listed()]).toEqual(['Pack', '3']);
  });

  it('a link to a song not marked opens it by pack; the saved order stays', () => {
    localStorage.setItem(SORT_KEY, 'favorites');
    mark(['Alpha']);
    screen = open();
    expect(screen.focusSong('Charlie', 'Challenge')).toBe(true);
    expect([order(), on(screen), screen.current?.meta.difficulty]).toEqual(['Pack', 'Charlie', 'Challenge']);
    expect(localStorage.getItem(SORT_KEY)).toBe('favorites');
  });

  it('guest: F marks the host\'s song, the wheel stays on it', () => {
    mp.room = {};
    screen = open();
    hostGoesTo('Charlie', 'Medium');
    press('KeyF');
    expect([marked(), on(screen)]).toEqual([['Charlie'], 'Charlie']);
  });
});

describe('song select: the options bar', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '';
    mp.room = null;
  });

  it('holds speed and rate only: No hands and No mines stay in the options panel, X still flips No mines', () => {
    const settings = { ...DEFAULT_SETTINGS, noHands: true, noMines: true };
    const onSettings = vi.fn();
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const screen = new SongSelectScreen(parent, settings, { onPlay: vi.fn(), onCalibrate: vi.fn(), onPadSetup: vi.fn(), onSettings, onJukebox: vi.fn(), onArcade: vi.fn(), onProgress: vi.fn() });
    screen.show(library, settings);
    const bar = () => [...document.querySelectorAll<HTMLElement>('.options [data-opt]')].map((b) => b.dataset.opt);
    expect(bar()).toEqual(['speed', 'rate']);
    press('KeyX');
    expect(onSettings).toHaveBeenLastCalledWith(expect.objectContaining({ noMines: false, noHands: true }));
    expect(bar()).toEqual(['speed', 'rate']);
    screen.hide();
  });
});

describe('song select: Progress', () => {
  it('E or its button opens it, and a battle room does not let go of its players', () => {
    localStorage.clear();
    mp.room = null;
    const parent = document.body.appendChild(document.createElement('div'));
    const onProgress = vi.fn();
    const screen = new SongSelectScreen(parent, DEFAULT_SETTINGS, { onPlay: vi.fn(), onCalibrate: vi.fn(), onPadSetup: vi.fn(), onSettings: vi.fn(), onJukebox: vi.fn(), onArcade: vi.fn(), onProgress });
    screen.show(library, DEFAULT_SETTINGS);
    const both = () => {
      press('KeyE');
      parent.querySelector<HTMLElement>('[data-act="progress"]')!.click();
      return onProgress.mock.calls.length;
    };
    expect(both()).toBe(2);
    mp.room = {};
    expect(both()).toBe(2);
    mp.room = null;
    screen.hide();
  });
});

describe('song select: hotkey labels follow the keyboard layout', () => {
  afterEach(() => {
    resetKeyLabels();
    document.body.innerHTML = '';
  });

  const label = (sel: string) => document.querySelector(`${sel} kbd`)!.textContent;

  it('US names without a layout; on AZERTY, Arcade reads A and Autoplay reads Q, as printed on the keys', () => {
    mp.room = null;
    let screen = open();
    expect([label('[data-act="arcade"]'), label('[data-act="demo"]'), label('[data-act="mp"]')]).toEqual(['Q', 'A', 'M']);
    screen.hide();
    document.body.innerHTML = '';
    const azerty: Record<string, string> = { KeyQ: 'a', KeyA: 'q', KeyM: ',', KeyW: 'z', KeyZ: 'w' };
    resetKeyLabels({ get: (code) => azerty[code] ?? code.replace('Key', '').toLowerCase() });
    screen = open();
    expect([label('[data-act="arcade"]'), label('[data-act="demo"]'), label('[data-act="mp"]'), label('[data-act="practice"]')]).toEqual(['A', 'Q', ',', 'S']);
    screen.hide();
  });
});

describe('a key that plays a lane never flips a setting from the list', () => {
  const press = (keyMapping: Settings['keyMapping'], code: string, panel = false) => {
    const onSettings = vi.fn();
    const onKeySetup = vi.fn();
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const settings = { ...DEFAULT_SETTINGS, keyMapping };
    const screen = new SongSelectScreen(parent, settings, { onPlay: vi.fn(), onCalibrate: vi.fn(), onPadSetup: vi.fn(), onSettings, onKeySetup, onJukebox: vi.fn(), onArcade: vi.fn(), onProgress: vi.fn() });
    screen.show(library, settings);
    const key = (c: string) => window.dispatchEvent(new KeyboardEvent('keydown', { code: c, cancelable: true }));
    if (panel) key('KeyO');
    key(code);
    // Or it would keep the keyboard for itself
    if (panel) key('Escape');
    screen.hide();
    return { saved: onSettings.mock.calls.at(-1)?.[0] as Settings | undefined, onKeySetup };
  };

  it('D is the down arrow: pressed between two songs, the arrows stay where they are', () => {
    expect(press(null, 'KeyD').saved).toBeUndefined();
  });

  it('from the options panel, where its effect is in front of the player, D still turns the field over', () => {
    expect(press(null, 'KeyD', true).saved?.scroll).toBe('down');
  });

  it('it follows the keys the player chose, and the others keep working from the list', () => {
    const fghj: Settings['keyMapping'] = ['KeyF', 'KeyG', 'KeyH', 'KeyJ'];
    expect(press(fghj, 'KeyH').saved).toBeUndefined();
    expect(press(fghj, 'KeyD').saved?.scroll).toBe('down');
    expect(press(null, 'KeyH').saved?.showHitMs).toBe(!DEFAULT_SETTINGS.showHitMs);
  });

  it('whatever the option: No mines, the rate, a screen of its own', () => {
    const zxcv: Settings['keyMapping'] = ['KeyZ', 'KeyX', 'Comma', 'Period'];
    for (const code of zxcv!) expect(press(zxcv, code).saved).toBeUndefined();
    expect(press(null, 'KeyK').onKeySetup).not.toHaveBeenCalled();
    expect(press(null, 'KeyK', true).onKeySetup).toHaveBeenCalledOnce();
  });
});

describe('practice: one key, then how precise to be', () => {
  const open = (song = library[0]!) => {
    const [onPlay, onDrill] = [vi.fn(), vi.fn()];
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const screen = new SongSelectScreen(parent, DEFAULT_SETTINGS, { onPlay, onDrill, onCalibrate: vi.fn(), onPadSetup: vi.fn(), onSettings: vi.fn(), onJukebox: vi.fn(), onArcade: vi.fn(), onProgress: vi.fn() });
    screen.show(library, DEFAULT_SETTINGS);
    screen.focusSong(song.id, song.charts[0]!.difficulty);
    const { entry, meta } = screen.current!;
    const chart = `${entry.id}::${meta.difficulty}`;
    const pick = (section: { from: number; to: number }) => (screen as unknown as { practice: Map<string, unknown> }).practice.set(chart, section);
    return { screen, onPlay, onDrill, entry, difficulty: meta.difficulty, chart, pick };
  };
  const press = async (...codes: string[]) => {
    for (const code of codes) {
      window.dispatchEvent(new KeyboardEvent('keydown', { code, cancelable: true }));
      // The picker answers through a promise
      await Promise.resolve().then(() => {});
    }
  };
  const focused = () => (document.activeElement as HTMLElement).dataset.mode;
  afterEach(() => localStorage.removeItem('sm99.practice.v1'));

  it('S opens it on Perfect the first time, then on the last choice; Enter starts', async () => {
    const s = open();
    await press('KeyS');
    expect(focused()).toBe('AAA');
    await press('ArrowRight', 'ArrowRight');
    expect(focused()).toBe('AAAA');
    await press('Enter');
    expect(s.onDrill).toHaveBeenCalledWith(s.entry, s.difficulty, 'AAAA', undefined);
    expect(document.querySelector('.practice')).toBeNull();
    const section = { from: 5000, to: 20_000 };
    s.pick(section);
    await press('KeyS', 'Enter');
    expect(s.onDrill).toHaveBeenLastCalledWith(s.entry, s.difficulty, 'AAAA', section);
    await press('KeyS', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft');
    expect(focused()).toBe('loop');
    await press('Enter');
    expect(s.onPlay).toHaveBeenCalledWith(s.entry, s.difficulty, false, section);
    expect(s.onDrill).toHaveBeenCalledTimes(2);
    s.screen.hide();
  });

  it('Hidden loops the section with its arrows hidden, and is the next choice', async () => {
    const s = open();
    s.pick({ from: 5000, to: 20_000 });
    await press('KeyS', 'ArrowLeft');
    expect(focused()).toBe('hidden');
    await press('Enter');
    expect(s.onPlay).toHaveBeenCalledWith(s.entry, s.difficulty, false, { from: 5000, to: 20_000, hidden: true });
    await press('KeyS');
    expect(focused()).toBe('hidden');
    await press('ArrowLeft', 'Enter');
    expect(s.onPlay).toHaveBeenLastCalledWith(s.entry, s.difficulty, false, { from: 5000, to: 20_000 });
    expect(s.onDrill).not.toHaveBeenCalled();
    s.screen.hide();
  });

  it('a click beside the cards does not change the choice', async () => {
    const s = open();
    await press('KeyS', 'ArrowDown');
    (document.activeElement as HTMLElement).blur();
    await press('Enter');
    expect(s.onDrill).toHaveBeenCalledWith(s.entry, s.difficulty, 'AAAA', undefined);
    s.screen.hide();
  });

  it('Tab stays on the cards: on the cross, Enter would start one', async () => {
    const s = open();
    await press('KeyS');
    const tab = new KeyboardEvent('keydown', { code: 'Tab', cancelable: true });
    window.dispatchEvent(tab);
    expect([tab.defaultPrevented, focused()]).toEqual([true, 'AAA']);
    await press('Escape');
    s.screen.hide();
  });

  it('a hold of nothing is no hold to beat', async () => {
    const s = open();
    localStorage.setItem('sm99.drill.v1', JSON.stringify({ [`${s.chart}::AAA`]: { best: { arrows: 0, ms: 0 }, last: null } }));
    await press('KeyS');
    expect(document.querySelector('.practice em')).toBeNull();
    await press('Escape');
    s.screen.hide();
    localStorage.removeItem('sm99.drill.v1');
  });

  it('says what each one does, what will be played, and the longest hold so far', async () => {
    const s = open();
    localStorage.setItem('sm99.drill.v1', JSON.stringify({ [`${s.chart}::AAA`]: { best: { arrows: 200, ms: 31_000 }, last: null } }));
    saveHidden(s.entry.id, s.difficulty, 450);
    s.pick({ from: 41_000, to: 57_000 });
    await press('KeyS');
    const cards = [...document.querySelectorAll('.practice-mode')].map((c) => [...c.children].map((x) => x.textContent));
    expect(cards).toEqual([
      ['Loop', 'No stop', 'Plays it over and over, whatever you hit.'],
      ['Hidden', 'No stop', 'Arrows vanish sooner and sooner while you stay Perfect. Lose the beat and they come back a little.', 'Best 450 ms unseen'],
      ['Perfect', '±45 ms · AAA', 'A Great stops the song, says by how much, and takes you back.', 'Longest hold 31.0 s'],
      ['Marvelous', '±22.5 ms · AAAA', 'A Perfect stops the song, says by how much, and takes you back.'],
    ]);
    expect(document.querySelector('.practice header p')!.textContent).toBe('0:41–0:57');
    await press('Escape');
    s.screen.hide();
    localStorage.removeItem('sm99.drill.v1');
    localStorage.removeItem('sm99.hidden.v1');
  });

  it('Esc closes it and starts nothing, and the list hears the keyboard again; while it is open, it does not', async () => {
    const s = open();
    const at = () => s.screen.current!.entry.id;
    const before = at();
    await press('KeyS', 'ArrowDown');
    expect(at()).toBe(before);
    await press('Escape');
    expect([s.onPlay.mock.calls.length, s.onDrill.mock.calls.length, localStorage.getItem('sm99.practice.v1')]).toEqual([0, 0, null]);
    await press('ArrowDown');
    expect(at()).not.toBe(before);
    s.screen.hide();
  });

  it('not in a battle room', async () => {
    const s = open();
    mp.room = {};
    await press('KeyS');
    expect(document.querySelector('.practice')).toBeNull();
    mp.room = null;
    s.screen.hide();
  });
});
