import './words.css';
import type { ArcadeGameDef } from '../types';
import type { RunStore } from '../storage';
import { WordsScreen } from './screen';
import { LANG_CODE, bestRun, bestWpm, clearedOf, wordsRuns, type WordsRun } from './rules';
import { vocabulary, type VocabSource } from './vocab';

// ============================================================================
// Words tile: type the words on the falling cards before they land, in
// English or in French (spec B9). Rules: vocab.ts (the word list and the
// words of each language), match.ts (comparing typed text), rules.ts (a
// run, its numbers, its saved data); screen.ts draws.
// ============================================================================

/** The tile's line: the best words and speed in the language last played, or why it can't be played */
export function wordsStatus(vocab: VocabSource = vocabulary, runs: RunStore<WordsRun> = wordsRuns): string | null {
  const failed = vocab.state.kind === 'failed';
  // The mosaic is the first place that needs the word list: it starts coming in now. After a failure
  // each look at the mosaic tries again, so a network that comes back makes the tile playable
  if (vocab.state.kind === 'idle' || failed) void vocab.load();
  if (failed) return 'Word list unavailable';
  const all = runs.all();
  const lang = all.at(-1)?.lang;
  if (!lang) return null;
  const best = bestRun(all, lang);
  return `${LANG_CODE[lang]} ${best ? clearedOf(best) : 0} words · ${bestWpm(all, lang) ?? 0} wpm`;
}

export const words: ArcadeGameDef = {
  id: 'words',
  name: 'Words',
  line: 'Type the words before they land',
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
