// ============================================================================
// How long a frame takes to reach the screen.
//
// A frame is seen two to five refreshes after it is drawn. The browser queues
// them, and the queue settles at another length from one run to the next: 16 to
// 43 ms on a 120 Hz MacBook. What does not change can be learned by the player,
// this cannot, so it is measured all the time, with their own keys. The browser
// tells when the first frame after a press was shown (Event Timing API), and
// the page knows when it drew it.
// ============================================================================

/** Before the first presses, and where the browser does not tell (Safari, a dance pad alone) */
const GUESS_MS = 20;
/** Presses the figure rests on. Each is rounded to 8 ms by the browser, 16 of them are good to half a ms */
const KEPT = 16;
const ENOUGH = 4;
/** Longer than this, the page was busy: it says nothing of the screen */
const MAX_MS = 150;

class DisplayDelay {
  /** ms between drawing a frame and seeing it */
  ms = GUESS_MS;
  private readonly recent: number[] = [];
  /** When the frame that answers each press was drawn, by time of the press */
  private readonly drawn = new Map<number, number>();

  constructor() {
    if (!globalThis.PerformanceObserver?.supportedEntryTypes?.includes('event')) return;
    window.addEventListener('keydown', (e) => requestAnimationFrame((frame) => this.drawn.set(e.timeStamp, frame)), true);
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (e.name === 'keydown') this.shown(e.startTime, e.startTime + e.duration);
    }).observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit);
  }

  private shown(press: number, at: number): void {
    const drawn = this.drawn.get(press);
    // The presses before this one have been answered too, or never will
    for (const time of this.drawn.keys()) if (time <= press) this.drawn.delete(time);
    if (drawn === undefined || at < drawn || at - drawn > MAX_MS) return;
    this.recent.push(at - drawn);
    if (this.recent.length > KEPT) this.recent.shift();
    if (this.recent.length < ENOUGH) return;
    // The middle half: one press in a hitch does not move the arrows
    const sorted = [...this.recent].sort((a, b) => a - b);
    const middle = sorted.slice(Math.floor(sorted.length / 4), Math.ceil((sorted.length * 3) / 4));
    this.ms = middle.reduce((a, b) => a + b, 0) / middle.length;
  }
}

export const displayDelay = new DisplayDelay();

/** How far ahead arrows are drawn, real ms: the time they take to be seen, and what the player's eyes add to it */
export const arrowLead = (s: { arrowsAhead: boolean; eyeMs: number }): number => (s.arrowsAhead ? displayDelay.ms : 0) + s.eyeMs;

/**
 * How long until an arrow drawn `aheadMs` ahead is on its receptor, as it is shown: it is there before the press that
 * hits it can be seen, and waits that long. Drawn behind the judge, it has no one to wait for
 */
export const waiting = (ms: number, aheadMs: number): number => (ms > 0 ? ms : Math.min(0, ms + Math.max(0, aheadMs)));
