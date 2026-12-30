import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/audio', () => ({ audio: { play1: vi.fn() } }));

import { PadSetupScreen } from '../../../src/ui/pad-setup';
import { OPTIONS, PANEL_GROUPS, optionForKey } from '../../../src/ui/options';
import { openOptionsPanel } from '../../../src/ui/options-panel';
import { loadSettings, saveSettings } from '../../../src/ui/storage';
import { DEFAULT_SETTINGS } from '../../../src/types';
import type { PadMapping } from '../../../src/input/pad-mapping';

function pad(pressed: number[] = []): Gamepad {
  return {
    id: 'Test Dance Pad',
    index: 0,
    mapping: '',
    timestamp: 1,
    connected: true,
    buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: pressed.includes(i), touched: false, value: 0 })),
    axes: [0, 0],
  } as unknown as Gamepad;
}

describe('Pad setup screen', () => {
  let current: Gamepad | null;
  let parent: HTMLElement;
  let onSave: ReturnType<typeof vi.fn>;
  let onClose: ReturnType<typeof vi.fn>;
  let screen: PadSetupScreen;

  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    current = null;
    parent = document.createElement('div');
    document.body.appendChild(parent);
    onSave = vi.fn();
    onClose = vi.fn();
    screen = new PadSetupScreen(parent, { onSave, onClose }, () => [current]);
  });

  afterEach(() => {
    parent.remove();
    vi.unstubAllGlobals();
  });

  const frame = (buttons: number[] | null) => {
    current = buttons ? pad(buttons) : null;
    screen.tick();
  };
  const step = (b: number) => {
    frame([b]);
    frame([]);
  };
  const text = (sel: string) => parent.querySelector(sel)?.textContent ?? '';
  const key = (code: string) => window.dispatchEvent(new KeyboardEvent('keydown', { code }));

  it('asks for each arrow, saves after the fourth (no keyboard needed)', () => {
    screen.show(null);
    expect(text('.pad-readout')).toContain('LEFT');
    expect(text('.pad-current')).toContain('Automatic');
    frame(null); // no pad yet
    frame([]);
    step(0);
    expect(text('.pad-readout')).toContain('DOWN');
    step(3);
    step(2);
    expect(onSave).not.toHaveBeenCalled();
    step(1);
    expect(onSave).toHaveBeenCalledTimes(1);
    const saved = onSave.mock.calls[0]![0] as PadMapping;
    expect(saved.lanes.map((l) => l.kind === 'button' && l.index)).toEqual([0, 3, 2, 1]);
    expect(saved.padName).toBe('Test Dance Pad');
    expect(text('[data-lane="1"] .pad-input')).toBe('Button 3');
    expect(text('.pad-readout')).toContain('Saved');
    expect(text('.pad-current')).toBe('Now: Custom (Test Dance Pad)');
  });

  it('pad names are shown as text, not HTML', () => {
    screen.show({ lanes: [{ kind: 'button', index: 0 }, { kind: 'button', index: 1 }, { kind: 'button', index: 2 }, { kind: 'button', index: 3 }], padName: '<img src=x onerror=alert(1)>' });
    expect(parent.querySelector('.pad-current img')).toBeNull();
    expect(text('.pad-current')).toContain('<img');
  });

  it('after saving, stepped arrows light up', () => {
    screen.show(null);
    frame([]);
    [0, 3, 2, 1].forEach(step);
    frame([1]); // right
    expect(parent.querySelector('[data-lane="3"]')!.classList.contains('pressed')).toBe(true);
    expect(parent.querySelector('[data-lane="0"]')!.classList.contains('pressed')).toBe(false);
  });

  it('buttons follow calibration: Esc Cancel, Enter Done (only once saved)', () => {
    screen.show(null);
    const done = parent.querySelector('[data-act="done"]') as HTMLButtonElement;
    const cancel = parent.querySelector('[data-act="cancel"]') as HTMLButtonElement;
    expect(done.textContent).toContain('Enter');
    expect(cancel.textContent).toContain('Esc');
    expect(done.disabled).toBe(true);
    key('Enter'); // nothing to confirm yet
    expect(onClose).not.toHaveBeenCalled();
    frame([]);
    [0, 3, 2, 1].forEach(step);
    expect(done.disabled).toBe(false);
    expect(cancel.hidden).toBe(true);
    key('Enter');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('R starts over, Esc closes without saving a half mapping', () => {
    screen.show(null);
    frame([]);
    step(0);
    key('KeyR');
    expect(text('[data-lane="0"] .pad-input')).toBe('—');
    expect(text('.pad-readout')).toContain('LEFT');
    key('Escape');
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(parent.querySelector('.pad-setup')!.classList.contains('hidden')).toBe(true);
  });

  it('two pads connected: what rests on one (an axis at -1) is not a step; the pad stepped on is the one learned', () => {
    const other = (axis: number) => ({ ...pad(), index: 1, id: 'Racing wheel', axes: [0, 0, axis] }) as unknown as Gamepad;
    let wheel = other(-1);
    let dance = pad();
    const two = new PadSetupScreen(parent, { onSave, onClose }, () => [dance, wheel]);
    two.show(null);
    for (let i = 0; i < 4; i++) two.tick();
    expect(text('[data-lane="0"] .pad-input')).toBe('—');
    dance = pad([2]);
    two.tick();
    expect(text('[data-lane="0"] .pad-input')).toBe('Button 2');
    // From here on the other pad is ignored
    dance = pad();
    wheel = other(1);
    two.tick();
    expect(text('[data-lane="1"] .pad-input')).toBe('—');
    key('Escape');
  });

  it('shows the saved pad; no separate "automatic" button (R redoes the setup)', () => {
    screen.show({ lanes: [{ kind: 'button', index: 0 }, { kind: 'button', index: 3 }, { kind: 'button', index: 2 }, { kind: 'button', index: 1 }], padName: 'Old pad' });
    expect(text('.pad-current')).toContain('Custom (Old pad)');
    expect(parent.querySelector('[data-act="auto"]')).toBeNull();
    key('Backspace');
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('Dance pad option', () => {
  it('is in the options panel, under Controller, on B', () => {
    expect(PANEL_GROUPS.find((g) => g.title === 'Controller')?.ids).toEqual(['pad', 'debounce', 'keys']);
    expect(optionForKey({ code: 'KeyB', shiftKey: false })).toEqual({ id: 'pad', dir: 1 });
    expect(OPTIONS.pad.value(DEFAULT_SETTINGS)).toBe('Automatic');
    expect(OPTIONS.pad.value({ ...DEFAULT_SETTINGS, padMapping: { lanes: [{ kind: 'button', index: 0 }, { kind: 'button', index: 1 }, { kind: 'button', index: 2 }, { kind: 'button', index: 3 }] } })).toBe('Custom');
  });

  it('like Calibrate, is not offered in a battle room: the battle would start under the setup screen', () => {
    const padSetup = vi.fn();
    void openOptionsPanel({ settings: () => DEFAULT_SETTINGS, inRoom: true, change: vi.fn(), calibrate: vi.fn(), padSetup });
    expect(document.querySelector<HTMLButtonElement>('.op-row[data-id="pad"]')!.disabled).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyB' }));
    expect(padSetup).not.toHaveBeenCalled();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape' }));
    expect(document.querySelector('.options-panel')).toBeNull();
  });

  it('out of a room, B in the options panel opens the setup', () => {
    const padSetup = vi.fn();
    void openOptionsPanel({ settings: () => DEFAULT_SETTINGS, inRoom: false, change: vi.fn(), calibrate: vi.fn(), padSetup });
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyB' }));
    expect(padSetup).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.options-panel')).toBeNull();
  });

  it('is saved and loaded with the settings; broken saved data falls back to automatic', () => {
    const padMapping: PadMapping = { lanes: [{ kind: 'button', index: 0 }, { kind: 'button', index: 3 }, { kind: 'button', index: 2 }, { kind: 'button', index: 1 }] };
    saveSettings({ ...DEFAULT_SETTINGS, padMapping });
    expect(loadSettings().padMapping).toEqual(padMapping);
    localStorage.setItem('sm99.settings.v2', JSON.stringify({ ...DEFAULT_SETTINGS, padMapping: { lanes: 'oops' } }));
    expect(loadSettings().padMapping).toBeNull();
    localStorage.clear();
    expect(loadSettings().padMapping).toBeNull();
  });
});
