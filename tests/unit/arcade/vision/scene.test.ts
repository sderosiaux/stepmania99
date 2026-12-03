import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { ARROW_SCALE, VisionScene, sceneShows, seeded, type VisionColors } from '../../../../src/arcade/vision/scene';
import { DISTRACTORS, levelOf, planTrial, sidePoint, type TrialPlan, type VisionView } from '../../../../src/arcade/vision/rules';

const COLORS: VisionColors = { stimulus: '#ffffff', lane: ['#ff0000', '#00ff00', '#0000ff', '#ffff00'], success: '#00ff00', danger: '#ff0000', dim: '#555555', dot: '#999999', field: '#000000' };
const plan = (over: Partial<TrialPlan> = {}): TrialPlan => ({ fixationMs: 600, direction: 1, side: 2, distractors: [], maskSeed: 42, ...over });

function setup() {
  const scene = new VisionScene(COLORS);
  scene.setArea(16, 9);
  return { scene, shows: () => sceneShows(scene.group) };
}

describe('Vision scene', () => {
  it('every object is in the group from the start, shown or not: shaders build before the first trial', () => {
    const { scene, shows } = setup();
    expect(scene.group.children.length).toBe(1 + 1 + 1 + 4 + 1 + 3);
    expect(scene.draw({ kind: 'end' }, null, 0)).toEqual([{ lane: 0, x: 0, y: 0, scale: 1e-4 }]);
    expect(shows()).toEqual({ dot: false, star: null, distractors: 0, markers: 0, fragments: [], field: 0 });
    // Nothing is ever culled or made invisible: a hidden object is shrunk, still drawn
    scene.group.traverse((o) => {
      expect(o.visible).toBe(true);
      if (o !== scene.group) expect(o.frustumCulled).toBe(false);
    });
  });

  it('fixation: the dot only, and a speck of an arrow keeps the note shader in every frame', () => {
    const { scene, shows } = setup();
    const arrows = scene.draw({ kind: 'fixation', plan: plan() }, 2.7, 0);
    expect(arrows).toHaveLength(1);
    expect(arrows[0]!.scale).toBeLessThan(0.001);
    expect(shows()).toMatchObject({ dot: true, star: null, distractors: 0, fragments: [] });
  });

  it('stimulus: a white center arrow, never a lane color, and a white star where its key points', () => {
    const { scene, shows } = setup();
    for (let side = 0; side < 4; side++) {
      const arrows = scene.draw({ kind: 'stimulus', plan: plan({ direction: 3, side }) }, 2.7, 0);
      expect(arrows).toEqual([{ lane: 3, x: 0, y: 0, scale: ARROW_SCALE, color: '#ffffff' }]);
      const s = shows();
      expect(s.dot).toBe(false);
      expect(s.star).toEqual({ ...sidePoint(side, 2.7), color: '#ffffff' });
    }
  });

  it('level 1 stimulus: the arrow, no star', () => {
    const { scene, shows } = setup();
    scene.draw({ kind: 'stimulus', plan: plan({ side: null }) }, null, 0);
    expect(shows().star).toBeNull();
  });

  it('clutter: 16 dim shapes around the ring with the star', () => {
    const { scene, shows } = setup();
    const p = planTrial(levelOf(3), seeded(3));
    scene.draw({ kind: 'stimulus', plan: p }, 2.7, 0);
    const s = shows();
    expect(s.distractors).toBe(DISTRACTORS);
    expect(s.star).not.toBeNull();
  });

  it('mask: fragments over the center and the four sides, covering where the stimulus was, flying out a little', () => {
    const { scene, shows } = setup();
    const view = (since: number): VisionView => ({ kind: 'mask', plan: plan(), since });
    scene.draw(view(0), 2.7, 0);
    const first = shows();
    expect(first.star).toBeNull();
    expect(first.fragments).toHaveLength(5 * 18);
    const centers = [{ x: 0, y: 0 }, ...[0, 1, 2, 3].map((s) => sidePoint(s, 2.7))];
    for (const c of centers) {
      const near = first.fragments.filter((f) => Math.hypot(f.x - c.x, f.y - c.y) <= 0.32 + 1e-9);
      expect(near).toHaveLength(18);
    }
    // 200 ms later the burst has spread, never past 1.35 × its first radius
    scene.draw(view(0), 2.7, 200);
    const last = shows();
    expect(last.fragments).toHaveLength(5 * 18);
    for (const c of centers) expect(last.fragments.filter((f) => Math.hypot(f.x - c.x, f.y - c.y) <= 0.32 * 1.35 + 1e-9)).toHaveLength(18);
    expect(last.fragments).not.toEqual(first.fragments);
  });

  it('level 1 mask: the center only', () => {
    const { scene, shows } = setup();
    scene.draw({ kind: 'mask', plan: plan({ side: null }), since: 0 }, null, 0);
    expect(shows().fragments).toHaveLength(18);
  });

  it('a new pattern every trial seed, the same one for the same seed', () => {
    const { scene, shows } = setup();
    scene.draw({ kind: 'mask', plan: plan({ maskSeed: 1 }), since: 0 }, 2.7, 0);
    const a = shows().fragments;
    scene.draw({ kind: 'mask', plan: plan({ maskSeed: 2 }), since: 0 }, 2.7, 0);
    expect(shows().fragments).not.toEqual(a);
    scene.draw({ kind: 'mask', plan: plan({ maskSeed: 1 }), since: 0 }, 2.7, 0);
    expect(shows().fragments).toEqual(a);
  });

  it('the mask pattern is built during the fixation, not on the mask frame', () => {
    const { scene } = setup();
    const masks = [0, 1, 2].map((i) => scene.group.getObjectByName(`vision-mask-${i}`) as THREE.InstancedMesh);
    const versions = () => masks.map((m) => m.instanceColor!.version);
    const before = versions();
    scene.draw({ kind: 'fixation', plan: plan({ maskSeed: 7 }) }, 2.7, 0);
    const afterFixation = versions();
    expect(afterFixation).not.toEqual(before);
    scene.draw({ kind: 'mask', plan: plan({ maskSeed: 7 }), since: 10 }, 2.7, 10);
    expect(versions()).toEqual(afterFixation);
  });

  it('the edge question shows the four places, the center question none', () => {
    const { scene, shows } = setup();
    scene.draw({ kind: 'answer', plan: plan(), ask: 'center' }, 2.7, 0);
    expect(shows().markers).toBe(0);
    scene.draw({ kind: 'answer', plan: plan(), ask: 'edge' }, 2.7, 0);
    expect(shows().markers).toBe(4);
  });

  it('feedback: the true arrow and star, green when right, red when wrong', () => {
    const { scene, shows } = setup();
    const arrows = scene.draw({ kind: 'feedback', plan: plan({ direction: 0, side: 1 }), center: false, edge: true, since: 0 }, 2.7, 0);
    expect(arrows).toEqual([{ lane: 0, x: 0, y: 0, scale: ARROW_SCALE, color: COLORS.danger }]);
    expect(shows().star).toEqual({ ...sidePoint(1, 2.7), color: COLORS.success });
  });

  it('the field fades in over 250 ms once an attempt draws, then stays; gone at the end', () => {
    const { scene, shows } = setup();
    scene.draw({ kind: 'measure' }, null, 1000);
    expect(shows().field).toBe(0);
    scene.draw({ kind: 'measure' }, null, 1125);
    expect(shows().field).toBeCloseTo(0.5, 9);
    scene.draw({ kind: 'measure' }, null, 1250);
    expect(shows().field).toBe(1);
    scene.draw({ kind: 'stimulus', plan: plan() }, 2.7, 5000);
    expect(shows().field).toBe(1);
    scene.draw({ kind: 'end' }, null, 5001);
    expect(shows().field).toBe(0);
  });

  it('dispose leaves the overlay and frees every geometry and material', () => {
    const { scene } = setup();
    const overlay = new THREE.Group();
    overlay.add(scene.group);
    const disposed: unknown[] = [];
    scene.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) vi.spyOn(mesh.geometry, 'dispose').mockImplementation(() => disposed.push(mesh.geometry));
      if (mesh.material) vi.spyOn(mesh.material as THREE.Material, 'dispose').mockImplementation(() => disposed.push(mesh.material));
      if (o instanceof THREE.InstancedMesh) vi.spyOn(o, 'dispose').mockImplementation(() => (disposed.push(o), o));
    });
    scene.dispose();
    expect(overlay.children).toHaveLength(0);
    expect(scene.group.children).toHaveLength(0);
    // 11 geometries; 5 materials (field, dot, star, the dim one of shapes and markers, the mask's); 8 instanced meshes
    expect(disposed).toHaveLength(11 + 5 + 8);
  });
});
