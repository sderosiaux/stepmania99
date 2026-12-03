import type { Settings } from '../types';
import type { SongEntry } from '../core/manifest';
import type { Stage } from '../render/stage';
import type { Hud } from '../render/hud';
import type { PlayChart } from './play';

// ============================================================================
// The contract between the arcade shell and its games.
//
// A game is a module that exports an ArcadeGameDef. The mosaic shows its tile;
// opening it calls create() once and open(); leaving calls close(). Between
// the two, the game owns `ctx.root` (an empty, full-screen layer over the
// stage) and the stage itself: it draws its own frames, and the menu backdrop
// stops. close() must leave nothing behind: no listeners, no objects in
// `stage.overlay`, no audio playing, the input manager stopped.
//
// Design rules for every game are in docs/arcade/GAME_SPEC.md, Part A.
// ============================================================================

export const ARCADE_GAME_IDS = ['reflex', 'vision', 'memory', 'tempo', 'ramp', 'split', 'run', 'siege', 'words'] as const;
export type ArcadeGameId = (typeof ARCADE_GAME_IDS)[number];

export type ArcadeFamily = 'instrument' | 'ladder' | 'progression';

export interface ArcadeContext {
  /** The game's layer: empty when the game opens, removed when it closes */
  readonly root: HTMLElement;
  readonly stage: Stage;
  readonly hud: Hud;
  /** Current player settings (offset, scroll speed, effects, pad mapping…) */
  settings(): Settings;
  /** The song library, as in song select */
  songs(): readonly SongEntry[];
  /** Back to the mosaic: the shell calls the game's close() */
  exit(): void;
  /** Play a chart (or a section of it) in the game's normal playfield, outside song select */
  playChart: PlayChart;
}

export interface ArcadeGame {
  /** Show the intro card. Called once, right after create() */
  open(): void;
  /** Tear everything down; may be called more than once */
  close(): void;
}

export interface ArcadeGameDef {
  id: ArcadeGameId;
  name: string;
  /** The rule in a few words, on the tile */
  line: string;
  family: ArcadeFamily;
  /** Small HTML (inline CSS animation welcome) drawn on the tile, in lane colors */
  glyph: string;
  /** The tile's status from saved data ("Best 302 ms · usual 311"), null when never played */
  status(): string | null;
  create(ctx: ArcadeContext): ArcadeGame;
}
