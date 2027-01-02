import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Playfield, type PlayfieldFrame } from '../../../src/render/playfield';
import type { NoteRuntime } from '../../../src/core/judge';
import { DIRECTIONS, type Note } from '../../../src/types';

// Arrows drawn 20 ms ahead of the judge. They reach their receptor with the sound, and the press that hits them can only
// be seen 20 ms later: until then they wait on it. A hit arrow is never seen past its receptor.

const tap: Note = { id: 0, time: 1000, beat: 2, lane: 0, direction: DIRECTIONS[0]!, type: 'tap', quant: 4 };
const pf = new Playfield();
/** Units from the receptors at `judge`, the time the judge is at */
function at(judge: number, ahead: number, note = tap, runtime: NoteRuntime = { resolved: false }): { head: number; body: number } {
  const f: PlayfieldFrame = { songTime: judge + ahead, ahead, beat: -1, time: 0, dt: 1 / 120, cmod: 750, rate: 1, notes: [note], runtime: () => runtime, held: [false, false, false, false], combo: 0 };
  pf.update(f);
  const inner = pf as unknown as { notes: THREE.InstancedMesh; holdPool: { mesh: THREE.Mesh }[] };
  const m = new THREE.Matrix4();
  inner.notes.getMatrixAt(0, m);
  const { mesh } = inner.holdPool[0]!;
  return { head: inner.notes.count ? -m.elements[13]! : NaN, body: mesh.visible ? mesh.scale.y : 0 };
}
/** ms per unit at C750 */
const UNIT = 1000 / (750 / 64);

describe('arrows drawn ahead', () => {
  it('on their way they are 20 ms further', () => {
    expect(at(920, 0).head).toBeCloseTo(80 / UNIT);
    expect(at(920, 20).head).toBeCloseTo(60 / UNIT);
  });

  it('on the receptor from 20 ms before their time up to it, then late by what they are late', () => {
    for (const judge of [980, 990, 1000]) expect(at(judge, 20).head).toBeCloseTo(0);
    expect(at(1030, 20).head).toBeCloseTo(-30 / UNIT);
    expect(at(1030, 0).head).toBeCloseTo(-30 / UNIT);
  });

  it('nothing jumps anywhere on the way', () => {
    let before = at(900, 20).head;
    for (let judge = 901; judge < 1100; judge++) {
      const { head } = at(judge, 20);
      expect(before - head).toBeGreaterThan(-1e-6);
      expect(before - head).toBeLessThan(1.01 / UNIT);
      before = head;
    }
  });

  it('drawn behind the judge they go straight through', () => {
    expect([990, 1009, 1011, 1030].map((judge) => at(judge, -10).head * UNIT)).toEqual([20, 1, -1, -20].map((ms) => expect.closeTo(ms)));
  });

  it('a freeze ends on the receptor too', () => {
    const freeze: Note = { ...tap, type: 'hold', endTime: 1400 };
    const held: NoteRuntime = { resolved: false, grade: 'marvelous', hold: { active: true, life: 1 } };
    expect(at(1200, 20, freeze, held).body).toBeCloseTo(180 / UNIT);
    expect(at(1390, 20, freeze, held).body).toBe(0);
  });
});
