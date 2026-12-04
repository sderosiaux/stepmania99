// ============================================================================
// Arcade storage: each game keeps its attempts and its progression in
// localStorage under its own key, `sm99.arcade.<game>.v1` (Reflex keeps
// `sm99.reflex.v3`). A key is a protocol: change a game's rules or numbers and
// the key changes, so a history never mixes two tests.
//
// Saved data is checked on load. A malformed attempt is dropped and a
// malformed state falls back to the initial one; nothing is ever repaired.
// ============================================================================

export const arcadeKey = (game: string, version = 1): string => `sm99.arcade.${game}.v${version}`;

export interface RunStore<T extends { date: number }> {
  /** Oldest first, malformed attempts left out */
  all(): T[];
  /** False when the browser refused to store it (storage full): never throws, a frame loop calls it */
  add(run: T): boolean;
}

/** Attempts, oldest first, capped at `max` (the oldest go first) */
export function runStore<T extends { date: number }>(key: string, parse: (raw: unknown) => T | null, max = 2000): RunStore<T> {
  const all = (): T[] => {
    try {
      const raw: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
      if (!Array.isArray(raw)) return [];
      // One attempt a parser chokes on is dropped alone: the next add() rewrites the key with what all() returned
      const safe = (r: unknown): T | null => {
        try {
          return parse(r);
        } catch {
          return null;
        }
      };
      return raw.map(safe).filter((r): r is T => r !== null).sort((a, b) => a.date - b.date);
    } catch {
      return [];
    }
  };
  return {
    all,
    add(run: T): boolean {
      const runs = [...all(), run].sort((a, b) => a.date - b.date).slice(-max);
      return write(key, runs);
    },
  };
}

export interface StateStore<T> {
  get(): T;
  /** False when the browser refused to store it; never throws */
  set(value: T): boolean;
}

/** One object (unlocks, ranks, word boxes): `initial()` when missing or malformed */
export function stateStore<T>(key: string, parse: (raw: unknown) => T | null, initial: () => T): StateStore<T> {
  return {
    get(): T {
      try {
        const raw = localStorage.getItem(key);
        if (raw === null) return initial();
        return parse(JSON.parse(raw)) ?? initial();
      } catch {
        return initial();
      }
    },
    set(value: T): boolean {
      return write(key, value);
    },
  };
}

/** localStorage can refuse a write (quota, private mode): say so and go on, never throw into a game's frame */
function write(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (e) {
    console.warn(`Arcade: could not save ${key}`, e);
    return false;
  }
}

// ----------------------------------------------------------------------------
// Small checks for parse functions
// ----------------------------------------------------------------------------

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
export const isLane = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < 4;
