import './memory.css';
import type { ArcadeGameDef } from '../types';
import { MemoryScreen, lengthText } from './screen';
import { bestRun, memoryRuns } from './rules';

// ============================================================================
// Memory tile: repeat a growing sequence of arrows (rules.ts, screen.ts).
// A ladder: its status is the best length and the day it was set.
// ============================================================================

const dayFormat = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

export const memory: ArcadeGameDef = {
  id: 'memory',
  name: 'Memory',
  line: 'Repeat a growing sequence of arrows',
  family: 'ladder',
  glyph: ['←', '↓', '↑', '→'].map((a, i) => `<span class="l${i} mem-g">${a}</span>`).join(''),
  status() {
    const best = bestRun(memoryRuns.all());
    return best ? `Best ${lengthText(best.best)} · ${dayFormat.format(best.date)}` : null;
  },
  create(ctx) {
    const screen = new MemoryScreen(ctx.root, ctx.stage, { onClose: ctx.exit });
    return {
      open: () => screen.show(ctx.settings()),
      close: () => screen.close(),
    };
  },
};
