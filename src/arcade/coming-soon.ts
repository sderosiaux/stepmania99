import type { ArcadeFamily, ArcadeGame, ArcadeGameDef, ArcadeGameId } from './types';
import { actionsHtml, cardHtml } from './ui';

// ============================================================================
// Placeholder for a tile whose game is not built yet: its card says so and
// Esc goes back. Each game replaces its placeholder in src/arcade/<id>/index.ts.
// ============================================================================

export function comingSoon(id: ArcadeGameId, name: string, line: string, family: ArcadeFamily, glyph: string): ArcadeGameDef {
  return {
    id,
    name,
    line,
    family,
    glyph,
    status: () => null,
    create(ctx): ArcadeGame {
      const onKey = (e: KeyboardEvent) => {
        if (e.code !== 'Escape') return;
        e.preventDefault();
        ctx.exit();
      };
      return {
        open() {
          ctx.root.innerHTML = `<div class="arc-card glass">${cardHtml(
            `<h2>${name}</h2><p class="arc-lead">${line}</p><p class="arc-notice">Being built.</p>${actionsHtml([[['Esc'], 'Back']])}`,
            ''
          )}</div>`;
          window.addEventListener('keydown', onKey);
        },
        close() {
          window.removeEventListener('keydown', onKey);
        },
      };
    },
  };
}
