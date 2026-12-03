import './ramp.css';
import type { ArcadeGameDef } from '../types';
import { RampScreen } from './screen';
import { rampRuns, rampStatus } from './rules';

// ============================================================================
// Ramp tile: an endless stream that speeds up until you break (rules.ts,
// screen.ts; docs/arcade/GAME_SPEC.md, B5).
// ============================================================================

export const ramp: ArcadeGameDef = {
  id: 'ramp',
  name: 'Ramp',
  line: 'An endless stream that speeds up until you break',
  family: 'ladder',
  // A stream closing up: the gaps shrink on a loop
  glyph: '<span class="ramp-glyph"><span class="l0">←</span><span class="l2">↑</span><span class="l1">↓</span><span class="l3">→</span><span class="l0">←</span></span>',
  status: () => rampStatus(rampRuns.all()),
  create(ctx) {
    const screen = new RampScreen(ctx.root, {
      stage: ctx.stage,
      hud: ctx.hud,
      settings: ctx.settings,
      playChart: ctx.playChart,
      onClose: ctx.exit,
    });
    return {
      open: () => screen.show(),
      close: () => screen.close(),
    };
  },
};
