import './run.css';
import type { ArcadeGameDef } from '../types';
import { loadSong } from '../../core/loader';
import { myLevels } from '../../ui/my-levels';
import { scoreRecords } from '../../ui/storage';
import { RunScreen, type RunLibrary } from './screen';
import { bestByAscension, runProgress, runRuns } from './rules';

// ============================================================================
// Run tile: the roguelite of chart sections (rules.ts, cards.ts, library.ts,
// section.ts, screen.ts). Its status is the progression: stars, the highest
// Ascension unlocked, the best score.
// ============================================================================

export const run: ArcadeGameDef = {
  id: 'run',
  name: 'Run',
  line: 'Seven floors of your charts, one life bar, a card between floors',
  family: 'progression',
  glyph: '<span class="run-glyph"><i class="l0"></i><i class="l1"></i><i class="l2"></i><i class="l3"></i><i class="l0"></i><i class="l1"></i><b class="l2">◆</b></span>',
  status() {
    const runs = runRuns.all();
    if (runs.length === 0) return null;
    const p = runProgress.get();
    const best = Math.max(...[...bestByAscension(runs).values()].map((r) => r.score));
    return `★ ${p.stars}${p.ascension ? ` · Ascension ${p.ascension}` : ''} · best ${best.toLocaleString('en-US')}`;
  },
  create(ctx) {
    const library: RunLibrary = {
      songs: ctx.songs,
      loadSong,
      level: (songId, difficulty) => myLevels.level(songId, difficulty),
      traits: (songId, difficulty) => myLevels.traits(songId, difficulty),
      clears: () => scoreRecords().map(({ songId, difficulty, record }) => ({ songId, difficulty, grade: record.grade, date: record.date })),
    };
    const screen = new RunScreen(ctx.root, { stage: ctx.stage, settings: ctx.settings, playChart: ctx.playChart, exit: ctx.exit, library });
    return {
      open: () => screen.show(ctx.settings()),
      close: () => screen.close(),
    };
  },
};
