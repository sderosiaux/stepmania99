import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// When songs are read, and what is done with it. The reading itself is core/sync-reading.test.ts.

const audio = vi.hoisted(() => ({ loadMusic: vi.fn(), fileOf: vi.fn() }));
const reading = vi.hoisted(() => ({ readSync: vi.fn(), soundEnergy: vi.fn(async () => new Float64Array(1)) }));
vi.mock('../../../src/audio', () => ({ audio }));
vi.mock('../../../src/core/sync-reading', () => reading);
vi.mock('../../../src/core/loader', () => ({
  assetUrl: (base: string, file: string) => (file ? `${base}/${file}` : null),
  songDir: (e: { id: string }) => `/songs/${e.id}`,
  loadSong: vi.fn(async (e: { id: string; timing: object }) => ({ id: e.id, charts: [], timing: e.timing })),
}));

import { syncedSongs } from '../../../src/ui/synced-songs';
import { getSongOffset, getSongSync, offsetFrom, setSongOffset } from '../../../src/ui/storage';
import type { SongEntry } from '../../../src/core/manifest';
import type { Song } from '../../../src/types';

const timing = (beat0Ms = 0) => ({ beat0Ms, bpms: [], stops: [], delays: [] });
const song = (id: string, over: Partial<Song> = {}) => ({ id, basePath: '/songs', musicFile: 'a.ogg', charts: [], timing: timing(), ...over }) as unknown as Song;
const entry = (id: string, over: Partial<SongEntry> = {}) => ({ id, musicFile: 'a.ogg', timing: timing(), ...over }) as unknown as SongEntry;

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  audio.loadMusic.mockResolvedValue({});
  audio.fileOf.mockReturnValue({ size: 1000, silenceMs: 0 });
  reading.readSync.mockReturnValue({ ms: 8.5, sure: true });
});
afterEach(() => vi.unstubAllGlobals());

describe('a song about to be played', () => {
  it('is read once, and played with the offset its audio calls for', async () => {
    await syncedSongs.read(song('a'));
    await syncedSongs.read(song('a'));
    expect(reading.readSync).toHaveBeenCalledTimes(1);
    expect([getSongOffset('a'), offsetFrom('a')]).toEqual([9, 'heard']);
  });

  it('is read again when its recording or its chart changed', async () => {
    await syncedSongs.read(song('a'));
    audio.fileOf.mockReturnValue({ size: 1001, silenceMs: 0 });
    await syncedSongs.read(song('a'));
    await syncedSongs.read(song('a', { timing: timing(-20) }));
    await syncedSongs.read(song('a', { timing: { ...timing(-20), bpms: [{ beat: 0, bpm: 138 }] } }));
    await syncedSongs.read(song('a', { timing: { ...timing(-20), bpms: [{ beat: 0, bpm: 138.1 }] } }));
    await syncedSongs.read(song('a', { timing: { ...timing(-20), bpms: [{ beat: 0, bpm: 138.1 }], stops: [{ beat: 4, duration: 0.5 }] } }));
    expect(reading.readSync).toHaveBeenCalledTimes(6);
  });

  it('plays even when the browser refuses to save what was read, or the reading fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    await expect(syncedSongs.read(song('a'))).resolves.toBeUndefined();
    full.mockRestore();
    reading.soundEnergy.mockRejectedValueOnce(new Error('no memory'));
    await expect(syncedSongs.read(song('a'))).resolves.toBeUndefined();
  });

  it('keeps the offset the player gave it, and gets the other one back when they let go of it', async () => {
    setSongOffset('a', 42);
    await syncedSongs.read(song('a'));
    expect([getSongOffset('a'), offsetFrom('a')]).toEqual([42, 'player']);
    // 0 is a choice too, when the audio says something else
    setSongOffset('a', 0);
    expect([getSongOffset('a'), offsetFrom('a')]).toEqual([0, 'player']);
    expect(setSongOffset('a', null)).toBe(9);
    expect(offsetFrom('a')).toBe('heard');
  });

  it('an unsure reading moves the song as far as its file calls for, and shows nothing', async () => {
    reading.readSync.mockReturnValue({ ms: -51.2, sure: false });
    await syncedSongs.read(song('a'));
    expect([getSongOffset('a'), offsetFrom('a')]).toEqual([-51, null]);
  });

  it('silent, or without its audio, is left as it is', async () => {
    await syncedSongs.read(song('a', { silent: true }));
    audio.loadMusic.mockRejectedValue(new Error('404'));
    await syncedSongs.read(song('b'));
    expect(reading.readSync).not.toHaveBeenCalled();
    expect(getSongOffset('b')).toBe(0);
  });
});

describe('the rest of the library', () => {
  const bytes = (n: number) => ({ ok: true, arrayBuffer: async () => ({ byteLength: n }) });
  const decoded = vi.fn(async () => ({}));

  beforeEach(() => {
    vi.useFakeTimers();
    decoded.mockClear();
    vi.stubGlobal('OfflineAudioContext', class { decodeAudioData = decoded; });
    vi.stubGlobal('fetch', vi.fn(async () => bytes(1000)));
  });
  afterEach(() => vi.useRealTimers());

  it('one song after the other, skipping those already read, and telling who listens', async () => {
    const heard: string[] = [];
    syncedSongs.subscribe((id) => heard.push(id));
    await syncedSongs.read(song('b'));
    const all = syncedSongs.readLibrary([entry('a'), entry('b'), entry('s', { silent: true }), entry('c')], () => true);
    await vi.runAllTimersAsync();
    await all;
    expect(heard).toEqual(['b', 'a', 'c']);
  });

  it('waits while the player is in a song', async () => {
    let playing = true;
    const all = syncedSongs.readLibrary([entry('a')], () => !playing);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(decoded).not.toHaveBeenCalled();
    playing = false;
    await vi.runAllTimersAsync();
    await all;
    expect(getSongSync('a')?.sure).toBe(true);
  });

  it('leaves hour-long mixes for the day they are played, and goes on past a missing file', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(fetch).mockResolvedValueOnce(bytes(200e6) as never).mockResolvedValueOnce({ ok: false, status: 404 } as never);
    const all = syncedSongs.readLibrary([entry('mix'), entry('gone'), entry('c')], () => true);
    await vi.runAllTimersAsync();
    await all;
    expect(decoded).toHaveBeenCalledTimes(1);
    expect([offsetFrom('mix'), offsetFrom('c')]).toEqual([null, 'heard']);
    vi.useRealTimers();
    audio.fileOf.mockReturnValue({ size: 200e6, silenceMs: 0 });
    await syncedSongs.read(song('mix'));
    expect(offsetFrom('mix')).toBe('heard');
  });
});
