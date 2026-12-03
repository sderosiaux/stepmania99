// ============================================================================
// Card pieces shared by every arcade game (arcade.css styles them).
//
// A game's screen between attempts is one card: the left section says what to
// do or how the attempt went, the right section is the history panel. These
// helpers return HTML strings so every game's card reads the same.
// ============================================================================

/** The card: `main` on the left, `side` (history) on the right */
export const cardHtml = (main: string, side: string): string => `<section class="arc-main">${main}</section><section class="arc-side">${side}</section>`;

/** The one number that matters: "MEDIAN 302 ms" */
export const bigNumberHtml = (label: string, value: string, unit = ''): string =>
  `<div class="arc-big"><span>${label}</span><b>${value}</b>${unit ? `<small>${unit}</small>` : ''}</div>`;

export type TagKind = 'plain' | 'good' | 'best' | 'bad';

/** A pill under the number: "New best", "+12 ms vs your usual" */
export const tagHtml = (text: string, kind: TagKind = 'plain'): string => `<b class="arc-tag ${kind === 'plain' ? '' : kind}">${text}</b>`;

/** Keys line: [['Enter', '↑'], 'Start'] → "<kbd>Enter</kbd> or <kbd>↑</kbd> Start" */
export function actionsHtml(items: readonly (readonly [readonly string[], string])[]): string {
  const one = ([keys, label]: readonly [readonly string[], string]) => `<span>${keys.map((k) => `<kbd>${k}</kbd>`).join(' or ')} ${label}</span>`;
  return `<div class="arc-actions">${items.map(one).join('')}</div>`;
}

/** A choice on the intro card, changed with ← →: "Tier  ‹ 3 Slow ›" */
export const optionHtml = (label: string, value: string, canLeft: boolean, canRight: boolean): string =>
  `<div class="arc-option"><span>${label}</span><i class="${canLeft ? '' : 'off'}">‹</i><b>${value}</b><i class="${canRight ? '' : 'off'}">›</i></div>`;

/** Format a millisecond value, "—" when there is none */
export const msText = (v: number | null): string => (v === null || !Number.isFinite(v) ? '—' : `${Math.round(v)}`);
