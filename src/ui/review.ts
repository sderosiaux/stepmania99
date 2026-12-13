// The title doubles as a passage picker. Gameplay hints use the same physical keys.
import { keyLabel } from '../arcade/keys';
import { passageLabel, type Review } from '../core/review';
import { escapeHtml } from './dom';

export function reviewPicker(review: Review): string {
  const buttons = review.passages.map((passage, i) =>
    `<button data-passage="${i}"><kbd>${i + 1}</kbd>${passageLabel(passage)}</button>`
  );
  const b = review.comparison;
  const comparison = b
    ? ` · <kbd>${escapeHtml(keyLabel('KeyB'))}</kbd> Compare with ${escapeHtml(b.entry.title)} (${b.chart.difficulty} ${b.chart.level})`
    : '';
  return `<div class="review-picker">
    <div class="review-passages">${buttons.join('')}</div>
    <p>Loop a passage · No records${comparison}</p>
  </div>`;
}

export function reviewBadge(review: Review): string {
  const side = review.comparison ? (review.comparing ? ' · B' : ' · A') : '';
  return `REVIEW ${review.index + 1}/${review.passages.length}${side} · ${passageLabel(review.passages[review.index]!)}`;
}

export function reviewKeys(review: Review): string {
  const items: [string, string][] = [[keyLabel('KeyR'), 'Replay']];
  if (review.comparison) items.push([keyLabel('KeyB'), 'Swap A/B']);
  if (review.passages.length > 1) items.push(['Enter', 'Next'], [`1–${review.passages.length}`, 'Passage']);
  items.push(['Esc', 'Exit']);
  return items.map(([key, label]) => `<span class="review-key"><kbd>${escapeHtml(key)}</kbd>${label}</span>`).join('');
}
