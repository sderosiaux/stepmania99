import { describe, expect, it } from 'vitest';
import { passageLabel, readReview, reviewKey, type Review } from '../../../src/core/review';
import type { SongEntry } from '../../../src/core/manifest';
import { reviewBadge, reviewKeys, reviewPicker } from '../../../src/ui/review';

const songs = ['New', 'Old', 'Easy'].map((title) => ({
  id: 'Pack/' + title,
  title,
  charts: [{ difficulty: title === 'Easy' ? 'Easy' : 'Hard', level: title === 'Easy' ? 5 : 11 }],
})) as SongEntry[];
const link = 'song=Pack%2FNew&diff=Hard';
const read = (suffix: string) => readReview(new URLSearchParams(link + suffix), songs);
const review = read('&review=0-10.005,65.4-75&compare=Pack%2FOld') as Review;

describe('review links', () => {
  it('leaves regular links alone', () => {
    expect(read('&play=1')).toBeNull();
    expect(read('&autoplay=1')).toBeNull();
  });

  it('keeps the order and millisecond precision of the requested passages', () => {
    expect(review.passages).toEqual([{ from: 0, to: 10005 }, { from: 65400, to: 75000 }]);
    expect(review.passages.map(passageLabel)).toEqual(['0:00–0:10.005', '1:05.4–1:15']);
    expect(review.primary).toBe(songs[0]);
    expect(review.comparison?.entry).toBe(songs[1]);
    expect(review.comparison?.chart.difficulty).toBe('Hard');
  });

  it.each(['', '-1-4', '1-4,', '5-5', '9-3', '4-1e3', '0-1.0001', '3-6,broken', '4-999999999999999', Array(10).fill('1-2').join(',')])(
    'rejects the whole review on an invalid list (%s)', (ranges) => {
      expect(typeof read('&play=1&review=' + ranges)).toBe('string');
    }
  );

  it('requires available, distinct charts at the requested difficulty', () => {
    for (const params of ['song=x&diff=Hard', 'song=Pack/New&diff=Easy', 'song=Pack/New', ...['', 'Pack/New', 'Pack/Easy', 'unknown'].map((id) => link + '&compare=' + id)]) {
      expect(typeof readReview(new URLSearchParams(params + '&review=0-15'), songs)).toBe('string');
    }
  });

  it('switches the reference difficulty only when explicitly requested', () => {
    const ref = read('&review=10-18&compare=Pack/Easy&compareDiff=Easy') as Review;
    expect(ref.difficulty).toBe('Hard');
    expect(ref.comparison?.chart).toBe(songs[2]!.charts[0]);
    expect(reviewPicker(ref)).toContain('Easy 5');
    expect(typeof read('&review=10-18&compareDiff=Easy')).toBe('string');
    expect(typeof read('&review=10-18&compare=Pack/Old&compareDiff=Easy')).toBe('string');
  });

  it('lets the player replay B, swap back or jump to another passage on A', () => {
    const b = reviewKey(review, 'KeyB')!;
    expect(reviewKey(b, 'KeyR')).toBe(b);
    expect(reviewKey(b, 'KeyB')).toEqual(review);
    const second = reviewKey(b, 'Enter')!;
    expect(second).toEqual({ ...review, index: 1 });
    expect(reviewKey(b, 'Digit2')).toEqual(second);
    expect(reviewKey(second, 'Enter')).toEqual(review);
    expect(reviewBadge(b)).toContain('1/2 · B · 0:00–0:10.005');
    for (const key of ['KeyS', 'KeyD', 'KeyK', 'KeyL', 'ArrowLeft', 'Digit0', 'Digit3']) expect(reviewKey(b, key)).toBeNull();
  });

  it('offers only available actions and escapes the comparison title', () => {
    const single = read('&review=3-4') as Review;
    expect(reviewKey(single, 'KeyB')).toBeNull();
    expect(reviewKeys(single)).not.toMatch(/Next|Swap/);
    expect(reviewKeys(review)).toContain('Swap A/B');
    const picker = document.createElement('div');
    picker.innerHTML = reviewPicker({ ...review, comparison: { ...review.comparison!, entry: { ...songs[1]!, title: '<b>old</b>' } } });
    expect(picker.querySelector('b')).toBeNull();
    expect(picker.querySelectorAll('[data-passage]')).toHaveLength(2);
    expect(picker.textContent).toContain('<b>old</b>');
  });
});
