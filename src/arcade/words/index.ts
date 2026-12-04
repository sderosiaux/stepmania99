import './words.css';
import type { ArcadeGameDef } from '../types';
import { WordsScreen } from './screen';
import { bestOf } from '../history';
import { clearedOf, wordsMemory, wordsRuns } from './rules';
import { vocabulary, type VocabSource } from './vocab';

// ============================================================================
// Words tile: type the translation before the card lands, English and French
// (spec B9). Rules: vocab.ts (the word list), match.ts (judging an answer),
// memory.ts (boxes, tiers, the next word), rules.ts (a run); screen.ts draws.
// ============================================================================

/** The tile's line: the tier reached and the best run, or why it can't be played */
export function wordsStatus(vocab: VocabSource = vocabulary): string | null {
  const failed = vocab.state.kind === 'failed';
  // The mosaic is the first place that needs the word list: it starts coming in now. After a failure
  // each look at the mosaic tries again, so a network that comes back makes the tile playable
  if (vocab.state.kind === 'idle' || failed) void vocab.load();
  if (failed) return 'Word list unavailable';
  const runs = wordsRuns.all();
  const memory = wordsMemory.get();
  if (runs.length === 0 && memory.words.size === 0) return null;
  const best = bestOf(runs, clearedOf, false);
  return `Tier ${memory.tier}${best ? ` · best ${clearedOf(best)} words` : ''}`;
}

export const words: ArcadeGameDef = {
  id: 'words',
  name: 'Words',
  line: 'Type the translation before the word lands',
  family: 'progression',
  glyph: '<span class="words-glyph"><i class="l1">EN</i><i class="l0">FR</i></span>',
  status: () => wordsStatus(),
  create(ctx) {
    const screen = new WordsScreen(ctx.root, ctx.stage, { onClose: ctx.exit, vocab: vocabulary });
    return {
      open: () => screen.show(ctx.settings()),
      close: () => screen.close(),
    };
  },
};
