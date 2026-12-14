import { DIRECTIONS, KEY_TO_DIRECTION } from '../types';
import wordmark from '../assets/title/wordmark.svg';
import '../styles/title.css';

// Only the regular title is a poster. Song and review links have their own
// interactive content and share just the start handler with this screen.
export function titlePoster(songCount: number): string {
  const arrows = DIRECTIONS.map((lane, i) => `
    <span data-lane="${lane}" style="--lane:var(--lane-${i});--step:${i}">
      <svg viewBox="-27 -27 54 54">
        <path transform="rotate(${[-90, 180, 0, 90][i]})"
          d="M0 -22 22 -1V7H16L7 -2V21H-7V-2L-16 7H-22V-1Z"/>
      </svg>
    </span>`).join('');
  return `
    <div class="title-scene" aria-hidden="true"><i></i><i></i><i></i></div>
    <div class="title-identity">
      <div class="title-arrows" aria-hidden="true">${arrows}</div>
      <h1><img src="${wordmark}" alt="StepMania 99"><span aria-hidden="true"></span></h1>
      <p>Rhythm battle royale</p>
    </div>
    <button class="title-start" type="button">
      <span>Press Enter
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 5V14H4M10 8L4 14 10 20"/></svg>
      </span>
    </button>
    <p class="title-foot">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10V14M7.5 5V19M12 2V22M16.5 7V17M21 10V14"/></svg>
      ${songCount} ${songCount === 1 ? 'song' : 'songs'}
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 17V12A9 9 0 0 1 21 12V17M3 14H7V21H5Q3 21 3 19ZM21 14H17V21H19Q21 21 21 19Z"/></svg>
      Headphones recommended
    </p>`;
}

// Try the same keys as in play, without starting the audio or swallowing
// the gesture needed to unlock it. A hit interrupts the idle pattern.
export function lightTitleLane(title: HTMLElement, code: string): void {
  const lane = KEY_TO_DIRECTION[code];
  if (!lane || document.body.classList.contains('night') || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  title.querySelector(`[data-lane="${lane}"] svg`)?.animate(
    [{ transform: 'scale(1.4) translateY(-12%)', filter: 'brightness(2)' }, { transform: 'none', filter: 'none' }],
    { duration: 330, easing: 'cubic-bezier(.15,.85,.35,1)' }
  );
}
