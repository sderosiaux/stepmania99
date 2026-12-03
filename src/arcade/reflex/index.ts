import './reflex.css';
import type { ArcadeGameDef } from '../types';
import { ReflexScreen } from './screen';
import { bestRun, reflexRuns, summarize, usual } from './rules';
import { msText } from '../ui';

// ============================================================================
// Reflex tile: the reaction drill (rules.ts, screen.ts).
// ============================================================================

export const reflex: ArcadeGameDef = {
  id: 'reflex',
  name: 'Reflex',
  line: 'An arrow pops up in its column: press it',
  family: 'instrument',
  glyph: '<span class="l0">←</span><span class="l2 arc-pulse">↑</span>',
  status() {
    const runs = reflexRuns.all();
    const last = runs.at(-1);
    if (!last) return null;
    const best = bestRun(runs, last.source);
    return `Best ${msText(best ? summarize(best).median : null)} ms · usual ${msText(usual(runs, last.source))}`;
  },
  create(ctx) {
    const screen = new ReflexScreen(ctx.root, ctx.stage, { onClose: ctx.exit });
    return {
      open: () => screen.show(ctx.settings()),
      close: () => screen.close(),
    };
  },
};
