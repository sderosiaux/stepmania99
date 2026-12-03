import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { SilentRing } from '../../../../src/arcade/tempo/ring';

const colors = { idle: '#8b5cff', danger: '#ff3355', core: '#05040d' };
const segments = (r: SilentRing) => (r.group.children as THREE.Mesh[]).filter((m) => m.geometry instanceof THREE.RingGeometry);
const colorOf = (m: THREE.Mesh) => (m.material as THREE.MeshBasicMaterial).color.clone();
/** A segment of each half: angle 0 is on the right */
const right = (r: SilentRing) => segments(r)[0]!;
const left = (r: SilentRing) => segments(r)[16]!;
const settle = (r: SilentRing, seconds: number) => {
  for (let t = 0; t < seconds; t += 1 / 60) r.update(1 / 60);
};

describe('the silent ring', () => {
  it('idles dim, lights when told, and fades back to exactly the same idle glow', () => {
    const r = new SilentRing(colors);
    r.update(1 / 60);
    const idle = colorOf(right(r));
    expect(idle.equals(new THREE.Color(colors.idle).multiplyScalar(0.32))).toBe(true);
    r.flash('#3dffa2', 1);
    r.update(1 / 60);
    expect(colorOf(right(r)).g).toBeGreaterThan(1);
    settle(r, 3);
    expect(colorOf(right(r)).equals(idle)).toBe(true);
    // Idle stays idle: nothing on the ring moves by itself
    settle(r, 2);
    expect(colorOf(right(r)).equals(idle)).toBe(true);
  });

  it('one hand lights its own half', () => {
    const r = new SilentRing(colors);
    r.update(1 / 60);
    const idle = colorOf(left(r));
    r.flash('#ff2bd6', 1, 0);
    r.update(1 / 60);
    expect(colorOf(left(r)).equals(idle)).toBe(false);
    expect(colorOf(right(r)).equals(idle)).toBe(true);
  });

  it('cracks apart in red, ignores lights after that, and comes back whole on reset', () => {
    const r = new SilentRing(colors);
    r.crack(() => 0.5);
    expect(r.isCracked).toBe(true);
    settle(r, 1);
    expect(segments(r).every((m) => m.position.length() > 0)).toBe(true);
    const red = colorOf(right(r));
    expect(red.r).toBeGreaterThan(red.b);
    r.flash('#3dffa2', 1);
    r.update(1 / 60);
    expect(colorOf(right(r)).equals(red)).toBe(true);
    r.reset();
    expect(r.isCracked).toBe(false);
    expect(segments(r).every((m) => m.position.length() === 0 && m.rotation.z === 0)).toBe(true);
  });

  it('a dark lens fills it, the same whatever happens on the ring', () => {
    const r = new SilentRing(colors);
    const core = (r.group.children as THREE.Mesh[]).find((m) => m.geometry instanceof THREE.CircleGeometry)!;
    const mat = core.material as THREE.MeshBasicMaterial;
    expect(segments(r)).toHaveLength(32);
    expect(mat.color.getHexString()).toBe('05040d');
    r.flash('#3dffa2', 1);
    r.crack(() => 0.5);
    settle(r, 1);
    expect(mat.color.getHexString()).toBe('05040d');
    expect(core.position.length()).toBe(0);
  });

  it('dispose takes it out of the stage', () => {
    const stage = new THREE.Group();
    const r = new SilentRing(colors);
    stage.add(r.group);
    r.dispose();
    expect(stage.children).toHaveLength(0);
  });
});
