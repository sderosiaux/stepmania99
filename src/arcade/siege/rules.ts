import type { Difficulty, HoldGrade, JudgmentGrade } from '../../types';
import { JUDGMENT_SCORES, LIFE_DELTA } from '../../types';
import { DIFFICULTY_ORDER, type ChartMeta, type SongEntry } from '../../core/manifest';
import { arcadeKey, isCount, isFiniteNumber, isObject, runStore, type RunStore } from '../storage';

// ============================================================================
// Siege: the rules, without a screen, a clock or a sound.
//
// The notes of a chart rush the core from the four sides of the screen, each
// side a lane (← left, ↓ bottom, ↑ top, → right): a key always aims at the
// side its arrow points to. Every enemy takes TRAVEL_MS from the screen edge
// to its gate on the ring and gets there exactly at its note's time, so the
// path is a picture of the timing and never changes it (Slow Field reshapes
// the picture only).
//
// Kills give XP (the EX weights: Marvelous 3, Perfect 2, Great 1); each level
// offers three upgrades. Songs come from the rank's band of chart levels;
// stars (best per chart) raise the rank, and the rank unlocks two upgrades.
//
// Stars, rank and bests are read from the saved attempts, never stored on
// their own: one source, nothing to keep in sync. The store still has a
// bound: the last KEEP_ATTEMPTS attempts, plus any older one that holds a
// chart's best stars or best score. Dropping the others cannot lower a
// record, and the store stays under KEEP_ATTEMPTS + 2 per chart ever played.
//
// Everything here is a pure function of its inputs (times in song ms, random
// passed in), so the tests drive it with explicit numbers.
// ============================================================================

// ----------------------------------------------------------------------------
// Arena: where an enemy is at a given song time
// ----------------------------------------------------------------------------

/** From the screen edge to the gate, whatever the side */
export const TRAVEL_MS = 1600;
/** Slow Field acts on the last 30 % of the path */
export const SLOW_FIELD_SPAN = 0.3;
/**
 * Share of the travel time spent in that last 30 %, per Slow Field stack (none, I, II).
 * Arrival times never move: the rest of the path is crossed faster to make room
 */
export const SLOW_FIELD_TIME = [0.3, 0.45, 0.6] as const;
/** Shockwave clears enemies in the inner quarter of each side's path */
export const INNER_QUARTER = 0.25;
/** Ring radius, as a share of the screen height */
export const RING_SHARE = 0.13;
/** A gate arrow's center sits this far out from the ring: its inner tip touches the ring */
export const GATE_GAP = 0.55;

/** The free layout's visible plane (world units, centered on the core) and the ring on it */
export interface Arena {
  width: number;
  height: number;
  ring: number;
  /** Distance from the center to a gate arrow's center: where an enemy is at its note time */
  gate: number;
}

export function arenaFor(area: { width: number; height: number }): Arena {
  const ring = area.height * RING_SHARE;
  return { width: area.width, height: area.height, ring, gate: ring + GATE_GAP };
}

/** Unit vector from the core toward each side, in lane order ← ↓ ↑ →: a key's side is where its arrow points */
export const SIDE_DIR: readonly (readonly [number, number])[] = [
  [-1, 0],
  [0, -1],
  [0, 1],
  [1, 0],
];

/** Center to the side's screen edge */
export const edgeDistance = (lane: number, arena: Arena): number => (lane === 0 || lane === 3 ? arena.width / 2 : arena.height / 2);

/**
 * Share of the path still to travel for an enemy `msLeft` before its note time: 1 at the
 * screen edge, 0 at the gate, below 0 once past it (crashing into the core). Linear without
 * Slow Field; with it, the last SLOW_FIELD_SPAN of the path takes SLOW_FIELD_TIME of the time.
 */
export function pathFraction(msLeft: number, slowField = 0): number {
  const p = msLeft / TRAVEL_MS;
  const q = SLOW_FIELD_TIME[Math.max(0, Math.min(SLOW_FIELD_TIME.length - 1, slowField))]!;
  return p <= q ? (SLOW_FIELD_SPAN * p) / q : SLOW_FIELD_SPAN + ((1 - SLOW_FIELD_SPAN) * (p - q)) / (1 - q);
}

/** Distance from the center at path share `d` on `lane`'s side; past the gate it goes on into the core, never beyond its center */
export const radiusAt = (lane: number, d: number, arena: Arena): number => Math.max(0, arena.gate + (edgeDistance(lane, arena) - arena.gate) * d);

/** Where an enemy due at `noteTime` stands at song time `t` (d: share of the path still to travel) */
export function enemyAt(lane: number, noteTime: number, t: number, arena: Arena, slowField = 0): { x: number; y: number; d: number } {
  const d = pathFraction(noteTime - t, slowField);
  const r = radiusAt(lane, d, arena);
  const [dx, dy] = SIDE_DIR[lane]!;
  return { x: dx * r, y: dy * r, d };
}

// ----------------------------------------------------------------------------
// XP and levels
// ----------------------------------------------------------------------------

/** XP per kill: the EX score weights. Good and Boo destroy the enemy but teach nothing */
export const XP_PER_GRADE: Readonly<Record<JudgmentGrade, number>> = { marvelous: 3, perfect: 2, great: 1, good: 0, boo: 0, miss: 0 };

/** Total XP to leave level `n` (n ≥ 1): 30, 70, 120, 180, 250…, each step 10 more than the one before */
export const levelThreshold = (n: number): number => 5 * n * (n + 5);

export function levelForXp(xp: number): number {
  let level = 1;
  while (xp >= levelThreshold(level)) level++;
  return level;
}

/** Progress inside the current level, for the XP arc */
export function xpProgress(xp: number): { level: number; from: number; to: number; share: number } {
  const level = levelForXp(xp);
  const from = level === 1 ? 0 : levelThreshold(level - 1);
  const to = levelThreshold(level);
  return { level, from, to, share: (xp - from) / (to - from) };
}

// ----------------------------------------------------------------------------
// Upgrades
// ----------------------------------------------------------------------------

export const UPGRADE_IDS = ['pierce', 'shockwave', 'plating', 'slow', 'overcharge', 'turret', 'leech'] as const;
export type UpgradeId = (typeof UPGRADE_IDS)[number];
export type Stacks = Record<UpgradeId, number>;

export interface UpgradeDef {
  name: string;
  /** Stacks it can take; Turret is taken again at any level-up */
  max: number;
  /** Rank that unlocks it: the starting pool is the five at rank 1 */
  rank: number;
}

export const UPGRADES: Readonly<Record<UpgradeId, UpgradeDef>> = {
  pierce: { name: 'Pierce', max: 3, rank: 1 },
  shockwave: { name: 'Shockwave', max: 2, rank: 1 },
  plating: { name: 'Plating', max: 3, rank: 1 },
  slow: { name: 'Slow Field', max: 2, rank: 1 },
  overcharge: { name: 'Overcharge', max: 1, rank: 1 },
  turret: { name: 'Turret', max: Infinity, rank: 2 },
  leech: { name: 'Leech', max: 2, rank: 3 },
};

/** Pierce: how close (note times, ms) the next enemy on the side must be, per stack */
export const PIERCE_MS = [120, 150, 180] as const;
/** Shockwave: combo per charge, per stack */
export const SHOCKWAVE_COMBO = [40, 30] as const;
export const SHOCKWAVE_MAX_CHARGES = 2;
/** Plating: core max and heal, per stack */
export const PLATING_CORE = 20;
export const TURRET_ENEMIES = 24;
/**
 * The turret shoots an enemy this long before its note time: outside the Boo window (180 ms), so
 * no press can have judged it first, and a press meant for it lands on a wreck that does nothing
 */
export const TURRET_LEAD_MS = 200;
/**
 * An enemy destroyed by an upgrade (Pierce, Shockwave, Turret) counts as a Great: it keeps the
 * combo and gives 1 XP, but scores less than a Marvelous you hit yourself, so firing Shockwave
 * at notes you could read costs points. A hold destroyed that way also counts its tail as OK
 */
export const KILL_GRADE: JudgmentGrade = 'great';

export const noStacks = (): Stacks => ({ pierce: 0, shockwave: 0, plating: 0, slow: 0, overcharge: 0, turret: 0, leech: 0 });

export const unlockedUpgrades = (rank: number): UpgradeId[] => UPGRADE_IDS.filter((id) => UPGRADES[id].rank <= rank);

/** What a level-up may offer: unlocked, not maxed; Turret only when it has a side to cover (see weakestSide) */
export function eligibleUpgrades(stacks: Stacks, rank: number, turretHasSide: boolean): UpgradeId[] {
  return unlockedUpgrades(rank).filter((id) => stacks[id] < UPGRADES[id].max && (id !== 'turret' || turretHasSide));
}

/** Up to `count` distinct upgrades, in random order */
export function drawUpgrades(eligible: readonly UpgradeId[], random: () => number, count = 3): UpgradeId[] {
  const pool = [...eligible];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return pool.slice(0, count);
}

const ARROWS = ['←', '↓', '↑', '→'];

/** The card's one line for the next stack of `id` */
export function upgradeLine(id: UpgradeId, stacks: Stacks, turretSide: { lane: number; misses: number } | null = null): string {
  const next = stacks[id] + 1;
  switch (id) {
    case 'pierce':
      return `A Marvelous also destroys the next enemy on its side within ${PIERCE_MS[Math.min(next, PIERCE_MS.length) - 1]} ms`;
    case 'shockwave':
      return next === 1
        ? `A charge every ${SHOCKWAVE_COMBO[0]} combo (${SHOCKWAVE_MAX_CHARGES} max): Space clears the inner quarter of every side`
        : `A Shockwave charge every ${SHOCKWAVE_COMBO[1]} combo instead of ${SHOCKWAVE_COMBO[0]}`;
    case 'plating':
      return `Core max +${PLATING_CORE}, and heal ${PLATING_CORE}`;
    case 'slow':
      return next === 1 ? 'Enemies slow down over the last 30% of their path: more reading time, same timing' : 'Slower still near the ring, same timing';
    case 'overcharge':
      return 'Marvelous scores double; Good and Boo hurt the core twice as much';
    case 'turret':
      return turretSide
        ? `Your weakest side (${ARROWS[turretSide.lane]}, ${turretSide.misses} miss${turretSide.misses === 1 ? '' : 'es'}) defends itself for its next ${TURRET_ENEMIES} enemies`
        : `Your weakest side defends itself for its next ${TURRET_ENEMIES} enemies`;
    case 'leech':
      return `Holds heal the core ${next} per beat held`;
  }
}

/**
 * The side with the most misses so far, among the sides that still have enemies coming (`coming`,
 * per lane; all of them when left out): a turret on a side with nothing left to shoot would be a
 * wasted pick. A tie goes to the side that missed last. Null when no such side has missed
 */
export function weakestSide(misses: readonly number[], lastMissAt: readonly number[], coming: readonly boolean[] = [true, true, true, true]): number | null {
  let best: number | null = null;
  for (let lane = 0; lane < 4; lane++) {
    const m = misses[lane] ?? 0;
    if (m === 0 || !coming[lane]) continue;
    if (best === null || m > misses[best]! || (m === misses[best]! && (lastMissAt[lane] ?? -Infinity) > (lastMissAt[best] ?? -Infinity))) best = lane;
  }
  return best;
}

// ----------------------------------------------------------------------------
// Score and core
// ----------------------------------------------------------------------------

/** Points per enemy: the judgment's accuracy weight × 10 (Marvelous 1000, Perfect 980, Great 650, Good 250); Overcharge doubles a Marvelous */
export const tapPoints = (grade: JudgmentGrade, overcharge: boolean): number => JUDGMENT_SCORES[grade] * 10 * (overcharge && grade === 'marvelous' ? 2 : 1);
/** A hold's tail held to the end, worth what a step is */
export const HOLD_POINTS = 1000;

export type CoreEvent = { kind: 'tap'; grade: JudgmentGrade } | { kind: 'hold'; grade: HoldGrade } | { kind: 'mine' };

/**
 * What a Good or a Boo costs the core. Siege's own numbers, not the game's life table (where a Good
 * costs nothing): the spec has both destroy the enemy but chip the core, and Overcharge doubles them
 */
export const CHIP: Readonly<Record<'good' | 'boo', number>> = { good: -2, boo: -5 };

/**
 * What one judgment does to the core: the game's life table (LIFE_DELTA, what score.ts applies)
 * for everything but Good and Boo, which chip it (CHIP), twice as hard under Overcharge. The core
 * keeps its own max because Plating raises it
 */
export function coreDelta(e: CoreEvent, overcharge: boolean): number {
  if (e.kind === 'mine') return LIFE_DELTA.mine;
  if (e.kind === 'tap' && (e.grade === 'good' || e.grade === 'boo')) return CHIP[e.grade] * (overcharge ? 2 : 1);
  return LIFE_DELTA[e.grade];
}

// ----------------------------------------------------------------------------
// Rank, bands and stars
// ----------------------------------------------------------------------------

export const STARS_PER_RANK = 6;
export const MAX_RANK = 5;
/** Chart levels offered at each rank: 3-5, 5-7, 7-9, 9-11, 11+ */
export const RANK_BANDS: readonly (readonly [number, number])[] = [
  [3, 5],
  [5, 7],
  [7, 9],
  [9, 11],
  [11, Infinity],
];

export const rankFor = (stars: number): number => Math.min(MAX_RANK, 1 + Math.floor(stars / STARS_PER_RANK));

export function bandFor(rank: number): { min: number; max: number } {
  const [min, max] = RANK_BANDS[Math.max(1, Math.min(MAX_RANK, rank)) - 1]!;
  return { min, max };
}

export const bandLabel = (rank: number): string => {
  const { min, max } = bandFor(rank);
  return Number.isFinite(max) ? `${min}-${max}` : `${min}+`;
};

/** 1 cleared, 2 at 90 %+, 3 full combo; a defeat earns none */
export function starsFor(r: { cleared: boolean; accuracy: number; fullCombo: boolean }): number {
  if (!r.cleared) return 0;
  if (r.fullCombo) return 3;
  return r.accuracy >= 90 ? 2 : 1;
}

// ----------------------------------------------------------------------------
// Song offers: 3 random songs from the rank's band
// ----------------------------------------------------------------------------

export interface SongOffer {
  entry: SongEntry;
  chart: ChartMeta;
  /** False when the band ran out of songs and a nearest level filled the slot */
  inBand: boolean;
}

/** How far a level is from the band */
const bandDistance = (level: number, band: { min: number; max: number }): number =>
  level < band.min ? band.min - level : level > band.max ? level - band.max : 0;

function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * Up to `count` different songs, each with one chart in the rank's band (a random one when
 * several are). Not enough songs in the band: the nearest levels fill the rest, marked as such
 */
export function drawOffers(entries: readonly SongEntry[], rank: number, random: () => number, count = 3): SongOffer[] {
  const band = bandFor(rank);
  const playable = entries.map((entry) => ({ entry, charts: entry.charts.filter((c) => c.steps > 0) })).filter((s) => s.charts.length > 0);
  const offers: SongOffer[] = [];
  const rest: { entry: SongEntry; charts: ChartMeta[] }[] = [];
  for (const s of shuffle(playable, random)) {
    const inBand = s.charts.filter((c) => bandDistance(c.level, band) === 0);
    if (inBand.length && offers.length < count) offers.push({ entry: s.entry, chart: inBand[Math.floor(random() * inBand.length)]!, inBand: true });
    else if (!inBand.length) rest.push(s);
  }
  if (offers.length < count) {
    const nearest = rest.map((s) => {
      const chart = [...s.charts].sort((a, b) => bandDistance(a.level, band) - bandDistance(b.level, band) || a.level - b.level)[0]!;
      return { entry: s.entry, chart, distance: bandDistance(chart.level, band) };
    });
    // Stable sort on an already shuffled list: equally near songs stay in random order
    nearest.sort((a, b) => a.distance - b.distance);
    for (const n of nearest.slice(0, count - offers.length)) offers.push({ entry: n.entry, chart: n.chart, inBand: false });
  }
  return offers;
}

// ----------------------------------------------------------------------------
// Saved attempts: checked on load, anything malformed is dropped
// ----------------------------------------------------------------------------

export interface SiegeAttempt {
  /** Date.now() when the song ended */
  date: number;
  songId: string;
  difficulty: Difficulty;
  /** Kept for the history: the song may leave the library */
  title: string;
  chartLevel: number;
  score: number;
  /** 0..100, the game's percentage */
  accuracy: number;
  /** The song ended with the core standing */
  cleared: boolean;
  fullCombo: boolean;
  /** XP level reached */
  level: number;
  /** In the order taken */
  upgrades: UpgradeId[];
}

export const chartKey = (songId: string, difficulty: Difficulty): string => `${songId}::${difficulty}`;

const isUpgrade = (v: unknown): v is UpgradeId => UPGRADE_IDS.includes(v as UpgradeId);

export function parseSiegeAttempt(raw: unknown): SiegeAttempt | null {
  if (!isObject(raw)) return null;
  const r = raw;
  if (!isFiniteNumber(r.date) || typeof r.songId !== 'string' || r.songId === '' || typeof r.title !== 'string') return null;
  if (!DIFFICULTY_ORDER.includes(r.difficulty as Difficulty)) return null;
  if (!isFiniteNumber(r.chartLevel) || r.chartLevel < 0) return null;
  if (!isCount(r.score) || !isFiniteNumber(r.accuracy) || r.accuracy < 0 || r.accuracy > 100) return null;
  if (typeof r.cleared !== 'boolean' || typeof r.fullCombo !== 'boolean' || (r.fullCombo && !r.cleared)) return null;
  if (!Number.isInteger(r.level) || (r.level as number) < 1) return null;
  // One upgrade per level-up at most
  if (!Array.isArray(r.upgrades) || !r.upgrades.every(isUpgrade) || r.upgrades.length > (r.level as number) - 1) return null;
  return {
    date: r.date,
    songId: r.songId,
    difficulty: r.difficulty as Difficulty,
    title: r.title,
    chartLevel: r.chartLevel,
    score: r.score as number,
    accuracy: r.accuracy,
    cleared: r.cleared,
    fullCombo: r.fullCombo,
    level: r.level as number,
    upgrades: [...(r.upgrades as UpgradeId[])],
  };
}

/** Attempts always kept in full: the most recent ones (the history shows 4) */
export const KEEP_ATTEMPTS = 500;

/**
 * What the store keeps of `attempts` (oldest first): the last `keep`, plus every older attempt
 * that holds one of its chart's records (best stars, best cleared score). Stars, rank and bests
 * are maxima over the attempts, so they come out the same from what is kept
 */
export function pruneAttempts(attempts: readonly SiegeAttempt[], keep = KEEP_ATTEMPTS): SiegeAttempt[] {
  if (attempts.length <= keep) return [...attempts];
  const holders = new Map<string, { stars: SiegeAttempt | null; best: SiegeAttempt | null }>();
  for (const a of attempts) {
    const key = chartKey(a.songId, a.difficulty);
    const h = holders.get(key) ?? { stars: null, best: null };
    if (starsFor(a) > (h.stars ? starsFor(h.stars) : 0)) h.stars = a;
    if (a.cleared && (!h.best || a.score > h.best.score)) h.best = a;
    holders.set(key, h);
  }
  const records = new Set([...holders.values()].flatMap((h) => [h.stars, h.best]));
  const from = attempts.length - keep;
  return attempts.filter((a, i) => i >= from || records.has(a));
}

const stored = runStore(arcadeKey('siege'), parseSiegeAttempt, Infinity);

/** Siege's attempts: the arcade's run store, pruned on write by pruneAttempts instead of a plain cap */
export const siegeAttempts: RunStore<SiegeAttempt> = {
  all: stored.all,
  /** False when the browser refused the write (storage full): never throws, as the arcade's stores */
  add(run) {
    const runs = [...stored.all(), run].sort((a, b) => a.date - b.date);
    try {
      localStorage.setItem(arcadeKey('siege'), JSON.stringify(pruneAttempts(runs)));
      return true;
    } catch (e) {
      console.warn('Siege: attempt not saved', e);
      return false;
    }
  },
};

export interface ChartProgress {
  /** Best stars on this chart */
  stars: number;
  /** Best score of a cleared attempt; a defeat gains nothing */
  best: number | null;
}

export interface SiegeProgress {
  /** Sum over charts of their best stars: replaying a song can only add what it improves */
  stars: number;
  rank: number;
  /** Stars still needed for the next rank, null at the top */
  toNext: number | null;
  charts: Map<string, ChartProgress>;
}

export function siegeProgress(attempts: readonly SiegeAttempt[]): SiegeProgress {
  const charts = new Map<string, ChartProgress>();
  for (const a of attempts) {
    const key = chartKey(a.songId, a.difficulty);
    const p = charts.get(key) ?? { stars: 0, best: null };
    charts.set(key, {
      stars: Math.max(p.stars, starsFor(a)),
      best: a.cleared ? Math.max(p.best ?? 0, a.score) : p.best,
    });
  }
  const stars = [...charts.values()].reduce((sum, c) => sum + c.stars, 0);
  const rank = rankFor(stars);
  return { stars, rank, toNext: rank >= MAX_RANK ? null : rank * STARS_PER_RANK - stars, charts };
}
