import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioEngine } from '../../../src/audio';

// Decoded songs are kept by weight: the one just heard starts at once, and a list of long ones does not fill the memory.

/** Stereo at 44.1 kHz: 21 MB a minute */
const minutes = (m: number) => ({ length: m * 60 * 44_100, numberOfChannels: 2, duration: m * 60 }) as AudioBuffer;

describe('music cache', () => {
  let engine: AudioEngine;
  const fetched: string[] = [];
  /** `5/a`: a song of 5 minutes */
  const hear = (...urls: string[]) => urls.reduce<Promise<unknown>>((p, u) => p.then(() => engine.loadMusic(u)), Promise.resolve());

  beforeEach(() => {
    fetched.length = 0;
    vi.stubGlobal('fetch', async (url: string) => (fetched.push(url), { ok: !url.includes('gone'), status: 404, arrayBuffer: async () => url }));
    engine = new AudioEngine();
    Object.assign(engine, { ctx: { decodeAudioData: async (url: string) => minutes(Number(url.split('/')[0])) }, unlock: async () => {} });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('short songs stay, as long as they fit together: about seven minutes of music', async () => {
    await hear('2/a', '2/b', '2/c');
    await hear('2/a', '2/b', '2/c');
    expect(fetched).toEqual(['2/a', '2/b', '2/c']);
    // One more, and the one heard longest ago goes
    await hear('2/d', '2/b', '2/c', '2/d', '2/a');
    expect(fetched).toEqual(['2/a', '2/b', '2/c', '2/d', '2/a']);
  });

  it('the last two stay whatever they weigh: a review goes back and forth between two mixes', async () => {
    await hear('2/a', '8/b', '8/c', '8/b', '8/c');
    expect(fetched).toEqual(['2/a', '8/b', '8/c']);
    // The short one had to go, and a third one sends the mix heard longest ago after it
    await hear('2/a', '8/c', '8/b');
    expect(fetched.slice(3)).toEqual(['2/a', '8/b']);
  });

  it('a song that could not be loaded is asked for again', async () => {
    await expect(engine.loadMusic('1/gone')).rejects.toThrow('404');
    await expect(engine.loadMusic('1/gone')).rejects.toThrow('404');
    expect(fetched).toHaveLength(2);
  });

  it('a song comes with what its file weighs, for who wants to know whether it is still the same one', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(1234) }));
    Object.assign(engine, { ctx: { decodeAudioData: async () => minutes(1) } });
    expect(engine.fileOf(await engine.loadMusic('1/a'))).toEqual({ size: 1234, silenceMs: 0 });
  });

  it('a song that is over is let go', () => {
    engine.setSong(minutes(3));
    expect(engine.songDurationMs).toBe(180_000);
    engine.stopSong();
    expect(engine.songDurationMs).toBe(0);
  });
});
