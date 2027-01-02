import { audio, type MusicFile } from '../audio';
import { mp3SilenceMs } from '../audio/mp3';
import { assetUrl, loadSong, songDir } from '../core/loader';
import type { SongEntry } from '../core/manifest';
import { readSync, soundEnergy } from '../core/sync-reading';
import type { Song } from '../types';
import { getSongSync, saveSongSync } from './storage';

// ============================================================================
// Which songs have been checked against their own audio (core/sync-reading.ts).
//
// A song about to be played is read first: it is decoded by then, and a
// reading takes about 10 ms. In the desktop app the files are on the disk, so
// the rest of the library is read behind the song list: one song at a time,
// never during a song, and once for all as long as the files do not change.
// ============================================================================

/** Past this size a file is an hour-long mix, 1.4 GB once decoded: it is read the day it is played */
const MAX_BYTES = 40e6;
/** Between two songs of the library, and while the player is somewhere else */
const REST_MS = 200;
const AWAY_MS = 1000;

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** One number for where a chart puts its beats */
function stamp({ beat0Ms, bpms, stops, delays }: Song['timing']): number {
  const text = JSON.stringify([beat0Ms, bpms.map((x) => [x.beat, x.bpm]), ...[stops, delays].map((list) => list.map((x) => [x.beat, x.duration]))]);
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 31) + text.charCodeAt(i)) | 0;
  return hash;
}

class SyncedSongs {
  private listeners = new Set<(songId: string) => void>();

  /** `fn` is told each time a song has been read */
  subscribe(fn: (songId: string) => void): void {
    this.listeners.add(fn);
  }

  /** Before it is heard, wherever it is played. A song that cannot be read keeps the offset it had, and plays */
  async read(song: Song): Promise<void> {
    try {
      const url = song.silent ? null : assetUrl(song.basePath, song.musicFile);
      const buffer = url && (await audio.loadMusic(url).catch(() => null));
      const file = buffer && audio.fileOf(buffer);
      const known = getSongSync(song.id);
      if (file && (known?.size !== file.size || known.timing !== stamp(song.timing))) await this.keep(song, buffer, file);
    } catch (e) {
      console.warn(`Could not check the sync of ${song.id}`, e);
    }
  }

  /** Every song not read yet, whenever `free()` */
  async readLibrary(entries: readonly SongEntry[], free: () => boolean): Promise<void> {
    for (const entry of entries) {
      const url = entry.silent ? null : assetUrl(songDir(entry), entry.musicFile);
      if (!url || getSongSync(entry.id)?.timing === stamp(entry.timing)) continue;
      while (!free()) await wait(AWAY_MS);
      try {
        const [song, bytes] = await Promise.all([loadSong(entry), fetch(url).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`HTTP ${r.status}`))))]);
        const silenceMs = mp3SilenceMs(bytes);
        if (bytes.byteLength > MAX_BYTES) {
          saveSongSync(song.id, { ms: -silenceMs, sure: false, size: 0, timing: stamp(song.timing) });
          continue;
        }
        const file = { size: bytes.byteLength, silenceMs };
        // On a context of its own, hence on its own thread: the next preview does not wait behind it
        await this.keep(song, await new OfflineAudioContext(1, 1, 48_000).decodeAudioData(bytes), file);
      } catch (e) {
        console.warn(`Could not check the sync of ${entry.id}`, e);
      }
      await wait(REST_MS);
    }
  }

  private async keep(song: Song, buffer: AudioBuffer, file: MusicFile): Promise<void> {
    const reading = readSync(await soundEnergy(buffer), song.charts, file.silenceMs);
    saveSongSync(song.id, { ...reading, size: file.size, timing: stamp(song.timing) });
    this.listeners.forEach((fn) => fn(song.id));
  }
}

export const syncedSongs = new SyncedSongs();
