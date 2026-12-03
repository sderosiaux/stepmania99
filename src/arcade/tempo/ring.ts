import * as THREE from 'three';

// ============================================================================
// Tempo's signature: the silent ring, a neon circle in the stage's overlay
// (rendered with the playfield, under bloom).
//
// It only ever lights up when told to: a click of the intro, a tap's
// judgment, the break, the clear. Between those it decays to a dim idle glow
// and stays there, so in silence nothing on it moves with the beat.
//
// Two halves with their own color: on Three over two the left hand's clock
// shows on the left half, the right hand's on the right. A break cracks the
// ring: its segments drift apart and turn red. Inside, a dark lens keeps the
// backdrop's sun from shining through the count.
// ============================================================================

const SEGMENTS = 32;
/** Ring width, as a share of its radius */
const THICKNESS = 0.06;
/** A light fades by e every this many seconds */
const DECAY_S = 0.22;
const CRACK_S = 0.55;
/** Idle glow: the base color at this brightness */
const IDLE = 0.32;
/** Lights go above 1 so the bloom catches them */
const FLASH_GAIN = 1.5;

export interface RingColors {
  idle: string;
  danger: string;
  /** The dark lens inside the ring: the backdrop's sun sits behind it and would fight the count */
  core: string;
}

/** How much of the backdrop the lens hides */
const CORE_OPACITY = 0.82;

export type RingHalf = 0 | 1;

export class SilentRing {
  readonly group = new THREE.Group();
  private readonly mats: [THREE.MeshBasicMaterial, THREE.MeshBasicMaterial];
  private readonly core: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;
  private readonly segs: { mesh: THREE.Mesh; angle: number; push: number; twist: number }[] = [];
  private readonly idle: THREE.Color;
  private readonly danger: THREE.Color;
  private readonly lights: [THREE.Color, THREE.Color] = [new THREE.Color(), new THREE.Color()];
  private readonly level: [number, number] = [0, 0];
  private readonly tmp = new THREE.Color();
  /** Seconds since the crack; -1 while whole */
  private cracked = -1;

  constructor(colors: RingColors) {
    this.idle = new THREE.Color(colors.idle).multiplyScalar(IDLE);
    this.danger = new THREE.Color(colors.danger);
    const mat = () => new THREE.MeshBasicMaterial({ color: this.idle.clone(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    this.mats = [mat(), mat()];
    // Never lit: it only darkens what is behind the ring
    this.core = new THREE.Mesh(
      new THREE.CircleGeometry(1 - THICKNESS / 2, 64),
      new THREE.MeshBasicMaterial({ color: colors.core, transparent: true, opacity: CORE_OPACITY, depthWrite: false, toneMapped: false })
    );
    this.core.renderOrder = 5;
    this.group.add(this.core);
    const step = (Math.PI * 2) / SEGMENTS;
    for (let i = 0; i < SEGMENTS; i++) {
      const angle = (i + 0.5) * step;
      const geo = new THREE.RingGeometry(1 - THICKNESS / 2, 1 + THICKNESS / 2, 6, 1, i * step, step);
      // Left half: the left hand's (a center angle never sits exactly on the vertical)
      const mesh = new THREE.Mesh(geo, this.mats[Math.cos(angle) < 0 ? 0 : 1]);
      mesh.renderOrder = 6;
      this.group.add(mesh);
      this.segs.push({ mesh, angle, push: 0, twist: 0 });
    }
  }

  /** Center and radius, in world units on the plane z = 0 */
  layout(x: number, y: number, radius: number): void {
    this.group.position.set(x, y, 0);
    this.group.scale.setScalar(radius);
  }

  /** Light the ring (or one half) in `color`; it fades back to idle on its own */
  flash(color: string, strength = 1, half?: RingHalf): void {
    if (this.cracked >= 0) return;
    for (const h of half === undefined ? ([0, 1] as const) : [half]) {
      this.lights[h].set(color);
      this.level[h] = strength;
    }
  }

  crack(random: () => number = Math.random): void {
    if (this.cracked >= 0) return;
    this.cracked = 0;
    for (const s of this.segs) {
      s.push = 0.03 + random() * 0.13;
      s.twist = (random() - 0.5) * 0.5;
    }
  }

  get isCracked(): boolean {
    return this.cracked >= 0;
  }

  /** Whole and idle again */
  reset(): void {
    this.cracked = -1;
    this.level[0] = this.level[1] = 0;
    for (const s of this.segs) {
      s.mesh.position.set(0, 0, 0);
      s.mesh.rotation.z = 0;
    }
    this.mats.forEach((m) => m.color.copy(this.idle));
  }

  /** Once per frame */
  update(dt: number): void {
    if (this.cracked >= 0) {
      this.cracked += dt;
      const e = 1 - (1 - Math.min(1, this.cracked / CRACK_S)) ** 3;
      for (const s of this.segs) {
        s.mesh.position.set(Math.cos(s.angle) * s.push * e, Math.sin(s.angle) * s.push * e - 0.06 * e, 0);
        s.mesh.rotation.z = s.twist * e;
      }
      this.mats.forEach((m) => m.color.copy(this.danger).multiplyScalar(1.3 - 0.5 * e));
      return;
    }
    const fade = Math.exp(-dt / DECAY_S);
    for (const h of [0, 1] as const) {
      this.level[h] *= fade;
      if (this.level[h] < 0.002) this.level[h] = 0;
      this.mats[h].color.copy(this.idle).add(this.tmp.copy(this.lights[h]).multiplyScalar(this.level[h] * FLASH_GAIN));
    }
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const s of this.segs) s.mesh.geometry.dispose();
    this.mats.forEach((m) => m.dispose());
    this.core.geometry.dispose();
    this.core.material.dispose();
  }
}
