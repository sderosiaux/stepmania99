// A review link names charts in the local library and a sequence of audio cuts.
// Seconds in the URL, song milliseconds in the engine. A and B share every cut.
import type { Difficulty } from '../types';
import type { ChartMeta, SongEntry } from './manifest';

interface Passage {
  from: number;
  to: number;
}

export interface Review {
  primary: SongEntry;
  comparison: { entry: SongEntry; chart: ChartMeta } | null;
  difficulty: Difficulty;
  passages: Passage[];
  index: number;
  comparing: boolean;
}

/** A bad review link should never silently launch a full song or a different chart. */
export function readReview(params: URLSearchParams, songs: SongEntry[]): Review | string | null {
  if (!params.has('review')) return null;
  const primary = songs.find((s) => s.id === params.get('song'));
  if (!primary) return 'Review song missing from this library.';
  const difficulty = primary.charts.find((c) => c.difficulty === params.get('diff'))?.difficulty;
  if (!difficulty) return 'Choose an available difficulty for this review.';
  let comparison = null;
  if (params.has('compare') || params.has('compareDiff')) {
    const entry = songs.find((s) => s.id === params.get('compare'));
    const requested = params.get('compareDiff') ?? difficulty;
    const chart = entry?.charts.find((c) => c.difficulty === requested);
    if (!entry || !chart || (entry === primary && requested === difficulty)) return 'Choose a distinct, available chart to compare.';
    comparison = { entry, chart };
  }
  const passages: Passage[] = [];
  for (const part of params.get('review')!.split(',')) {
    const match = /^(\d+(?:\.\d{1,3})?)-(\d+(?:\.\d{1,3})?)$/.exec(part);
    if (!match) return 'Use start-end times in seconds for each passage.';
    const from = Math.round(Number(match[1]) * 1000);
    const to = Math.round(Number(match[2]) * 1000);
    if (!Number.isSafeInteger(to) || from >= to) return 'Check the start and end times of each passage.';
    passages.push({ from, to });
  }
  if (passages.length > 9) return 'Choose up to nine passages per review.';
  return { primary, comparison, difficulty, passages, comparing: false, index: 0 };
}

/** Each new passage opens on the proposed chart. A replay keeps the current side. */
export function reviewKey(review: Review, code: string): Review | null {
  if (code === 'KeyR') return review;
  if (code === 'KeyB' && review.comparison) return { ...review, comparing: !review.comparing };
  const n = review.passages.length;
  const index = code === 'Enter' ? (review.index + 1) % n : /^Digit[1-9]$/.test(code) ? Number(code.slice(-1)) - 1 : -1;
  return index >= 0 && index < n ? { ...review, index, comparing: false } : null;
}

export function passageLabel({ from, to }: Passage): string {
  const clock = (ms: number) => {
    const secs = Math.floor(ms / 1000);
    const fraction = ms % 1000 ? String(ms % 1000).padStart(3, '0').replace(/0+$/, '') : '';
    return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}${fraction ? '.' + fraction : ''}`;
  };
  return `${clock(from)}–${clock(to)}`;
}
