import type { ArcadeGameDef } from './types';
import { reflex } from './reflex';
import { vision } from './vision';
import { memory } from './memory';
import { tempo } from './tempo';
import { ramp } from './ramp';
import { split } from './split';
import { run } from './run';
import { siege } from './siege';
import { words } from './words';

// ============================================================================
// The mosaic, in order: three rows of three (spec, Part A, A4).
// ============================================================================

export const ARCADE_GAMES: readonly ArcadeGameDef[] = [reflex, vision, memory, tempo, ramp, split, run, siege, words];
