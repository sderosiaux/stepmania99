import type { ArcadeGameDef } from './types';
import { reflex } from './reflex';
import { vision } from './vision';
import { memory } from './memory';
import { tempo } from './tempo';
import { ramp } from './ramp';
import { run } from './run';
import { siege } from './siege';
import { words } from './words';

// ============================================================================
// The mosaic, in order: two rows of four (spec, Part A, A4).
// ============================================================================

export const ARCADE_GAMES: readonly ArcadeGameDef[] = [reflex, vision, memory, tempo, ramp, run, siege, words];
