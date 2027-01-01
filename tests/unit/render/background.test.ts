import { afterEach, describe, expect, it, vi } from 'vitest';
import { BufferGeometry, Mesh, ShaderMaterial, SRGBColorSpace, TextureLoader } from 'three';
import { Background, echoesOf } from '../../../src/render/background';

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

const uniforms = (bg: Background) => (bg.scene.children[0] as Mesh<BufferGeometry, ShaderMaterial>).material.uniforms;
const play = { width: 1440, height: 900, time: 0, beat: 0, energy: 0.5, danger: 0, dt: 1 / 60 };
/** `s` seconds of play, `fps` frames each */
const run = (bg: Background, s: number, over: object = {}, fps = 60, each = () => {}) => {
  for (let i = 1; i <= s * fps; i++) {
    bg.update({ ...play, time: i / fps, dt: 1 / fps, ...over });
    each();
  }
};

describe('a shock', () => {
  it('shakes the city, in proportion, and dies down', () => {
    const reach = (amount: number) => {
      const bg = new Background();
      bg.shake(amount);
      let far = 0;
      run(bg, 0.5, {}, 60, () => (far = Math.max(far, Math.abs(uniforms(bg).uShift!.value.y))));
      run(bg, 3);
      expect(Math.abs(uniforms(bg).uShift!.value.y)).toBeLessThan(1e-5);
      return far;
    };
    expect(reach(1)).toBeGreaterThan(reach(0.3) * 2);
  });

  it('never uncovers the edge of the picture', () => {
    const bg = new Background();
    bg.shake(1);
    run(bg, 1, {}, 240, () => {
      // Drawn larger by more than it moves, on the side nearest to the point it grows from: the horizon, 0.37 up
      const { x, y, z } = uniforms(bg).uShift!.value;
      expect(0.5 * z).toBeGreaterThanOrEqual(Math.abs(x));
      expect(0.37 * z).toBeGreaterThanOrEqual(Math.abs(y));
    });
  });

  it('with reduced motion, neither shocks nor speed move anything', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const bg = new Background();
    bg.shake(1);
    bg.slam(1, '#fff');
    run(bg, 0.2, { speed: 1 });
    expect([...uniforms(bg).uShift!.value.toArray(), uniforms(bg).uSpeed!.value]).toEqual([0, 0, 0, 0]);
  });
});

describe('the line of light is the music, and a combo grows it', () => {
  const rows = (bg: Background) => {
    const { data, width, height } = uniforms(bg).uMusic!.value.image as { data: Uint8Array; width: number; height: number };
    return { at: (row: number) => [...data.slice(row * width, (row + 1) * width)], live: height - 1, ring: height - 1 };
  };
  const loud = (level: number) => (out: Float32Array) => (out.fill(level), true);

  it('more echoes the longer the combo, and always something left to earn', () => {
    const at = [0, 10, 50, 100, 200, 400, 800, 1600].map(echoesOf);
    expect(at[0]).toBe(0);
    for (let i = 1; i < at.length; i++) expect(at[i]! - at[i - 1]!).toBeGreaterThan(1);
    // The texture has to hold them all
    expect(echoesOf(1e6)).toBeLessThan(rows(new Background()).ring - 1);
  });

  it('they come one at a time, and all go when the combo or the song does', () => {
    const bg = new Background();
    const echoes = () => uniforms(bg).uEchoes!.value as number;
    run(bg, 1, { combo: 400 });
    expect(echoes()).toBeCloseTo(2.5, 1);
    run(bg, 20, { combo: 400 });
    expect(echoes()).toBeCloseTo(echoesOf(400), 6);
    run(bg, 1, { combo: 0 });
    expect(echoes()).toBeLessThan(0.15);
    run(bg, 2, { combo: 400, speed: 1 });
    run(bg, 3, { menu: true });
    expect([echoes(), uniforms(bg).uSpeed!.value].every((v) => v < 0.01)).toBe(true);
  });

  it('follows the music: quick to rise, slower to fall; each half beat leaves its shape behind', () => {
    const bg = new Background();
    bg.hear = loud(1);
    for (let i = 0; i < 12; i++) bg.update({ ...play, beat: 4.1 });
    const r = rows(bg);
    expect(Math.min(...r.at(r.live))).toBeGreaterThan(250);
    const before = uniforms(bg).uHead!.value as number;
    bg.update({ ...play, beat: 4.5 });
    const head = uniforms(bg).uHead!.value as number;
    expect(head).toBe((before + 1) % r.ring);
    bg.hear = loud(0);
    bg.update({ ...play, beat: 4.6 });
    expect(r.at(r.live)[0]).toBeGreaterThan(200);
    for (let i = 0; i < 90; i++) bg.update({ ...play, beat: 4.7 });
    expect(Math.max(...r.at(r.live))).toBe(0);
    // The echo keeps what it heard
    expect(Math.min(...r.at(head))).toBeGreaterThan(250);
  });

  it('with no beat it does not listen: a tempo test must not see the beat it asks for', () => {
    const bg = new Background();
    bg.hear = vi.fn(loud(1));
    for (let i = 0; i < 30; i++) bg.update({ ...play, beat: -1 });
    expect(bg.hear).not.toHaveBeenCalled();
    expect(uniforms(bg).uLive!.value).toBe(0);
  });

  it('a milestone runs up every echo, once', () => {
    const bg = new Background();
    expect(uniforms(bg).uCrest!.value).toBeGreaterThan(echoesOf(1e6) + 10);
    bg.crest();
    run(bg, 0.5, { combo: 400 });
    expect(uniforms(bg).uCrest!.value).toBeGreaterThan(5);
    expect(uniforms(bg).uCrest!.value).toBeLessThan(echoesOf(1e6));
    run(bg, 2, { combo: 400 });
    expect(uniforms(bg).uCrest!.value).toBeGreaterThan(echoesOf(1e6) + 10);
  });
});
