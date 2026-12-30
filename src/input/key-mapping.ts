// ============================================================================
// Custom 4-key keyboard mapping (alongside ArrowLeft / Down / Up / Right, which
// always remain bound). Defaults to S D K L when null; spread players can teach
// any four physical keys (D F J K, Z X , ., Q W O P…) one lane at a time.
// Lanes: 0 left, 1 down, 2 up, 3 right.
// ============================================================================

export type KeyMapping = [string, string, string, string];

export const DEFAULT_KEY_MAPPING: KeyMapping = ['KeyS', 'KeyD', 'KeyK', 'KeyL'];

const ARROW_LANE: Record<string, number> = {
  ArrowLeft: 0,
  ArrowDown: 1,
  ArrowUp: 2,
  ArrowRight: 3,
};

/** Keys reserved for pause, menu confirmation, focus navigation and OS shortcuts */
export const RESERVED_KEY_CODES: ReadonlySet<string> = new Set([
  'Escape',
  'Enter',
  'NumpadEnter',
  'Tab',
  'MetaLeft',
  'MetaRight',
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
]);

export function activeKeyMapping(mapping: KeyMapping | null | undefined): KeyMapping {
  return mapping ?? DEFAULT_KEY_MAPPING;
}

export function isDefaultKeyMapping(mapping: KeyMapping | null | undefined): boolean {
  if (!mapping) return true;
  return mapping.every((code, i) => code === DEFAULT_KEY_MAPPING[i]);
}

/** Lane (0..3) driven by physical `KeyboardEvent.code`, or undefined when unbound */
export function laneForKeyCode(code: string, mapping: KeyMapping | null | undefined): number | undefined {
  const keys = mapping ?? DEFAULT_KEY_MAPPING;
  for (let i = 0; i < 4; i++) {
    if (keys[i] === code) return i;
  }
  return ARROW_LANE[code];
}

/** Validate saved mapping from localStorage; anything malformed or matching S D K L returns null */
export function parseKeyMapping(raw: unknown): KeyMapping | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || item.length === 0 || RESERVED_KEY_CODES.has(item)) return null;
    out.push(item);
  }
  if (new Set(out).size !== 4) return null;
  const tuple = out as KeyMapping;
  return isDefaultKeyMapping(tuple) ? null : tuple;
}

/** Learns four distinct physical keys one lane at a time (Left → Down → Up → Right) */
export class KeyLearner {
  private readonly codes: string[] = [];

  get step(): number {
    return this.codes.length;
  }

  get done(): boolean {
    return this.codes.length === 4;
  }

  get learned(): readonly string[] {
    return this.codes;
  }

  /** Feed a physical key code; returns the lane index just learned, or null if reserved/duplicate */
  feed(code: string): number | null {
    if (this.done || !code || RESERVED_KEY_CODES.has(code) || this.codes.includes(code)) return null;
    this.codes.push(code);
    return this.codes.length - 1;
  }

  mapping(): KeyMapping | null {
    if (!this.done) return null;
    const tuple = [...this.codes] as KeyMapping;
    return isDefaultKeyMapping(tuple) ? null : tuple;
  }
}
