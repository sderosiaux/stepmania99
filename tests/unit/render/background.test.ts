import { afterEach, expect, it, vi } from 'vitest';
import { BufferGeometry, Mesh, ShaderMaterial, SRGBColorSpace, TextureLoader } from 'three';
import { Background } from '../../../src/render/background';

// Exercise the stage inputs and texture lifecycle without requiring a GPU in jsdom.
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('shares one harbor across menus and play and follows changes to motion and focus settings', () => {
  const media = { matches: false };
  vi.stubGlobal('matchMedia', () => media);
  const load = vi.spyOn(TextureLoader.prototype, 'load');
  const bg = new Background();
  const quad = bg.scene.children[0] as Mesh<BufferGeometry, ShaderMaterial>;
  const u = quad.material.uniforms;
  const city = u.uHarbor!.value;
  expect(city.colorSpace).toBe(SRGBColorSpace);
  const dispose = vi.spyOn(city, 'dispose');
  const frame = { width: 1440, height: 900, time: 15, beat: 12, energy: .5, danger: 0, dt: .1 };
  bg.update({ ...frame, menu: true });
  expect(u.uMenu!.value).toBe(true);
  expect(u.uPulse!.value).toBe(1);
  expect(u.uStill!.value).toBe(false);

  bg.update({ ...frame, beat: 12.5 });
  expect(u.uMenu!.value).toBe(false);
  expect(u.uPulse!.value).toBeLessThan(.1);
  bg.setFocus(true);
  expect(u.uFocus!.value).toBe(true);
  bg.setFocus(false);
  media.matches = true;
  bg.update({ ...frame, menu: true });
  expect(u.uFocus!.value).toBe(false);
  expect(u.uStill!.value).toBe(true);
  expect(load).toHaveBeenCalledOnce();
  expect(u.uHarbor!.value).toBe(city);
  bg.dispose();
  expect(dispose).toHaveBeenCalledOnce();
});
