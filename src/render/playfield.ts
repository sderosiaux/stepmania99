import * as THREE from 'three';
import type { Note, JudgmentGrade, NoteVisibility, Perspective, ReceptorStyle } from '../types';
import { RECEPTOR_STYLES } from '../types';
import type { NoteRuntime } from '../core/judge';
import { waiting } from './display-delay';
import { NIGHT, NIGHT_NOTE_BODY, NIGHT_NOTE_DARK, THEME, type Palette } from './theme';

// ============================================================================
// Playfield: lanes, receptors, notes, holds, mines, beams, explosions, sparks.
//
// Local space: lane width ≈ 1 unit, receptors on y = 0, notes at y = dir * d
// where d is the distance still to travel. Flat = StepMania up-scroll seen
// head-on; tilted = a receding highway (receptors at the bottom).
//
// Free mode (reflex drill): no lanes, no receptors, nothing scrolls; arrows
// stand anywhere on the plane (updateFree), with the same look and effects.
//
// An arcade Run card or a hidden practice can hide part of the field (the
// frame's `visibility`); without it every note is drawn, as always.
// ============================================================================

export const LANE_SPACING = 1.12;
/** From the middle of the field to the outer edge of the outer columns */
const FIELD_HALF = LANE_SPACING * 2;
/** The panel goes a little past the field, so the line that closes each outer column sits exactly on its edge */
const PANEL_MARGIN = 0.1;
/** A ring that stays inside its column: it is drawn at 85 % of its size, and a little nearer than the lanes */
const COLUMN_RING = 1.25;
/** How far above the receptors' plane a note is at its widest */
export const NOTE_HEIGHT = 0.2;
const LANE_X = [-1.5, -0.5, 0.5, 1.5].map((v) => v * LANE_SPACING);
/** Arrow rotation per lane (shape points up) */
const LANE_ROT = [Math.PI / 2, Math.PI, 0, -Math.PI / 2];
/** StepMania C-mod is in 64px-arrow pixels per second */
const UNITS_PER_CMOD = 1 / 64;
const MAX_NOTES = 512;
const MAX_MINES = 128;
const MAX_HOLDS = 48;
const MAX_BURSTS = 64;
const MAX_PARTICLES = 2400;

/** Arrow outline, pointing up, in a unit box */
const ARROW_POINTS: [number, number][] = [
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

function arrowShape(scale = 1): THREE.Shape {
  const s = new THREE.Shape();
  ARROW_POINTS.forEach(([x, y], i) => (i === 0 ? s.moveTo(x * scale, y * scale) : s.lineTo(x * scale, y * scale)));
  s.closePath();
  return s;
}

function arrowGeometry(): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(arrowShape(0.86), {
    depth: 0.1,
    bevelEnabled: true,
    bevelThickness: 0.05,
    bevelSize: 0.05,
    bevelSegments: 3,
    curveSegments: 4,
  });
  g.translate(0, 0, -0.05);
  g.computeVertexNormals();
  return g;
}

const noteVertex = /* glsl */ `
varying vec3 vN;
varying vec3 vObjN;
varying vec3 vColor;
varying vec2 vPos;
varying float vFade;
attribute float aFade;
void main() {
  vColor = instanceColor;
  vObjN = normal;
  vFade = aFade;
  vPos = position.xy;
  vN = normalize(normalMatrix * mat3(instanceMatrix) * normal);
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}
`;

const noteFragment = /* glsl */ `
varying vec3 vN;
varying vec3 vObjN;
varying vec3 vColor;
varying vec2 vPos;
varying float vFade;
uniform float uTime;
uniform float uSheen;
uniform float uSpec;
/** Night: how far the face goes toward uBody (0 = the note's own color); the bevel keeps the color */
uniform float uDark;
uniform vec3 uBody;
void main() {
  vec3 n = normalize(vN);
  vec3 L = normalize(vec3(-0.35, 0.55, 1.0));
  float diff = 0.5 + 0.5 * max(dot(n, L), 0.0);
  // Face vs bevel from the object-space normal, so tilted/lying arrows keep a solid face
  float face = smoothstep(0.6, 0.95, abs(normalize(vObjN).z));
  float rim = 1.0 - face;
  float grad = 0.7 + 0.55 * (vPos.y + 0.5);
  float spec = pow(max(dot(reflect(-L, n), vec3(0.0, 0.0, 1.0)), 0.0), 18.0);
  // Bright hues (yellow, cyan) would bloom as a blob: keep every face under the bloom threshold
  float lum = dot(vColor, vec3(0.2126, 0.7152, 0.0722));
  vec3 c = mix(vColor * diff * grad * 0.7 * mix(1.0, 0.62, smoothstep(0.35, 0.85, lum)), uBody, uDark * face);
  c += vColor * rim * 1.25;
  c += vec3(1.0) * spec * 0.45 * uSpec;
  // inner sheen sweeping across the face
  c += vec3(1.0) * face * smoothstep(0.04, 0.0, abs(vPos.x + vPos.y * 0.6 - fract(uTime * 0.6) * 2.4 + 1.2)) * 0.18 * uSheen;
  gl_FragColor = vec4(mix(vec3(0.12, 0.12, 0.18), c, vFade), 1.0);
}
`;

const holdVertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const holdFragment = /* glsl */ `
varying vec2 vUv;
uniform vec3 uColor;
uniform float uActive;
uniform float uDead;
uniform float uRoll;
uniform float uLength;
uniform float uTime;
uniform float uDark;
uniform vec3 uBody;
void main() {
  float x = abs(vUv.x - 0.5) * 2.0;
  float along = vUv.y * uLength;
  // rounded cap at the tail end
  float capR = 0.5;
  float distFromTail = (1.0 - vUv.y) * uLength;
  if (distFromTail < capR) {
    float cx = (vUv.x - 0.5) * 2.0 * capR;
    if (length(vec2(cx, capR - distFromTail)) > capR) discard;
  }
  float edge = smoothstep(0.62, 0.95, x);
  float core = 1.0 - smoothstep(0.0, 0.7, x);
  // Night: a dark body between two colored edges, like the notes
  vec3 col = mix(uColor * (0.25 + 0.25 * core), uBody, uDark) + uColor * edge * 1.1;
  float flow = 0.0;
  if (uRoll > 0.5) {
    flow = step(0.5, fract(along * 1.6 - abs(vUv.x - 0.5) * 1.2 + uTime * 2.0));
    col *= 0.65 + 0.55 * flow;
  } else {
    flow = smoothstep(0.85, 1.0, sin(along * 6.0 + uTime * 14.0 * uActive)) * core;
    col += uColor * flow * 0.6 * (0.3 + uActive) * (1.0 - 0.75 * uDark);
  }
  col *= 0.75 + uActive * 0.35;
  col = mix(col, vec3(0.16, 0.16, 0.24) * (0.6 + 0.4 * edge), uDead);
  gl_FragColor = vec4(col, 0.92);
}
`;

/** Receptor quad side, in lane units: room for the glow around a ~1-unit arrow */
const RECEPTOR_QUAD = 1.7;

/**
 * Neon receptors, drawn from the arrow's signed distance field: strokes of any width stay crisp, and
 * glow is a falloff of the same distance. Colors go above 1 so the bloom picks the lines up, like the
 * hold bodies' edges. Premultiplied output: alpha darkens what is behind (glass), color adds (glow).
 */
const receptorFragment = /* glsl */ `
varying vec2 vUv;
uniform vec2 uPoly[${ARROW_POINTS.length}];
uniform vec3 uColor;
uniform vec3 uFlashColor;
uniform float uFlash;
uniform float uPress;
uniform float uPulse;
uniform float uTime;
/** Index in RECEPTOR_STYLES: 0 tube, 1 hologram */
uniform float uStyle;
/** Night: no white-hot core, no lift to a common glow, a softer flash */
uniform float uCalm;

float sdArrow(vec2 p) {
  float d = dot(p - uPoly[0], p - uPoly[0]);
  float s = 1.0;
  int j = ${ARROW_POINTS.length - 1};
  for (int i = 0; i < ${ARROW_POINTS.length}; i++) {
    vec2 e = uPoly[j] - uPoly[i];
    vec2 w = p - uPoly[i];
    vec2 b = w - e * clamp(dot(w, e) / dot(e, e), 0.0, 1.0);
    d = min(d, dot(b, b));
    bvec3 c = bvec3(p.y >= uPoly[i].y, p.y < uPoly[j].y, e.x * w.y > e.y * w.x);
    if (all(c) || all(not(c))) s = -s;
    j = i;
  }
  return s * sqrt(d);
}

/** Anti-aliased band of half-width w around distance 0 */
float band(float d, float w) {
  float aa = fwidth(d);
  return 1.0 - smoothstep(w - aa, w + aa, abs(d));
}

float insideOf(float d) {
  return 1.0 - smoothstep(0.0, fwidth(d), d);
}

void main() {
  vec2 p = (vUv - 0.5) * ${RECEPTOR_QUAD.toFixed(2)};
  vec3 tint = mix(uColor, uFlashColor, uFlash);
  vec3 hot = mix(tint, vec3(1.0), 0.55 * (1.0 - uCalm));
  // Same glow on every lane: at equal values, magenta (luminance ~0.4) stays under the bloom threshold
  // where cyan and green (~0.8) bloom. Lines and halos are lifted to a common luminance; the glass is not.
  float gain = clamp(0.55 / max(dot(tint, vec3(0.2126, 0.7152, 0.0722)), 0.05), 1.0, 1.8);
  // At rest the lines sit just under the bloom threshold (bright, not blinding); the beat and hits push them over.
  // The gain evens out the resting glow only: on a hit every lane flashes alike, else magenta would blow out to white
  float glow = mix(gain, 1.0, uCalm) * (1.0 + 0.35 * uPulse) + 0.45 * uFlash * (1.0 - 0.6 * uCalm);
  vec3 col;
  float alpha;

  if (uStyle < 0.5) {
    // Neon tube: one thin line with a white-hot core and a halo, dark glass inside
    float d = sdArrow(p) - 0.05;
    float line = band(d, 0.028);
    float inside = insideOf(d);
    col = tint * (line * 0.62 + exp(-abs(d) * 30.0) * 0.08) * glow + hot * band(d, 0.01) * 0.25 * glow + tint * inside * (0.04 + 0.34 * uPress);
    alpha = max(inside * 0.6, line);
  } else {
    // Hologram: scanlined glass, chromatic fringe on the edge, a faint flicker
    float d = sdArrow(p) - 0.04;
    float inside = insideOf(d);
    float scan = 0.55 + 0.45 * sin(p.y * 110.0 - uTime * 6.0);
    float flicker = 0.93 + 0.07 * sin(uTime * 53.0) * sin(uTime * 7.3);
    vec3 fringe = vec3(band(d - 0.012, 0.016), band(d, 0.016), band(d + 0.012, 0.016));
    col = fringe * mix(vec3(1.0), tint, 0.5) * 0.6 * glow + tint * exp(-abs(d) * 30.0) * 0.05 * glow + tint * inside * (0.04 + 0.07 * scan + 0.32 * uPress) * flicker;
    alpha = max(inside * 0.5, max(fringe.r, max(fringe.g, fringe.b)));
  }
  gl_FragColor = vec4(col, alpha);
}
`;

const glowFragment = /* glsl */ `
varying vec2 vUv;
uniform vec3 uColor;
uniform float uAlpha;
uniform float uRing;
void main() {
  vec2 p = vUv - 0.5;
  float r = length(p) * 2.0;
  float a = uRing > 0.5 ? smoothstep(0.08, 0.0, abs(r - 0.85)) : exp(-r * r * 6.0) * smoothstep(1.0, 0.6, r);
  gl_FragColor = vec4(uColor * a * uAlpha * 1.3, 1.0);
}
`;

const burstVertex = /* glsl */ `
attribute float aAlpha;
attribute float aRing;
varying vec2 vUv;
varying vec3 vColor;
varying float vAlpha;
varying float vRing;
void main() {
  vUv = uv;
  vColor = instanceColor;
  vAlpha = aAlpha;
  vRing = aRing;
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}
`;

const burstFragment = /* glsl */ `
varying vec2 vUv;
varying vec3 vColor;
varying float vAlpha;
varying float vRing;
void main() {
  vec2 p = vUv - 0.5;
  float r = length(p) * 2.0;
  float a = vRing > 0.5 ? smoothstep(0.08, 0.0, abs(r - 0.85)) : exp(-r * r * 6.0) * smoothstep(1.0, 0.6, r);
  gl_FragColor = vec4(vColor * a * vAlpha * 1.3, 1.0);
}
`;

const beamFragment = /* glsl */ `
varying vec2 vUv;
uniform vec3 uColor;
uniform float uAlpha;
void main() {
  float x = abs(vUv.x - 0.5) * 2.0;
  float a = (1.0 - vUv.y) * (1.0 - vUv.y) * (1.0 - x * x);
  gl_FragColor = vec4(uColor * a * uAlpha * 1.4, 1.0);
}
`;

const laneFragment = /* glsl */ `
varying vec2 vUv;
uniform float uPulse;
uniform float uEnergy;
uniform vec3 uEdge;
void main() {
  // In field units, so the lines fall on the columns' real limits: a receptor is in the middle of its column
  float x = (vUv.x - 0.5) * ${(2 * (FIELD_HALF + PANEL_MARGIN)).toFixed(3)};
  float column = x / ${LANE_SPACING.toFixed(3)};
  float sep = smoothstep(0.03, 0.0, abs(fract(column + 0.5) - 0.5)) * step(abs(column), 1.5);
  float border = smoothstep(0.036, 0.0, abs(abs(x) - ${FIELD_HALF.toFixed(3)}));
  float fadeFar = smoothstep(1.0, 0.55, vUv.y);
  vec3 col = vec3(0.012, 0.01, 0.035);
  col += uEdge * border * (0.8 + 0.6 * uPulse + uEnergy);
  col += vec3(0.25, 0.22, 0.45) * sep * 0.3;
  float alpha = 0.9 * fadeFar * step(abs(x), ${FIELD_HALF.toFixed(3)}) + border * 0.9;
  gl_FragColor = vec4(col, alpha);
}
`;

const particleVertex = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
attribute vec3 aColor;
varying float vAlpha;
varying vec3 vColor;
uniform float uScale;
void main() {
  vAlpha = aAlpha;
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uScale / -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

const particleFragment = /* glsl */ `
varying float vAlpha;
varying vec3 vColor;
void main() {
  vec2 p = gl_PointCoord - 0.5;
  float a = exp(-dot(p, p) * 18.0) * vAlpha;
  gl_FragColor = vec4(vColor * a * 2.2, 1.0);
}
`;

interface Burst {
  x: number;
  y: number;
  r: number;
  g: number;
  b: number;
  ring: number;
  born: number;
  life: number;
  from: number;
  to: number;
}

interface HoldVisual {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
}

export interface PlayfieldFrame {
  songTime: number;
  /**
   * How far ahead of the judge `songTime` is, song ms (render/display-delay.ts). An arrow drawn ahead is on its receptor
   * before the press that hits it can show: it waits there that long. It is gone on the spot when hit, and only leaves when late
   */
  ahead?: number;
  beat: number;
  time: number;
  dt: number;
  cmod: number;
  /** Music rate: song ms per real ms (C-mod speed is real time) */
  rate: number;
  notes: readonly Note[];
  runtime: (n: Note) => NoteRuntime;
  held: boolean[];
  combo: number;
  /** Arcade Run: where notes are drawn (Sudden, Hidden); absent, everywhere */
  visibility?: NoteVisibility;
  /** Hold drill, stopped: the arrow that cost the grade. The others fade */
  slipped?: Note | null;
}

/** Distances from the receptors, in field units, between which notes are drawn: everything without `v` */
export function visibleRange(maxDistance: number, v: NoteVisibility | undefined): { near: number; far: number } {
  return {
    near: v?.vanishAt !== undefined ? v.vanishAt * maxDistance : -Infinity,
    far: v?.appearAt !== undefined ? v.appearAt * maxDistance : Infinity,
  };
}

/** Free mode: an arrow standing at (x, y) on the plane, pointing and colored as its lane */
export interface FreeArrow {
  lane: number;
  x: number;
  y: number;
  scale: number;
  /** Any CSS color instead of the lane's (Vision draws white arrows: a color would give the direction away) */
  color?: string;
  /** 0..1, 1 by default: how lit the arrow is (Memory's dim sockets) */
  fade?: number;
}

const additive = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>) =>
  new THREE.ShaderMaterial({
    vertexShader: holdVertex,
    fragmentShader,
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

export class Playfield {
  readonly group = new THREE.Group();
  private perspective: Perspective = 'flat';
  /** Focus mode: no bursts, sparks, beams, glows or beat pulse — only notes and receptors */
  private focus = false;
  private palette: Palette = THEME;
  /** Shared by the note and hold materials */
  private readonly dark = { value: 0 };
  private readonly body = { value: new THREE.Color(NIGHT_NOTE_BODY) };
  private dir = -1;
  private maxDistance = 9;

  private readonly noteGeo = arrowGeometry();
  private readonly noteMat: THREE.ShaderMaterial;
  private readonly notes: THREE.InstancedMesh;
  private readonly outlines: THREE.InstancedMesh;
  private readonly fade: THREE.InstancedBufferAttribute;
  private readonly mines: THREE.InstancedMesh;

  private readonly receptors: { root: THREE.Group; mat: THREE.ShaderMaterial; press: number; flash: number; flashColor: THREE.Color }[] = [];
  private readonly beams: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; level: number }[] = [];
  private readonly holdPool: HoldVisual[] = [];
  private prevHolds = MAX_HOLDS;
  private readonly bursts: Burst[] = [];
  private readonly burstMesh: THREE.InstancedMesh;
  private readonly burstAlpha: THREE.InstancedBufferAttribute;
  private readonly burstRing: THREE.InstancedBufferAttribute;
  private readonly holdGlow: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial }[] = [];
  private readonly laneMat: THREE.ShaderMaterial;
  private readonly lanePanel: THREE.Mesh;

  // particles (compacted active prefix [0..pCount))
  private readonly pGeo = new THREE.BufferGeometry();
  private readonly pPos = new Float32Array(MAX_PARTICLES * 3);
  private readonly pVel = new Float32Array(MAX_PARTICLES * 3);
  private readonly pCol = new Float32Array(MAX_PARTICLES * 3);
  private readonly pSize = new Float32Array(MAX_PARTICLES);
  private readonly pAlpha = new Float32Array(MAX_PARTICLES);
  private readonly pLife = new Float32Array(MAX_PARTICLES);
  private readonly pMax = new Float32Array(MAX_PARTICLES);
  private pCount = 0;
  private pOverwrite = 0;
  private readonly pMat: THREE.ShaderMaterial;

  // Sliding cursor so Playfield.update() visits O(visible notes) instead of rescanning the whole chart
  private firstNoteIdx = 0;
  private lastNotesRef: readonly Note[] | null = null;
  private lastNotesLen = 0;
  private lastSongTime = -Infinity;

  private readonly tmpM = new THREE.Matrix4();
  private readonly tmpQ = new THREE.Quaternion();
  private readonly tmpE = new THREE.Euler();
  private readonly tmpV = new THREE.Vector3();
  private readonly tmpS = new THREE.Vector3();
  private readonly tmpC = new THREE.Color();
  private readonly laneQ = LANE_ROT.map((r) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), r));
  private readonly quantColors = new Map<number, THREE.Color>();
  private time = 0;

  constructor() {
    // Lane panel
    this.laneMat = new THREE.ShaderMaterial({
      vertexShader: holdVertex,
      fragmentShader: laneFragment,
      transparent: true,
      depthWrite: false,
      uniforms: { uPulse: { value: 0 }, uEnergy: { value: 0 }, uEdge: { value: new THREE.Color(THEME.accent.violet) } },
    });
    this.lanePanel = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.laneMat);
    this.lanePanel.renderOrder = -2;
    this.group.add(this.lanePanel);

    // Beams
    for (let i = 0; i < 4; i++) {
      const mat = additive(beamFragment, { uColor: { value: new THREE.Color(THEME.lane[i]) }, uAlpha: { value: 0 } });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
      mesh.renderOrder = -1;
      this.group.add(mesh);
      this.beams.push({ mesh, mat, level: 0 });
    }

    // Receptors
    const receptorGeo = new THREE.PlaneGeometry(RECEPTOR_QUAD, RECEPTOR_QUAD);
    // Outline the neon line rides on: the size of a note (0.86) plus a margin
    const poly = ARROW_POINTS.map(([x, y]) => new THREE.Vector2(x * 0.88, y * 0.88));
    for (let i = 0; i < 4; i++) {
      const root = new THREE.Group();
      root.position.x = LANE_X[i]!;
      root.quaternion.copy(this.laneQ[i]!);
      const mat = new THREE.ShaderMaterial({
        vertexShader: holdVertex,
        fragmentShader: receptorFragment,
        uniforms: {
          uPoly: { value: poly },
          uColor: { value: new THREE.Color(THEME.lane[i]!) },
          uFlashColor: { value: new THREE.Color() },
          uFlash: { value: 0 },
          uPress: { value: 0 },
          uPulse: { value: 0 },
          uTime: { value: 0 },
          uStyle: { value: 0 },
          uCalm: { value: 0 },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
      });
      root.add(new THREE.Mesh(receptorGeo, mat));
      this.group.add(root);
      this.receptors.push({ root, mat, press: 0, flash: 0, flashColor: new THREE.Color() });
    }

    // Notes (+ dark outline instanced behind)
    this.noteMat = new THREE.ShaderMaterial({ vertexShader: noteVertex, fragmentShader: noteFragment, uniforms: { uTime: { value: 0 }, uSheen: { value: 1 }, uSpec: { value: 1 }, uDark: this.dark, uBody: this.body } });
    this.notes = new THREE.InstancedMesh(this.noteGeo, this.noteMat, MAX_NOTES);
    this.notes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.fade = new THREE.InstancedBufferAttribute(new Float32Array(MAX_NOTES).fill(1), 1);
    this.fade.setUsage(THREE.DynamicDrawUsage);
    this.notes.geometry = this.noteGeo.clone();
    this.notes.geometry.setAttribute('aFade', this.fade);
    this.notes.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_NOTES * 3), 3);
    this.notes.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.notes.count = 0;
    this.notes.frustumCulled = false;
    this.notes.renderOrder = 2;
    const outlineGeo = new THREE.ShapeGeometry(arrowShape(1.0));
    this.outlines = new THREE.InstancedMesh(outlineGeo, new THREE.MeshBasicMaterial({ color: 0x05030c }), MAX_NOTES);
    this.outlines.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.outlines.count = 0;
    this.outlines.frustumCulled = false;
    this.outlines.renderOrder = 1;
    this.group.add(this.outlines, this.notes);

    // Mines
    const mineMat = new THREE.ShaderMaterial({
      vertexShader: noteVertex.replace('vColor = instanceColor;', 'vColor = vec3(1.0, 0.13, 0.27);'),
      fragmentShader: /* glsl */ `
        varying vec3 vN; varying vec3 vObjN; varying vec3 vColor; varying vec2 vPos; varying float vFade;
        uniform float uTime;
        uniform float uDim;
        void main() {
          vec3 n = normalize(vN);
          float rim = pow(1.0 - abs(n.z), 1.5);
          float pulse = 0.6 + 0.4 * sin(uTime * 12.0);
          vec3 c = vec3(0.05, 0.0, 0.02) + vColor * rim * (1.2 + pulse) + vec3(1.0, 0.6, 0.6) * pow(rim, 6.0) * pulse;
          gl_FragColor = vec4(c * uDim, 1.0);
        }`,
      uniforms: { uTime: { value: 0 }, uDim: { value: 1 } },
    });
    const mineGeo = new THREE.IcosahedronGeometry(0.34, 1);
    mineGeo.setAttribute('aFade', new THREE.InstancedBufferAttribute(new Float32Array(MAX_MINES).fill(1), 1));
    this.mines = new THREE.InstancedMesh(mineGeo, mineMat, MAX_MINES);
    this.mines.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mines.count = 0;
    this.mines.frustumCulled = false;
    this.group.add(this.mines);

    // Holds
    for (let i = 0; i < MAX_HOLDS; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: holdVertex,
        fragmentShader: holdFragment,
        transparent: true,
        depthWrite: false,
        uniforms: {
          uColor: { value: new THREE.Color() },
          uActive: { value: 0 },
          uDead: { value: 0 },
          uRoll: { value: 0 },
          uLength: { value: 1 },
          uTime: { value: 0 },
          uDark: this.dark,
          uBody: this.body,
        },
      });
      const geo = new THREE.PlaneGeometry(1, 1);
      geo.translate(0, 0.5, 0);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      mesh.renderOrder = 0;
      this.group.add(mesh);
      this.holdPool.push({ mesh, mat });
    }

    // Glow sitting on receptors while a hold is active
    for (let i = 0; i < 4; i++) {
      const mat = additive(glowFragment, { uColor: { value: new THREE.Color(THEME.hold.body) }, uAlpha: { value: 0 }, uRing: { value: 0 } });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 2.4), mat);
      mesh.position.set(LANE_X[i]!, 0, 0.2);
      mesh.renderOrder = 4;
      this.group.add(mesh);
      this.holdGlow.push({ mesh, mat });
    }

    // Hit bursts (single pre-compiled InstancedMesh: zero per-hit allocations or shader compilation stalls)
    const burstGeo = new THREE.PlaneGeometry(1, 1);
    this.burstAlpha = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BURSTS), 1);
    this.burstAlpha.setUsage(THREE.DynamicDrawUsage);
    this.burstRing = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BURSTS), 1);
    this.burstRing.setUsage(THREE.DynamicDrawUsage);
    burstGeo.setAttribute('aAlpha', this.burstAlpha);
    burstGeo.setAttribute('aRing', this.burstRing);
    const burstMat = new THREE.ShaderMaterial({
      vertexShader: burstVertex,
      fragmentShader: burstFragment,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.burstMesh = new THREE.InstancedMesh(burstGeo, burstMat, MAX_BURSTS);
    this.burstMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.burstMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BURSTS * 3), 3);
    this.burstMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.burstMesh.count = 0;
    this.burstMesh.frustumCulled = false;
    this.burstMesh.renderOrder = 5;
    this.group.add(this.burstMesh);

    // Particles
    const posAttr = new THREE.BufferAttribute(this.pPos, 3).setUsage(THREE.DynamicDrawUsage);
    const colAttr = new THREE.BufferAttribute(this.pCol, 3).setUsage(THREE.DynamicDrawUsage);
    const sizeAttr = new THREE.BufferAttribute(this.pSize, 1).setUsage(THREE.DynamicDrawUsage);
    const alphaAttr = new THREE.BufferAttribute(this.pAlpha, 1).setUsage(THREE.DynamicDrawUsage);
    this.pGeo.setAttribute('position', posAttr);
    this.pGeo.setAttribute('aColor', colAttr);
    this.pGeo.setAttribute('aSize', sizeAttr);
    this.pGeo.setAttribute('aAlpha', alphaAttr);
    this.pGeo.setDrawRange(0, 0);
    this.pMat = new THREE.ShaderMaterial({
      vertexShader: particleVertex,
      fragmentShader: particleFragment,
      uniforms: { uScale: { value: 300 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const points = new THREE.Points(this.pGeo, this.pMat);
    points.frustumCulled = false;
    points.renderOrder = 6;
    this.group.add(points);

    this.setPerspective('flat');
  }

  setPerspective(p: Perspective, downscroll = false): void {
    this.perspective = p;
    const down = p === 'tilted' || downscroll;
    this.dir = down ? 1 : -1;
    this.maxDistance = p === 'flat' ? 8.2 : 20;
    const len = this.maxDistance + 1.2;
    this.lanePanel.scale.set(2 * (FIELD_HALF + PANEL_MARGIN), len, 1);
    this.lanePanel.position.set(0, (this.dir * len) / 2 - this.dir * 0.8, -0.1);
    this.lanePanel.rotation.z = down ? 0 : Math.PI;
    for (const [i, b] of this.beams.entries()) {
      b.mesh.scale.set(LANE_SPACING * 0.95, 5.5, 1);
      b.mesh.position.set(LANE_X[i]!, this.dir * 2.75, -0.05);
      b.mesh.rotation.z = down ? 0 : Math.PI;
    }
  }

  /** How long an arrow is on the field before its time, real ms, or on its last `units` */
  wayMs(cmod: number, units = Infinity): number {
    return (Math.min(this.maxDistance, units) / (cmod * UNITS_PER_CMOD)) * 1000;
  }

  /** Free mode on: lanes, beams and receptors go; updateFree draws the arrows */
  setFree(on: boolean): void {
    this.lanePanel.visible = !on;
    for (const b of this.beams) b.mesh.visible = !on;
    for (const r of this.receptors) r.root.visible = !on;
    for (const g of this.holdGlow) g.mesh.visible = !on;
  }

  setReceptorStyle(style: ReceptorStyle): void {
    for (const r of this.receptors) r.mat.uniforms.uStyle!.value = RECEPTOR_STYLES.indexOf(style);
  }

  setFocus(on: boolean): void {
    this.focus = on;
    this.noteMat.uniforms.uSheen!.value = on ? 0 : 1;
    if (on) {
      this.bursts.length = 0;
      this.burstMesh.count = 0;
      this.pCount = 0;
      this.pGeo.setDrawRange(0, 0);
    }
  }

  /** Night: low, even luminance, no white, dark-bodied notes and holds (theme.ts). Looks only; what moves is focus's business */
  setNight(on: boolean): void {
    this.palette = on ? NIGHT : THEME;
    this.quantColors.clear();
    this.noteMat.uniforms.uSpec!.value = on ? 0 : 1;
    this.dark.value = on ? NIGHT_NOTE_DARK : 0;
    (this.mines.material as THREE.ShaderMaterial).uniforms.uDim!.value = on ? 0.5 : 1;
    (this.laneMat.uniforms.uEdge!.value as THREE.Color).set(this.palette.accent.violet);
    this.receptors.forEach((r, i) => {
      (r.mat.uniforms.uColor!.value as THREE.Color).set(this.palette.lane[i]!);
      r.mat.uniforms.uCalm!.value = on ? 1 : 0;
    });
    this.beams.forEach((b, i) => (b.mat.uniforms.uColor!.value as THREE.Color).set(this.palette.lane[i]!));
  }

  /**
   * Notes stand above the receptors' plane, so a camera facing the middle of the screen sees the outer ones lean
   * outward and the top ones upward: 3 and 4 px on a 1000 px screen. Classic draws them `scale` smaller around the
   * camera's axis (`axisY`, in field units) and they land exactly on their receptor. 1 on the highway, where height
   * is what makes them stand.
   */
  squareUp(scale: number, axisY: number): void {
    this.notes.scale.set(scale, scale, 1);
    this.notes.position.y = axisY * (1 - scale);
  }

  setPixelScale(heightPx: number): void {
    this.pMat.uniforms.uScale!.value = heightPx * (this.perspective === 'flat' ? 2.2 : 0.55);
  }

  /** Rival arrows strobe between danger red and white so they read as hostile */
  private attackColor(time: number): THREE.Color {
    return this.tmpC.set(THEME.accent.danger).lerp(this.attackWhite, 0.5 + 0.5 * Math.sin(time * 18));
  }

  private readonly attackWhite = new THREE.Color('#ffffff');

  private quantColor(q: number): THREE.Color {
    let c = this.quantColors.get(q);
    if (!c) {
      c = new THREE.Color(this.palette.quant[q] ?? this.palette.quant[192]);
      this.quantColors.set(q, c);
    }
    return c;
  }

  // --------------------------------------------------------------------------
  // Events
  // --------------------------------------------------------------------------

  press(lane: number): void {
    const r = this.receptors[lane]!;
    r.press = 1;
    this.beams[lane]!.level = 0.6;
  }

  /**
   * The arrow is gone and its receptor lights up in its shape, brighter when the press was exact, inside one ring that
   * stays in the column. That is all a hit puts on the lanes, whatever the combo: this is where the eyes are. Nothing
   * flies off it either: an arrow that carries on past its receptor is what a miss looks like
   */
  hit(lane: number, grade: JudgmentGrade, offsetMs: number): void {
    if (grade === 'miss') return;
    const r = this.receptors[lane]!;
    const accuracy = 1 / (1 + (offsetMs / 55) ** 2);
    r.flash = 0.35 + 0.65 * accuracy;
    r.flashColor.set(this.palette.judgment[grade]);
    this.spawnBurst(LANE_X[lane]!, 0, this.palette.judgment[grade], true, 0.9, COLUMN_RING, 0.16, 0.1 + 0.15 * accuracy);
  }

  /** An arrow went by this receptor: it reddens, so the eye knows which one without reading a word */
  missed(lane: number): void {
    if (this.focus) return;
    const r = this.receptors[lane]!;
    r.flash = 0.5;
    r.flashColor.set(this.palette.judgment.miss);
  }

  /** A judged hit at (x, y): ring and sparks in the judgment's color */
  hitAt(x: number, y: number, grade: JudgmentGrade): void {
    if (grade === 'miss') return;
    const color = this.palette.judgment[grade];
    const strong = grade === 'marvelous' || grade === 'perfect';
    this.spawnBurst(x, y, color, true, 0.9, strong ? 2.1 : 1.7, 0.24, strong ? 0.75 : 0.55);
    this.spray(x, y, color, strong ? 22 : 10, strong ? 0.9 : 0.6);
  }

  /** Free mode: a ring in the lane's color where an arrow appears */
  flashAt(x: number, y: number, lane: number): void {
    this.spawnBurst(x, y, this.palette.lane[lane]!, true, 0.5, 1.5, 0.22, 0.6);
  }

  holdDone(lane: number, ok: boolean): void {
    if (ok) this.spawnBurst(LANE_X[lane]!, 0, this.palette.hold.body, true, 0.9, COLUMN_RING, 0.22, 0.5);
  }

  mine(lane: number): void {
    this.explodeAt(LANE_X[lane]!, 0);
  }

  /** A mine's explosion at (x, y) */
  explodeAt(x: number, y: number): void {
    this.spawnBurst(x, y, THEME.mine, false, 1.5, 3.2, 0.35);
    this.spawnBurst(x, y, '#ffffff', true, 0.8, 3.6, 0.4, 0.8);
    this.spray(x, y, THEME.mine, 40, 1.6);
  }

  /** A full combo */
  fireworks(color: string): void {
    for (let lane = 0; lane < 4; lane++) this.spray(LANE_X[lane]!, 0, color, 100, 2.2);
  }

  private spawnBurst(x: number, y: number, color: string, ring: boolean, from: number, to: number, life = 0.25, intensity = 1): void {
    if (this.focus) return;
    const c = this.tmpC.set(color).multiplyScalar(intensity);
    if (this.bursts.length >= MAX_BURSTS) this.bursts.shift();
    this.bursts.push({ x, y, r: c.r, g: c.g, b: c.b, ring: ring ? 1 : 0, born: this.time, life, from, to });
  }

  private spray(x: number, y: number, color: string, count: number, power: number): void {
    if (this.focus) return;
    const c = this.tmpC.set(color);
    for (let k = 0; k < count; k++) {
      let i: number;
      if (this.pCount < MAX_PARTICLES) {
        i = this.pCount++;
      } else {
        i = this.pOverwrite;
        this.pOverwrite = (this.pOverwrite + 1) % MAX_PARTICLES;
      }
      const a = Math.random() * Math.PI * 2;
      const s = (1.5 + Math.random() * 4.5) * power;
      this.pPos[i * 3] = x + (Math.random() - 0.5) * 0.4;
      this.pPos[i * 3 + 1] = y + (Math.random() - 0.5) * 0.4;
      this.pPos[i * 3 + 2] = 0.4;
      this.pVel[i * 3] = Math.cos(a) * s;
      this.pVel[i * 3 + 1] = Math.sin(a) * s - this.dir * 2.5 * power;
      this.pVel[i * 3 + 2] = Math.random() * 2;
      const mix = Math.random() * 0.4;
      this.pCol[i * 3] = c.r + (1 - c.r) * mix;
      this.pCol[i * 3 + 1] = c.g + (1 - c.g) * mix;
      this.pCol[i * 3 + 2] = c.b + (1 - c.b) * mix;
      this.pSize[i] = 0.06 + Math.random() * 0.12;
      this.pMax[i] = 0.35 + Math.random() * 0.45;
      this.pLife[i] = this.pMax[i]!;
      this.pAlpha[i] = 1;
    }
  }

  private uploadPrefix(attr: THREE.BufferAttribute | THREE.InstancedBufferAttribute, count: number): void {
    if (count <= 0) return;
    attr.clearUpdateRanges();
    attr.addUpdateRange(0, count * attr.itemSize);
    attr.needsUpdate = true;
  }

  // --------------------------------------------------------------------------
  // Frame
  // --------------------------------------------------------------------------

  update(f: PlayfieldFrame): void {
    this.time = f.time;
    const speed = f.cmod * UNITS_PER_CMOD; // units per second
    const pulse = !this.focus && f.beat >= 0 ? Math.exp(-(f.beat - Math.floor(f.beat)) * 6) : 0;
    const energy = Math.min(1, f.combo / 200);
    this.noteMat.uniforms.uTime!.value = f.time;
    (this.mines.material as THREE.ShaderMaterial).uniforms.uTime!.value = f.time;
    this.laneMat.uniforms.uPulse!.value = pulse;
    this.laneMat.uniforms.uEnergy!.value = energy;

    // Receptors and beams. A receptor is what the player aims at: it answers in light, and its outline never moves or changes size
    this.receptors.forEach((r, i) => {
      const held = f.held[i]!;
      r.press = held ? Math.max(r.press, 0.6) : r.press * Math.exp(-f.dt * 14);
      r.flash *= Math.exp(-f.dt * 10);
      // Focus mode: pulse is 0, so the lines stay steady; press and hits still answer
      const u = r.mat.uniforms;
      (u.uFlashColor!.value as THREE.Color).copy(r.flashColor);
      u.uFlash!.value = r.flash;
      u.uPress!.value = r.press;
      u.uPulse!.value = pulse;
      u.uTime!.value = f.time;
      const b = this.beams[i]!;
      b.level = this.focus ? 0 : held ? Math.max(b.level * Math.exp(-f.dt * 6), 0.18) : b.level * Math.exp(-f.dt * 9);
      b.mat.uniforms.uAlpha!.value = b.level * 0.45;
    });

    // Notes (sliding cursor skips notes whose tail has already scrolled off-screen)
    if (f.notes !== this.lastNotesRef || f.notes.length !== this.lastNotesLen || f.songTime < this.lastSongTime) {
      this.firstNoteIdx = 0;
      this.lastNotesRef = f.notes;
      this.lastNotesLen = f.notes.length;
    }
    this.lastSongTime = f.songTime;
    const msPerUnit = (1000 * f.rate) / Math.max(1e-6, speed);
    const ahead = Math.max(0, f.ahead ?? 0);
    const cullBeforeMs = f.songTime - ahead - 2.5 * msPerUnit;
    /** Units left to the receptors for what is due at `time`, negative past them */
    const distance = (time: number) => waiting(time - f.songTime, ahead) / msPerUnit;
    while (this.firstNoteIdx < f.notes.length) {
      const cand = f.notes[this.firstNoteIdx]!;
      if ((cand.endTime ?? cand.time) >= cullBeforeMs) break;
      this.firstNoteIdx++;
    }

    let n = 0;
    let m = 0;
    let h = 0;
    const activeHoldLanes = [false, false, false, false];
    const { near, far } = visibleRange(this.maxDistance, f.visibility);
    const mineQuat = this.tmpQ.setFromEuler(this.tmpE.set(f.time * 1.3, f.time * 2.1, 0));
    for (let idx = this.firstNoteIdx; idx < f.notes.length; idx++) {
      const note = f.notes[idx]!;
      const d = distance(note.time);
      const isLong = note.type === 'hold' || note.type === 'roll';
      const tailD = isLong ? distance(note.endTime!) : d;
      if (d > this.maxDistance) break;
      if (tailD < -2.5) continue;
      const rt = f.runtime(note);

      if (note.type === 'mine') {
        if (rt.resolved || m >= MAX_MINES || d < near || d > far) continue;
        this.tmpM.compose(this.tmpV.set(LANE_X[note.lane]!, this.dir * d, 0.1), mineQuat, this.tmpS.setScalar(1 + 0.1 * pulse));
        this.mines.setMatrixAt(m++, this.tmpM);
        continue;
      }

      const missed = rt.grade === 'miss';
      const hit = rt.grade !== undefined && !missed;

      if (isLong && h < MAX_HOLDS) {
        const hr = rt.hold!;
        const active = hr.active && !hr.result;
        if (hr.result === 'ok') continue;
        // The body between its head and its tail, minus what Sudden / Hidden hide
        const startD = Math.max(active ? Math.max(0, d) : d, near);
        const len = Math.max(0, Math.min(tailD, far) - startD);
        if (len > 0.001) {
          const hv = this.holdPool[h++]!;
          hv.mesh.visible = true;
          hv.mesh.position.set(LANE_X[note.lane]!, this.dir * startD, -0.02);
          hv.mesh.scale.set(0.62, len, 1);
          hv.mesh.rotation.z = this.dir < 0 ? Math.PI : 0;
          const u = hv.mat.uniforms;
          const dead = hr.result === 'ng' || missed;
          (u.uColor!.value as THREE.Color).set(note.type === 'roll' ? this.palette.hold.roll : this.palette.hold.body);
          u.uActive!.value = active && f.held[note.lane] ? 1 : active ? 0.35 : 0;
          u.uDead!.value = dead ? 1 : 0;
          u.uRoll!.value = note.type === 'roll' ? 1 : 0;
          u.uLength!.value = len;
          u.uTime!.value = f.time;
        }
        if (active) activeHoldLanes[note.lane] = true;
        // Head: stays on the receptor while active, hidden once dead and past
        if (hit && (active || hr.result === 'ng')) {
          if (!active) continue;
        }
      } else if (hit) {
        continue;
      }

      if (n >= MAX_NOTES) continue;
      const headD = isLong && rt.hold!.active ? Math.max(0, d) : d;
      if (headD < near || headD > far) continue;
      this.tmpM.compose(this.tmpV.set(LANE_X[note.lane]!, this.dir * headD, 0.15), this.laneQ[note.lane]!, this.tmpS.setScalar(1));
      this.notes.setMatrixAt(n, this.tmpM);
      this.tmpM.compose(this.tmpV.set(LANE_X[note.lane]!, this.dir * headD, 0.0), this.laneQ[note.lane]!, this.tmpS.setScalar(1));
      this.outlines.setMatrixAt(n, this.tmpM);
      this.notes.setColorAt(n, note.attackFrom !== undefined ? this.attackColor(f.time) : this.quantColor(note.quant));
      this.fade.setX(n, missed || (f.slipped && f.slipped !== note) ? 0.25 : 1);
      n++;
    }
    for (let i = h; i < this.prevHolds; i++) this.holdPool[i]!.mesh.visible = false;
    this.prevHolds = h;
    this.notes.count = n;
    this.outlines.count = n;
    this.mines.count = m;
    this.uploadPrefix(this.notes.instanceMatrix, n);
    this.uploadPrefix(this.outlines.instanceMatrix, n);
    this.uploadPrefix(this.mines.instanceMatrix, m);
    if (this.notes.instanceColor) this.uploadPrefix(this.notes.instanceColor, n);
    this.uploadPrefix(this.fade, n);

    this.holdGlow.forEach((g, i) => {
      const target = !this.focus && activeHoldLanes[i] && f.held[i] ? 0.35 + 0.12 * Math.sin(f.time * 30) : 0;
      g.mat.uniforms.uAlpha!.value += (target - g.mat.uniforms.uAlpha!.value) * Math.min(1, f.dt * 20);
    });

    this.updateEffects(f.dt);
  }

  /** Free mode frame: the given arrows, nothing else but the effects */
  updateFree(f: { time: number; dt: number; arrows: readonly FreeArrow[] }): void {
    this.time = f.time;
    this.noteMat.uniforms.uTime!.value = f.time;
    let n = 0;
    for (const a of f.arrows) {
      if (n >= MAX_NOTES) break;
      this.tmpS.setScalar(a.scale);
      this.tmpM.compose(this.tmpV.set(a.x, a.y, 0.15), this.laneQ[a.lane]!, this.tmpS);
      this.notes.setMatrixAt(n, this.tmpM);
      this.tmpM.compose(this.tmpV.set(a.x, a.y, 0.0), this.laneQ[a.lane]!, this.tmpS);
      this.outlines.setMatrixAt(n, this.tmpM);
      this.notes.setColorAt(n, this.tmpC.set(a.color ?? this.palette.lane[a.lane]!));
      this.fade.setX(n, a.fade ?? 1);
      n++;
    }
    this.notes.count = n;
    this.outlines.count = n;
    this.mines.count = 0;
    for (let i = 0; i < this.prevHolds; i++) this.holdPool[i]!.mesh.visible = false;
    this.prevHolds = 0;
    this.uploadPrefix(this.notes.instanceMatrix, n);
    this.uploadPrefix(this.outlines.instanceMatrix, n);
    if (this.notes.instanceColor) this.uploadPrefix(this.notes.instanceColor, n);
    this.uploadPrefix(this.fade, n);
    this.updateEffects(f.dt);
  }

  /** Bursts and sparks: both modes */
  private updateEffects(dt: number): void {
    // Instanced bursts
    let bCount = 0;
    const identQ = this.laneQ[2]!; // 0 rotation
    for (let i = 0; i < this.bursts.length; ) {
      const b = this.bursts[i]!;
      const k = (this.time - b.born) / b.life;
      if (k >= 1 || k < 0) {
        const last = this.bursts.pop()!;
        if (i < this.bursts.length) this.bursts[i] = last;
        continue;
      }
      const ease = 1 - (1 - k) * (1 - k) * (1 - k);
      const scale = b.from + (b.to - b.from) * ease;
      this.tmpM.compose(this.tmpV.set(b.x, b.y, 0.3), identQ, this.tmpS.set(scale, scale, 1));
      this.burstMesh.setMatrixAt(bCount, this.tmpM);
      this.burstMesh.setColorAt(bCount, this.tmpC.setRGB(b.r, b.g, b.b));
      this.burstAlpha.setX(bCount, 1 - k);
      this.burstRing.setX(bCount, b.ring);
      bCount++;
      i++;
    }
    this.burstMesh.count = bCount;
    if (bCount > 0) {
      this.uploadPrefix(this.burstMesh.instanceMatrix, bCount);
      if (this.burstMesh.instanceColor) this.uploadPrefix(this.burstMesh.instanceColor, bCount);
      this.uploadPrefix(this.burstAlpha, bCount);
      this.uploadPrefix(this.burstRing, bCount);
    }

    // Compacted particles: 0 iterations and 0 GPU draw/upload cost when pCount === 0
    if (this.pCount > 0) {
      const drag = Math.exp(-dt * 2.2);
      for (let i = 0; i < this.pCount; ) {
        const life = this.pLife[i]! - dt;
        if (life <= 0) {
          const last = --this.pCount;
          if (i < last) {
            this.pPos[i * 3] = this.pPos[last * 3]!;
            this.pPos[i * 3 + 1] = this.pPos[last * 3 + 1]!;
            this.pPos[i * 3 + 2] = this.pPos[last * 3 + 2]!;
            this.pVel[i * 3] = this.pVel[last * 3]!;
            this.pVel[i * 3 + 1] = this.pVel[last * 3 + 1]!;
            this.pVel[i * 3 + 2] = this.pVel[last * 3 + 2]!;
            this.pCol[i * 3] = this.pCol[last * 3]!;
            this.pCol[i * 3 + 1] = this.pCol[last * 3 + 1]!;
            this.pCol[i * 3 + 2] = this.pCol[last * 3 + 2]!;
            this.pSize[i] = this.pSize[last]!;
            this.pAlpha[i] = this.pAlpha[last]!;
            this.pLife[i] = this.pLife[last]!;
            this.pMax[i] = this.pMax[last]!;
          }
          continue;
        }
        this.pLife[i] = life;
        this.pVel[i * 3] = this.pVel[i * 3]! * drag;
        this.pVel[i * 3 + 1] = this.pVel[i * 3 + 1]! * drag + this.dir * 6 * dt;
        this.pPos[i * 3] = this.pPos[i * 3]! + this.pVel[i * 3]! * dt;
        this.pPos[i * 3 + 1] = this.pPos[i * 3 + 1]! + this.pVel[i * 3 + 1]! * dt;
        this.pPos[i * 3 + 2] = this.pPos[i * 3 + 2]! + this.pVel[i * 3 + 2]! * dt;
        this.pAlpha[i] = Math.max(0, life / this.pMax[i]!);
        i++;
      }
      this.pGeo.setDrawRange(0, this.pCount);
      if (this.pCount > 0) {
        this.uploadPrefix(this.pGeo.attributes.position as THREE.BufferAttribute, this.pCount);
        this.uploadPrefix(this.pGeo.attributes.aColor as THREE.BufferAttribute, this.pCount);
        this.uploadPrefix(this.pGeo.attributes.aSize as THREE.BufferAttribute, this.pCount);
        this.uploadPrefix(this.pGeo.attributes.aAlpha as THREE.BufferAttribute, this.pCount);
      }
    }
  }

  dispose(): void {
    this.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      mesh.geometry?.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose();
    });
  }
}
