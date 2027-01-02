import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { Perspective, ScrollDirection } from '../types';
import { Background } from './background';
import { Playfield, LANE_SPACING, NOTE_HEIGHT } from './playfield';

// ============================================================================
// WebGL stage: background + playfield → bloom → screen.
// ============================================================================

/** Visible world height in flat mode (StepMania's 480px screen holds 7.5 arrows) */
const FLAT_VIEW_HEIGHT = 7.5;
const FLAT_FOV = 20;
/** From the receptors to the near edge of the screen, flat mode, world units */
const RECEPTOR_MARGIN = 0.85;

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly background = new Background();
  readonly playfield = new Playfield();
  /**
   * Arcade games' own objects (orbs, rings, masks…), drawn with the playfield and its bloom.
   * Plane z = 0 in the free layout is the screen (freeArea, worldToScreen). A game empties it when it leaves.
   */
  readonly overlay = new THREE.Group();
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FLAT_FOV, 1, 0.1, 200);
  private readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly bgPass: RenderPass;
  private readonly mainPass: RenderPass;
  private perspective: Perspective = 'flat';
  private scroll: ScrollDirection = 'up';
  /** Reflex drill: no lanes, arrows anywhere on the plane z = 0, which fills the screen */
  private free = false;
  /** Visible world height at z = 0 in flat mode */
  private viewH = FLAT_VIEW_HEIGHT;
  private readonly tmpProj = new THREE.Vector3();
  private readonly tmpProjB = new THREE.Vector3();
  private width = 1;
  private height = 1;

  constructor(private readonly canvas: HTMLCanvasElement) {
    // EffectComposer renders offscreen; MSAA and depth belong on the composer's HalfFloat render target, not the final quad canvas
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, depth: false, powerPreference: 'high-performance', alpha: false });
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.scene.add(this.playfield.group);
    this.scene.add(this.overlay);

    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, target);
    this.bgPass = new RenderPass(this.background.scene, this.background.camera);
    this.mainPass = new RenderPass(this.scene, this.camera);
    this.mainPass.clear = false;
    this.mainPass.clearDepth = true;
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.7, 0.45, 0.82);
    this.composer.addPass(this.bgPass);
    this.composer.addPass(this.mainPass);
    this.composer.addPass(this.bloom);
    const output = new OutputPass();
    // Every pass draws on the same buffer. Swapping after the last one would only bring in the second, 280 MB on a Retina screen
    output.needsSwap = false;
    this.composer.addPass(output);

    this.resize();
  }

  /** `free`: the reflex drill's layout, always flat, playfield centered on the screen */
  setPerspective(p: Perspective, free = false, scroll: ScrollDirection = 'up'): void {
    this.perspective = free ? 'flat' : p;
    this.scroll = free ? 'up' : scroll;
    this.free = free;
    this.playfield.setPerspective(this.perspective, this.scroll === 'down');
    this.playfield.setFree(free);
    this.resize();
  }

  resize(): void {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.width = w;
    this.height = h;
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.composer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.bloom.resolution.set(w / 2, h / 2);
    this.camera.aspect = w / h;

    if (this.perspective === 'flat') {
      // Keep the 4 lanes on screen on narrow viewports
      const minWidth = LANE_SPACING * 4 + 1.2;
      const viewH = Math.max(FLAT_VIEW_HEIGHT, minWidth / this.camera.aspect);
      this.viewH = viewH;
      this.camera.fov = FLAT_FOV;
      const dist = viewH / 2 / Math.tan(THREE.MathUtils.degToRad(FLAT_FOV / 2));
      this.camera.position.set(0, 0, dist);
      this.camera.lookAt(0, 0, 0);
      const receptorOffset = viewH / 2 - RECEPTOR_MARGIN;
      const y = this.free ? 0 : this.scroll === 'down' ? -receptorOffset : receptorOffset;
      this.playfield.group.position.set(0, y, 0);
      // The arcade's fields stay as they were: an instrument's history is only comparable on the same picture
      this.playfield.squareUp(this.free ? 1 : 1 - NOTE_HEIGHT / dist, -y);
    } else {
      this.camera.fov = 52;
      this.camera.position.set(0, -6.0, 5.4);
      this.camera.lookAt(0, 4.0, 0);
      this.playfield.group.position.set(0, -1.1, 0);
      this.playfield.squareUp(1, 0);
    }
    this.camera.updateProjectionMatrix();
    this.playfield.setPixelScale(h);
  }

  /** Free layout: the plane's visible size in world units, centered on 0 */
  freeArea(): { width: number; height: number } {
    return { width: this.viewH * this.camera.aspect, height: this.viewH };
  }

  /** Screen position (0..1, from the top left) of a point of the playfield's plane */
  worldToScreen(x: number, y: number): [number, number] {
    this.playfield.group.updateMatrixWorld();
    this.camera.updateMatrixWorld();
    const v = this.tmpProj.set(x, y, 0).applyMatrix4(this.playfield.group.matrixWorld).project(this.camera);
    return [(v.x + 1) / 2, (1 - v.y) / 2];
  }

  /** Free layout: the point of the plane z = 0 under a screen position (0..1, from the top left) */
  screenToWorld(sx: number, sy: number): [number, number] {
    const { width, height } = this.freeArea();
    return [(sx - 0.5) * width, (0.5 - sy) * height];
  }

  /** Screen-space Y (0 top .. 1 bottom) of the receptor line, for HUD placement */
  receptorScreenY(): number {
    // Right after a layout change, before any frame has updated the matrices
    this.playfield.group.updateMatrixWorld();
    this.camera.updateMatrixWorld();
    const v = this.tmpProj.set(0, 0, 0).applyMatrix4(this.playfield.group.matrixWorld).project(this.camera);
    return (1 - v.y) / 2;
  }

  /** How long an arrow is in sight before its time, real ms: the flat field goes on past the edge of the screen */
  inSightMs(cmod: number): number {
    return this.playfield.wayMs(cmod, this.perspective === 'flat' ? this.viewH - RECEPTOR_MARGIN : Infinity);
  }

  /** Screen-space X span (0..1) of the lane panel at the receptor line */
  laneScreenSpan(): [number, number] {
    this.playfield.group.updateMatrixWorld();
    this.camera.updateMatrixWorld();
    const a = this.tmpProj.set(-LANE_SPACING * 2, 0, 0).applyMatrix4(this.playfield.group.matrixWorld).project(this.camera);
    const b = this.tmpProjB.set(LANE_SPACING * 2, 0, 0).applyMatrix4(this.playfield.group.matrixWorld).project(this.camera);
    return [(a.x + 1) / 2, (b.x + 1) / 2];
  }

  /** Focus mode: no bloom, calm background, bare playfield */
  setFocus(on: boolean): void {
    this.bloom.enabled = !on;
    this.background.setFocus(on);
    this.playfield.setFocus(on);
  }

  /** Night mode: the background is not drawn at all, in menus as in play: notes on black */
  setNight(on: boolean): void {
    this.bgPass.enabled = !on;
    // With no background pass before it, the playfield pass is the one that clears the frame
    this.mainPass.clear = on;
    this.playfield.setNight(on);
  }

  /**
   * A shock, 0..1. The city takes it: the camera is placed in resize() and nowhere else, because the lanes, the
   * receptors and the path of the notes are what the player times against, and may not move by a pixel in a song
   */
  shake(amount: number): void {
    this.background.shake(amount);
  }

  /** Where the line of light on the rail hears the music (audio/levels.ts) */
  listenTo(levels: (out: Float32Array) => boolean): void {
    this.background.hear = levels;
  }

  /** Menus: background only, pulsing on `beat` */
  renderMenu(p: { time: number; beat: number; dt: number; energy?: number }): void {
    this.playfield.group.visible = false;
    this.overlay.visible = false;
    this.background.update({ menu: true, width: this.width, height: this.height, time: p.time, beat: p.beat, energy: p.energy ?? 0.25, danger: 0, dt: p.dt });
    this.render(p.dt);
    this.playfield.group.visible = true;
    this.overlay.visible = true;
  }

  render(dt: number): void {
    this.composer.render(dt);
  }

  get size(): { width: number; height: number } {
    return { width: this.width, height: this.height };
  }

  dispose(): void {
    this.background.dispose();
    this.playfield.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }
}
