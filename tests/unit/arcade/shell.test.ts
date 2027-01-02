import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/audio', () => ({ audio: { play1: vi.fn(), stopPreview: vi.fn(), playMenuMusic: vi.fn() } }));

import { audio } from '../../../src/audio';
import { ArcadeScreen } from '../../../src/arcade/shell';
import { ARCADE_GAMES } from '../../../src/arcade/registry';
import { ARCADE_GAME_IDS, type ArcadeContext, type ArcadeGameDef, type ArcadeGameId } from '../../../src/arcade/types';
import { DEFAULT_SETTINGS } from '../../../src/types';

function fakeGame(id: ArcadeGameId, status: () => string | null = () => null) {
  const calls = { open: 0, close: 0, ctx: null as ArcadeContext | null };
  const def: ArcadeGameDef = {
    id,
    name: id.toUpperCase(),
    line: `${id} line`,
    family: 'instrument',
    glyph: '<span>·</span>',
    status,
    create(ctx) {
      calls.ctx = ctx;
      return {
        open: () => {
          calls.open++;
          ctx.root.innerHTML = `<p class="inside">${id}</p>`;
        },
        close: () => calls.close++,
      };
    },
  };
  return { def, calls };
}

/** Just what the shell touches when a game closes */
function fakeStage() {
  return {
    background: { setImage: vi.fn() },
    setFocus: vi.fn(),
    setPerspective: vi.fn(),
    overlay: { children: [] as unknown[], clear: vi.fn() },
  };
}

describe('arcade shell', () => {
  let parent: HTMLElement;
  let stage: ReturnType<typeof fakeStage>;
  let onExit: ReturnType<typeof vi.fn>;
  let games: ReturnType<typeof fakeGame>[];
  let shell: ArcadeScreen;
  const key = (code: string) => window.dispatchEvent(new KeyboardEvent('keydown', { code }));
  const tiles = () => [...parent.querySelectorAll<HTMLElement>('.arc-tile')];
  const selected = () => tiles().findIndex((t) => t.classList.contains('on'));

  beforeEach(() => {
    vi.clearAllMocks();
    parent = document.createElement('div');
    document.body.appendChild(parent);
    onExit = vi.fn();
    games = ARCADE_GAME_IDS.map((id) => fakeGame(id, id === 'memory' ? () => 'Best 12' : () => null));
    stage = fakeStage();
    shell = new ArcadeScreen(
      parent,
      { stage: stage as never, hud: {} as never, settings: () => ({ ...DEFAULT_SETTINGS }), songs: () => [], onExit },
      games.map((g) => g.def)
    );
  });

  afterEach(() => {
    shell.hide();
    parent.remove();
  });

  it('the registry lists the eight games in mosaic order', () => {
    expect(ARCADE_GAMES.map((g) => g.id)).toEqual(['reflex', 'vision', 'memory', 'tempo', 'ramp', 'run', 'siege', 'words']);
  });

  it('shows eight tiles with their status, New when never played', () => {
    shell.show();
    expect(audio.stopPreview).toHaveBeenCalledOnce();
    expect(audio.playMenuMusic).toHaveBeenCalledOnce();
    expect(tiles().map((t) => t.dataset.id)).toEqual([...ARCADE_GAME_IDS]);
    expect(tiles()[2]!.querySelector('.arc-tile-status')!.textContent).toBe('Best 12');
    expect(tiles()[0]!.querySelector('.arc-tile-status')!.textContent).toBe('New');
  });

  it('arrows move on a 4 × 2 grid and stop at its edges', () => {
    shell.show();
    expect(selected()).toBe(0);
    key('ArrowLeft');
    key('ArrowUp');
    expect(selected()).toBe(0);
    key('ArrowRight');
    key('ArrowDown');
    expect(selected()).toBe(5);
    key('ArrowDown');
    expect(selected()).toBe(5);
    key('ArrowRight');
    key('ArrowRight');
    key('ArrowRight');
    expect(selected()).toBe(7);
  });

  it('Enter opens the game in its own layer; exit closes it and brings the mosaic back', () => {
    shell.show();
    key('ArrowRight');
    key('Enter');
    expect(audio.playMenuMusic).toHaveBeenCalledOnce();
    const vision = games[1]!;
    expect(vision.calls.open).toBe(1);
    expect(shell.ownsStage).toBe(true);
    expect(shell.openGame).toBe('vision');
    expect(parent.querySelector('.arc-mosaic')!.classList.contains('hidden')).toBe(true);
    expect(parent.querySelector('.arc-game.arc-vision .inside')!.textContent).toBe('vision');
    // Keys belong to the game while it is open
    key('ArrowRight');
    key('Escape');
    expect(onExit).not.toHaveBeenCalled();
    vision.calls.ctx!.exit();
    expect(audio.playMenuMusic).toHaveBeenCalledTimes(2);
    expect(vision.calls.close).toBe(1);
    expect(shell.ownsStage).toBe(false);
    expect(parent.querySelector('.arc-game')).toBeNull();
    expect(parent.querySelector('.arc-mosaic')!.classList.contains('hidden')).toBe(false);
    expect(selected()).toBe(1);
  });

  it('leaving a game puts the menus\' stage back, and clears what the game forgot in the overlay', () => {
    shell.show('siege');
    stage.overlay.children.push({}, {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    games[6]!.calls.ctx!.exit();
    expect(stage.background.setImage).toHaveBeenCalledWith(null);
    expect(stage.setFocus).toHaveBeenCalledWith(false);
    expect(stage.setPerspective).toHaveBeenCalledWith(DEFAULT_SETTINGS.perspective);
    expect(stage.overlay.clear).toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith('Arcade: siege left 2 object(s) in stage.overlay');
    warn.mockRestore();
  });

  it('Esc on the mosaic leaves the arcade', () => {
    shell.show();
    key('Escape');
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(parent.querySelector('.arcade')!.classList.contains('hidden')).toBe(true);
  });

  it('show(id) goes straight to that game; hide() closes it', () => {
    shell.show('words');
    expect(games[7]!.calls.open).toBe(1);
    shell.hide();
    expect(audio.playMenuMusic).not.toHaveBeenCalled();
    expect(games[7]!.calls.close).toBe(1);
    expect(shell.ownsStage).toBe(false);
  });

  it('opened for one game, leaving it leaves the arcade: the mosaic is not seen', () => {
    shell.show('tempo', true);
    games[3]!.calls.ctx!.exit();
    expect(onExit).toHaveBeenCalledOnce();
    expect(games[3]!.calls.close).toBe(1);
    expect(audio.playMenuMusic).not.toHaveBeenCalled();
    expect(parent.querySelector('.arcade')!.classList.contains('hidden')).toBe(true);
    // The next visit is an ordinary one
    shell.show('tempo');
    games[3]!.calls.ctx!.exit();
    expect(onExit).toHaveBeenCalledOnce();
    expect(tiles()).toHaveLength(8);
  });

  it('a game whose saved data breaks its status still gets a tile', () => {
    games[0] = fakeGame('reflex', () => {
      throw new Error('bad data');
    });
    shell = new ArcadeScreen(parent, { stage: stage as never, hud: {} as never, settings: () => ({ ...DEFAULT_SETTINGS }), songs: () => [], onExit }, games.map((g) => g.def));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    shell.show();
    expect(parent.querySelectorAll('.arcade:not(.hidden) .arc-tile')[0]!.querySelector('.arc-tile-status')!.textContent).toBe('New');
  });
});
