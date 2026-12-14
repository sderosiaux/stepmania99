import { describe, expect, it, vi } from 'vitest';
import { AudioEngine } from '../../../src/audio';

// A small Web Audio graph records when samples and gain envelopes would play.
function engine() {
  const connect = (target: unknown) => target;
  const source = () => ({
    buffer: { id: '' }, playbackRate: { value: 1 }, start: vi.fn(), stop: vi.fn(), connect,
    onended: null as (() => void) | null,
  });
  const sources: ReturnType<typeof source>[] = [];
  const ctx = {
    currentTime: 1, state: 'running',
    createBufferSource: () => {
      const node = source();
      sources.push(node);
      return node;
    },
    createGain: () => ({ gain: { value: 1, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn() }, connect }),
  };
  const duck = { cancelScheduledValues: vi.fn(), setTargetAtTime: vi.fn() };
  const buses = { music: ctx.createGain(), sfx: ctx.createGain(), voice: ctx.createGain(), duck: { gain: duck } };
  const ids = ['vo-ready', 'go-sweep', 'vo-go', 'ui-title', 'vo-welcome', 'vo-combo-100', 'vo-combo-100-alt', 'vo-combo-200', 'vo-cleared'];
  const sfx = new Map(ids.map((id) => [id, {
    kind: id.startsWith('vo-') ? 'voice' : 'sfx', buffer: { id, duration: 1.6 }, onset: 0.01,
    speech: id.endsWith('-alt') ? 1.2 : 1,
  }]));
  const audio = new AudioEngine();
  Object.assign(audio, { ctx, sfx, buses });
  return { audio, ctx, sources, duck, sfx };
}

it('prepares the theme even while suspended and reuses it for the welcome and the rest of the bank', async () => {
  const { audio, ctx, sources } = engine();
  const resume = vi.fn(async () => { ctx.state = 'running'; });
  const decodeAudioData = vi.fn(async () => ({ duration: 64, numberOfChannels: 0, length: 0 }));
  Object.assign(ctx, { state: 'suspended', resume, decodeAudioData });
  const requests: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    requests.push(url.split('/').at(-1)!);
    if (!url.endsWith('manifest.json')) return new Response(new ArrayBuffer(1));
    return Response.json({ assets: {
      'music-menu': { file: 'theme.mp3', kind: 'music' },
      'vo-ready': { file: 'ready.mp3', kind: 'voice' },
    } });
  });
  try {
    await audio.loadTitle();
    expect(requests).toEqual(['manifest.json', 'theme.mp3']);
    expect(resume).not.toHaveBeenCalled();
    expect(audio.playMenuMusic()).toBe(false);
    await audio.unlock();
    expect(audio.playMenuMusic()).toBe(true);
    await Promise.all([audio.loadSfx(), audio.loadSfx()]);
    audio.playIntro();
    expect(requests).toEqual(['manifest.json', 'theme.mp3', 'ready.mp3']);
    expect(sources).toHaveLength(3); // one loop, the title sting and welcome
  } finally {
    vi.unstubAllGlobals();
  }
});

describe('song previews', () => {
  function player() {
    const { audio, sources } = engine();
    Object.assign(audio, { menuTrack: { buffer: { id: 'menu' }, loopStart: 0, loopEnd: 64 } });
    const load = vi.spyOn(audio, 'loadMusic').mockImplementation(async (id) => Object.assign({} as AudioBuffer, { id, duration: 15 }));
    return { audio, sources, load };
  }

  it('keeps the menu and then the previous preview playing until the next buffer arrives', async () => {
    const { audio, sources } = player();
    audio.playMenuMusic();
    for (const url of ['A', 'B']) {
      const previous = sources.at(-1)!;
      const pending = audio.playPreview(url, 3, 5);
      expect(previous.stop).not.toHaveBeenCalled();
      await pending;
      const next = sources.at(-1)!;
      expect(next.buffer.id).toBe(url);
      expect(previous.stop.mock.calls[0]![0]).toBeGreaterThan(next.start.mock.calls[0]![0]);
    }
  });

  it('keeps A at the same position when B loads after the cursor returns to A', async () => {
    const { audio, sources, load } = player();
    await audio.playPreview('A', 0, 5);
    await Promise.all([audio.playPreview('B', 0, 5), audio.playPreview('A', 0, 5)]);
    expect(load).toHaveBeenCalledTimes(2);
    expect(sources).toHaveLength(1);
    expect(sources[0]!.stop).not.toHaveBeenCalled();
  });

  it('falls back to the menu only if the failed preview is still selected', async () => {
    const { audio, sources, load } = player();
    await audio.playPreview('A', 0, 5);
    load.mockRejectedValue(new Error('decode failed'));
    const stale = audio.playPreview('B', 0, 5);
    audio.cancelPreviewLoad();
    await stale;
    expect(sources[0]!.stop).not.toHaveBeenCalled();
    await audio.playPreview('C', 0, 5);
    expect(sources[0]!.stop).toHaveBeenCalledOnce();
    expect(sources.map((s) => s.buffer.id)).toEqual(['A', 'menu']);
  });

  it.each([true, false])('cannot start audio after leaving song select (decoded: %s)', async (decoded) => {
    const { audio, sources, load } = player();
    if (!decoded) load.mockRejectedValue(new Error('decode failed'));
    const pending = audio.playPreview('B', 0, 5);
    audio.stopPreview();
    await pending;
    expect(sources).toHaveLength(0);
  });
});

describe('announcer', () => {
  it('cancels the scheduled welcome, its music dip and the title sting on a quick start', () => {
    const { audio, ctx, sources, duck } = engine();
    audio.playIntro();
    expect(sources.map((s) => s.buffer.id)).toEqual(['ui-title', 'vo-welcome']);
    expect(sources[1]!.start).toHaveBeenCalledWith(1.5, 0.01);
    ctx.currentTime = 1.2;
    audio.stopMenuMusic();
    for (const s of sources) expect(s.stop.mock.calls[0]![0]).toBeLessThan(1.5);
    expect(duck.cancelScheduledValues).toHaveBeenCalledWith(1.2);
    expect(duck.setTargetAtTime).toHaveBeenLastCalledWith(1, 1.2, expect.any(Number));
  });

  it('keeps the welcome over a preview until gameplay takes over', async () => {
    const { audio, sources } = engine();
    vi.spyOn(audio, 'loadMusic').mockResolvedValue({ duration: 10 } as AudioBuffer);
    audio.playIntro();
    await audio.playPreview('song', 0, 5);
    expect(sources[0]!.stop).toHaveBeenCalled();
    expect(sources[1]!.stop).not.toHaveBeenCalled();
    audio.stopMenuMusic();
    expect(sources[1]!.stop).toHaveBeenCalled();
  });

  it.each([0.75, 1, 1.5])('lands the sweep on GO at %i× and cancels all three cues on pause', (rate) => {
    const { audio, sources } = engine();
    audio.setSong(null, rate);
    audio.play(-3200 * rate);
    audio.scheduleCountdown(-2950 * rate, -1500 * rate);
    expect(sources.map((s) => s.buffer.id)).toEqual(['vo-ready', 'go-sweep', 'vo-go']);
    const [, sweep, go] = sources.map((s) => s.start.mock.calls[0]![0]);
    expect(go - sweep).toBeCloseTo(0.3);
    audio.pause(-2800 * rate);
    for (const s of sources) expect(s.stop).toHaveBeenCalledOnce();
  });

  it('rotates takes per milestone and uses the remaining one when a download fails', () => {
    const { audio, sources, sfx } = engine();
    for (const id of ['vo-combo-100', 'vo-combo-200', 'vo-combo-100', 'vo-combo-100'] as const) audio.play1(id);
    expect(sources.map((s) => s.buffer.id)).toEqual(['vo-combo-100', 'vo-combo-200', 'vo-combo-100-alt', 'vo-combo-100']);
    sfx.delete('vo-combo-100');
    audio.play1('vo-combo-100');
    expect(sources.at(-1)!.buffer.id).toBe('vo-combo-100-alt');
  });

  it('releases music as the words end, including on a longer alternate take', () => {
    const { audio, duck, sources } = engine();
    audio.play1('vo-combo-100', { duck: true });
    expect(duck.setTargetAtTime.mock.calls[0]![0]).toBeGreaterThan(0.7);
    expect(duck.setTargetAtTime).toHaveBeenLastCalledWith(1, 2, expect.any(Number));
    sources[0]!.onended!();
    audio.play1('vo-combo-100', { duck: true, rate: 1.5 });
    expect(duck.setTargetAtTime).toHaveBeenLastCalledWith(1, expect.closeTo(1.8, 5), expect.any(Number));
  });

  it('fades a last-note combo under the clear call and cancels the right voice on exit', () => {
    const { audio, sources } = engine();
    audio.play1('vo-combo-100', { duck: true });
    audio.play1('vo-cleared', { duck: true });
    expect(sources[0]!.stop).toHaveBeenCalled();
    sources[0]!.onended!();
    audio.stopSong();
    expect(sources[1]!.stop).toHaveBeenCalled();
  });

  it('never ducks music for a muted announcer', () => {
    const { audio, duck } = engine();
    audio.setVolumes({ music: 1, voice: 0, sfx: 1 });
    audio.play1('vo-combo-100', { duck: true });
    expect(duck.setTargetAtTime).not.toHaveBeenCalled();
  });
});
