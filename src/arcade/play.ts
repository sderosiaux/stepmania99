import type { Chart, ResultsData, Settings, Song } from '../types';
import type { Stage } from '../render/stage';
import type { Hud } from '../render/hud';
import { GameController, type GameOptions } from '../core/game';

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

export type PlayOptions = Omit<Partial<GameOptions>, 'multiplayer' | 'jukebox'>;

export type PlayChart = (song: Song, chart: Chart, opts?: PlayOptions) => Promise<PlayOutcome>;

export function makePlayChart(deps: { stage: Stage; hud: Hud; settings: () => Settings }): PlayChart {
  return (song, chart, opts = {}) =>
    new Promise<PlayOutcome>((resolve) => {
      const game = new GameController(deps.stage, deps.hud, deps.settings());
      let settled = false;
      const done = (o: PlayOutcome) => {
        if (settled) return;
        settled = true;
        window.removeEventListener('keydown', onKey);
        document.body.classList.remove('in-game');
        resolve(o);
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
      game.start(song, chart, { autoplay: false, multiplayer: false, rate: 1, quitLabel: 'leave this chart', ...opts }).catch((error: unknown) => {
        game.stop();
        done({ kind: 'error', error });
      });
    });
}
