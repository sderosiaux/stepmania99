import './split.css';
import type { ArcadeGameDef } from '../types';
import { SplitScreen } from './screen';
import { nextTrack, splitLadder, splitRuns, totalStars } from './progress';

// ============================================================================
// Split tile: one orb per hand, catch gems and dodge walls in time with a
// library song (rules.ts, progress.ts, view.ts, screen.ts).
// ============================================================================

export const split: ArcadeGameDef = {
  id: 'split',
  name: 'Split',
  line: 'One orb per hand: catch gems, dodge walls',
  family: 'progression',
  glyph: '<span class="split-glyph"><i></i><i></i></span>',
  status() {
    if (splitRuns.all().length === 0) return null;
    const ladder = splitLadder.get();
    return `Track ${nextTrack(ladder)} · ${totalStars(ladder)} ★`;
  },
  create(ctx) {
    const screen = new SplitScreen(ctx.root, { stage: ctx.stage, settings: ctx.settings, songs: ctx.songs, onClose: ctx.exit });
    return {
      open: () => screen.show(),
      close: () => screen.close(),
    };
  },
};
