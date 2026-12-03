import { afterEach, describe, expect, it, vi } from 'vitest';
import { InputManager } from '../../../src/input';

const pad = (pressed: number[]): Gamepad =>
  ({
    id: 'Test Dance Pad',
    index: 0,
    mapping: '',
    timestamp: 1234,
    connected: true,
    buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: pressed.includes(i), touched: false, value: pressed.includes(i) ? 1 : 0 })),
    axes: [0, 0],
  }) as unknown as Gamepad;

describe('input sources', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('each press and release says whether it came from the keyboard or a pad', () => {
    let current = pad([]);
    vi.stubGlobal('navigator', { ...navigator, getGamepads: () => [current] });
    const m = new InputManager();
    m.start();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowLeft' }));
    current = pad([3]);
    m.pollGamepads();
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'ArrowLeft' }));
    current = pad([]);
    m.pollGamepads();
    const got = m.drain().map(({ lane, pressed, source }) => ({ lane, pressed, source }));
    m.stop();
    expect(got).toEqual(
      expect.arrayContaining([
        { lane: 0, pressed: true, source: 'keyboard' },
        { lane: 0, pressed: false, source: 'keyboard' },
        { lane: 3, pressed: true, source: 'gamepad' },
        { lane: 3, pressed: false, source: 'gamepad' },
      ])
    );
    expect(got).toHaveLength(4);
  });

  it('letting go of everything releases each lane once, under the input that held it', () => {
    vi.stubGlobal('navigator', { ...navigator, getGamepads: () => [pad([2])] });
    const m = new InputManager();
    m.start();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowLeft' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyK' }));
    m.pollGamepads();
    m.drain();
    m.releaseAll(99);
    const got = m.drain().map(({ lane, pressed, source }) => ({ lane, pressed, source }));
    m.stop();
    expect(got).toEqual(
      expect.arrayContaining([
        { lane: 0, pressed: false, source: 'keyboard' },
        { lane: 2, pressed: false, source: 'keyboard' },
      ])
    );
    expect(got).toHaveLength(2);
  });
});
