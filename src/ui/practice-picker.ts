import { TIMING_WINDOWS } from '../types';
import { DRILL_JUDGMENT, PRACTICE_MODES, type DrillGrade, type PracticeMode } from '../core/drill';
import { JUDGMENT_LABEL } from '../render/theme';

// ============================================================================
// Practice: one key, then how precise to be. Loop plays the section over and
// over, whatever is hit. Hidden does too, and its arrows vanish, sooner and
// sooner as long as the player does without them (core/blind.ts). Perfect and
// Marvelous are hold drills (core/drill.ts): the first arrow outside the window
// stops the song and takes it back.
// It opens on the last choice, and owns the keyboard while open.
// ============================================================================

const word = (j: keyof typeof JUDGMENT_LABEL): string => JUDGMENT_LABEL[j][0]! + JUDGMENT_LABEL[j].slice(1).toLowerCase();

/**
 * `where`: the section, or the whole song; `held`: the longest hold so far, as text; `hiddenMs`: the longest without
 * the arrows, 0 when never. Resolves to null when closed
 */
export function pickPractice(ctx: { last: PracticeMode; where: string; held: (grade: DrillGrade) => string | null; hiddenMs: number }): Promise<PracticeMode | null> {
  return new Promise((resolve) => {
    const card = (mode: PracticeMode): string => {
      if (mode === 'loop') return '<b>Loop</b><span>No stop</span><p>Plays it over and over, whatever you hit.</p>';
      if (mode === 'hidden') {
        return `<b>Hidden</b><span>No stop</span><p>Arrows vanish sooner and sooner while you stay Perfect. Lose the beat and they come back a little.</p>${ctx.hiddenMs ? `<em>Best ${Math.round(ctx.hiddenMs)} ms unseen</em>` : ''}`;
      }
      const { keeps, loses } = DRILL_JUDGMENT[mode];
      const best = ctx.held(mode);
      return `<b data-grade="${mode}">${word(keeps)}</b><span>±${TIMING_WINDOWS[keeps]} ms · ${mode}</span>
        <p>A ${word(loses)} stops the song, says by how much, and takes you back.</p>${best ? `<em>Longest hold ${best}</em>` : ''}`;
    };
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal practice glass" role="dialog" aria-label="Practice">
        <header><h2>Practice</h2><p>${ctx.where}</p></header>
        <div class="practice-modes">${PRACTICE_MODES.map((m) => `<button class="practice-mode" data-mode="${m}">${card(m)}</button>`).join('')}</div>
        <footer class="op-foot"><span><kbd>←</kbd><kbd>→</kbd> choose</span><span><kbd>Enter</kbd> start</span><span><kbd>Esc</kbd> close</span></footer>
        <button class="modal-close" aria-label="Close">✕</button>
      </div>`;
    document.body.appendChild(overlay);
    const cards = [...overlay.querySelectorAll<HTMLButtonElement>('.practice-mode')];
    let at = PRACTICE_MODES.indexOf(ctx.last);

    const close = (mode: PracticeMode | null) => {
      window.removeEventListener('keydown', onKey, true);
      overlay.remove();
      resolve(mode);
    };
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      // Up and down too: a narrow window stacks the cards
      if (e.code === 'ArrowLeft' || e.code === 'ArrowUp') cards[Math.max(0, at - 1)]!.focus();
      else if (e.code === 'ArrowRight' || e.code === 'ArrowDown') cards[Math.min(cards.length - 1, at + 1)]!.focus();
      else if (e.code === 'Escape') close(null);
      else if (e.code === 'Enter' && !e.repeat) close(PRACTICE_MODES[at]!);
      // Tab would walk off the cards, and Enter would start one from there
      else if (e.code !== 'Tab') return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey, true);
    cards.forEach((c, i) => {
      c.addEventListener('click', () => close(PRACTICE_MODES[i]!));
      c.addEventListener('focus', () => (at = i));
    });
    overlay.querySelector('.modal-close')!.addEventListener('click', () => close(null));
    overlay.addEventListener('click', (e) => e.target === overlay && close(null));
    cards[at]!.focus();
  });
}
