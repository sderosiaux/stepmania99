import type { Direction, InputSource } from '../types';
import { KEY_TO_DIRECTION, DIRECTIONS } from '../types';
import { inputKey, isInputActive, padLanes, type PadMapping } from './pad-mapping';

// ============================================================================
// Gameplay input
//
// Timestamps come from the event itself (KeyboardEvent.timeStamp,
// Gamepad.timestamp), not from when we get to process it, so a busy frame
// never shifts a judgment. Each physical key is tracked separately: a lane
// is released only when its last key goes up, and every key-down is a step.
// ============================================================================

export interface LaneInput {
  lane: number;
  /** performance.now() timeline */
  timestamp: number;
  pressed: boolean;
  source: InputSource;
}

const LANE: Record<Direction, number> = { left: 0, down: 1, up: 2, right: 3 };


export class InputManager {
  private queue: LaneInput[] = [];
  private keysDown = new Map<string, number>();
  private padDown = new Map<string, number>();
  private enabled = false;
  private padMapping: PadMapping | null = null;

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
    for (const lane of lanes) if (!this.isLaneHeld(lane)) this.queue.push({ lane, timestamp, pressed: false, source: 'gamepad' });
  }

  private onKeyDown = (e: KeyboardEvent) => {
    const dir = KEY_TO_DIRECTION[e.code];
    if (!dir) return;
    e.preventDefault();
    if (!this.enabled || e.repeat || this.keysDown.has(e.code)) return;
    const lane = LANE[dir];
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

  start(): void {
    if (this.enabled) return;
    this.enabled = true;
    this.queue = [];
    this.keysDown.clear();
    this.padDown.clear();
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
  }

  stop(): void {
    this.enabled = false;
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.queue = [];
    this.keysDown.clear();
    this.padDown.clear();
  }

  /** Release every held lane (pause, focus loss) */
  releaseAll(timestamp: number): void {
    const keys = new Set(this.keysDown.values());
    const pads = new Set([...this.padDown.values()].filter((lane) => !keys.has(lane)));
    this.keysDown.clear();
    this.padDown.clear();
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

  /** Poll gamepads (call once per frame) */
  pollGamepads(): void {
    if (!this.enabled || !navigator.getGamepads) return;
    for (const pad of navigator.getGamepads()) {
      if (!pad) continue;
      for (const { input: padInput, lane } of padLanes(pad, this.padMapping)) {
        const key = `${pad.index}:${inputKey(padInput)}`;
        const pressed = isInputActive(pad, padInput);
        const was = this.padDown.has(key);
        if (pressed && !was) {
          this.padDown.set(key, lane);
          this.queue.push({ lane, timestamp: pad.timestamp, pressed: true, source: 'gamepad' });
        } else if (!pressed && was) {
          this.padDown.delete(key);
          if (!this.isLaneHeld(lane)) this.queue.push({ lane, timestamp: pad.timestamp, pressed: false, source: 'gamepad' });
        }
      }
    }
  }

  /** Take queued inputs, chronological */
  drain(): LaneInput[] {
    const out = this.queue.sort((a, b) => a.timestamp - b.timestamp);
    this.queue = [];
    return out;
  }
}

export const input = new InputManager();
