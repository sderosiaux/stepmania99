import { expect, it, vi } from 'vitest';
import type * as THREE from 'three';

// A full-size buffer is 280 MB on a Retina screen, and the picture needs one. The real passes run on it; only the GPU is
// a stand-in, which notes where they draw.

const { drawnOn } = vi.hoisted(() => ({ drawnOn: [] as (THREE.WebGLRenderTarget | null)[] }));
vi.mock('three', async (original) => ({
  ...(await original<typeof THREE>()),
  WebGLRenderer: class {
    outputColorSpace = 'srgb';
    target: THREE.WebGLRenderTarget | null = null;
    getPixelRatio() { return 2; }
    getRenderTarget() { return this.target; }
    setRenderTarget(target: THREE.WebGLRenderTarget | null) { this.target = target; }
    getClearColor(c: THREE.Color) { return c; }
    getClearAlpha() { return 1; }
    setClearColor() {}
    setPixelRatio() {}
    setSize() {}
    clear() {}
    clearDepth() {}
    render() { drawnOn.push(this.target); }
  },
}));

import { Stage } from '../../../src/render/stage';

it.each([['day', false], ['night', true]])('%s: every frame is drawn on the same full-size buffer, then on the screen', (_, night) => {
  const stage = new Stage(document.createElement('canvas'));
  stage.setNight(night);
  drawnOn.length = 0;
  for (let i = 0; i < 3; i++) stage.render(1 / 60);
  expect(new Set(drawnOn.filter((t) => t?.samples)).size).toBe(1);
  expect(drawnOn.filter((t) => t === null)).toHaveLength(3);
});
