import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';

// What the player times against never moves. A song throws everything it has at the stage, and the receptors,
// the lanes and the place of a note at a given time stay on the same pixels, frame after frame.
// The real stage, field and skyline; only the GPU is a stand-in.

vi.mock('three', async (original) => ({
  ...(await original<typeof import('three')>()),
  WebGLRenderer: class {
    toneMapping = 0;
    setPixelRatio() {}
    setSize() {}
  },
}));
vi.mock('three/examples/jsm/postprocessing/EffectComposer.js', () => ({ EffectComposer: class { addPass() {} setPixelRatio() {} setSize() {} render() {} } }));
vi.mock('three/examples/jsm/postprocessing/RenderPass.js', () => ({ RenderPass: class {} }));
vi.mock('three/examples/jsm/postprocessing/UnrealBloomPass.js', () => ({ UnrealBloomPass: class { resolution = new THREE.Vector2(); } }));
vi.mock('three/examples/jsm/postprocessing/OutputPass.js', () => ({ OutputPass: class {} }));

import { Stage } from '../../../src/render/stage';
import { DIRECTIONS, type Note } from '../../../src/types';

interface Inner {
  camera: THREE.PerspectiveCamera;
  background: { material: THREE.ShaderMaterial };
  playfield: { receptors: { root: THREE.Group }[]; lanePanel: THREE.Mesh; notes: THREE.InstancedMesh };
}
const note = (id: number, time: number): Note => ({ id, time, beat: time / 500, lane: id % 4, direction: DIRECTIONS[id % 4]!, type: 'tap', quant: 4 });
/** On the receptors, and on their way */
const NOTES = Array.from({ length: 8 }, (_, i) => note(i, i < 4 ? 1000 : 1400));

describe('nothing the player times against ever moves', () => {
  const setup = (view: 'flat' | 'tilted', scroll: 'up' | 'down' = 'up', free = false) => {
    const stage = new Stage(document.createElement('canvas'));
    const inner = stage as unknown as Inner;
    stage.setPerspective(view, free, scroll);
    const shift = () => inner.background.material.uniforms.uShift!.value as THREE.Vector3;
    /** Screen pixels of the corners of every receptor, of the lanes, and of the eight arrows */
    const seen = (): number[] => {
      const pf = inner.playfield;
      stage.playfield.group.updateMatrixWorld(true);
      inner.camera.updateMatrixWorld();
      const out: number[] = [];
      const corners = (m: THREE.Matrix4) => {
        for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) {
          const v = new THREE.Vector3(x, y, 0).applyMatrix4(m).project(inner.camera);
          out.push((v.x + 1) * 800, (1 - v.y) * 450);
        }
      };
      for (const r of pf.receptors) corners(r.root.matrixWorld);
      corners(pf.lanePanel.matrixWorld);
      for (let i = 0; i < NOTES.length; i++) {
        const m = new THREE.Matrix4();
        pf.notes.getMatrixAt(i, m);
        corners(m.premultiply(pf.notes.matrixWorld));
      }
      return out;
    };
    /** Beat, combo and speed go on while the song time stands still, so an arrow has one place to be */
    let time = 0;
    const frame = (combo: number, held = [false, false, false, false]) => {
      time += 1 / 60;
      stage.background.update({ width: 800, height: 450, time, beat: time * 2, energy: Math.min(1, combo), danger: Math.min(1, combo), dt: 1 / 60, speed: Math.min(1, combo), combo });
      stage.playfield.update({ songTime: 1000, beat: time * 2, time, dt: 1 / 60, cmod: 500, rate: 1, notes: NOTES, runtime: () => ({ resolved: false }), held, combo });
      stage.render(1 / 60);
    };
    return { stage, seen, frame, shift };
  };

  it.each([['Classic', 'flat', 'up'], ['Downscroll', 'flat', 'down'], ['Highway', 'tilted', 'up']] as const)('%s: presses, hits, misses, mines, shocks, a full combo', (_, view, scroll) => {
    const { stage, seen, frame, shift } = setup(view, scroll);
    const pf = stage.playfield;
    frame(0);
    const rest = seen();
    const storm: [string, () => void][] = [
      ...[0, 1, 2, 3].flatMap((l): [string, () => void][] => [
        ['press', () => pf.press(l)],
        ['hit', () => pf.hit(l, 'marvelous', 0)],
        ['miss', () => pf.missed(l)],
        ['freeze', () => pf.holdDone(l, true)],
        ['mine', () => pf.mine(l)],
      ]),
      ['shock', () => stage.shake(1)],
      ['milestone', () => stage.background.crest()],
      ['full combo', () => pf.fireworks('#fff')],
    ];
    let shaken = 0;
    for (const [name, happens] of storm) {
      happens();
      for (let i = 0; i < 12; i++) {
        frame(900, [i < 6, false, i < 3, false]);
        expect(seen(), `${name}, frame ${i}`).toEqual(rest);
        shaken = Math.max(shaken, Math.abs(shift().x), Math.abs(shift().y));
      }
    }
    // The shock was there: the city took it
    expect(shaken).toBeGreaterThan(0.01);
  });

  it.each([['up', 1600, 900], ['down', 1600, 900], ['up', 700, 1200]] as const)('an arrow comes on the screen when hidden practice thinks it does (scroll %s, %i x %i)', (scroll, width, height) => {
    const canvas = document.createElement('canvas');
    Object.defineProperties(canvas, { clientWidth: { value: width }, clientHeight: { value: height } });
    const stage = new Stage(canvas);
    stage.setPerspective('flat', false, scroll);
    const { notes } = (stage as unknown as Inner).playfield;
    /** Is its center on the screen this long before its time? */
    const inSight = (ms: number) => {
      stage.playfield.update({ songTime: 1000 - ms, beat: -1, time: 0, dt: 0.01, cmod: 750, rate: 1, notes: [note(0, 1000)], runtime: () => ({ resolved: false }), held: [false, false, false, false], combo: 0 });
      const m = new THREE.Matrix4();
      notes.getMatrixAt(0, m);
      const [, y] = stage.worldToScreen(0, m.elements[13]!);
      return notes.count === 1 && y >= 0 && y <= 1;
    };
    const ms = stage.inSightMs(750);
    expect([inSight(ms + 3), inSight(ms - 3)]).toEqual([false, true]);
  });

  it('in the arcade’s own field too', () => {
    const { stage, frame } = setup('flat', 'up', true);
    const at = stage.worldToScreen(1, 1);
    stage.shake(0.6);
    for (let i = 0; i < 20; i++) {
      frame(0);
      expect(stage.worldToScreen(1, 1)).toEqual(at);
    }
  });
});
