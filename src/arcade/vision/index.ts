import './vision.css';
import type { ArcadeGameDef } from '../types';
import { msText } from '../ui';
import { bestRun, usual, visionRuns } from './records';
import { VisionScreen } from './screen';

// ============================================================================
// Vision tile: a display-time threshold for reading the center and catching
// the edge (rules.ts, records.ts, scene.ts, screen.ts). Its status follows the
// level played last.
// ============================================================================

export const vision: ArcadeGameDef = {
  id: 'vision',
  name: 'Vision',
  line: 'Read the center arrow and spot the flash at the edge, in a fraction of a second',
  family: 'instrument',
  glyph: '<span class="vis-glyph"><b>↑</b><i>✦</i><s class="l0"></s><s class="l1"></s><s class="l2"></s><s class="l3"></s></span>',
  status() {
    const runs = visionRuns.all();
    const last = runs.at(-1);
    if (!last) return null;
    return `Level ${last.level} · best ${msText(bestRun(runs, last.level)?.threshold ?? null)} ms · usual ${msText(usual(runs, last.level))}`;
  },
  create(ctx) {
    const screen = new VisionScreen(ctx.root, ctx.stage, { onClose: ctx.exit });
    return {
      open: () => screen.show(ctx.settings()),
      close: () => screen.close(),
    };
  },
};
