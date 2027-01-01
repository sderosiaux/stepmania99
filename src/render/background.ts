import * as THREE from 'three';
import harbor from '../assets/harbor.webp';
import { THEME } from './theme';
import { BANDS } from '../audio/levels';

// A single sunset rooftop across the menus and every stage. The line of light on
// the rail is the music; the skyline and reflections follow its beat and the run.
// The background pass runs in linear color before the stage's bloom.
//
// The line is also where a run shows: on each half beat it leaves an echo that
// rises and fades over the city, and the longer the combo, the more of them there
// are. That is the place for a reward: beside the lanes, slow, and made of the
// song, so nobody has to look at it.
//
// In play it is also where speed is allowed to blur and shocks to shake: nobody
// reads the skyline, so it smears away from the horizon with the chart's density
// and takes the blows, while the field in front stays sharp and still.

/** Height of the horizon in the picture */
const HORIZON = 0.37;
/** Rows of the music's texture: a ring of echoes one longer than a run can show, then the line itself */
const ROWS = 29;

const vertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const fragment = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform vec2 uRes;
uniform float uTime;
uniform float uBeat;
uniform float uPulse;
uniform float uEnergy;
uniform float uDanger;
uniform float uFlash;
uniform vec3 uFlashColor;
uniform vec3 uDeep;
uniform vec3 uHorizon;
uniform vec3 uCyan;
uniform vec3 uMagenta;
uniform sampler2D uHarbor;
uniform sampler2D uImage;
uniform float uImageMix;
uniform float uImageAspect;
uniform bool uFocus;
uniform bool uMenu;
uniform bool uStill;
/** The chart's speed, 0..1 */
uniform float uSpeed;
/** A shock: shift and zoom of the picture */
uniform vec3 uShift;
/** The music, one column per band. Rows: the last echoes, in a ring, then the line as it is now */
uniform sampler2D uMusic;
/** 1 once the line follows the music; the beat alone moves it otherwise */
uniform float uLive;
/** Row of the newest echo, how far it is on its way to the next place, and how many there are */
uniform float uHead;
uniform float uRise;
uniform float uEchoes;
/** A milestone runs up the echoes: the one it is at */
uniform float uCrest;

const vec2 HORIZON = vec2(0.5, ${HORIZON.toFixed(2)});
const float RAIL = 0.272;
const float ROWS = ${ROWS.toFixed(1)};
/** From one echo to the next, and how far a loud note lifts one */
const float STEP = 0.0135;
const float HILL = 3.6;

vec2 cover(float ratio) {
  return (vUv - 0.5) * min(vec2(1.0), vec2(ratio, 1.0 / ratio)) + 0.5;
}

/** How loud the music is at x. Low notes at the edges of the screen, high ones by the lanes: what moves most is farthest from the eyes */
float heard(float x, float row) {
  return texture2D(uMusic, vec2(clamp((0.5 - abs(x - 0.5)) / 0.34, 0.0, 1.0), (row + 0.5) / ROWS)).r;
}

// The two strips of LEDs sit on the handrail in the illustration. Their reflection
// falls on the tiles. With no music to follow, a wave travels out to both ends.
float equalizer(vec2 uv) {
  float x = abs(uv.x - 0.5) * 152.0;
  float bar = floor(x);
  float step = uBeat - bar * 0.035;
  float wave = 0.5 + 0.5 * sin(step * 3.14159 + sin(bar * 1.4));
  wave = mix(wave, heard(0.5 + (bar + 0.5) / 152.0, ROWS - 1.0), uLive);
  float amplitude = 0.004 + (0.014 + 0.026 * uEnergy) * (1.0 + 0.36 * uLive) * wave + 0.006 * uPulse;
  float height = uv.y - RAIL;
  float level = abs(height) * (height > 0.0 ? 1.0 : 0.58);
  float mask = 1.0 - smoothstep(amplitude, amplitude + 0.002, level);
  float led = 1.0 - smoothstep(0.21, 0.41, abs(fract(x) - 0.5));
  return mask * led * (height > 0.0 ? 1.0 : 0.18) * smoothstep(8.0, 48.0, x);
}

/**
 * The echoes: their light, the share of it a milestone turns to gold, and how much of the city the hills under them
 * hide. Near hills hide the far ones, so the search goes from front to back and stops in the first one
 */
vec3 echoes(vec2 uv) {
  float h = (uv.y - RAIL) / STEP - uRise;
  vec3 seen = vec3(0.0);
  if (uv.y < RAIL || h > uEchoes + HILL + 1.0) return seen;
  for (int i = 0; i < 6; i++) {
    float k = floor(h) - 4.0 + float(i);
    if (k < 0.0 || k > uEchoes) continue;
    // Pixels above this one
    float d = (h - k - HILL * heard(uv.x, mod(uHead - k, ROWS - 1.0))) * STEP * uRes.y;
    float near = 1.0 - k / (uEchoes + 1.0);
    float line = (1.0 - smoothstep(0.5, 1.5, abs(d))) * pow(near, 1.2);
    seen.xy += line * vec2(1.0, exp(-0.3 * (k - uCrest) * (k - uCrest)));
    if (d < 0.0) {
      seen.z = smoothstep(0.0, 0.5, near);
      break;
    }
  }
  // Under the first one, down to the rail
  if (h < 0.0) seen.z = 1.0;
  return seen;
}

/**
 * The skyline, smeared toward the horizon by speed. The jitter turns six taps into grain instead of six ghosts.
 * seen, 0..1: behind the lanes the city is almost black, and one tap is as good as six
 */
vec3 skyline(vec2 uv, float seen) {
  float blur = 0.07 * uSpeed * uSpeed;
  if (blur < 0.002) return texture2D(uHarbor, uv).rgb;
  // Explicit level of detail: inside a branch that differs between pixels there are no derivatives to choose one with
  if (seen < 0.02) return textureLod(uHarbor, uv, 0.5).rgb;
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 6; i++) sum += textureLod(uHarbor, mix(uv, HORIZON, blur * (float(i) + jitter) / 6.0), 0.5).rgb;
  return sum / 6.0;
}

void main() {
  float aspect = uRes.x / uRes.y;
  vec2 p = (vUv - 0.5) * vec2(aspect, 1.0);
  float edge = smoothstep(0.0, 0.5, abs(vUv.x - 0.5));
  vec3 sky = mix(uDeep, uHorizon, 1.0 - vUv.y);
  if (uFocus) {
    gl_FragColor = vec4(sky * (0.34 - edge * 0.16), 1.0);
    return;
  }

  vec2 uv = cover(aspect / (16.0 / 9.0));
  uv = HORIZON + (uv - HORIZON) * (1.0 - uShift.z) - uShift.xy;
  float lanes = smoothstep(0.26, 0.48, abs(p.x));
  vec3 city = skyline(uv, uMenu ? 1.0 : lanes);
  vec3 neon = mix(uCyan, uMagenta, smoothstep(0.35, 0.65, uv.x));
  // Shade the note highway in play and the top corners under the HUD.
  float light = uMenu ? mix(0.26, 0.54, edge) : mix(0.036, 0.52, lanes);
  light *= 1.0 - smoothstep(0.62, 0.97, vUv.y) * (uMenu ? 0.44 : 0.76);
  vec3 col = sky * 0.2 + city * light;

  // A simfile jacket colors the sky only during its own run.
  if (!uMenu && uImageMix > 0.0) {
    vec3 art = texture2D(uImage, cover(aspect / uImageAspect), 4.0).rgb;
    col = mix(col, art * 0.32, lanes * smoothstep(0.4, 0.7, uv.y) * uImageMix);
  }

  if (!uStill) {
    // Light up windows and their reflections, leaving the darks alone.
    float glow = smoothstep(0.12, 0.82, max(city.r, city.b));
    col += city * glow * light * (0.17 * uPulse + 0.2 * uEnergy);
    if (uEchoes > 0.01 && lanes > 0.0) {
      vec3 e = echoes(uv);
      col *= 1.0 - 0.62 * e.z * min(1.0, uEchoes / 6.0);
      col += (neon * 0.7 * (e.x - e.y) + vec3(1.0, 0.66, 0.12) * 1.3 * e.y) * lanes;
    }
    if (abs(uv.y - RAIL) < 0.09) {
      col += neon * equalizer(uv) * light * (0.58 + 0.52 * uEnergy);
    }
    // A pair of soft stage lights sweep the sky from the opposite shores.
    float h = uv.y - 0.36;
    if (h > 0.0) {
      float x = abs(uv.x - 0.5) - 0.32;
      float swing = 0.24 * sin(uTime * 0.48 + sign(p.x)) - 0.16;
      float beam = abs(x - h * swing) / (0.007 + 0.064 * h);
      col += neon * (1.0 - smoothstep(0.0, 1.0, beam)) * exp(-h * 6.0)
             * (0.05 + 0.14 * uEnergy) * (uMenu ? 0.6 : lanes);
    }
    col += uFlashColor * uFlash * 0.075 * edge;
  }

  float danger = uDanger * edge * edge * (uStill ? 0.28 : 0.34 + 0.15 * sin(uTime * 6.0));
  col = mix(col, vec3(0.9, 0.012, 0.058), danger);
  gl_FragColor = vec4(col, 1.0);
}
`;

/** Echoes a run can have */
const MAX_ECHOES = 26;
/** How many a combo is worth: quick at first, and still one more between 800 and 1000 */
export const echoesOf = (combo: number): number => Math.min(MAX_ECHOES, 4 * Math.log2(1 + combo / 25));
/** Echoes a milestone passes per second */
const CREST_SPEED = 24;

/** How far a full shock moves the city, share of the picture's height */
const SHAKE = 0.02;

export class Background {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly material: THREE.ShaderMaterial;
  private readonly placeholder: THREE.Texture;
  private readonly reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  private flash = 0;
  private flashColor = new THREE.Color();
  /** What is left of the last shock, 0..1, and how much closer the last grade brought the city */
  private shaken = 0;
  private closer = 0;
  /** The music being heard, per band 0..1, into the array; false when there is none */
  hear: ((out: Float32Array) => boolean) | null = null;
  private readonly bands = new Float32Array(BANDS);
  /** The line on the rail: quick to rise, slow to fall */
  private readonly line = new Float32Array(BANDS);
  private readonly music = new THREE.DataTexture(new Uint8Array(BANDS * ROWS), BANDS, ROWS, THREE.RedFormat);
  /** Half beat of the last echo */
  private half = -1;

  constructor() {
    this.placeholder = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    this.placeholder.needsUpdate = true;
    const city = new THREE.TextureLoader().load(harbor);
    city.colorSpace = THREE.SRGBColorSpace;
    this.material = new THREE.ShaderMaterial({
      vertexShader: vertex,
      fragmentShader: fragment,
      depthWrite: false,
      depthTest: false,
      uniforms: {
        uRes: { value: new THREE.Vector2(1, 1) },
        uTime: { value: 0 },
        uBeat: { value: 0 },
        uPulse: { value: 0 },
        uEnergy: { value: 0 },
        uDanger: { value: 0 },
        uFlash: { value: 0 },
        uFlashColor: { value: this.flashColor },
        uDeep: { value: new THREE.Color(THEME.bg.deep) },
        uHorizon: { value: new THREE.Color(THEME.bg.horizon) },
        uCyan: { value: new THREE.Color(THEME.accent.cyan) },
        uMagenta: { value: new THREE.Color(THEME.accent.magenta) },
        uHarbor: { value: city },
        uImage: { value: this.placeholder },
        uImageMix: { value: 0 },
        uImageAspect: { value: 16 / 9 },
        uFocus: { value: false },
        uMenu: { value: false },
        uStill: { value: false },
        uSpeed: { value: 0 },
        uShift: { value: new THREE.Vector3() },
        uMusic: { value: this.music },
        uLive: { value: 0 },
        uHead: { value: 0 },
        uRise: { value: 0 },
        uEchoes: { value: 0 },
        uCrest: { value: 1e3 },
      },
    });
    this.music.magFilter = this.music.minFilter = THREE.LinearFilter;
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    quad.frustumCulled = false;
    this.scene.add(quad);
  }

  dispose(): void {
    this.setImage(null);
    this.placeholder.dispose();
    this.music.dispose();
    (this.material.uniforms.uHarbor!.value as THREE.Texture).dispose();
    this.material.dispose();
    (this.scene.children[0] as THREE.Mesh).geometry.dispose();
  }

  private imageToken = 0;

  setImage(url: string | null): void {
    const u = this.material.uniforms;
    const token = ++this.imageToken;
    u.uImageMix!.value = 0;
    if (u.uImage!.value !== this.placeholder) (u.uImage!.value as THREE.Texture).dispose();
    u.uImage!.value = this.placeholder;
    if (!url) return;
    new THREE.TextureLoader().load(
      url,
      (tex) => {
        // A later setImage() wins over a slow load
        if (token !== this.imageToken) {
          tex.dispose();
          return;
        }
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.generateMipmaps = true;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        u.uImage!.value = tex;
        u.uImageAspect!.value = tex.image.width / tex.image.height;
        u.uImageMix!.value = 0.35;
      },
      undefined,
      () => {
        /* missing art is fine */
      }
    );
  }

  setFocus(on: boolean): void {
    this.material.uniforms.uFocus!.value = on;
  }

  hit(color: THREE.ColorRepresentation, amount = 1): void {
    this.flash = Math.min(1, this.flash + amount);
    this.flashColor.set(color);
  }

  /** A shock, 0..1 */
  shake(amount: number): void {
    if (!this.reducedMotion?.matches) this.shaken = Math.min(1, this.shaken + amount);
  }

  /** Results: the grade lands, 0..1, and the city jumps closer */
  slam(weight: number, color: THREE.ColorRepresentation): void {
    this.hit(color, 2.2 * weight);
    if (!this.reducedMotion?.matches) this.closer = 0.035 * weight;
  }

  /** A milestone: a crest of gold runs up the echoes */
  crest(): void {
    this.material.uniforms.uCrest!.value = -1;
  }

  /** `speed` 0..1 and `combo`: in a song only */
  update(p: { width: number; height: number; time: number; beat: number; energy: number; danger: number; dt: number; menu?: boolean; speed?: number; combo?: number }): void {
    const u = this.material.uniforms;
    const frac = p.beat - Math.floor(p.beat);
    u.uMenu!.value = p.menu ?? false;
    const still = this.reducedMotion?.matches ?? false;
    u.uStill!.value = still;
    u.uRes!.value.set(p.width, p.height);
    u.uTime!.value = p.time;
    u.uBeat!.value = p.beat;
    u.uPulse!.value = p.beat >= 0 ? Math.exp(-frac * 5) : 0;
    u.uEnergy!.value += (p.energy - u.uEnergy!.value) * Math.min(1, p.dt * 3);
    u.uDanger!.value += (p.danger - u.uDanger!.value) * Math.min(1, p.dt * 4);
    u.uSpeed!.value += ((still ? 0 : (p.speed ?? 0)) - u.uSpeed!.value) * Math.min(1, p.dt * 1.6);
    // Echoes come one at a time and all go at once
    const [now, due] = [u.uEchoes!.value as number, echoesOf(p.combo ?? 0)];
    u.uEchoes!.value = due > now ? Math.min(due, now + p.dt * 2.5) : due + (now - due) * Math.exp(-p.dt * 5);
    u.uCrest!.value += p.dt * CREST_SPEED;
    // Shaken, and drawn larger by as much as it can move: its edge never shows
    this.shaken *= Math.exp(-p.dt * 5);
    this.closer *= Math.exp(-p.dt * 7);
    const a = SHAKE * this.shaken;
    u.uShift!.value.set(a * Math.sin(p.time * 47) * (9 / 16), a * Math.sin(p.time * 39 + 1), a / HORIZON + this.closer);
    this.listen(p.beat, p.dt);
    this.flash *= Math.exp(-p.dt * 9);
    u.uFlash!.value = this.flash;
  }

  /**
   * The line takes the shape of the music, and leaves an echo of it on each half beat. With no beat to follow
   * (the arcade's instruments) it does not listen: a tempo test must not show the beat it asks for
   */
  private listen(beat: number, dt: number): void {
    const u = this.material.uniforms;
    const live = beat >= 0 && this.hear !== null && this.hear(this.bands);
    u.uLive!.value += ((live ? 1 : 0) - u.uLive!.value) * Math.min(1, dt * 4);
    const data = this.music.image.data as Uint8Array;
    for (let b = 0; b < BANDS; b++) {
      const to = live ? this.bands[b]! : 0;
      const d = to - this.line[b]!;
      this.line[b]! += d * (1 - Math.exp(-dt * (d > 0 ? 45 : 7)));
      data[BANDS * (ROWS - 1) + b] = 255 * this.line[b]!;
    }
    const at = Math.max(0, beat) * 2;
    const half = Math.floor(at);
    if (half !== this.half) {
      // Smoothed over its neighbours: an echo is a hill, not a comb
      const head = ((u.uHead!.value as number) + 1) % (ROWS - 1);
      for (let b = 0; b < BANDS; b++) {
        const near = (o: number) => this.line[Math.min(BANDS - 1, Math.max(0, b + o))]!;
        data[BANDS * head + b] = 255 * (0.3 * near(0) + 0.22 * (near(-1) + near(1)) + 0.13 * (near(-2) + near(2)));
      }
      u.uHead!.value = head;
      this.half = half;
    }
    u.uRise!.value = at - half;
    this.music.needsUpdate = true;
  }
}
