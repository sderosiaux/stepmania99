import './tempo.css';
import type { ArcadeGameDef } from '../types';
import { TempoScreen } from './screen';
import { bestHeld, runsOn, tempoRuns, tierOf, usualHeld } from './rules';

// ============================================================================
// Tempo tile: keep the beat after the metronome stops (rules.ts, screen.ts).
// Its status is the tier and input played last: best and usual silent beats.
// ============================================================================

export const tempo: ArcadeGameDef = {
  id: 'tempo',
  name: 'Tempo',
  line: 'Keep the beat after the metronome stops',
  family: 'instrument',
  glyph: '<span class="tempo-glyph l1"></span>',
  status() {
    const runs = tempoRuns.all();
    const last = runs.at(-1);
    if (!last) return null;
    const mine = runsOn(runs, last.tier, last.source);
    const usual = usualHeld(mine);
    return `${tierOf(last.tier).name} · best ${bestHeld(mine)?.held ?? 0} · usual ${usual === null ? '—' : Math.round(usual)}`;
  },
  create(ctx) {
    const screen = new TempoScreen(ctx.root, ctx.stage, { onClose: ctx.exit });
    return {
      open: () => screen.show(ctx.settings),
      close: () => screen.close(),
    };
  },
};
