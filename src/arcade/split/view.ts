import * as THREE from 'three';
import type { Palette } from '../../render/theme';
import type { FreeArrow } from '../../render/playfield';
import { columnFor, endTimeOf, halfOf, laneOf, swapBlend, swappedAt, type SplitObject, type SwapWindow } from './rules';

// ============================================================================
// Split's objects on the WebGL stage (stage.overlay, free layout: the plane
// z = 0 is the screen): four faint columns, the two orbs on their line, gems
// (diamonds), walls (white neon bars; long walls are bars with a body), the
// sparkles of a catch and the cracks of a hit.
//
// Colors say which key reaches what. A gem takes the lane color of the key
// that puts an orb in its column at its arrival time, so gems that land in a
// Swap already fall in swapped colors; an orb takes the color of the key that
// moved it there. The columns' tint is the announcement: it crosses over
// during the bar before a Swap and back during its last bar. The four arrows
// under the line (playfield free arrows) show, at all times, which key sends
// an orb where. Night mode greys the lanes; shape and place still tell.
// ============================================================================

const MAX_GEMS = 192;
const MAX_BARS = 384;
const MAX_FILLS = 48;
const MAX_SPARKS = 320;
const ORB_RADIUS = 0.3;
/** A missed gem keeps falling, this dim */
const MISSED_FADE = 0.3;
/** Objects fade out over this distance below the line (world units) */
const PAST_FADE = 0.7;
/** A wall's flash after a hit, seconds */
const HIT_FLASH_S = 0.35;

export interface SplitLayout {
  columnX: number[];
  columnWidth: number;
  /** The orbs' line */
  lineY: number;
  /** Objects enter above this and leave below `bottomY` */
  topY: number;
  bottomY: number;
}

/** Four columns centered on the screen, a gap between the halves, the orbs' line near the bottom */
export function splitLayout(area: { width: number; height: number }): SplitLayout {
  const spacing = Math.min(1.5, Math.max(1, (area.width - 2) / 5));
  const gap = spacing * 0.45;
  const inner = gap / 2 + spacing / 2;
  return {
    columnX: [-(inner + spacing), -inner, inner, inner + spacing],
    columnWidth: spacing,
    lineY: -area.height / 2 + 1.45,
    topY: area.height / 2 + 0.6,
    bottomY: -area.height / 2 - 0.8,
  };
}

const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending } as const;

const gemVertex = /* glsl */ `
varying vec3 vN;
varying vec3 vColor;
varying float vFade;
attribute float aFade;
void main() {
  vColor = instanceColor;
  vFade = aFade;
  vN = normalize(normalMatrix * mat3(instanceMatrix) * normal);
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}`;

/** Facets lit from one side and a white rim: a diamond, without a light in the scene */
const gemFragment = /* glsl */ `
varying vec3 vN;
varying vec3 vColor;
varying float vFade;
void main() {
  vec3 n = normalize(vN);
  float facet = 0.45 + 0.75 * max(0.0, dot(n, normalize(vec3(-0.45, 0.6, 0.65))));
  float rim = pow(1.0 - abs(n.z), 3.0);
  gl_FragColor = vec4((vColor * facet + vec3(rim * 0.7)) * vFade, 1.0);
}`;

const glowVertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

/** Round soft glow (orb halo) */
const haloFragment = /* glsl */ `
varying vec2 vUv;
uniform vec3 uColor;
uniform float uAlpha;
void main() {
  float d = length(vUv - 0.5) * 2.0;
  float a = pow(max(0.0, 1.0 - d), 2.2) * uAlpha;
  gl_FragColor = vec4(uColor * a, a);
}`;

/** A column: faint, stronger toward the orbs' line */
const columnFragment = /* glsl */ `
varying vec2 vUv;
uniform vec3 uColor;
uniform float uAlpha;
void main() {
  float edge = smoothstep(0.0, 0.08, vUv.x) * smoothstep(1.0, 0.92, vUv.x);
  float a = uAlpha * (0.25 + 0.75 * pow(1.0 - vUv.y, 2.0)) * (0.35 + 0.65 * edge);
  gl_FragColor = vec4(uColor * a, a);
}`;

const orbVertex = /* glsl */ `
varying vec3 vN;
void main() {
  vN = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

/** A glowing ball: white-hot core, its color toward the rim, red while hurt */
const orbFragment = /* glsl */ `
varying vec3 vN;
uniform vec3 uColor;
uniform vec3 uHurtColor;
uniform float uHurt;
void main() {
  vec3 n = normalize(vN);
  float rim = 1.0 - max(0.0, n.z);
  vec3 c = mix(vec3(1.0), uColor, 0.35 + 0.65 * rim);
  c = mix(c, uHurtColor, uHurt);
  gl_FragColor = vec4(c * (1.1 + 0.4 * rim), 1.0);
}`;

const sparkVertex = /* glsl */ `
attribute vec3 aColor;
attribute float aAlpha;
uniform float uSize;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vColor = aColor;
  vAlpha = aAlpha;
  gl_PointSize = uSize * (0.5 + aAlpha);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const sparkFragment = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = max(0.0, 1.0 - d) * vAlpha;
  gl_FragColor = vec4(vColor * a, a);
}`;

/** Zig-zag cracks from the rim toward the middle, in orb radii; one more per hit taken */
const CRACKS: readonly (readonly [number, number][])[] = [
  [
    [-0.95, 0.3],
    [-0.45, 0.12],
    [-0.3, -0.2],
    [0.05, -0.1],
  ],
  [
    [0.6, 0.78],
    [0.32, 0.35],
    [0.5, 0.05],
    [0.15, -0.15],
  ],
  [
    [0.15, -0.98],
    [0.05, -0.55],
    [-0.25, -0.45],
    [-0.1, 0.05],
  ],
];

/** Thin quads along a polyline (WebGL lines are 1 px whatever their width) */
function crackGeometry(points: readonly [number, number][], width: number): THREE.BufferGeometry {
  const pos: number[] = [];
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1]!;
    const [bx, by] = points[i]!;
    const len = Math.hypot(bx - ax, by - ay) || 1;
    const nx = (-(by - ay) / len) * width;
    const ny = ((bx - ax) / len) * width;
    pos.push(ax + nx, ay + ny, 0, ax - nx, ay - ny, 0, bx + nx, by + ny, 0, bx + nx, by + ny, 0, ax - nx, ay - ny, 0, bx - nx, by - ny, 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

interface Orb {
  root: THREE.Group;
  core: THREE.ShaderMaterial;
  halo: THREE.ShaderMaterial;
  cracks: THREE.Mesh[];
  x: number;
  hurt: number;
  /** A catch makes it swell for a moment */
  pop: number;
}

type ObjectState = { kind: 'caught' } | { kind: 'missed' } | { kind: 'hit'; at: number } | { kind: 'dodged' };

export interface SplitViewFrame {
  /** Song ms, offset applied; frozen while paused */
  songNow: number;
  beat: number;
  /** Seconds, for idle motion */
  time: number;
  dt: number;
  /** World units per song ms */
  speed: number;
  objects: readonly SplitObject[];
  swaps: readonly SwapWindow[];
  /** Each orb's column */
  orbs: readonly [number, number];
}

export class SplitView {
  readonly group = new THREE.Group();
  private layout: SplitLayout;
  private readonly states = new Map<number, ObjectState>();
  private readonly columns: THREE.ShaderMaterial[] = [];
  private readonly columnMeshes: THREE.Mesh[] = [];
  private readonly sockets: THREE.MeshBasicMaterial[] = [];
  private readonly socketMeshes: THREE.Mesh[] = [];
  private readonly orbs: Orb[] = [];
  private readonly gems: THREE.InstancedMesh;
  private readonly gemFade: THREE.InstancedBufferAttribute;
  private readonly bars: THREE.InstancedMesh;
  private readonly fills: THREE.InstancedMesh;
  private readonly sparks: THREE.Points;
  private readonly sPos = new Float32Array(MAX_SPARKS * 3);
  private readonly sVel = new Float32Array(MAX_SPARKS * 2);
  private readonly sCol = new Float32Array(MAX_SPARKS * 3);
  private readonly sAlpha = new Float32Array(MAX_SPARKS);
  private readonly sLife = new Float32Array(MAX_SPARKS);
  private sNext = 0;
  private readonly arrowX: number[];
  private longest = 0;
  private time = 0;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly c = new THREE.Color();
  private readonly c2 = new THREE.Color();
  private readonly spinAxis = new THREE.Vector3(0, 1, 0);

  constructor(
    area: { width: number; height: number },
    private readonly palette: Palette,
    /** Full effects: sparkles. Focus and Night keep the field bare */
    private readonly effects: boolean,
    pixelsPerUnit: number
  ) {
    this.layout = splitLayout(area);
    this.arrowX = [0, 1, 2, 3].map((c) => this.layout.columnX[c]!);

    for (let c = 0; c < 4; c++) {
      const col = new THREE.ShaderMaterial({ vertexShader: glowVertex, fragmentShader: columnFragment, uniforms: { uColor: { value: new THREE.Color(palette.lane[c]) }, uAlpha: { value: 0.22 } }, ...additive });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), col);
      mesh.renderOrder = 1;
      this.columns.push(col);
      this.columnMeshes.push(mesh);
      this.group.add(mesh);
      const socket = new THREE.MeshBasicMaterial({ color: palette.lane[c]!, opacity: 0.45, ...additive });
      const ring = new THREE.Mesh(new THREE.RingGeometry(ORB_RADIUS * 1.25, ORB_RADIUS * 1.42, 48), socket);
      ring.renderOrder = 2;
      this.sockets.push(socket);
      this.socketMeshes.push(ring);
      this.group.add(ring);
    }

    this.fills = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff, opacity: 0.14, ...additive }), MAX_FILLS);
    this.fills.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_FILLS * 3), 3);
    this.fills.frustumCulled = false;
    this.fills.renderOrder = 3;
    this.bars = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff }), MAX_BARS);
    this.bars.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BARS * 3), 3);
    this.bars.frustumCulled = false;
    this.bars.renderOrder = 4;
    this.gemFade = new THREE.InstancedBufferAttribute(new Float32Array(MAX_GEMS).fill(1), 1);
    const gemGeo = new THREE.OctahedronGeometry(1, 0);
    gemGeo.setAttribute('aFade', this.gemFade);
    this.gems = new THREE.InstancedMesh(gemGeo, new THREE.ShaderMaterial({ vertexShader: gemVertex, fragmentShader: gemFragment }), MAX_GEMS);
    this.gems.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_GEMS * 3), 3);
    this.gems.frustumCulled = false;
    this.gems.renderOrder = 5;
    this.group.add(this.fills, this.bars, this.gems);

    for (let i = 0; i < 2; i++) {
      const root = new THREE.Group();
      const halo = new THREE.ShaderMaterial({ vertexShader: glowVertex, fragmentShader: haloFragment, uniforms: { uColor: { value: new THREE.Color() }, uAlpha: { value: 0.9 } }, ...additive });
      const haloMesh = new THREE.Mesh(new THREE.PlaneGeometry(ORB_RADIUS * 5, ORB_RADIUS * 5), halo);
      haloMesh.renderOrder = 6;
      const core = new THREE.ShaderMaterial({
        vertexShader: orbVertex,
        fragmentShader: orbFragment,
        uniforms: { uColor: { value: new THREE.Color() }, uHurtColor: { value: new THREE.Color(palette.accent.danger) }, uHurt: { value: 0 } },
      });
      const coreMesh = new THREE.Mesh(new THREE.SphereGeometry(ORB_RADIUS, 32, 16), core);
      coreMesh.renderOrder = 7;
      // Transparent, so it is drawn after the (additive) halo and stays readable on a glowing orb
      const crackMat = new THREE.MeshBasicMaterial({ color: palette.bg.void, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
      const cracks = CRACKS.map((points) => {
        const mesh = new THREE.Mesh(crackGeometry(points, 0.06), crackMat);
        mesh.scale.setScalar(ORB_RADIUS);
        mesh.position.z = ORB_RADIUS + 0.02;
        mesh.renderOrder = 8;
        mesh.visible = false;
        return mesh;
      });
      root.add(haloMesh, coreMesh, ...cracks);
      this.group.add(root);
      this.orbs.push({ root, core, halo, cracks, x: 0, hurt: 0, pop: 0 });
    }

    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(this.sPos, 3));
    sg.setAttribute('aColor', new THREE.BufferAttribute(this.sCol, 3));
    sg.setAttribute('aAlpha', new THREE.BufferAttribute(this.sAlpha, 1));
    this.sparks = new THREE.Points(sg, new THREE.ShaderMaterial({ vertexShader: sparkVertex, fragmentShader: sparkFragment, uniforms: { uSize: { value: 0.12 * pixelsPerUnit } }, ...additive }));
    this.sparks.frustumCulled = false;
    this.sparks.renderOrder = 9;
    this.group.add(this.sparks);
    this.relayout(area, pixelsPerUnit);
  }

  get lineY(): number {
    return this.layout.lineY;
  }

  columnX(column: number): number {
    return this.layout.columnX[column]!;
  }

  /** The window changed size */
  relayout(area: { width: number; height: number }, pixelsPerUnit: number): void {
    const l = (this.layout = splitLayout(area));
    const h = l.topY - l.bottomY;
    this.columnMeshes.forEach((mesh, c) => {
      mesh.position.set(l.columnX[c]!, (l.topY + l.bottomY) / 2, -0.2);
      mesh.scale.set(l.columnWidth * 0.94, h, 1);
    });
    this.socketMeshes.forEach((ring, c) => ring.position.set(l.columnX[c]!, l.lineY, -0.1));
    (this.sparks.material as THREE.ShaderMaterial).uniforms.uSize!.value = 0.12 * pixelsPerUnit;
  }

  /** A new attempt: every object back in play, orbs whole */
  reset(objects: readonly SplitObject[], orbs: readonly [number, number]): void {
    this.states.clear();
    this.longest = Math.max(0, ...objects.map((o) => endTimeOf(o) - o.time));
    this.orbs.forEach((o, i) => {
      o.x = this.layout.columnX[orbs[i]!]!;
      o.hurt = 0;
      o.pop = 0;
      o.cracks.forEach((c) => (c.visible = false));
    });
    this.arrowX.splice(0, 4, ...[0, 1, 2, 3].map((lane) => this.layout.columnX[lane]!));
    this.sLife.fill(0);
    this.sAlpha.fill(0);
  }

  caught(o: SplitObject, color: string): void {
    this.states.set(o.id, { kind: 'caught' });
    const orb = this.orbs[halfOf(o.column)]!;
    orb.pop = 1;
    if (this.effects) this.sparkle(this.layout.columnX[o.column]!, this.layout.lineY, color, 16);
  }

  missed(o: SplitObject): void {
    this.states.set(o.id, { kind: 'missed' });
  }

  dodged(o: SplitObject): void {
    if (!this.states.has(o.id)) this.states.set(o.id, { kind: 'dodged' });
  }

  /** A wall met an orb: the wall flashes, the orb cracks (one more crack per hit it took) */
  hit(o: SplitObject, damage: number): void {
    this.states.set(o.id, { kind: 'hit', at: this.time });
    const orb = this.orbs[halfOf(o.column)]!;
    orb.hurt = 1;
    orb.cracks.forEach((c, i) => (c.visible = i < damage));
  }

  /** Where the four key arrows stand under the line: each lane's arrow under the column its key reaches */
  keyArrows(swapped: boolean, dt: number): FreeArrow[] {
    const k = 1 - Math.exp(-dt / 0.06);
    return [0, 1, 2, 3].map((lane) => {
      const target = this.layout.columnX[columnFor(lane, swapped)]!;
      this.arrowX[lane]! += (target - this.arrowX[lane]!) * k;
      return { lane, x: this.arrowX[lane]!, y: this.layout.lineY - 0.95, scale: 0.42, fade: 0.6 };
    });
  }

  update(f: SplitViewFrame): void {
    this.time = f.time;
    const l = this.layout;
    const lane = this.palette.lane;
    const swappedNow = swappedAt(f.swaps, f.songNow);

    // Columns and sockets: their tint announces a Swap a bar ahead
    const blend = swapBlend(f.swaps, f.beat);
    for (let c = 0; c < 4; c++) {
      this.c.set(lane[c]!).lerp(this.c2.set(lane[c ^ 2]!), blend);
      (this.columns[c]!.uniforms.uColor!.value as THREE.Color).copy(this.c);
      this.sockets[c]!.color.copy(this.c);
    }

    // Orbs: glide to their column (the position that counts is the key press, not this)
    const glide = 1 - Math.exp(-f.dt / 0.028);
    this.orbs.forEach((o, i) => {
      const column = f.orbs[i]!;
      o.x += (l.columnX[column]! - o.x) * glide;
      o.hurt *= Math.exp(-f.dt * 3.2);
      o.pop *= Math.exp(-f.dt * 9);
      o.root.position.set(o.x, l.lineY, 0.3);
      o.root.scale.setScalar(1 + 0.22 * o.pop);
      const color = lane[laneOf(column, swappedNow)]!;
      (o.core.uniforms.uColor!.value as THREE.Color).set(color);
      o.core.uniforms.uHurt!.value = o.hurt;
      (o.halo.uniforms.uColor!.value as THREE.Color).set(color);
      o.halo.uniforms.uAlpha!.value = 0.75 + 0.5 * o.pop;
    });

    // Falling objects, from the first that may still be on screen
    const from = firstAtOrAfter(f.objects, f.songNow - PAST_FADE / f.speed - this.longest);
    let g = 0;
    let b = 0;
    let fl = 0;
    const wallColor = this.palette.text.primary;
    const danger = this.palette.accent.danger;
    /** 1 above the line, down to 0 PAST_FADE below it: what has passed the orbs goes */
    const past = (py: number) => Math.max(0, 1 - Math.max(0, l.lineY - py) / PAST_FADE);
    for (let i = from; i < f.objects.length; i++) {
      const o = f.objects[i]!;
      const y = l.lineY + (o.time - f.songNow) * f.speed;
      if (y > l.topY) break;
      const yEnd = l.lineY + (endTimeOf(o) - f.songNow) * f.speed;
      const fade = past(yEnd);
      if (fade <= 0) continue;
      const state = this.states.get(o.id);
      const x = l.columnX[o.column]!;
      if (o.kind === 'gem') {
        if (state?.kind === 'caught' || g >= MAX_GEMS) continue;
        const w = l.columnWidth * 0.22;
        this.q.setFromAxisAngle(this.spinAxis, f.time * 1.6 + o.id * 0.7);
        this.m.compose(this.v.set(x, y, 0.2), this.q, this.s.set(w, w * 1.4, w));
        this.gems.setMatrixAt(g, this.m);
        this.gems.setColorAt(g, this.c.set(lane[laneOf(o.column, swappedAt(f.swaps, o.time))]!).multiplyScalar(1.35));
        this.gemFade.setX(g, (state?.kind === 'missed' ? MISSED_FADE : 1) * fade);
        g++;
        continue;
      }
      // Walls: white bars; red for a moment after a hit
      const flash = state?.kind === 'hit' ? Math.max(0, 1 - (f.time - state.at) / HIT_FLASH_S) : 0;
      const dim = state?.kind === 'hit' && flash === 0 ? 0.55 : 1;
      this.c.set(wallColor).lerp(this.c2.set(danger), flash).multiplyScalar(1.6 * dim * fade);
      const width = l.columnWidth * 0.9;
      const thick = 0.13;
      const bar = (bx: number, by: number, sx: number, sy: number) => {
        if (b >= MAX_BARS) return;
        this.m.compose(this.v.set(bx, by, 0.1), this.q.identity(), this.s.set(sx, sy, 1));
        this.bars.setMatrixAt(b, this.m);
        this.bars.setColorAt(b, this.c);
        b++;
      };
      if (o.endTime === undefined) {
        bar(x, y, width, thick);
        continue;
      }
      // A long wall is used up at the line: what is left of it stands above the orbs
      const head = Math.max(y, l.lineY);
      bar(x, head, width, thick);
      if (yEnd <= head) continue;
      bar(x, yEnd, width, thick);
      const mid = (head + yEnd) / 2;
      const len = yEnd - head;
      bar(x - width / 2, mid, 0.05, len);
      bar(x + width / 2, mid, 0.05, len);
      if (fl < MAX_FILLS) {
        this.m.compose(this.v.set(x, mid, 0.05), this.q.identity(), this.s.set(width, len, 1));
        this.fills.setMatrixAt(fl, this.m);
        this.fills.setColorAt(fl, this.c);
        fl++;
      }
    }
    this.gems.count = g;
    this.bars.count = b;
    this.fills.count = fl;
    this.gems.instanceMatrix.needsUpdate = true;
    this.bars.instanceMatrix.needsUpdate = true;
    this.fills.instanceMatrix.needsUpdate = true;
    if (this.gems.instanceColor) this.gems.instanceColor.needsUpdate = true;
    if (this.bars.instanceColor) this.bars.instanceColor.needsUpdate = true;
    if (this.fills.instanceColor) this.fills.instanceColor.needsUpdate = true;
    this.gemFade.needsUpdate = true;

    this.updateSparks(f.dt);
  }

  private sparkle(x: number, y: number, color: string, count: number): void {
    this.c.set(color);
    for (let n = 0; n < count; n++) {
      const i = this.sNext;
      this.sNext = (this.sNext + 1) % MAX_SPARKS;
      const a = Math.random() * Math.PI * 2;
      const v = 1.2 + Math.random() * 2.6;
      this.sPos.set([x, y, 0.4], i * 3);
      this.sVel.set([Math.cos(a) * v, Math.abs(Math.sin(a)) * v * 1.2 + 0.6], i * 2);
      this.sCol.set([Math.min(1, this.c.r * 1.3 + 0.15), Math.min(1, this.c.g * 1.3 + 0.15), Math.min(1, this.c.b * 1.3 + 0.15)], i * 3);
      this.sLife[i] = 0.35 + Math.random() * 0.3;
      this.sAlpha[i] = 1;
    }
  }

  private updateSparks(dt: number): void {
    const drag = Math.exp(-dt * 3);
    for (let i = 0; i < MAX_SPARKS; i++) {
      if (this.sLife[i]! <= 0) {
        this.sAlpha[i] = 0;
        continue;
      }
      this.sLife[i] = this.sLife[i]! - dt;
      this.sVel[i * 2] = this.sVel[i * 2]! * drag;
      this.sVel[i * 2 + 1] = this.sVel[i * 2 + 1]! * drag - 5 * dt;
      this.sPos[i * 3] = this.sPos[i * 3]! + this.sVel[i * 2]! * dt;
      this.sPos[i * 3 + 1] = this.sPos[i * 3 + 1]! + this.sVel[i * 2 + 1]! * dt;
      this.sAlpha[i] = Math.max(0, Math.min(1, this.sLife[i]! / 0.35));
    }
    const geo = this.sparks.geometry;
    (geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (geo.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
    (geo.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.group.removeFromParent();
    this.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      mesh.geometry?.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose();
    });
    this.gems.dispose();
    this.bars.dispose();
    this.fills.dispose();
    this.group.clear();
  }
}

/** Index of the first object arriving at or after `t` (objects by time) */
function firstAtOrAfter(objects: readonly SplitObject[], t: number): number {
  let lo = 0;
  let hi = objects.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (objects[mid]!.time < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
