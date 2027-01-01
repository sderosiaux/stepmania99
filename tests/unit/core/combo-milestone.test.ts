import { beforeEach, describe, expect, it, vi } from 'vitest';

// Every 100 combo: a crest of gold and, at 100, 200 and 500, the announcer. No chime: a high
// shimmer every 100 arrows broke the player's focus.

const play1 = vi.hoisted(() => vi.fn());
vi.mock('../../../src/audio', () => ({ audio: { play1 } }));

import { GameController } from '../../../src/core/game';
import { DEFAULT_SETTINGS } from '../../../src/types';
import type { Stage } from '../../../src/render/stage';
import type { Hud } from '../../../src/render/hud';

const noop: object = new Proxy(() => noop, { get: () => noop, apply: () => noop });

function game(jukebox = false) {
  const g = new GameController(noop as Stage, noop as Hud, DEFAULT_SETTINGS);
  const inner = g as unknown as { opts: { jukebox: boolean }; milestone: (prev: number, combo: number) => void };
  inner.opts = { jukebox };
  return inner;
}

describe('combo milestones', () => {
  beforeEach(() => play1.mockClear());

  it('no chime when the combo passes a hundred', () => {
    const g = game();
    for (const [prev, combo] of [[99, 100], [199, 200], [299, 300], [499, 500]] as const) g.milestone(prev, combo);
    expect(play1.mock.calls.map((c) => c[0])).not.toContain('milestone');
  });

  it('the announcer still calls 100, 200 and 500, and nothing at 300', () => {
    const g = game();
    for (const [prev, combo] of [[99, 100], [199, 200], [299, 300], [499, 500]] as const) g.milestone(prev, combo);
    expect(play1.mock.calls.map((c) => c[0])).toEqual(['vo-combo-100', 'vo-combo-200', 'vo-combo-500']);
  });

  it('nothing between hundreds, nothing in the jukebox', () => {
    game().milestone(100, 101);
    game(true).milestone(99, 100);
    expect(play1).not.toHaveBeenCalled();
  });
});
