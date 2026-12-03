import { describe, it, expect, beforeEach } from 'vitest';
import { getFavorites, toggleFavorite } from '../../../src/ui/storage';

const KEY = 'sm99.favorites.v1';

describe('favorites', () => {
  beforeEach(() => localStorage.clear());

  it('none until a song is marked', () => {
    expect(getFavorites()).toEqual(new Set());
  });

  it('a toggle marks, the next unmarks, and each tells which', () => {
    expect(toggleFavorite('P/Song')).toBe(true);
    expect(toggleFavorite('P/Other')).toBe(true);
    expect(getFavorites()).toEqual(new Set(['P/Song', 'P/Other']));
    expect(toggleFavorite('P/Song')).toBe(false);
    expect(getFavorites()).toEqual(new Set(['P/Other']));
  });

  it('malformed saved data: none, or only the song ids it holds', () => {
    localStorage.setItem(KEY, '{oops');
    expect(getFavorites()).toEqual(new Set());
    localStorage.setItem(KEY, '"P/Song"');
    expect(getFavorites()).toEqual(new Set());
    localStorage.setItem(KEY, JSON.stringify(['P/A', 3, null, 'P/B']));
    expect(getFavorites()).toEqual(new Set(['P/A', 'P/B']));
  });
});
