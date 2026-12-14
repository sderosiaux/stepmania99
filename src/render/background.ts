import * as THREE from 'three';
import harbor from '../assets/harbor.webp';
import { THEME } from './theme';

// A single sunset rooftop across the menus and every stage. The rail lights,
// skyline and reflections follow the audio beat and the player's combo.
// The background pass runs in linear color before the stage's bloom.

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

vec2 cover(float ratio) {
  return (vUv - 0.5) * min(vec2(1.0), vec2(ratio, 1.0 / ratio)) + 0.5;
}

// The two strips of LEDs sit on the handrail in the illustration. The wave
// travels from the stage out to both ends. Its reflection falls on the tiles.
float equalizer(vec2 uv) {
  float x = abs(uv.x - 0.5) * 152.0;
  float bar = floor(x);
  float step = uBeat - bar * 0.035;
  float wave = 0.5 + 0.5 * sin(step * 3.14159 + sin(bar * 1.4));
  float amplitude = 0.004 + (0.014 + 0.026 * uEnergy) * wave + 0.006 * uPulse;
  float height = uv.y - 0.272;
  float level = abs(height) * (height > 0.0 ? 1.0 : 0.58);
  float mask = 1.0 - smoothstep(amplitude, amplitude + 0.002, level);
  float led = 1.0 - smoothstep(0.21, 0.41, abs(fract(x) - 0.5));
  return mask * led * (height > 0.0 ? 1.0 : 0.18) * smoothstep(8.0, 48.0, x);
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
  vec3 city = texture2D(uHarbor, uv).rgb;
  vec3 neon = mix(uCyan, uMagenta, smoothstep(0.35, 0.65, uv.x));
  // Shade the note highway in play and the top corners under the HUD.
  float lanes = smoothstep(0.26, 0.48, abs(p.x));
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
    if (abs(uv.y - 0.272) < 0.09) {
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

export class Background {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly material: THREE.ShaderMaterial;
  private readonly placeholder: THREE.Texture;
  private readonly reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  private flash = 0;
  private flashColor = new THREE.Color();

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
      },
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    quad.frustumCulled = false;
    this.scene.add(quad);
  }

  dispose(): void {
    this.setImage(null);
    this.placeholder.dispose();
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

  update(p: { width: number; height: number; time: number; beat: number; energy: number; danger: number; dt: number; menu?: boolean }): void {
    const u = this.material.uniforms;
    const frac = p.beat - Math.floor(p.beat);
    u.uMenu!.value = p.menu ?? false;
    u.uStill!.value = this.reducedMotion?.matches ?? false;
    u.uRes!.value.set(p.width, p.height);
    u.uTime!.value = p.time;
    u.uBeat!.value = p.beat;
    u.uPulse!.value = p.beat >= 0 ? Math.exp(-frac * 5) : 0;
    u.uEnergy!.value += (p.energy - u.uEnergy!.value) * Math.min(1, p.dt * 3);
    u.uDanger!.value += (p.danger - u.uDanger!.value) * Math.min(1, p.dt * 4);
    this.flash *= Math.exp(-p.dt * 9);
    u.uFlash!.value = this.flash;
  }
}
