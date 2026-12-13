// @vitest-environment node
import { cpSync, lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { expect, it } from 'vitest';
import { scanSongLibrary } from '../../scripts/song-library';
import { parseSimfile } from '../../src/parser/simfile';

const pack = 'Astra Originals';
const titles = ['Night Crossing', 'Pocket Change', 'Slipstream', 'Sunshower', 'What Remains'];

// Vorbis stores the sample rate in its identification packet and the final sample count
// in the last Ogg page. Check for truncated tracks without a decoder in CI.
function vorbisDurationMs(file: string): number {
  const audio = readFileSync(file);
  expect(audio.toString('latin1', 0, 4), file).toBe('OggS');
  expect(audio.toString('latin1', 28, 35), file).toBe('\x01vorbis');
  const rate = audio.readUInt32LE(40);
  expect(rate).toBeGreaterThan(0);
  const last = audio.lastIndexOf('OggS');
  expect(audio[last + 5]! & 4, file).toBe(4); // end of stream
  return Number(audio.readBigUInt64LE(last + 6)) * 1000 / rate;
}

it('ships Astra Originals with credits and a complete recording for each playable chart', async ({ onTestFinished }) => {
  // The scanner takes a parent directory. Isolate this pack from the player's local library.
  const root = mkdtempSync(join(tmpdir(), 'astra-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  cpSync(join('public', 'songs', pack), join(root, pack), {
    recursive: true,
    filter: (src) => {
      expect(lstatSync(src).isSymbolicLink(), src).toBe(false);
      return true;
    },
  });
  // The Pages workflow archives this directory verbatim. Keep local source audio out of it.
  expect(readdirSync(join(root, pack)).sort()).toEqual([...titles, 'README.md'].sort());
  const credits = readFileSync(join(root, pack, 'README.md'), 'utf8');
  expect(credits).toContain('Alexander Holm');
  expect(credits).toContain('https://creativecommons.org/licenses/by/3.0/');
  expect(credits).toContain('https://github.com/sgossner/VSCO-2-CE');

  const { library } = await scanSongLibrary([root]);
  expect(library.manifest.songs.map((s) => s.path).sort()).toEqual(titles.map((title) => `${pack}/${title}`));
  for (const { path, file, charts } of library.manifest.songs) {
    const dir = join(root, path);
    expect(readdirSync(dir).sort(), path).toEqual(['jacket.png', 'music.ogg', 'song.sm']);
    const { song, errors } = parseSimfile(readFileSync(join(dir, file), 'utf8'), path);
    expect(errors, path).toEqual([]);
    expect(song, path).toMatchObject({ title: basename(dir), artist: 'Astra', musicFile: 'music.ogg', jacket: 'jacket.png' });
    expect(charts, path).toMatchObject([{ difficulty: 'Hard', level: 11 }]);
    expect(charts[0]!.steps, path).toBeGreaterThan(0);
    const end = Math.max(...song!.charts[0]!.notes.map((note) => note.endTime ?? note.time));
    expect(vorbisDurationMs(join(dir, 'music.ogg')), path).toBeGreaterThanOrEqual(end);
  }
});

it.each([
  ['Night Crossing', 2805],
  ['What Remains', 2341],
] as const)('ships the V2 arrangement of %s under its original song and chart identity', (title, arrows) => {
  const path = `${pack}/${title}`;
  const dir = join('public', 'songs', path);
  // Both arrangements have the same duration and chart. The Vorbis comment identifies the mix.
  const audio = readFileSync(join(dir, 'music.ogg'));
  const comments = audio.subarray(audio.indexOf('\x03vorbis'), audio.indexOf('\x05vorbis'));
  const tags = comments.toString('utf8').toLowerCase();
  expect(tags).toContain('version=v2');
  expect(tags).toContain('album=astra originals');
  expect(tags).toContain(`title=${title.toLowerCase()}`);
  expect(tags).not.toContain('astra lab');
  expect(tags).toContain('vs chamber orchestra');
  const { song } = parseSimfile(readFileSync(join(dir, 'song.sm'), 'utf8'), path);
  expect(song!.charts[0]!.notes).toHaveLength(arrows);
});
