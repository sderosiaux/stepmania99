import { DIRECTIONS, KEY_TO_DIRECTION } from '../types';
import { audio } from '../audio';
import { keyLabel } from '../arcade/keys';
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
      <button type="button" class="title-music" aria-keyshortcuts="${keyLabel('KeyM')}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 17V12A9 9 0 0 1 21 12V17M3 14H7V21H5Q3 21 3 19ZM21 14H17V21H19Q21 21 21 19Z"/></svg>
        <span>Play music</span><kbd>${keyLabel('KeyM')}</kbd>
      </button>
    </p>`;
}

// Autoplay is a browser decision. If the context is suspended, only the
// player's gesture resumes it. Enter takes over the same loop and adds the VO.
export function bindTitle(title: HTMLElement, intro: Promise<void>, musicEnabled: boolean): (code: string) => void {
  const button = title.querySelector<HTMLButtonElement>('.title-music')!;
  const label = button.querySelector('span')!;
  button.hidden = !musicEnabled;
  let playing = false;
  let stopped = false;
  const play = async (gesture: boolean) => {
    if (!musicEnabled || playing || button.disabled || title.hasAttribute('aria-busy')) return;
    if (gesture) {
      button.disabled = true;
      label.textContent = 'Loading…';
      await audio.unlock();
    }
    await intro;
    button.disabled = false;
    if (stopped || title.hasAttribute('aria-busy') || !title.isConnected) return;
    if (audio.ready) {
      playing = audio.playMenuMusic(600);
      button.disabled = !playing;
      label.textContent = playing ? 'Stop music' : 'Music unavailable';
    } else label.textContent = 'Play music';
  };
  button.addEventListener('click', () => {
    if (title.hasAttribute('aria-busy')) return;
    stopped = playing;
    if (playing) {
      audio.stopMenuMusic(200);
      playing = false;
      label.textContent = 'Play music';
    } else void play(true);
  });
  void play(false);
  return (code) => {
    if (code === 'KeyM') button.click();
    if (!KEY_TO_DIRECTION[code]) return;
    if (!stopped) void play(true);
    lightTitleLane(title, code);
  };
}

function lightTitleLane(title: HTMLElement, code: string): void {
  const lane = KEY_TO_DIRECTION[code];
  if (!lane || document.body.classList.contains('night') || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  title.querySelector(`[data-lane="${lane}"] svg`)?.animate(
    [{ transform: 'scale(1.4) translateY(-12%)', filter: 'brightness(2)' }, { transform: 'none', filter: 'none' }],
    { duration: 330, easing: 'cubic-bezier(.15,.85,.35,1)' }
  );
}
