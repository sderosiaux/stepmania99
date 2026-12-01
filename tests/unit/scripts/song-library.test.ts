import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { fileUnder } from '../../../scripts/song-library';

describe('fileUnder', () => {
  it('finds a song file under its root', () => {
    expect(fileUnder('/Songs', 'Pack/Song/song.ogg', path.posix)).toBe('/Songs/Pack/Song/song.ogg');
  });

  it('takes a root written with a trailing slash', () => {
    expect(fileUnder('/Songs/', 'Pack/Song/song.ogg', path.posix)).toBe('/Songs/Pack/Song/song.ogg');
  });

  it('takes a Windows root written with forward slashes', () => {
    expect(fileUnder('C:/Games/Songs', 'Pack/Song/song.ogg', path.win32)).toBe('C:\\Games\\Songs\\Pack\\Song\\song.ogg');
    expect(fileUnder('C:\\Games\\Songs\\', 'Pack/Song/song.ogg', path.win32)).toBe('C:\\Games\\Songs\\Pack\\Song\\song.ogg');
  });

  it('refuses a path that climbs out of the root', () => {
    expect(fileUnder('/Songs', '../etc/passwd', path.posix)).toBeNull();
    expect(fileUnder('/Songs', 'Pack/../../etc/passwd', path.posix)).toBeNull();
    expect(fileUnder('/Songs', '/etc/passwd', path.posix)).toBeNull();
    expect(fileUnder('C:/Games/Songs', '..\\..\\Windows\\win.ini', path.win32)).toBeNull();
    expect(fileUnder('C:/Games/Songs', 'D:/other.txt', path.win32)).toBeNull();
  });

  it('refuses the root itself and a sibling that shares its prefix', () => {
    expect(fileUnder('/Songs', '', path.posix)).toBeNull();
    expect(fileUnder('/Songs', '../Songs2/a.ogg', path.posix)).toBeNull();
  });
});
