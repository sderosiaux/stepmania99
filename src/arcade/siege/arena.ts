import * as THREE from 'three';
import type { Palette } from '../../render/theme';
import { INNER_QUARTER, SIDE_DIR, SLOW_FIELD_SPAN, radiusAt, type Arena } from './rules';

// ============================================================================
// Siege's signature element, in stage.overlay: the core at the center of the
// cross. The ring's fill is the core's life, a thin arc around it is the XP to
// the next level, and four gates (arrow outlines, like receptors) mark where
// each side's enemies must be hit. Enemies themselves are the playfield's free
// arrows; what free arrows can't draw lives here too: hold tails, mines
// (friendly satellites), turrets, the Shockwave ring, and marks on each axis
// where Slow Field starts and where a Shockwave reaches.
//
// Gates are outlines drawn behind the enemies: a free arrow at the same place
// would share its depth with the enemy landing on it and flicker.
//
// Everything is in world units on the plane z = 0 (the free layout), additive
// so the bloom pass lights it like the rest of the neon. dispose() takes it all
// off the stage.
// ============================================================================

const vertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/**
 * A band between two radii, filled clockwise from the top up to uFill. Normal blending: the ring
 * keeps its color over the background's bright sun instead of adding up to white
 */
const arcFragment = /* glsl */ `
varying vec2 vUv;
uniform float uSize;
uniform float uInner;
uniform float uOuter;
uniform float uFill;
uniform vec3 uColor;
uniform vec3 uEmpty;
uniform float uEmptyAlpha;
uniform vec3 uFlashColor;
uniform float uFlash;
void main() {
  vec2 p = (vUv * 2.0 - 1.0) * uSize;
  float r = length(p);
  float soft = 0.012;
  float band = smoothstep(uInner - soft, uInner + soft, r) * (1.0 - smoothstep(uOuter - soft, uOuter + soft, r));
  if (band <= 0.0) discard;
  float a = atan(p.x, p.y);
  float f = (a < 0.0 ? a + 6.2831853 : a) / 6.2831853;
  float on = step(f, uFill) * step(0.0005, uFill);
  vec3 col = mix(uEmpty, uColor, on);
  col = mix(col, uFlashColor, uFlash);
  gl_FragColor = vec4(col, band * mix(uEmptyAlpha, 1.0, max(on, uFlash)));
}
`;

/** The core's glow: a soft disc that breathes with the beat */
const glowFragment = /* glsl */ `
varying vec2 vUv;
uniform vec3 uColor;
uniform float uIntensity;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float a = exp(-r * r * 3.5) * (1.0 - smoothstep(0.75, 1.0, r));
  gl_FragColor = vec4(uColor * a * uIntensity, 1.0);
}
`;

/**
 * The dark ground under the cross, as the lane panel is under the lanes: a disc under the core and a
 * band along each axis, soft on its sides and fading at the screen edge, so enemies and gates read
 * over a bright background. One quad over the whole plane: overlapping pieces would darken twice
 */
const backingFragment = /* glsl */ `
varying vec2 vUv;
uniform vec3 uColor;
uniform float uAlpha;
uniform vec2 uHalf;
uniform float uWidth;
uniform float uDisc;
void main() {
  vec2 p = (vUv * 2.0 - 1.0) * uHalf;
  float w = uWidth * 0.5;
  float h = (1.0 - smoothstep(w * 0.5, w, abs(p.y))) * (1.0 - smoothstep(0.75, 1.0, abs(p.x) / uHalf.x));
  float v = (1.0 - smoothstep(w * 0.5, w, abs(p.x))) * (1.0 - smoothstep(0.75, 1.0, abs(p.y) / uHalf.y));
  float d = 1.0 - smoothstep(uDisc * 0.8, uDisc, length(p));
  gl_FragColor = vec4(uColor, uAlpha * max(d, max(h, v)));
}
`;

/** The playfield's arrow silhouette (pointing up, unit box), scaled as its notes are: a gate is the outline of an enemy */
const ARROW_POINTS: readonly (readonly [number, number])[] = [
  [0, 0.5],
  [0.5, 0.02],
  [0.5, -0.16],
  [0.36, -0.16],
  [0.15, 0.05],
  [0.15, -0.5],
  [-0.15, -0.5],
  [-0.15, 0.05],
  [-0.36, -0.16],
  [-0.5, -0.16],
  [-0.5, 0.02],
];
const NOTE_SHAPE_SCALE = 0.86;
/** Arrow rotation per lane, as on the playfield: ← ↓ ↑ → */
const LANE_ROT = [Math.PI / 2, Math.PI, 0, -Math.PI / 2];

/** The polygon moved inward by `w` along every edge: an outline of even width */
function inset(points: readonly THREE.Vector2[], w: number): THREE.Vector2[] {
  const n = points.length;
  const area = points.reduce((a, p, i) => a + p.x * points[(i + 1) % n]!.y - points[(i + 1) % n]!.x * p.y, 0);
  // Inward normal: left of each edge for a counter-clockwise outline, right for a clockwise one
  const side = area > 0 ? 1 : -1;
  const lines = points.map((p, i) => {
    const q = points[(i + 1) % n]!;
    const d = new THREE.Vector2().subVectors(q, p).normalize();
    return { p: new THREE.Vector2(p.x - d.y * w * side, p.y + d.x * w * side), d };
  });
  return lines.map((b, i) => {
    const a = lines[(i + n - 1) % n]!;
    const cross = a.d.x * b.d.y - a.d.y * b.d.x;
    if (Math.abs(cross) < 1e-9) return b.p.clone();
    const t = ((b.p.x - a.p.x) * b.d.y - (b.p.y - a.p.y) * b.d.x) / cross;
    return new THREE.Vector2(a.p.x + a.d.x * t, a.p.y + a.d.y * t);
  });
}

function gateGeometry(): THREE.ShapeGeometry {
  const outline = ARROW_POINTS.map(([x, y]) => new THREE.Vector2(x * (NOTE_SHAPE_SCALE + 0.06), y * (NOTE_SHAPE_SCALE + 0.06)));
  const shape = new THREE.Shape(outline);
  shape.holes.push(new THREE.Path(inset(outline, 0.065)));
  return new THREE.ShapeGeometry(shape);
}

const CORE_BAND = 0.12;
const XP_GAP = 0.06;
const XP_BAND = 0.045;
const TAIL_WIDTH = 0.42;
const MAX_TAILS = 48;
const MAX_SATELLITES = 32;
const SHOCK_S = 0.45;

export interface ArenaTail {
  lane: number;
  /** Radii (from the center) of the tail's two ends */
  from: number;
  to: number;
  roll: boolean;
  /** live: coming; held: head hit, key down; dead: dropped or missed */
  state: 'live' | 'held' | 'dead';
}

export interface ArenaFrame {
  arena: Arena;
  /** Seconds, for animations */
  time: number;
  dt: number;
  /** core / core max */
  coreShare: number;
  /** Share of the current level's XP */
  xpShare: number;
  /** 0..1 on the beat */
  pulse: number;
  tails: readonly ArenaTail[];
  satellites: readonly { x: number; y: number }[];
  /** Sides with a turret on guard */
  turrets: readonly number[];
  slowField: number;
  /** A Shockwave charge is ready: show how far it reaches */
  charged: boolean;
  /** Free-arrow scale of an enemy: a gate is its outline */
  enemyScale: number;
}

const additive = (color: THREE.ColorRepresentation, opacity = 1) =>
  new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending });

const shader = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, blending: THREE.Blending = THREE.AdditiveBlending) =>
  new THREE.ShaderMaterial({ vertexShader: vertex, fragmentShader, uniforms, transparent: true, depthWrite: false, blending });

/** Normal blending: a gate keeps its lane color over a bright background instead of washing to white */
const solid = (color: THREE.ColorRepresentation, opacity = 1) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false });

const BACKING_ALPHA = 0.6;
const BACKING_WIDTH = 1.3;

export class SiegeArena {
  readonly root = new THREE.Group();
  private readonly ring: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly xp: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly glow: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly backing: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private readonly tails: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] = [];
  private readonly satellites: THREE.Group[] = [];
  private readonly turrets: THREE.Mesh<THREE.ConeGeometry, THREE.MeshBasicMaterial>[] = [];
  private readonly gates: THREE.Mesh<THREE.ShapeGeometry, THREE.MeshBasicMaterial>[] = [];
  /** 1 when a side's key goes down, fading */
  private readonly pressed = [0, 0, 0, 0];
  private readonly slowMarks: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] = [];
  private readonly shockMarks: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] = [];
  private readonly shock: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  private readonly tmp = new THREE.Color();
  private readonly coreColor: THREE.Color;
  private readonly dangerColor: THREE.Color;
  private xpFlash = 0;
  private hurtFlash = 0;
  private healFlash = 0;
  private shockAt = -Infinity;
  private readonly turretKick = [0, 0, 0, 0];
  private time = 0;
  private disposed = false;

  /** `calm`: Focus and Night effects, no glow behind the core (the ring, the arcs and the gates stay) */
  constructor(
    private readonly parent: THREE.Group,
    private readonly palette: Palette,
    private readonly calm = false
  ) {
    this.coreColor = new THREE.Color(palette.accent.cyan);
    this.dangerColor = new THREE.Color(palette.accent.danger);
    const plane = () => new THREE.PlaneGeometry(2, 2);
    this.backing = new THREE.Mesh(
      plane(),
      shader(
        backingFragment,
        {
          uColor: { value: new THREE.Color(palette.bg.void) },
          uAlpha: { value: BACKING_ALPHA },
          uHalf: { value: new THREE.Vector2(1, 1) },
          uWidth: { value: BACKING_WIDTH },
          uDisc: { value: 1 },
        },
        THREE.NormalBlending
      )
    );
    this.backing.position.z = -0.2;
    this.backing.renderOrder = -1;
    this.root.add(this.backing);

    this.glow = new THREE.Mesh(plane(), shader(glowFragment, { uColor: { value: this.coreColor.clone() }, uIntensity: { value: 0.5 } }));
    this.glow.renderOrder = 1;
    this.ring = new THREE.Mesh(
      plane(),
      shader(
        arcFragment,
        {
          uSize: { value: 1 },
          uInner: { value: 0.8 },
          uOuter: { value: 1 },
          uFill: { value: 0.5 },
          uColor: { value: this.coreColor.clone() },
          uEmpty: { value: new THREE.Color(palette.accent.violet) },
          uEmptyAlpha: { value: 0.4 },
          uFlashColor: { value: new THREE.Color(palette.text.primary) },
          uFlash: { value: 0 },
        },
        THREE.NormalBlending
      )
    );
    this.ring.renderOrder = 2;
    this.xp = new THREE.Mesh(
      plane(),
      shader(
        arcFragment,
        {
          uSize: { value: 1 },
          uInner: { value: 0.9 },
          uOuter: { value: 1 },
          uFill: { value: 0 },
          uColor: { value: new THREE.Color(palette.accent.gold) },
          uEmpty: { value: new THREE.Color(palette.accent.violet) },
          uEmptyAlpha: { value: 0.25 },
          uFlashColor: { value: new THREE.Color(palette.text.primary) },
          uFlash: { value: 0 },
        },
        THREE.NormalBlending
      )
    );
    this.xp.renderOrder = 2;
    this.root.add(this.glow, this.ring, this.xp);

    for (let i = 0; i < MAX_TAILS; i++) {
      const tail = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), additive(palette.hold.body, 0.6));
      tail.position.z = -0.02;
      tail.visible = false;
      this.tails.push(tail);
      this.root.add(tail);
    }
    for (let i = 0; i < MAX_SATELLITES; i++) {
      const sat = new THREE.Group();
      const body = new THREE.Mesh(new THREE.OctahedronGeometry(0.2), new THREE.MeshBasicMaterial({ color: palette.mine }));
      const halo = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.022, 6, 32), additive(palette.text.secondary, 0.9));
      halo.rotation.x = 1.1;
      sat.add(body, halo);
      sat.position.z = 0.1;
      sat.visible = false;
      this.satellites.push(sat);
      this.root.add(sat);
    }
    for (let lane = 0; lane < 4; lane++) {
      const gate = new THREE.Mesh(gateGeometry(), solid(palette.lane[lane]!, 0.5));
      gate.rotation.z = LANE_ROT[lane]!;
      gate.position.z = -0.05;
      this.gates.push(gate);
      this.root.add(gate);
      const turret = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.34, 3), additive(palette.lane[lane]!, 0.95));
      turret.visible = false;
      this.turrets.push(turret);
      const slow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), additive(palette.accent.violet, 0.55));
      const reach = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), additive(palette.text.primary, 0.35));
      slow.visible = reach.visible = false;
      this.slowMarks.push(slow);
      this.shockMarks.push(reach);
      this.root.add(turret, slow, reach);
    }
    this.shock = new THREE.Mesh(new THREE.RingGeometry(0.93, 1, 96), additive(palette.text.primary, 0));
    this.shock.visible = false;
    this.shock.renderOrder = 6;
    this.root.add(this.shock);
    parent.add(this.root);
  }

  setVisible(on: boolean): void {
    this.root.visible = on;
  }

  /** XP arc flashes white */
  levelUp(): void {
    this.xpFlash = 1;
  }

  /** The core takes a hit */
  hurt(): void {
    this.hurtFlash = 1;
  }

  /** Leech: the core drinks */
  heal(): void {
    this.healFlash = 1;
  }

  shockwave(): void {
    this.shockAt = this.time;
  }

  turretFire(lane: number): void {
    this.turretKick[lane] = 1;
  }

  /** A side's key went down: its gate lights up */
  press(lane: number): void {
    this.pressed[lane] = 1;
  }

  update(f: ArenaFrame): void {
    if (this.disposed) return;
    this.time = f.time;
    const decay = (v: number, rate: number) => v * Math.exp(-f.dt * rate);
    this.xpFlash = decay(this.xpFlash, 3);
    this.hurtFlash = decay(this.hurtFlash, 6);
    this.healFlash = decay(this.healFlash, 5);
    const { ring } = f.arena;

    // Dark ground under the cross, over the whole plane
    this.backing.scale.set(f.arena.width / 2, f.arena.height / 2, 1);
    const bu = this.backing.material.uniforms;
    (bu.uHalf!.value as THREE.Vector2).set(f.arena.width / 2, f.arena.height / 2);
    bu.uDisc!.value = ring + 0.5;

    // Core: its band holds the life, danger red under a quarter
    const danger = f.coreShare < 0.25;
    const core = this.tmp.copy(danger ? this.dangerColor : this.coreColor);
    const ringSize = ring + 0.03;
    this.ring.scale.setScalar(ringSize);
    const ru = this.ring.material.uniforms;
    ru.uSize!.value = ringSize;
    ru.uInner!.value = ring - CORE_BAND;
    ru.uOuter!.value = ring;
    ru.uFill!.value = Math.max(0, Math.min(1, f.coreShare));
    (ru.uColor!.value as THREE.Color).copy(core);
    (ru.uFlashColor!.value as THREE.Color).set(this.hurtFlash > this.healFlash ? this.palette.accent.danger : this.palette.accent.success);
    ru.uFlash!.value = Math.max(this.hurtFlash, this.healFlash) * 0.7 + (danger ? 0.25 * (0.5 + 0.5 * Math.sin(f.time * 12)) : 0);

    const xpOuter = ring + XP_GAP + XP_BAND;
    const xpSize = xpOuter + 0.03;
    this.xp.scale.setScalar(xpSize);
    const xu = this.xp.material.uniforms;
    xu.uSize!.value = xpSize;
    xu.uInner!.value = ring + XP_GAP;
    xu.uOuter!.value = xpOuter;
    xu.uFill!.value = Math.max(0, Math.min(1, f.xpShare));
    xu.uFlash!.value = this.xpFlash;

    this.glow.visible = !this.calm;
    this.glow.scale.setScalar(ring * 0.95);
    const gu = this.glow.material.uniforms;
    (gu.uColor!.value as THREE.Color).copy(core).lerp(this.dangerColor, this.hurtFlash);
    gu.uIntensity!.value = 0.32 + 0.22 * f.pulse + 0.6 * this.hurtFlash + 0.4 * this.healFlash;

    // Hold tails, along their axis
    this.tails.forEach((mesh, i) => {
      const t = f.tails[i];
      mesh.visible = !!t;
      if (!t) return;
      const [dx, dy] = SIDE_DIR[t.lane]!;
      const len = Math.max(0.001, t.to - t.from);
      const mid = (t.from + t.to) / 2;
      mesh.position.set(dx * mid, dy * mid, -0.02);
      mesh.scale.set(dx !== 0 ? len : TAIL_WIDTH, dx !== 0 ? TAIL_WIDTH : len, 1);
      const m = mesh.material;
      m.color.set(t.state === 'dead' ? this.palette.hold.dead : t.roll ? this.palette.hold.roll : this.palette.hold.body);
      m.opacity = t.state === 'held' ? 0.95 : t.state === 'live' ? 0.55 : 0.45;
    });

    // Mines: satellites that spin on their way in
    this.satellites.forEach((sat, i) => {
      const s = f.satellites[i];
      sat.visible = !!s;
      if (!s) return;
      sat.position.set(s.x, s.y, 0.1);
      sat.rotation.set(0, f.time * 1.7 + i, f.time * 0.9);
    });

    for (let lane = 0; lane < 4; lane++) {
      const [dx, dy] = SIDE_DIR[lane]!;
      // Gate: an enemy's outline where it must be hit, lit while its key is pressed
      this.pressed[lane] = decay(this.pressed[lane]!, 9);
      const gate = this.gates[lane]!;
      gate.position.set(dx * f.arena.gate, dy * f.arena.gate, -0.05);
      gate.scale.setScalar(f.enemyScale * (1 - 0.1 * this.pressed[lane]!));
      gate.material.opacity = 0.42 + 0.5 * this.pressed[lane]! + 0.12 * f.pulse;
      // Turret: beside the gate, off the enemies' axis, pointing out
      const turret = this.turrets[lane]!;
      this.turretKick[lane] = decay(this.turretKick[lane]!, 10);
      turret.visible = f.turrets.includes(lane);
      const along = f.arena.gate - 0.1;
      const side = 0.62;
      turret.position.set(dx * along - dy * side, dy * along + dx * side, 0.12);
      turret.rotation.z = Math.atan2(dy, dx) - Math.PI / 2;
      turret.scale.setScalar(1 + 0.5 * this.turretKick[lane]!);
      // Axis marks: where Slow Field starts, how far a Shockwave reaches
      this.mark(this.slowMarks[lane]!, lane, radiusAt(lane, SLOW_FIELD_SPAN, f.arena), f.slowField > 0, 0.35 + 0.15 * f.slowField);
      this.mark(this.shockMarks[lane]!, lane, radiusAt(lane, INNER_QUARTER, f.arena), f.charged, 0.25 + 0.15 * Math.sin(f.time * 5));
    }

    // Shockwave: a ring sweeping out from the core
    const k = (f.time - this.shockAt) / SHOCK_S;
    this.shock.visible = k >= 0 && k < 1;
    if (this.shock.visible) {
      const reach = Math.max(f.arena.width, f.arena.height) * 0.32;
      this.shock.scale.setScalar(ring + (reach - ring) * (1 - Math.pow(1 - k, 3)));
      this.shock.material.opacity = 0.9 * (1 - k);
    }
  }

  /** A short bar across the side's axis at radius `r` */
  private mark(mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>, lane: number, r: number, visible: boolean, opacity: number): void {
    mesh.visible = visible;
    if (!visible) return;
    const [dx, dy] = SIDE_DIR[lane]!;
    mesh.position.set(dx * r, dy * r, -0.03);
    mesh.scale.set(dx !== 0 ? 0.05 : 0.95, dx !== 0 ? 0.95 : 0.05, 1);
    mesh.material.opacity = opacity;
  }

  /** Off the stage, GPU memory freed. Safe to call more than once */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.parent.remove(this.root);
    this.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      mesh.geometry?.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat?.dispose();
    });
  }
}
