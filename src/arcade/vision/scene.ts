import * as THREE from 'three';
import type { FreeArrow } from '../../render/playfield';
import { DISTRACTORS, DISTRACTOR_KINDS, LANES, MASK_MS, slotPoint, sidePoint, type VisionView } from './rules';

// ============================================================================
// Vision's WebGL objects, in the stage's overlay: the fixation dot, the star,
// the distractors, the mask burst and the side markers. The center arrow is a
// free arrow of the playfield (returned by draw), white.
//
// During an attempt a dark field covers the world behind them. The screen's
// center sits on the horizon and a ring star at the top would land on the
// sun: without the field, how well a star reads would depend on its side. It
// fades in during the refresh measurement and stays constant through trials.
//
// Stimulus and mask are both drawn here, by the same WebGL render as the
// arrow: a DOM element and the canvas can reach the screen in different
// frames, which would make a display time a lie.
//
// Every object stays in the draw list for the whole time the game is open,
// shrunk to nothing when not shown. Two reasons, both about frame times: a
// shader compiles the first time its object is drawn, which must happen during
// the refresh measurement and not on a stimulus frame; and a frame that draws
// the stimulus then costs the same as the frames around it.
// ============================================================================

/** Center arrow, in lane units (a note is 1): small on purpose */
export const ARROW_SCALE = 0.45;
const STAR_OUTER = 0.23;
const STAR_INNER = 0.095;
const SHAPE = 0.19;
const DOT_RADIUS = 0.045;
/** Mask: fragments per position, scattered over this radius, flying out by BURST of it over MASK_MS */
const FRAGMENTS = 18;
/** FRAGMENTS per position, split over the three fragment kinds */
const FRAGMENTS_PER_KIND = [6, 6, 6];
const MASK_SPREAD = 0.32;
const BURST = 0.35;
const HIDDEN = 1e-4;
/** The dark field: opacity inside the stimulus area, at the screen's corners, and its fade-in */
const FIELD_INNER = 0.97;
const FIELD_OUTER = 0.85;
const FIELD_FADE_MS = 250;
/** Five mask positions: the center, then each side in lane order */
const POSITIONS = 1 + LANES;

export interface VisionColors {
  /** The stimulus: white, never a lane color (a color would give the direction away) */
  stimulus: string;
  lane: readonly string[];
  success: string;
  danger: string;
  /** Distractors and side markers */
  dim: string;
  dot: string;
  /** The field behind the stimulus area */
  field: string;
}

const fieldVertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/** Even darkness over the stimulus area (radius in screen heights), the world showing a little toward the corners */
const fieldFragment = /* glsl */ `
varying vec2 vUv;
uniform vec3 uColor;
uniform vec2 uSize;
uniform float uAlpha;
void main() {
  float r = length((vUv - 0.5) * uSize) / uSize.y;
  gl_FragColor = vec4(uColor, mix(${FIELD_INNER.toFixed(2)}, ${FIELD_OUTER.toFixed(2)}, smoothstep(0.6, 0.95, r)) * uAlpha);
}
`;

function polygon(points: readonly [number, number][]): THREE.ShapeGeometry {
  const s = new THREE.Shape();
  points.forEach(([x, y], i) => (i === 0 ? s.moveTo(x, y) : s.lineTo(x, y)));
  s.closePath();
  return new THREE.ShapeGeometry(s);
}

function starGeometry(): THREE.ShapeGeometry {
  const pts: [number, number][] = [];
  for (let i = 0; i < 10; i++) {
    const a = Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 ? STAR_INNER : STAR_OUTER;
    pts.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  return polygon(pts);
}

/** One geometry per DISTRACTOR_KINDS entry, about the star's size, none with five points */
function distractorGeometry(kind: (typeof DISTRACTOR_KINDS)[number]): THREE.BufferGeometry {
  const r = SHAPE;
  const w = r * 0.38;
  switch (kind) {
    case 'diamond':
      return polygon([
        [0, r],
        [r * 0.8, 0],
        [0, -r],
        [-r * 0.8, 0],
      ]);
    case 'cross':
      return polygon([
        [-w, r],
        [w, r],
        [w, w],
        [r, w],
        [r, -w],
        [w, -w],
        [w, -r],
        [-w, -r],
        [-w, -w],
        [-r, -w],
        [-r, w],
        [-w, w],
      ]);
    case 'ring':
      return new THREE.RingGeometry(r * 0.55, r * 0.95, 24);
    case 'triangle':
      return polygon([
        [0, r],
        [r * 0.95, -r * 0.7],
        [-r * 0.95, -r * 0.7],
      ]);
  }
}

/** Arrow pieces, for the mask: a head, a stem, a slanted wing */
const FRAGMENT_GEOMETRIES = (): THREE.BufferGeometry[] => [
  polygon([
    [0, 0.15],
    [0.17, -0.03],
    [-0.17, -0.03],
  ]),
  polygon([
    [-0.04, 0.14],
    [0.04, 0.14],
    [0.04, -0.14],
    [-0.04, -0.14],
  ]),
  polygon([
    [-0.15, 0.02],
    [0.13, -0.1],
    [0.15, -0.03],
    [-0.13, 0.09],
  ]),
];

/** Small seeded PRNG (mulberry32): one mask pattern per trial seed */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Fragment {
  kind: number;
  /** Index among that kind's instances */
  index: number;
  position: number;
  dx: number;
  dy: number;
  rot: number;
  spin: number;
  scale: number;
}

/** Opaque and depth-writing: the field (transparent, so drawn after every opaque object) stays behind them by depth, not by draw order */
const basic = (color: string): THREE.MeshBasicMaterial => new THREE.MeshBasicMaterial({ color });

function instanced(geometry: THREE.BufferGeometry, material: THREE.Material, count: number, order: number): THREE.InstancedMesh {
  const m = new THREE.InstancedMesh(geometry, material, count);
  m.frustumCulled = false;
  m.renderOrder = order;
  return m;
}

export class VisionScene {
  readonly group = new THREE.Group();
  private readonly field: THREE.Mesh;
  private readonly fieldMat: THREE.ShaderMaterial;
  /** When the field started fading in; null while no attempt runs */
  private fieldSince: number | null = null;
  private readonly dot: THREE.Mesh;
  private readonly star: THREE.Mesh;
  private readonly starMat: THREE.MeshBasicMaterial;
  private readonly shapes: THREE.InstancedMesh[];
  private readonly fragments: THREE.InstancedMesh[];
  private readonly markers: THREE.InstancedMesh;
  private readonly hidden = new THREE.Matrix4().makeScale(HIDDEN, HIDDEN, HIDDEN);
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly axis = new THREE.Vector3(0, 0, 1);
  private readonly tint: { stimulus: THREE.Color; success: THREE.Color; danger: THREE.Color };
  private pattern: { seed: number; fragments: Fragment[] } | null = null;

  constructor(private readonly colors: VisionColors) {
    this.tint = { stimulus: new THREE.Color(colors.stimulus), success: new THREE.Color(colors.success), danger: new THREE.Color(colors.danger) };

    this.fieldMat = new THREE.ShaderMaterial({
      vertexShader: fieldVertex,
      fragmentShader: fieldFragment,
      uniforms: { uColor: { value: new THREE.Color(colors.field) }, uSize: { value: new THREE.Vector2(1, 1) }, uAlpha: { value: 0 } },
      transparent: true,
      depthWrite: false,
    });
    this.field = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.fieldMat);
    this.field.frustumCulled = false;
    this.field.renderOrder = -10;
    this.field.position.z = -0.2;

    this.dot = new THREE.Mesh(new THREE.CircleGeometry(DOT_RADIUS, 20), basic(colors.dot));
    this.starMat = basic(colors.stimulus);
    this.star = new THREE.Mesh(starGeometry(), this.starMat);
    for (const o of [this.dot, this.star]) {
      o.frustumCulled = false;
      o.renderOrder = 6;
    }

    const dim = basic(colors.dim);
    this.shapes = DISTRACTOR_KINDS.map((k) => instanced(distractorGeometry(k), dim, DISTRACTORS, 6));
    this.markers = instanced(new THREE.RingGeometry(0.25, 0.28, 32), dim, LANES, 6);

    const perKind = (k: number) => POSITIONS * FRAGMENTS_PER_KIND[k]!;
    const fragMat = basic('#ffffff');
    this.fragments = FRAGMENT_GEOMETRIES().map((g, k) => {
      const mesh = instanced(g, fragMat, perKind(k), 7);
      // instanceColor must exist before the first render: adding it later would build a new shader on a mask frame
      for (let i = 0; i < perKind(k); i++) mesh.setColorAt(i, this.tint.stimulus);
      return mesh;
    });

    // Names: what each object is, in a scene inspector and in tests
    this.group.name = 'vision';
    this.field.name = 'vision-field';
    this.dot.name = 'vision-dot';
    this.star.name = 'vision-star';
    this.markers.name = 'vision-markers';
    this.shapes.forEach((m, i) => (m.name = `vision-${DISTRACTOR_KINDS[i]}`));
    this.fragments.forEach((m, i) => (m.name = `vision-mask-${i}`));
    this.group.add(this.field, this.dot, this.star, ...this.shapes, this.markers, ...this.fragments);
    this.hideAll();
  }

  /**
   * Set up this frame's objects for `view`; returns the free arrows for the playfield. `ring`: the
   * ring's radius in world units, null without one; `now`: the frame's time (the mask's burst)
   */
  draw(view: VisionView, ring: number | null, now: number): FreeArrow[] {
    this.hideAll();
    if (view.kind === 'end') this.fieldSince = null;
    else this.fieldSince ??= now;
    this.fieldMat.uniforms.uAlpha!.value = this.fieldSince === null ? 0 : Math.min(1, (now - this.fieldSince) / FIELD_FADE_MS);
    // A speck of an arrow keeps the playfield's note shader built and its draw call in every frame
    let arrows: FreeArrow[] = [{ lane: 0, x: 0, y: 0, scale: HIDDEN }];
    switch (view.kind) {
      case 'measure':
        this.dot.scale.setScalar(1);
        break;
      case 'fixation':
        this.dot.scale.setScalar(1);
        // The mask's pattern and colors go to the GPU now, not on the mask's first frame
        this.patternFor(view.plan.maskSeed);
        break;
      case 'stimulus': {
        const p = view.plan;
        arrows = [{ lane: p.direction, x: 0, y: 0, scale: ARROW_SCALE, color: this.colors.stimulus }];
        if (p.side !== null && ring !== null) this.showStar(sidePoint(p.side, ring), this.tint.stimulus);
        if (ring !== null) {
          const used = this.shapes.map(() => 0);
          for (const d of p.distractors) {
            const { x, y } = slotPoint(d.slot, ring);
            this.shapes[d.kind]!.setMatrixAt(used[d.kind]!++, this.m.makeTranslation(x, y, 0.1));
          }
        }
        break;
      }
      case 'mask':
        this.showMask(view.plan.maskSeed, view.plan.side !== null ? ring : null, Math.min(1, Math.max(0, (now - view.since) / MASK_MS)));
        break;
      case 'answer':
        if (view.ask === 'edge' && ring !== null)
          for (let side = 0; side < LANES; side++) {
            const { x, y } = sidePoint(side, ring);
            this.markers.setMatrixAt(side, this.m.makeTranslation(x, y, 0.1));
          }
        break;
      case 'feedback': {
        const p = view.plan;
        arrows = [{ lane: p.direction, x: 0, y: 0, scale: ARROW_SCALE, color: view.center ? this.colors.success : this.colors.danger }];
        if (p.side !== null && ring !== null && view.edge !== null) this.showStar(sidePoint(p.side, ring), view.edge ? this.tint.success : this.tint.danger);
        break;
      }
      case 'end':
        break;
    }
    for (const mesh of [...this.shapes, ...this.fragments, this.markers]) mesh.instanceMatrix.needsUpdate = true;
    return arrows;
  }

  /** The free layout's visible area, world units: the field covers it */
  setArea(width: number, height: number): void {
    this.field.scale.set(width + 2, height + 2, 1);
    (this.fieldMat.uniforms.uSize!.value as THREE.Vector2).set(width + 2, height + 2);
  }

  dispose(): void {
    this.group.removeFromParent();
    const done = new Set<{ dispose(): void }>();
    this.group.traverse((o) => {
      // Its instance matrices and colors are buffers of the mesh, not of the geometry
      if (o instanceof THREE.InstancedMesh) done.add(o);
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) done.add(mesh.geometry);
      const mat = mesh.material as THREE.Material | undefined;
      if (mat) done.add(mat);
    });
    done.forEach((d) => d.dispose());
    this.group.clear();
  }

  private showStar(at: { x: number; y: number }, color: THREE.Color): void {
    this.star.position.set(at.x, at.y, 0.1);
    this.star.scale.setScalar(1);
    this.starMat.color.copy(color);
  }

  /** Fragments over the center (and each side with a ring), scattered then flying out a little: `k` 0..1 through the mask */
  private showMask(seed: number, ring: number | null, k: number): void {
    const frags = this.patternFor(seed);
    for (const f of frags) {
      if (f.position > 0 && ring === null) continue;
      const base = f.position === 0 ? { x: 0, y: 0 } : sidePoint(f.position - 1, ring!);
      const spread = 1 + BURST * k;
      this.q.setFromAxisAngle(this.axis, f.rot + f.spin * k);
      this.m.compose(this.v.set(base.x + f.dx * spread, base.y + f.dy * spread, 0.3), this.q, this.s.setScalar(f.scale));
      this.fragments[f.kind]!.setMatrixAt(f.index, this.m);
    }
  }

  /** Built once per trial seed, during the fixation */
  private patternFor(seed: number): Fragment[] {
    if (this.pattern?.seed === seed) return this.pattern.fragments;
    const random = seeded(seed);
    const fragments: Fragment[] = [];
    const next = FRAGMENTS_PER_KIND.map(() => 0);
    const c = new THREE.Color();
    for (let position = 0; position < POSITIONS; position++)
      for (let j = 0; j < FRAGMENTS; j++) {
        const kind = j % FRAGMENTS_PER_KIND.length;
        const index = next[kind]!++;
        const r = MASK_SPREAD * Math.sqrt(random());
        const a = random() * Math.PI * 2;
        fragments.push({ kind, index, position, dx: r * Math.cos(a), dy: r * Math.sin(a), rot: random() * Math.PI * 2, spin: (random() - 0.5) * 2, scale: 0.85 + random() * 0.5 });
        this.fragments[kind]!.setColorAt(index, c.set(this.colors.lane[Math.min(LANES - 1, Math.floor(random() * LANES))]!));
      }
    for (const mesh of this.fragments) if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.pattern = { seed, fragments };
    return fragments;
  }

  private hideAll(): void {
    this.dot.scale.setScalar(HIDDEN);
    this.star.scale.setScalar(HIDDEN);
    for (const mesh of [...this.shapes, ...this.fragments, this.markers]) for (let i = 0; i < mesh.count; i++) mesh.setMatrixAt(i, this.hidden);
  }
}

// ----------------------------------------------------------------------------
// What a scene shows right now, read back from its objects (tests, debugging)
// ----------------------------------------------------------------------------

export interface SceneShows {
  dot: boolean;
  star: { x: number; y: number; color: string } | null;
  distractors: number;
  markers: number;
  /** Mask fragments, where they are this frame */
  fragments: { x: number; y: number }[];
  /** The field's opacity, 0..1 of its full darkness */
  field: number;
}

export function sceneShows(group: THREE.Object3D): SceneShows {
  const m = new THREE.Matrix4();
  const s = new THREE.Vector3();
  const on = (o: THREE.Object3D) => o.scale.x > HIDDEN * 10;
  const instances = (mesh: THREE.InstancedMesh) => {
    const out: { x: number; y: number }[] = [];
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, m);
      if (s.setFromMatrixScale(m).x > HIDDEN * 10) out.push({ x: m.elements[12]!, y: m.elements[13]! });
    }
    return out;
  };
  const named = <T extends THREE.Object3D>(name: string) => group.getObjectByName(name) as T;
  const star = named<THREE.Mesh>('vision-star');
  return {
    dot: on(named('vision-dot')),
    star: on(star) ? { x: star.position.x, y: star.position.y, color: `#${(star.material as THREE.MeshBasicMaterial).color.getHexString()}` } : null,
    distractors: DISTRACTOR_KINDS.reduce((n, k) => n + instances(named<THREE.InstancedMesh>(`vision-${k}`)).length, 0),
    markers: instances(named<THREE.InstancedMesh>('vision-markers')).length,
    fragments: [0, 1, 2].flatMap((i) => instances(named<THREE.InstancedMesh>(`vision-mask-${i}`))),
    field: (named<THREE.Mesh>('vision-field').material as THREE.ShaderMaterial).uniforms.uAlpha!.value as number,
  };
}
