import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The screen's delay, read from presses: a browser that shows each frame some ms after it was drawn, and says so
// rounded to 8 ms, as Chrome does.

type Entry = { name: string; startTime: number; duration: number };
let told: (entries: Entry[]) => void = () => {};
let frames: FrameRequestCallback[] = [];

beforeEach(() => {
  vi.resetModules();
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
  vi.stubGlobal('PerformanceObserver', class {
    static supportedEntryTypes = ['event'];
    constructor(cb: (list: { getEntries: () => Entry[] }) => void) { told = (entries) => cb({ getEntries: () => entries }); }
    observe() {}
  });
});
afterEach(() => vi.unstubAllGlobals());

/** A key pressed at `at`, the frame that answers it drawn `wait` ms later and shown `delay` after that */
function press(at: number, wait: number, delay: number): void {
  const e = new KeyboardEvent('keydown', { code: 'KeyS' });
  Object.defineProperty(e, 'timeStamp', { value: at });
  window.dispatchEvent(e);
  for (const cb of frames.splice(0)) cb(at + wait);
  told([{ name: 'keydown', startTime: at, duration: Math.round((wait + delay) / 8) * 8 }]);
}

const load = () => import('../../../src/render/display-delay');

describe('delay of the screen', () => {
  it.each([12, 20, 37])('%i ms is found within one, from presses at any point of a frame', async (delay) => {
    const { displayDelay } = await load();
    for (let i = 0; i < 20; i++) press(1000 + i * 130, (i * 2.9) % 8.3, delay);
    expect(Math.abs(displayDelay.ms - delay)).toBeLessThan(1);
  });

  it('follows a queue that grows during a song, and not a single hitch', async () => {
    const { displayDelay } = await load();
    for (let i = 0; i < 16; i++) press(1000 + i * 130, (i * 2.9) % 8.3, i === 9 ? 90 : 20);
    expect(displayDelay.ms).toBeLessThan(22);
    for (let i = 0; i < 16; i++) press(5000 + i * 130, (i * 2.9) % 8.3, 37);
    expect(displayDelay.ms).toBeGreaterThan(35);
  });

  it('a guess until there are a few presses, and in a browser that does not tell', async () => {
    const { displayDelay } = await load();
    for (let i = 0; i < 3; i++) press(1000 + i * 130, 2, 60);
    expect(displayDelay.ms).toBe(20);
    vi.resetModules();
    vi.stubGlobal('PerformanceObserver', undefined);
    expect((await load()).displayDelay.ms).toBe(20);
  });

  it('the player can add to it, or do without', async () => {
    const { arrowLead } = await load();
    expect(arrowLead({ arrowsAhead: true, eyeMs: 5 })).toBe(25);
    expect(arrowLead({ arrowsAhead: false, eyeMs: 0 })).toBe(0);
  });
});
