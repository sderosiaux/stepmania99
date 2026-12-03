import './siege.css';
import type { ArcadeGameDef } from '../types';
import { SiegeScreen } from './screen';
import { siegeAttempts, siegeProgress } from './rules';

// ============================================================================
// Siege tile: the chart attacks the core from four sides (rules.ts, session.ts,
// arena.ts, screen.ts). Its status is the progression: rank and stars.
// ============================================================================

export const siege: ArcadeGameDef = {
  id: 'siege',
  name: 'Siege',
  line: 'The chart attacks the core from four sides',
  family: 'progression',
  glyph: '<span class="siege-glyph"><span class="l0">←</span><span class="l2">↑</span><i>◎</i><span class="l1">↓</span><span class="l3">→</span></span>',
  status() {
    const attempts = siegeAttempts.all();
    if (attempts.length === 0) return null;
    const p = siegeProgress(attempts);
    return `Rank ${p.rank} · ${p.stars} ★`;
  },
  create(ctx) {
    const screen = new SiegeScreen(ctx.root, { stage: ctx.stage, songs: ctx.songs, onClose: ctx.exit });
    return {
      open: () => screen.show(ctx.settings()),
      close: () => screen.close(),
    };
  },
};
