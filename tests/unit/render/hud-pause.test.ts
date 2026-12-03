import { describe, expect, it, vi } from 'vitest';
import { Hud } from '../../../src/render/hud';

describe('pause card', () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);

  const card = (quit?: string) => {
    const parent = document.createElement('div');
    const hud = new Hud(parent);
    hud.showPause(true, false, quit);
    return parent.querySelector('.hud-pause-card')!.textContent!.replace(/\s+/g, ' ');
  };

  it('in song select play: restart, and Esc back to song select', () => {
    expect(card()).toContain('R restart from the top');
    expect(card()).toContain('Esc quit to song select');
  });

  it('an arcade chart says where Esc leads, and offers no restart', () => {
    const text = card('abandon the run (it counts as a death)');
    expect(text).toContain('Esc abandon the run (it counts as a death)');
    expect(text).not.toContain('restart');
    expect(text).not.toContain('song select');
  });
});
