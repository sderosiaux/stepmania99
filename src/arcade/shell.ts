import './arcade.css';
import type { Settings } from '../types';
import type { SongEntry } from '../core/manifest';
import type { Stage } from '../render/stage';
import type { Hud } from '../render/hud';
import { audio } from '../audio';
import { escapeHtml, toast } from '../ui/dom';
import { ARCADE_GAMES } from './registry';
import { makePlayChart } from './play';
import type { ArcadeContext, ArcadeGame, ArcadeGameDef, ArcadeGameId } from './types';

// ============================================================================
// Arcade shell: the mosaic of eight tiles, and the door to each game.
//
// Opening a tile gives the game a fresh layer and the stage (ArcadeContext);
// leaving it (ctx.exit, or the shell hiding) calls the game's close() and
// removes the layer. While a game is open it draws the stage itself, so the
// app's menu backdrop stops (ownsStage).
// ============================================================================

const COLUMNS = 4;

export interface ArcadeDeps {
  stage: Stage;
  hud: Hud;
  settings(): Settings;
  songs(): readonly SongEntry[];
  /** Esc on the mosaic, or on a game opened alone */
  onExit(): void;
}

export class ArcadeScreen {
  private readonly root: HTMLElement;
  private readonly mosaic: HTMLElement;
  private visible = false;
  /** Opened for one game: leaving it leaves the arcade */
  private alone = false;
  private index = 0;
  private current: { def: ArcadeGameDef; game: ArcadeGame; layer: HTMLElement; abort: AbortController } | null = null;

  constructor(
    parent: HTMLElement,
    private readonly deps: ArcadeDeps,
    private readonly games: readonly ArcadeGameDef[] = ARCADE_GAMES
  ) {
    this.root = document.createElement('div');
    this.root.className = 'arcade hidden';
    this.root.innerHTML = `
      <div class="arc-mosaic">
        <header class="arc-head"><h1>Arcade</h1><p>Eight games on four arrows</p></header>
        <div class="arc-grid"></div>
        <footer class="arc-foot"><span><kbd>←</kbd><kbd>↑</kbd><kbd>↓</kbd><kbd>→</kbd> Choose</span><span><kbd>Enter</kbd> Play</span><span><kbd>Esc</kbd> Back</span></footer>
      </div>`;
    this.mosaic = this.root.querySelector('.arc-mosaic') as HTMLElement;
    parent.appendChild(this.root);
  }

  /** A game is open and draws its own frames */
  get ownsStage(): boolean {
    return this.current !== null;
  }

  /** The tile open right now, if any */
  get openGame(): ArcadeGameId | null {
    return this.current?.def.id ?? null;
  }

  /** Show the mosaic, or go straight to a game's intro card. `alone`: that game and nothing else, the mosaic is not seen */
  show(gameId?: ArcadeGameId, alone = false): void {
    this.visible = true;
    this.alone = alone;
    this.root.classList.remove('hidden');
    audio.stopPreview(300);
    window.addEventListener('keydown', this.onKey);
    const at = gameId ? this.games.findIndex((g) => g.id === gameId) : -1;
    if (at >= 0) {
      this.index = at;
      this.openTile(this.games[at]!);
    } else this.showMosaic();
  }

  /** Leave the arcade entirely: closes the game if one is open */
  hide(): void {
    this.closeGame();
    this.visible = false;
    this.root.classList.add('hidden');
    window.removeEventListener('keydown', this.onKey);
  }

  private showMosaic(): void {
    // A preview or a game may have taken over the menu loop.
    audio.playMenuMusic(600);
    this.mosaic.classList.remove('hidden');
    const grid = this.mosaic.querySelector('.arc-grid') as HTMLElement;
    grid.innerHTML = this.games
      .map((g, i) => {
        const status = safeStatus(g);
        return `<button class="arc-tile${i === this.index ? ' on' : ''}" data-id="${g.id}" data-family="${g.family}">
          <div class="arc-glyph">${g.glyph}</div>
          <div class="arc-tile-name">${escapeHtml(g.name)}</div>
          <div class="arc-tile-line">${escapeHtml(g.line)}</div>
          <div class="arc-tile-status${status ? '' : ' new'}">${status ? escapeHtml(status) : 'New'}</div>
        </button>`;
      })
      .join('');
    grid.querySelectorAll<HTMLElement>('.arc-tile').forEach((tile, i) => {
      tile.addEventListener('click', () => {
        this.index = i;
        this.openTile(this.games[i]!);
      });
      tile.addEventListener('mouseenter', () => this.select(i));
    });
  }

  private select(i: number): void {
    if (i === this.index) return;
    this.index = i;
    this.mosaic.querySelectorAll('.arc-tile').forEach((t, j) => t.classList.toggle('on', j === i));
    audio.play1('ui-move', { gain: 0.6 });
  }

  private onKey = (e: KeyboardEvent) => {
    if (!this.visible || this.current || e.repeat) return;
    const n = this.games.length;
    const move: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -COLUMNS, ArrowDown: COLUMNS };
    if (e.code in move) {
      e.preventDefault();
      const next = this.index + move[e.code]!;
      if (next >= 0 && next < n) this.select(next);
    } else if (e.code === 'Enter') {
      e.preventDefault();
      this.openTile(this.games[this.index]!);
    } else if (e.code === 'Escape') {
      e.preventDefault();
      audio.play1('ui-back');
      this.leave();
    }
  };

  private leave(): void {
    this.hide();
    this.deps.onExit();
  }

  private openTile(def: ArcadeGameDef): void {
    this.closeGame();
    this.mosaic.classList.add('hidden');
    const layer = document.createElement('div');
    layer.className = `arc-game arc-${def.id}`;
    this.root.appendChild(layer);
    const abort = new AbortController();
    const ctx: ArcadeContext = {
      root: layer,
      stage: this.deps.stage,
      hud: this.deps.hud,
      settings: () => this.deps.settings(),
      songs: () => this.deps.songs(),
      exit: () => this.exitGame(),
      playChart: makePlayChart({ stage: this.deps.stage, hud: this.deps.hud, settings: () => this.deps.settings() }, abort.signal),
    };
    audio.play1('ui-select', { gain: 0.7 });
    // A game that fails to start must not leave the player on an empty layer the shell's keys ignore
    try {
      this.current = { def, game: def.create(ctx), layer, abort };
      this.current.game.open();
    } catch (e) {
      console.error(`Arcade: ${def.id} failed to open`, e);
      this.exitGame();
      toast(`${def.name} could not start`, 3000);
    }
  }

  private closeGame(): void {
    const c = this.current;
    if (!c) return;
    this.current = null;
    // A chart still playing stops with its game
    c.abort.abort();
    try {
      c.game.close();
    } catch (e) {
      console.error(`Arcade: ${c.def.id} failed to close`, e);
    } finally {
      c.layer.remove();
      this.resetStage(c.def.id);
    }
  }

  /**
   * Back to the menus' stage, whatever the game left: the default backdrop (no song image), no focus
   * mode, the player's view. A game that leaves objects in the overlay breaks its contract: say so, and
   * take them off the screen.
   */
  private resetStage(id: ArcadeGameId): void {
    const stage = this.deps.stage;
    stage.background.setImage(null);
    stage.setFocus(false);
    stage.setPerspective(this.deps.settings().perspective);
    const left = stage.overlay.children.length;
    if (left > 0) {
      console.warn(`Arcade: ${id} left ${left} object(s) in stage.overlay`);
      stage.overlay.clear();
    }
  }

  /** ctx.exit(): back to the mosaic, statuses refreshed, or to where the game was opened from */
  private exitGame(): void {
    // Nothing open and no layer left: a second exit() from the same game does nothing
    const layers = this.root.querySelectorAll('.arc-game');
    if (!this.current && layers.length === 0) return;
    this.closeGame();
    layers.forEach((l) => l.remove());
    audio.play1('ui-back');
    if (!this.visible) return;
    if (this.alone) this.leave();
    else this.showMosaic();
  }
}

/** A broken status (saved data a game can't read) must not take the mosaic down */
function safeStatus(g: ArcadeGameDef): string | null {
  try {
    return g.status();
  } catch (e) {
    console.warn(`Arcade: no status for ${g.id}`, e);
    return null;
  }
}
