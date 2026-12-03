import { describe, expect, it } from 'vitest';
import { AudioEngine } from '../../../src/audio';

// A game that schedules sounds on the song timeline from its own frame loop (Ramp's click track)
// must know when a pause cancelled them, to schedule them again once the timeline plays.

describe('song timeline paused', () => {
  it('from pause() until the timeline is stopped or replaced', () => {
    const a = new AudioEngine();
    expect(a.paused).toBe(false);
    a.pause(1200);
    expect(a.paused).toBe(true);
    expect(a.scheduledSongTimeMs()).toBe(1200);
    a.stopSong();
    expect(a.paused).toBe(false);
    a.pause(300);
    a.setSong(null);
    expect(a.paused).toBe(false);
  });
});
