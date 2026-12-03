// ============================================================================
// Arcade history: what every game shows about past attempts.
//
// Instruments (Reflex, Vision, Tempo) compare attempts by time of day; the
// others list the last ones and the best. Pure functions over `{ date }`
// records, plus the HTML pieces of the history panel, so every game's panel
// looks and reads the same.
// ============================================================================

export const DAY_PARTS = [
  { id: 'night', label: 'Night', from: 0, to: 6 },
  { id: 'morning', label: 'Morning', from: 6, to: 12 },
  { id: 'afternoon', label: 'Afternoon', from: 12, to: 18 },
  { id: 'evening', label: 'Evening', from: 18, to: 24 },
] as const;
export type DayPart = (typeof DAY_PARTS)[number]['id'];

/** Local time of day */
export function dayPart(date: number): DayPart {
  const h = new Date(date).getHours();
  return DAY_PARTS.find((p) => h >= p.from && h < p.to)!.id;
}

/** Median; null for no values. Infinity is a value: it sorts last */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

const finite = (v: number | null): number | null => (v === null || !Number.isFinite(v) ? null : v);

/** Per time of day: how many attempts, and the median of `value` over them (null when none is finite) */
export function byDayPart<T extends { date: number }>(runs: readonly T[], value: (run: T) => number): Record<DayPart, { runs: number; median: number | null }> {
  const out = {} as Record<DayPart, { runs: number; median: number | null }>;
  for (const p of DAY_PARTS) {
    const here = runs.filter((r) => dayPart(r.date) === p.id);
    out[p.id] = { runs: here.length, median: finite(median(here.map(value))) };
  }
  return out;
}

/** Usual level: the median of `value` over the last `n` attempts (runs oldest first) */
export function usualOf<T>(runs: readonly T[], value: (run: T) => number, n = 10): number | null {
  return finite(median(runs.slice(-n).map(value)));
}

/** The attempt with the best finite `value`; `lower` when smaller is better */
export function bestOf<T>(runs: readonly T[], value: (run: T) => number, lower: boolean): T | null {
  let best: T | null = null;
  let bestV = lower ? Infinity : -Infinity;
  for (const r of runs) {
    const v = value(r);
    if (!Number.isFinite(v)) continue;
    if (lower ? v < bestV : v > bestV) [best, bestV] = [r, v];
  }
  return best;
}

// ----------------------------------------------------------------------------
// HTML pieces (arcade.css styles them)
// ----------------------------------------------------------------------------

const whenFormat = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** "Thu 3 Dec, 19:39" */
export const when = (date: number): string => whenFormat.format(date);

/** Four tiles: night, morning, afternoon, evening, with a value and a count each */
export function dayPartsHtml(parts: Record<DayPart, { runs: number; median: number | null }>, format: (v: number | null) => string): string {
  const rows = DAY_PARTS.map((p) => {
    const d = parts[p.id];
    return `<li class="${d.runs ? '' : 'none'}" title="${p.from}–${p.to}h"><span>${p.label}</span><b>${format(d.median)}</b><small>${d.runs} run${d.runs === 1 ? '' : 's'}</small></li>`;
  }).join('');
  return `<ul class="arc-parts">${rows}</ul>`;
}

export interface RecentRow {
  date: number;
  /** Already formatted, HTML allowed */
  value: string;
  best?: boolean;
  /** The attempt just played */
  now?: boolean;
}

/** The last attempts, newest first */
export function recentHtml(rows: readonly RecentRow[]): string {
  const items = rows
    .map((r) => `<li class="${[r.best ? 'best' : '', r.now ? 'now' : ''].filter(Boolean).join(' ')}"><span>${when(r.date)}</span><b>${r.value}</b></li>`)
    .join('');
  return `<ul class="arc-recent">${items}</ul>`;
}

/** The panel's empty state: what it will show once there are attempts */
export const emptyHistoryHtml = (text: string): string => `<h3>History</h3><p class="arc-empty">${text}</p>`;
