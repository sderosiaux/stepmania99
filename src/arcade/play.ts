import type { Chart, ResultsData, Settings, Song } from '../types';
import type { Stage } from '../render/stage';
import type { Hud } from '../render/hud';
import { GameController, type GameOptions } from '../core/game';
import { getSongOffset, offsetFrom } from '../ui/storage';
import { syncedSongs } from '../ui/synced-songs';

// ============================================================================
// Play a chart from the arcade, in the game's own playfield and HUD.
//
// Song select's flow (main.ts) records scores, plays and personal levels; the
// arcade must not, so it drives GameController itself. Esc pauses, Esc again
// quits, Enter resumes, as in gameplay. A battle never goes through here.
// The player's rate setting does not apply: a chart plays at 1.0x unless the
// game asks for another rate (Run's Overdrive).
// ============================================================================

export type PlayOutcome =
  | { kind: 'finished'; results: ResultsData }
  /** Esc on the pause menu: `life` when the player left */
  | { kind: 'quit'; life: number }
  | { kind: 'error'; error: unknown };

/** A practice loop is song select's; an arcade game plays a `section` once */
export type PlayOptions = Omit<Partial<GameOptions>, 'multiplayer' | 'jukebox' | 'practice'>;

export type PlayChart = (song: Song, chart: Chart, opts?: PlayOptions) => Promise<PlayOutcome>;

/**
 * `signal`: the shell aborts it when the game closes, so a chart can never outlive its game
 * (it then resolves as a quit with the life at that moment).
 */
export function makePlayChart(deps: { stage: Stage; hud: Hud; settings: () => Settings }, signal?: AbortSignal): PlayChart {
  return (song, chart, opts = {}) =>
    new Promise<PlayOutcome>((resolve) => {
      if (signal?.aborted) return resolve({ kind: 'quit', life: 0 });
      const game = new GameController(deps.stage, deps.hud, deps.settings());
      let settled = false;
      const done = (o: PlayOutcome) => {
        if (settled) return;
        settled = true;
        window.removeEventListener('keydown', onKey);
        signal?.removeEventListener('abort', onAbort);
        document.body.classList.remove('in-game');
        resolve(o);
      };
      const onAbort = () => {
        const life = game.life;
        game.stop();
        done({ kind: 'quit', life });
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.repeat) return;
        if (e.code === 'Escape') {
          e.preventDefault();
          if (game.isPaused) {
            const life = game.life;
            game.stop();
            done({ kind: 'quit', life });
          } else if (game.isResuming || game.canPause) game.pause();
        } else if (e.code === 'Enter' && game.isPaused) {
          e.preventDefault();
          game.resume();
        }
      };
      game.onFinish = (results) => done({ kind: 'finished', results });
      document.body.classList.add('in-game');
      window.addEventListener('keydown', onKey);
      signal?.addEventListener('abort', onAbort);
      const start = async (): Promise<void> => {
        await syncedSongs.read(song);
        if (settled) return;
        // Defaults after the spread: an option passed as undefined must not bring back the player's rate or song select's pause card
        const options: GameOptions = {
          ...opts,
          autoplay: false,
          multiplayer: false,
          rate: opts.rate ?? 1,
          songOffsetMs: opts.songOffsetMs ?? getSongOffset(song.id),
          ownOffset: offsetFrom(song.id) === 'player',
          quitLabel: opts.quitLabel ?? 'leave this chart',
        };
        await game.start(song, chart, options);
      };
      start().catch((error: unknown) => {
        game.stop();
        done({ kind: 'error', error });
      });
    });
}
