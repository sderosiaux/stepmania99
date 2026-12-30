import { audio } from '../audio';
import { keyLabel } from '../arcade/keys';
import { DIRECTIONS } from '../types';
import { activeKeyMapping, KeyLearner, RESERVED_KEY_CODES, type KeyMapping } from '../input/key-mapping';
import { escapeHtml } from './dom';

// ============================================================================
// Keyboard 4K setup: press one key per arrow (LEFT → DOWN → UP → RIGHT) to
// bind spread layouts such as D F J K, Z X , . or Q W O P. Arrow keys always
// stay bound alongside the four custom keys. Backspace restores S D K L.
// ============================================================================

export interface KeySetupCallbacks {
  onSave: (mapping: KeyMapping | null) => void;
  onClose: () => void;
}

const ARROW = ['←', '↓', '↑', '→'];
const NAME = DIRECTIONS.map((d) => d.toUpperCase());

function describeKeyMapping(m: KeyMapping | null): string {
  const keys = activeKeyMapping(m).map(keyLabel).join(' ');
  return m ? `Custom (${keys})` : `Default (${keys})`;
}

export class KeySetupScreen {
  private readonly root: HTMLElement;
  private learner = new KeyLearner();
  private saved: KeyMapping | null = null;
  private finished = false;
  private held = new Set<string>();
  private visible = false;

  constructor(
    parent: HTMLElement,
    private readonly cb: KeySetupCallbacks
  ) {
    this.root = document.createElement('div');
    this.root.className = 'calib pad-setup key-setup hidden';
    parent.appendChild(this.root);
  }

  show(current: KeyMapping | null): void {
    this.visible = true;
    this.held.clear();
    this.root.innerHTML = `
      <div class="calib-card glass">
        <h2>Keyboard 4K setup</h2>
        <p class="calib-lead">Press one key for each arrow when it lights up (for example <b>D F J K</b>). The arrow keys always keep working too.</p>
        <div class="pad-arrows">${ARROW.map((a, i) => `<div class="pad-arrow" data-lane="${i}"><span class="pad-glyph">${a}</span><span class="pad-name">${NAME[i]}</span><span class="pad-input">—</span></div>`).join('')}</div>
        <div class="calib-readout pad-readout"></div>
        <div class="pad-current">Now: <b>${escapeHtml(describeKeyMapping(current))}</b></div>
        <div class="calib-actions">
          <button class="btn" data-act="cancel"><kbd>Esc</kbd> Cancel</button>
          <button class="btn" data-act="default"><kbd>⌫</kbd> Default (S D K L)</button>
          <button class="btn" data-act="restart"><kbd>${escapeHtml(keyLabel('KeyR'))}</kbd> Start over</button>
          <button class="btn btn-primary" data-act="done" disabled><kbd>Enter</kbd> Done</button>
        </div>
      </div>`;
    this.root.classList.remove('hidden');
    this.root.querySelector('[data-act="cancel"]')!.addEventListener('click', () => this.close());
    this.root.querySelector('[data-act="default"]')!.addEventListener('click', () => this.resetDefault());
    this.root.querySelector('[data-act="restart"]')!.addEventListener('click', () => this.restart());
    this.root.querySelector('[data-act="done"]')!.addEventListener('click', () => this.finished && this.close());
    window.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('keyup', this.onKeyUp, true);
    this.restart();
  }

  private restart(): void {
    this.learner = new KeyLearner();
    this.saved = null;
    this.finished = false;
    this.held.clear();
    this.root.querySelectorAll('.pad-input').forEach((el) => (el.textContent = '—'));
    this.syncHeld();
    this.render();
  }

  private resetDefault(): void {
    this.commit(null);
    activeKeyMapping(null).forEach((code, lane) => {
      (this.root.querySelector(`[data-lane="${lane}"] .pad-input`) as HTMLElement).textContent = keyLabel(code);
    });
    this.render();
  }

  private commit(mapping: KeyMapping | null): void {
    this.saved = mapping;
    this.finished = true;
    this.cb.onSave(mapping);
    (this.root.querySelector('.pad-current b') as HTMLElement).textContent = describeKeyMapping(mapping);
    audio.play1('ui-select');
  }

  private render(notice?: string): void {
    const step = this.finished ? 4 : this.learner.step;
    this.root.querySelectorAll<HTMLElement>('.pad-arrow').forEach((el, lane) => {
      el.classList.toggle('current', !this.finished && lane === step);
      el.classList.toggle('learned', lane < step);
    });
    (this.root.querySelector('[data-act="done"]') as HTMLButtonElement).disabled = !this.finished;
    (this.root.querySelector('[data-act="cancel"]') as HTMLElement).hidden = this.finished;
    (this.root.querySelector('[data-act="restart"]') as HTMLElement).hidden = !this.finished;
    const readout = this.root.querySelector('.pad-readout') as HTMLElement;
    if (notice) {
      readout.innerHTML = notice;
    } else if (this.finished) {
      readout.innerHTML = `<b>Saved.</b> Press your keys to test them here, <kbd>${escapeHtml(keyLabel('KeyR'))}</kbd> to rebind, or <kbd>Enter</kbd> when done.`;
    } else {
      readout.innerHTML = `Press a key for <b>${NAME[step]}</b> · <kbd>⌫</kbd> resets to default`;
    }
  }

  private syncHeld(): void {
    const active = activeKeyMapping(this.saved);
    this.root.querySelectorAll<HTMLElement>('.pad-arrow').forEach((el, lane) => {
      el.classList.toggle('pressed', this.finished && this.held.has(active[lane]!));
    });
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!this.visible) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    if (e.code === 'Escape') {
      this.close();
      return;
    }
    if (e.code === 'Backspace') {
      this.resetDefault();
      return;
    }
    if (this.finished) {
      if (e.code === 'Enter' || e.code === 'NumpadEnter') {
        this.close();
        return;
      }
      if (e.code === 'KeyR' && !activeKeyMapping(this.saved).includes('KeyR')) {
        this.restart();
        return;
      }
      this.held.add(e.code);
      this.syncHeld();
      return;
    }
    if (e.code.startsWith('Arrow')) {
      this.render(`Arrow keys always stay active — pick your 4 custom keys for <b>${NAME[this.learner.step]}</b>.`);
      return;
    }
    if (RESERVED_KEY_CODES.has(e.code)) {
      this.render(`That key is reserved for menus — pick another key for <b>${NAME[this.learner.step]}</b>.`);
      return;
    }
    const lane = this.learner.feed(e.code);
    if (lane === null) {
      this.render(`Already taken — pick a different key for <b>${NAME[this.learner.step]}</b>.`);
      return;
    }
    (this.root.querySelector(`[data-lane="${lane}"] .pad-input`) as HTMLElement).textContent = keyLabel(e.code);
    audio.play1('ui-change', { gain: 0.7 });
    if (this.learner.done) this.commit(this.learner.mapping());
    this.render();
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    if (!this.visible) return;
    if (this.held.delete(e.code)) this.syncHeld();
  };

  private close(): void {
    if (!this.visible) return;
    this.visible = false;
    this.held.clear();
    window.removeEventListener('keydown', this.onKeyDown, true);
    window.removeEventListener('keyup', this.onKeyUp, true);
    this.root.classList.add('hidden');
    audio.play1('ui-back');
    this.cb.onClose();
  }
}
