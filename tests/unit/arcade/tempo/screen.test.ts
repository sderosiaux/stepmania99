import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import * as THREE from 'three';

/** The fake audio clock: song time moves with the test's perf time from the last play() */
const clock = vi.hoisted(() => ({ perf: 0, from: 0, startPerf: 0 }));

vi.mock('../../../../src/audio', () => ({
  audio: {
    ready: true,
    unlock: vi.fn(async () => {}),
    play1: vi.fn(),
    stopPreview: vi.fn(),
    stopMenuMusic: vi.fn(),
    setSong: vi.fn(),
    stopSong: vi.fn(),
    sync: vi.fn(),
    play: vi.fn((fromMs: number) => {
      clock.from = fromMs;
      clock.startPerf = clock.perf;
    }),
    songTimeAt: (perf: number) => clock.from + (perf - clock.startPerf),
    scheduledSongTimeMs: () => clock.from + (clock.perf - clock.startPerf),
    scheduleAt: vi.fn(),
    tone: vi.fn(),
  },
}));

import { audio } from '../../../../src/audio';
import { TempoScreen, type TempoInput, type TempoStage } from '../../../../src/arcade/tempo/screen';
import { SilentRing } from '../../../../src/arcade/tempo/ring';
import { tempo } from '../../../../src/arcade/tempo';
import { CLEAR_BEATS, UNLOCK_BEATS, silenceAt, silentBeat, tempoRuns, tempoState, tierOf, type TempoRun, type TierId } from '../../../../src/arcade/tempo/rules';
import { DEFAULT_SETTINGS, type InputSource, type Settings } from '../../../../src/types';
import type { LaneInput } from '../../../../src/input';

const mock = (f: unknown) => f as Mock;

describe('Tempo screen', () => {
  let parent: HTMLElement;
  let queue: LaneInput[];
  let onClose: Mock;
  let screen: TempoScreen;
  let settings: Settings;
  let overlay: THREE.Group;
  let stage: TempoStage;

  const lanes: TempoInput = {
    start: vi.fn(),
    stop: vi.fn(),
    pollGamepads: vi.fn(),
    drain: () => queue.splice(0),
  };

  const frame = (t: number) => {
    clock.perf = t;
    screen.frame(t);
  };
  /** Frames every 20 ms up to perf time `t` */
  const runTo = (t: number) => {
    while (clock.perf + 20 < t) frame(clock.perf + 20);
    frame(t);
  };
  /** Perf time at which song time `ms` is heard */
  const at = (ms: number) => clock.startPerf + (ms - clock.from);
  const press = (lane: number, timestamp: number, source: InputSource = 'keyboard') => queue.push({ lane, timestamp, pressed: true, source });
  /** Tap silent beat k of the tier, `off` ms from it as judged (the offset setting is heard on top) */
  const tapBeat = (tier: TierId, k: number, off = 0, lane = 0) => {
    const t = at(silentBeat(tierOf(tier), k)!.time + off + settings.offsetMs);
    runTo(t);
    press(lane, t);
    frame(t + 1);
  };
  const key = (code: string) => window.dispatchEvent(new KeyboardEvent('keydown', { code }));
  const text = (sel: string) => parent.querySelector(sel)?.textContent ?? '';
  const root = () => parent.querySelector('.tempo') as HTMLElement;
  const open = () => {
    screen = new TempoScreen(parent, stage, { onClose }, lanes, () => clock.perf);
    screen.show(() => settings);
  };
  const reopen = () => {
    screen.close();
    parent.innerHTML = '';
    open();
  };

  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.clearAllMocks();
    vi.restoreAllMocks();
    Object.assign(clock, { perf: 10_000, from: 0, startPerf: 0 });
    queue = [];
    settings = { ...DEFAULT_SETTINGS };
    overlay = new THREE.Group();
    stage = {
      playfield: { updateFree: vi.fn(), hitAt: vi.fn(), explodeAt: vi.fn(), flashAt: vi.fn() },
      background: { update: vi.fn() },
      overlay,
      size: { width: 1600, height: 900 },
      render: vi.fn(),
      setPerspective: vi.fn(),
      setFocus: vi.fn(),
      freeArea: () => ({ width: 16, height: 9 }),
      worldToScreen: (x: number, y: number): [number, number] => [x / 16 + 0.5, 0.5 - y / 9],
    } as unknown as TempoStage;
    parent = document.createElement('div');
    document.body.appendChild(parent);
    onClose = vi.fn();
    open();
  });

  afterEach(() => {
    screen.close();
    parent.remove();
    vi.unstubAllGlobals();
  });

  it('opens on the intro card: tier 1, an empty history that says what it will show, the ring in the stage', () => {
    expect(text('.arc-card h2')).toBe('Tempo');
    expect(text('.arc-option b')).toBe('1 Pulse');
    expect(text('.tempo-pattern')).toContain('100 BPM, every beat');
    expect(text('.arc-empty')).toContain('per tier and per input');
    expect(text('.arc-hint')).toBe('Hold 64 silent beats to unlock 2 Fast.');
    expect(overlay.children).toHaveLength(1);
    expect(stage.setPerspective).toHaveBeenCalledWith(DEFAULT_SETTINGS.perspective, true);
    expect(root().classList.contains('running')).toBe(false);
  });

  it('Enter starts a silent clock; the 8 clicks go on it ahead of time, accents on beats 1 and 5, then nothing', () => {
    key('Enter');
    expect(screen.running).toBe(true);
    expect(audio.setSong).toHaveBeenCalledWith(null);
    expect(audio.play).toHaveBeenCalledWith(-1200);
    // A second ahead on the audio clock: the first click (song 0) is scheduled at song -1000
    frame(at(-1001));
    expect(audio.scheduleAt).not.toHaveBeenCalled();
    frame(at(-1000));
    expect(mock(audio.scheduleAt).mock.calls).toEqual([['assist-clap', 0, 1]]);
    // Tap along through the silence so the attempt lasts
    for (let k = 0; k < 20; k++) tapBeat(1, k);
    expect(screen.running).toBe(true);
    const calls = mock(audio.scheduleAt).mock.calls;
    expect(calls.map(([, t]) => t)).toEqual([0, 600, 1200, 1800, 2400, 3000, 3600, 4200]);
    expect(calls.map(([, , gain]) => gain)).toEqual([1, 0.5, 0.5, 0.5, 1, 0.5, 0.5, 0.5]);
    expect(audio.tone).not.toHaveBeenCalled();
  });

  it('Three over two: the intro also plays a lane tone for each hand, ← for the left clock, → for the right', () => {
    tempoState.set({ tier: 8, unlocked: 8 });
    reopen();
    expect(text('.arc-option b')).toBe('8 Three over two');
    key('Enter');
    runTo(at(silenceAt(tierOf(8)) + 50));
    const tones = mock(audio.tone).mock.calls as [number, { at: number }][];
    expect(tones.filter(([lane]) => lane === 0)).toHaveLength(12);
    expect(tones.filter(([lane]) => lane === 3)).toHaveLength(8);
    expect(Math.max(...tones.map(([, o]) => o.at))).toBeLessThan(silenceAt(tierOf(8)));
  });

  it('taps hold silent beats: the count moves on a held tap, each tap leaves a dot on the track; intro taps do not count', () => {
    key('Enter');
    const intro = at(1200 + 40);
    runTo(intro);
    press(1, intro);
    frame(intro + 1);
    expect(text('.tempo-count b')).toBe('0');
    expect(parent.querySelector('.tempo-count')!.classList.contains('dim')).toBe(true);
    expect(parent.querySelectorAll('.tempo-dot.intro')).toHaveLength(1);
    tapBeat(1, 0, 30);
    tapBeat(1, 1, -15, 3);
    tapBeat(1, 2, 0, 2);
    expect(text('.tempo-count b')).toBe('3');
    expect(parent.querySelector('.tempo-count')!.classList.contains('dim')).toBe(false);
    const dots = [...parent.querySelectorAll<HTMLElement>('.tempo-dot:not(.intro)')];
    expect(dots.map((d) => d.style.left)).toEqual(['60%', '45%', '50%']);
    expect(dots.map((d) => d.dataset.grade)).toEqual(['perfect', 'marvelous', 'marvelous']);
  });

  it('the phase says listen during the clicks, then silence from the last one, and where counting starts', () => {
    tempoState.set({ tier: 5, unlocked: 5 });
    reopen();
    key('Enter');
    frame(clock.perf);
    expect(text('.tempo-phase')).toBe('LISTEN · 0 / 8');
    runTo(at(600));
    expect(text('.tempo-phase')).toBe('LISTEN · 2 / 8');
    runTo(at(4200));
    expect(text('.tempo-phase')).toBe('SILENCE');
    expect(text('.tempo-line')).toBe('Keep the beat · counting from beat 9½');
  });

  it("the player's offset is taken off: with +30 ms, a tap heard 30 ms late is on the beat", () => {
    settings = { ...settings, offsetMs: 30 };
    key('Enter');
    tapBeat(1, 0);
    tapBeat(1, 1);
    tapBeat(1, 2, 100);
    expect(tempoRuns.all()[0]).toMatchObject({
      held: 2,
      taps: [
        [0, 0],
        [1, 0],
      ],
      end: { kind: 'late', beat: 2, offset: 100 },
    });
  });

  it('a break cracks the ring and says where; the attempt is saved; the card comes once the crack has played', () => {
    const crack = vi.spyOn(SilentRing.prototype, 'crack');
    key('Enter');
    tapBeat(1, 0, 10);
    tapBeat(1, 1, 20);
    tapBeat(1, 2, 30);
    tapBeat(1, 3, 96);
    expect(screen.running).toBe(false);
    expect(crack).toHaveBeenCalledTimes(1);
    expect(text('.tempo-phase')).toBe('BREAK');
    expect(text('.tempo-line')).toBe('Beat 12, 96 ms late');
    expect(audio.stopSong).toHaveBeenCalled();
    expect(audio.play1).toHaveBeenCalledWith('combo-break', { gain: 0.6 });
    expect(parent.querySelector('.tempo-dot[data-grade="miss"]')).not.toBeNull();
    const runs = tempoRuns.all();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ tier: 1, source: 'keyboard', held: 3, end: { kind: 'late', beat: 3, offset: 96 } });
    // The crack plays first
    const broke = clock.perf;
    frame(broke + 500);
    expect(root().classList.contains('running')).toBe(true);
    frame(broke + 900);
    expect(root().classList.contains('running')).toBe(false);
    expect(text('.arc-big b')).toBe('3');
    expect(text('.arc-big small')).toBe('/ 128 silent beats');
    expect(text('.arc-sub')).toBe('Beat 12, 96 ms late · Keyboard');
    expect(text('.arc-tag')).toBe('First run on keyboard');
    expect(text('.tempo-stats li:first-child')).toBe('Tendency+20 ms late');
    // Three taps say nothing about a tempo
    expect(text('.tempo-stats li:last-child')).toBe('Drift—');
    expect(text('.arc-side h3')).toBe('Keyboard · Pulse · 1 run · best 3');
    expect(text('.arc-recent b')).toBe('3late');
  });

  it('no tap after the intro: the break is beat 9, 90 ms after it', () => {
    key('Enter');
    runTo(at(4800 + 90 + 89));
    expect(screen.running).toBe(true);
    runTo(at(4800 + 90 + 91));
    expect(screen.running).toBe(false);
    expect(text('.tempo-line')).toBe('Beat 9, no tap');
    expect(tempoRuns.all()[0]).toMatchObject({ held: 0, taps: [], end: { kind: 'missed', beat: 0 } });
  });

  it('in silence nothing follows the beat: no sound, no change on screen, the ring lights only for a tap', () => {
    const flash = vi.spyOn(SilentRing.prototype, 'flash');
    key('Enter');
    runTo(at(4200 + 10));
    const head = text('.tempo-head');
    expect(head).toContain('SILENCE');
    flash.mockClear();
    mock(audio.scheduleAt).mockClear();
    mock(audio.tone).mockClear();
    for (let k = 0; k < 24; k++) tapBeat(1, k, k % 3 === 0 ? -20 : 15);
    expect(flash).toHaveBeenCalledTimes(24);
    expect(audio.scheduleAt).not.toHaveBeenCalled();
    expect(audio.tone).not.toHaveBeenCalled();
    expect(audio.play1).not.toHaveBeenCalled();
    expect(text('.tempo-head')).toBe(head);
    expect(text('.tempo-count b')).toBe('24');
    expect(mock(stage.background.update).mock.calls.every(([f]) => (f as { beat: number }).beat === -1)).toBe(true);
  });

  it('Esc mid-attempt stops it without saving; Esc again leaves', () => {
    key('Enter');
    tapBeat(1, 0);
    key('Escape');
    expect(screen.running).toBe(false);
    expect(audio.stopSong).toHaveBeenCalled();
    expect(tempoRuns.all()).toEqual([]);
    expect(text('.arc-notice')).toContain('not saved');
    key('Escape');
    expect(onClose).toHaveBeenCalled();
  });

  it('losing focus mid-attempt stops it, not saved', () => {
    key('Enter');
    tapBeat(1, 0);
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    window.dispatchEvent(new Event('blur'));
    focus.mockRestore();
    expect(screen.running).toBe(false);
    expect(text('.arc-notice')).toContain('lost focus');
    expect(tempoRuns.all()).toEqual([]);
  });

  it('Enter right after a break starts again at once', () => {
    key('Enter');
    tapBeat(1, 0, 120);
    expect(screen.running).toBe(false);
    mock(audio.play).mockClear();
    key('Enter');
    expect(screen.running).toBe(true);
    expect(audio.play).toHaveBeenCalledWith(-1200);
    expect(text('.tempo-count b')).toBe('0');
    expect(parent.querySelectorAll('.tempo-dot')).toHaveLength(0);
  });

  it('holding 64 opens the next tier: the card says so, → moves to it, and no further', () => {
    frame(clock.perf + 1000);
    press(3, clock.perf);
    frame(clock.perf + 10);
    expect(text('.arc-option b')).toBe('1 Pulse');
    key('Enter');
    for (let k = 0; k < UNLOCK_BEATS; k++) tapBeat(1, k, (k % 5) - 2);
    runTo(at(silentBeat(tierOf(1), UNLOCK_BEATS)!.time + 200));
    expect(screen.running).toBe(false);
    frame(clock.perf + 900);
    expect([...parent.querySelectorAll('.arc-tag')].map((t) => t.textContent)).toEqual(['First run on keyboard', 'Unlocked 2 Fast']);
    expect(tempoState.get()).toEqual({ tier: 1, unlocked: 2 });
    // ← → wait a moment after the card: the last taps must not change the tier
    press(3, clock.perf);
    frame(clock.perf + 10);
    expect(text('.arc-option b')).toBe('1 Pulse');
    frame(clock.perf + 1000);
    press(3, clock.perf);
    frame(clock.perf + 10);
    expect(text('.arc-option b')).toBe('2 Fast');
    press(3, clock.perf);
    frame(clock.perf + 10);
    expect(text('.arc-option b')).toBe('2 Fast');
    press(0, clock.perf);
    frame(clock.perf + 10);
    expect(text('.arc-option b')).toBe('1 Pulse');
  });

  it('128 silent beats clear the tier: the attempt ends there', () => {
    tempoState.set({ tier: 2, unlocked: 2 });
    reopen();
    key('Enter');
    for (let k = 0; k < CLEAR_BEATS; k++) tapBeat(2, k, k % 2 ? 8 : -8);
    expect(screen.running).toBe(false);
    expect(audio.play1).toHaveBeenCalledWith('clear-fanfare', { gain: 0.6 });
    expect(text('.tempo-phase')).toBe('CLEAR');
    expect(tempoRuns.all()[0]).toMatchObject({ tier: 2, held: CLEAR_BEATS, end: { kind: 'clear' } });
    expect(tempoState.get()).toEqual({ tier: 2, unlocked: 3 });
    frame(clock.perf + 900);
    expect(text('.arc-card')).toContain('Tier cleared');
  });

  it('a pad starts with ↑, not in the second after the card comes up; the attempt is filed under the pad', () => {
    press(2, clock.perf);
    frame(clock.perf + 10);
    expect(screen.running).toBe(false);
    frame(clock.perf + 1000);
    press(2, clock.perf, 'gamepad');
    frame(clock.perf + 10);
    expect(screen.running).toBe(true);
    const t = at(silentBeat(tierOf(1), 0)!.time + 5);
    runTo(t);
    press(1, t, 'gamepad');
    frame(t + 1);
    runTo(at(silentBeat(tierOf(1), 1)!.time + 200));
    expect(tempoRuns.all()[0]).toMatchObject({ source: 'gamepad', held: 1 });
  });

  it('↑ and → in the same frame on a pad: the attempt starts on the chosen tier, → does not change it under the attempt', () => {
    // Tier 2 open, so a stray → would have somewhere to go
    tempoState.set({ tier: 1, unlocked: 2 });
    frame(clock.perf + 1000);
    press(2, clock.perf, 'gamepad');
    press(3, clock.perf, 'gamepad');
    frame(clock.perf + 10);
    expect(screen.running).toBe(true);
    const t = at(silentBeat(tierOf(1), 0)!.time + 5);
    runTo(t);
    press(1, t, 'gamepad');
    frame(t + 1);
    runTo(at(silentBeat(tierOf(1), 1)!.time + 200));
    frame(clock.perf + 900);
    expect(tempoRuns.all()[0]).toMatchObject({ tier: 1 });
    // The results card is the tier just played, and Again replays it
    expect(text('.arc-option b')).toBe('1 Pulse');
    expect(tempoState.get().tier).toBe(1);
  });

  it('close leaves nothing behind: ring, audio, input, listeners, layout', () => {
    key('Enter');
    tapBeat(1, 0);
    screen.close();
    expect(overlay.children).toHaveLength(0);
    expect(audio.stopSong).toHaveBeenCalled();
    expect(lanes.stop).toHaveBeenCalled();
    expect(stage.setPerspective).toHaveBeenLastCalledWith(DEFAULT_SETTINGS.perspective);
    expect(stage.setFocus).toHaveBeenLastCalledWith(false);
    key('Escape');
    expect(onClose).not.toHaveBeenCalled();
    screen.close();
  });

  it("the tile shows the tier and input played last: best and usual", () => {
    expect(tempo.status()).toBeNull();
    const r = (date: number, held: number, source: InputSource = 'keyboard'): TempoRun => ({
      date,
      tier: 1,
      source,
      held,
      taps: Array.from({ length: held }, (_, k): [number, number] => [k, 0]),
      end: { kind: 'missed', beat: held },
    });
    tempoRuns.add(r(1, 10));
    tempoRuns.add(r(2, 30));
    tempoRuns.add(r(3, 90, 'gamepad'));
    tempoRuns.add(r(4, 20));
    expect(tempo.status()).toBe('Pulse · best 30 · usual 20');
  });
});
