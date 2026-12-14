// @vitest-environment node
import { readFileSync, statSync } from 'node:fs';
import { expect, it } from 'vitest';
import { effects, mixCrowd, renderEffect, renderVoice } from '../../../scripts/sound-design.mjs';

// Exercise the offline mix and the shipped bank without an API key or an audio decoder.
const assets: Record<string, { file: string; kind: string; durationMs: number }> =
  JSON.parse(readFileSync('public/sfx/manifest.json', 'utf8')).assets;
const frames = (ms: number) => Math.round(ms * 44100 / 1000);

it.each(['ui-move', 'ui-change', 'ui-select', 'ui-back', 'ui-start', 'ui-title', 'score-tick'] as const)(
  '%s responds to input within 5 ms and leaves headroom',
  (id) => {
    const pcm = renderEffect(id);
    expect(pcm.subarray(0, 2 * frames(5)).some((s) => Math.abs(s) > 0.01)).toBe(true);
    expect(pcm.every((s) => Math.abs(s) < 1)).toBe(true);
    expect(pcm.length).toBe(2 * frames(effects[id].ms));
  },
);

it('keeps the announcer centered at onset and lets reflections decay in stereo', () => {
  const impulse = Float32Array.of(1);
  const wet = renderVoice(impulse, 400);
  expect(wet.length).toBe(2 * (impulse.length + frames(400)));
  expect(wet.every(Number.isFinite)).toBe(true);
  expect(wet[0]).toBeGreaterThan(0);
  expect(wet[0]).toBe(wet[1]);
  expect(wet.some((s, i) => i % 2 === 0 && s !== wet[i + 1])).toBe(true);
  expect(() => renderVoice(Float32Array.of(0), 400)).toThrow(/silent/i);
});

it('brings the crowd in after the call and leaves no click at the end', () => {
  const mix = new Float32Array(2 * frames(1000));
  mixCrowd(mix, new Float32Array(mix.length).fill(1), 200, 0.6);
  expect(mix.subarray(0, 2 * frames(200)).every((sample) => sample === 0)).toBe(true);
  expect(mix[2 * frames(460)]).toBeCloseTo(0.6);
  expect(mix.at(-1)).toBe(0);
});

it('ships the rendered effects and leaves room between READY and GO', () => {
  for (const { file, durationMs } of Object.values(assets)) {
    expect(statSync(`public/sfx/${file}`).size, file).toBeGreaterThan(0);
    expect(durationMs, file).toBeGreaterThan(0);
  }
  for (const [id, { ms }] of Object.entries(effects)) {
    expect(assets[id]?.kind, id).toBe('sfx');
    expect(Math.abs(assets[id]!.durationMs - ms), id).toBeLessThan(5);
  }
  // On the shortest lead-in, READY is at +250 ms and GO is at +1300 ms.
  expect(assets['vo-ready']!.durationMs).toBeLessThan(1300 - 250);
});

it.each([100, 200, 500])('ships distinct announcer takes for %i combo', (combo) => {
  const takes = ['', '-alt'].map((suffix) => {
    const asset = assets[`vo-combo-${combo}${suffix}`]!;
    expect(asset.kind).toBe('voice');
    return readFileSync(`public/sfx/${asset.file}`);
  });
  expect(takes[0]!.equals(takes[1]!)).toBe(false);
});
