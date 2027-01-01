import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { LANE_SPACING, NOTE_HEIGHT, Playfield, type PlayfieldFrame } from '../../../src/render/playfield';
import { DIRECTIONS, type Note } from '../../../src/types';

// The lanes are where the eyes are, and they are the busiest in a long combo: notes land exactly on their receptor,
// and a hit puts a light and one small ring there, whatever the run is worth.

const note = (id: number, lane: number, time: number): Note => ({ id, time, beat: time / 500, lane, direction: DIRECTIONS[lane]!, type: 'tap', quant: 4 });
const frame = (over: Partial<PlayfieldFrame> = {}): PlayfieldFrame => ({
  songTime: 0, beat: -1, time: 0, dt: 1 / 60, cmod: 640, rate: 1, notes: [], runtime: () => ({ resolved: false }), held: [false, false, false, false], combo: 0, ...over,
});
type Inner = {
  notes: THREE.InstancedMesh;
  receptors: { root: THREE.Group; mat: THREE.ShaderMaterial }[];
  bursts: { x: number; y: number; to: number }[];
  pCount: number;
};
const inner = (pf: Playfield) => pf as unknown as Inner;
const light = (pf: Playfield, uniform: 'uPress' | 'uFlash') => inner(pf).receptors.map((r) => r.mat.uniforms[uniform]!.value as number);

describe('a note lands on its receptor', () => {
  // Classic at 16:9: 7.5 units high, seen from 21.3 away through a 20° lens (render/stage.ts)
  const D = 7.5 / 2 / Math.tan(THREE.MathUtils.degToRad(10));
  it.each([['Upscroll', false, 2.9], ['Downscroll', true, -2.9]] as const)('%s: at its time, seen from the camera, it is centered on the outline within half a pixel', (_, down, groupY) => {
    const pf = new Playfield();
    pf.setPerspective('flat', down);
    pf.group.position.y = groupY;
    pf.squareUp(1 - NOTE_HEIGHT / D, -groupY);
    pf.update(frame({ songTime: 1000, notes: [0, 1, 2, 3].map((l) => note(l, l, 1000)) }));
    pf.group.updateMatrixWorld(true);
    const camera = new THREE.PerspectiveCamera(20, 16 / 9, 0.1, 100);
    camera.position.z = D;
    camera.updateMatrixWorld();
    const px = (v: THREE.Vector3) => v.project(camera).multiply(new THREE.Vector3(800, 450, 0));
    for (let lane = 0; lane < 4; lane++) {
      const m = new THREE.Matrix4();
      inner(pf).notes.getMatrixAt(lane, m);
      const at = new THREE.Vector3().setFromMatrixPosition(m);
      at.z = NOTE_HEIGHT;
      const seen = px(at.applyMatrix4(inner(pf).notes.matrixWorld));
      const receptor = px(inner(pf).receptors[lane]!.root.getWorldPosition(new THREE.Vector3()));
      expect(Math.hypot(seen.x - receptor.x, seen.y - receptor.y)).toBeLessThan(0.5);
    }
  });

  it('receptors stand in the middle of their columns', () => {
    inner(new Playfield()).receptors.forEach((r, i) => expect(r.root.position.x).toBeCloseTo((i - 1.5) * LANE_SPACING, 9));
  });
});

describe('what a hit puts on the lanes', () => {
  it('the receptor lights up and one ring stays in its column: no spark, however exact, however long the combo', () => {
    for (const grade of ['marvelous', 'perfect', 'great', 'good', 'boo'] as const) {
      for (let lane = 0; lane < 4; lane++) {
        const pf = new Playfield();
        pf.hit(lane, grade, 0);
        pf.update(frame({ combo: 2000 }));
        expect(inner(pf).bursts).toHaveLength(1);
        expect(inner(pf).bursts[0]).toMatchObject({ x: inner(pf).receptors[lane]!.root.position.x, y: 0 });
        // Drawn at 85 % of its size
        expect(inner(pf).bursts[0]!.to * 0.85).toBeLessThan(LANE_SPACING);
        expect(inner(pf).pCount).toBe(0);
        expect(light(pf, 'uFlash').map((v) => v > 0.5)).toEqual([0, 1, 2, 3].map((l) => l === lane));
      }
    }
  });

  it('a better timing is a brighter receptor, early or late', () => {
    const flash = (offset: number) => {
      const pf = new Playfield();
      pf.hit(0, 'marvelous', offset);
      pf.update(frame({ dt: 1e-4 }));
      return light(pf, 'uFlash')[0]!;
    };
    expect(flash(0)).toBeGreaterThan(flash(40) * 1.15);
    expect(flash(-40)).toBe(flash(40));
  });

  it('a freeze gives no spark while it is held, and one ring at its end', () => {
    const pf = new Playfield();
    const hold: Note = { ...note(9, 1, 0), type: 'hold', endTime: 2000, endBeat: 4 };
    for (let i = 0; i < 30; i++) pf.update(frame({ songTime: 1900, notes: [hold], held: [false, true, false, false], runtime: () => ({ resolved: false, grade: 'marvelous', hold: { active: true } }) as never }));
    expect([inner(pf).bursts.length, inner(pf).pCount]).toEqual([0, 0]);
    pf.holdDone(1, true);
    pf.holdDone(2, false);
    expect(inner(pf).bursts).toHaveLength(1);
  });

  it('a missed arrow goes on alone, past a receptor that reddens: nothing bursts, nothing flies', () => {
    const pf = new Playfield();
    pf.missed(2);
    pf.update(frame());
    expect(light(pf, 'uFlash').map((v) => v > 0.3)).toEqual([false, false, true, false]);
    expect([inner(pf).bursts.length, inner(pf).pCount]).toEqual([0, 0]);
  });

  it('a key going down lights its receptor in that very frame, and only that one', () => {
    const pf = new Playfield();
    pf.press(2);
    pf.update(frame({ held: [false, false, true, false], dt: 1e-4 }));
    expect(light(pf, 'uPress').map((v) => v > 0.99)).toEqual([false, false, true, false]);
  });
});
