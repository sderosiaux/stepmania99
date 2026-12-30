import type { InputSource } from '../types';
import { DIRECTIONS } from '../types';
import { laneForKeyCode, type KeyMapping } from './key-mapping';
import { inputKey, isInputActive, padLanes, type PadMapping } from './pad-mapping';

// ============================================================================
// Gameplay input
//
// Timestamps come from the event itself (KeyboardEvent.timeStamp, validated
// Gamepad.timestamp), not from when a frame gets to process it, so a busy
// frame never shifts a judgment. Connected gamepads are also polled on a 2 ms
// sub-frame timer so two buttons pressed within one 16.7 ms video frame never
// overwrite each other's shared Gamepad.timestamp, and optional ITG-style
// release debounce filters dance-pad switch bounce with zero press latency.
// ============================================================================

export interface LaneInput {
  lane: number;
  /** performance.now() timeline */
  timestamp: number;
  pressed: boolean;
  source: InputSource;
}

/** Sub-frame gamepad polling period (500 Hz) while at least one pad is connected */
const PAD_POLL_INTERVAL_MS = 2;
/** Max age of a Gamepad.timestamp before falling back to poll time (guards stale/epoch driver clocks) */
const MAX_PAD_TIMESTAMP_AGE_MS = 25;
const EMPTY_INPUTS: LaneInput[] = [];

export class InputManager {
  private queue: LaneInput[] = [];
  private keysDown = new Map<string, number>();
  private padDown = new Map<string, number>();
  /** Pad inputs that opened less than `padDebounceMs` ago; re-closing cancels the bounce */
  private pendingPadUp = new Map<string, { lane: number; timestamp: number; seenAt: number }>();
  private enabled = false;
  private padMapping: PadMapping | null = null;
  private keyMapping: KeyMapping | null = null;
  private padDebounceMs = 0;
  private padTimer = 0;

  /**
   * Learned dance pad mapping; null = automatic (d-pad on standard pads, buttons 0-3 otherwise).
   * Called on every settings change: the same mapping changes nothing, or V in the middle of a
   * freeze would let go of it. A new one lets go of what the pads hold (those inputs are tracked
   * under the old mapping and would never be seen going up); keys are not concerned.
   */
  setPadMapping(mapping: PadMapping | null): void {
    if (mapping === this.padMapping) return;
    this.padMapping = mapping;
    const timestamp = performance.now();
    const lanes = new Set(this.padDown.values());
    this.padDown.clear();
    this.pendingPadUp.clear();
    for (const lane of lanes) if (!this.isLaneHeld(lane)) this.queue.push({ lane, timestamp, pressed: false, source: 'gamepad' });
  }

  /** Custom 4-key layout (null = S D K L, arrows always active). Releases held keys only if changed. */
  setKeyMapping(mapping: KeyMapping | null): void {
    const same =
      mapping === this.keyMapping ||
      (mapping !== null && this.keyMapping !== null && mapping.every((k, i) => k === this.keyMapping![i]));
    if (same) return;
    this.keyMapping = mapping;
    const timestamp = performance.now();
    const lanes = new Set(this.keysDown.values());
    this.keysDown.clear();
    for (const lane of lanes) if (!this.isLaneHeld(lane)) this.queue.push({ lane, timestamp, pressed: false, source: 'keyboard' });
  }

  /** Dance-pad release debounce in ms (0 = off). Cancels sub-window contact bounce with 0 ms press delay. */
  setPadDebounce(ms: number): void {
    const next = Math.max(0, Math.min(80, Math.round(ms)));
    if (next === this.padDebounceMs) return;
    this.padDebounceMs = next;
    if (next === 0 && this.pendingPadUp.size > 0) this.flushPendingPadUp(Infinity);
  }

  /** True when `code` drives one of the four gameplay lanes under the active key mapping */
  isGameplayKey(code: string): boolean {
    return laneForKeyCode(code, this.keyMapping) !== undefined;
  }

  private onKeyDown = (e: KeyboardEvent) => {
    const lane = laneForKeyCode(e.code, this.keyMapping);
    if (lane === undefined) return;
    e.preventDefault();
    if (!this.enabled || e.repeat || this.keysDown.has(e.code)) return;
    this.keysDown.set(e.code, lane);
    this.queue.push({ lane, timestamp: e.timeStamp, pressed: true, source: 'keyboard' });
  };

  private onKeyUp = (e: KeyboardEvent) => {
    const lane = this.keysDown.get(e.code);
    if (lane === undefined) return;
    e.preventDefault();
    this.keysDown.delete(e.code);
    if (!this.isLaneHeld(lane)) this.queue.push({ lane, timestamp: e.timeStamp, pressed: false, source: 'keyboard' });
  };

  private onBlur = () => this.releaseAll(performance.now());

  private onGamepadConnected = () => {
    if (this.enabled) this.startPadTimer();
  };

  private startPadTimer(): void {
    if (this.padTimer || !this.enabled || typeof window === 'undefined') return;
    this.padTimer = window.setInterval(() => this.pollGamepads(), PAD_POLL_INTERVAL_MS);
  }

  private stopPadTimer(): void {
    if (!this.padTimer) return;
    clearInterval(this.padTimer);
    this.padTimer = 0;
  }

  start(): void {
    if (this.enabled) return;
    this.enabled = true;
    this.queue = [];
    this.keysDown.clear();
    this.padDown.clear();
    this.pendingPadUp.clear();
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('gamepadconnected', this.onGamepadConnected);
    // Spin up 500 Hz polling immediately only when a pad is already present
    if (this.hasConnectedPad()) this.startPadTimer();
  }

  stop(): void {
    this.enabled = false;
    this.stopPadTimer();
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('gamepadconnected', this.onGamepadConnected);
    this.queue = [];
    this.keysDown.clear();
    this.padDown.clear();
    this.pendingPadUp.clear();
  }

  private hasConnectedPad(): boolean {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return false;
    for (const p of navigator.getGamepads()) if (p) return true;
    return false;
  }

  /** Release every held lane (pause, focus loss) */
  releaseAll(timestamp: number): void {
    const keys = new Set(this.keysDown.values());
    const pads = new Set([...this.padDown.values()].filter((lane) => !keys.has(lane)));
    this.keysDown.clear();
    this.padDown.clear();
    this.pendingPadUp.clear();
    for (const lane of keys) this.queue.push({ lane, timestamp, pressed: false, source: 'keyboard' });
    for (const lane of pads) this.queue.push({ lane, timestamp, pressed: false, source: 'gamepad' });
  }

  isLaneHeld(lane: number): boolean {
    for (const l of this.keysDown.values()) if (l === lane) return true;
    for (const l of this.padDown.values()) if (l === lane) return true;
    return false;
  }

  heldLanes(): boolean[] {
    return DIRECTIONS.map((_, i) => this.isLaneHeld(i));
  }

  private sanitizePadTimestamp(padTimestamp: number, now: number): number {
    return Number.isFinite(padTimestamp) && padTimestamp > 0 && padTimestamp <= now + 2 && now - padTimestamp <= MAX_PAD_TIMESTAMP_AGE_MS
      ? padTimestamp
      : now;
  }

  private flushPendingPadUp(now: number): void {
    for (const [key, pending] of this.pendingPadUp) {
      if (now - pending.seenAt >= this.padDebounceMs) {
        this.pendingPadUp.delete(key);
        this.padDown.delete(key);
        if (!this.isLaneHeld(pending.lane)) {
          this.queue.push({ lane: pending.lane, timestamp: pending.timestamp, pressed: false, source: 'gamepad' });
        }
      }
    }
  }

  /** Poll gamepads (runs at 500 Hz when a pad is connected, and once per frame as fallback) */
  pollGamepads(): void {
    if (!this.enabled || !navigator.getGamepads) return;
    const now = performance.now();
    let sawPad = false;
    for (const pad of navigator.getGamepads()) {
      if (!pad) continue;
      sawPad = true;
      const timestamp = this.sanitizePadTimestamp(pad.timestamp, now);
      for (const { input: padInput, lane } of padLanes(pad, this.padMapping)) {
        const key = `${pad.index}:${inputKey(padInput)}`;
        const pressed = isInputActive(pad, padInput);
        const was = this.padDown.has(key);
        if (pressed) {
          if (this.pendingPadUp.has(key)) {
            // Switch re-closed inside the debounce window: contact bounce absorbed, hold unbroken
            this.pendingPadUp.delete(key);
          } else if (!was) {
            this.padDown.set(key, lane);
            this.queue.push({ lane, timestamp, pressed: true, source: 'gamepad' });
          }
        } else if (was && !this.pendingPadUp.has(key)) {
          if (this.padDebounceMs > 0) {
            this.pendingPadUp.set(key, { lane, timestamp, seenAt: now });
          } else {
            this.padDown.delete(key);
            if (!this.isLaneHeld(lane)) this.queue.push({ lane, timestamp, pressed: false, source: 'gamepad' });
          }
        }
      }
    }
    if (this.pendingPadUp.size > 0) this.flushPendingPadUp(now);
    if (sawPad && !this.padTimer) this.startPadTimer();
    else if (!sawPad && this.padTimer) this.stopPadTimer();
  }

  /** Take queued inputs, chronological (zero allocation on empty frames) */
  drain(): LaneInput[] {
    if (this.queue.length === 0) {
      EMPTY_INPUTS.length = 0;
      return EMPTY_INPUTS;
    }
    const out = this.queue;
    if (out.length > 1) out.sort((a, b) => a.timestamp - b.timestamp);
    this.queue = [];
    return out;
  }
}

export const input = new InputManager();
