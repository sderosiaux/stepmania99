import { afterEach, expect, it, vi } from 'vitest';
import { audio } from '../../../src/audio';
import { bindTitle, titlePoster } from '../../../src/ui/title';

vi.mock('../../../src/audio', () => ({
  audio: { ready: false, unlock: vi.fn(), playMenuMusic: vi.fn(() => true), stopMenuMusic: vi.fn() },
}));

afterEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
});

function poster(allowed: boolean, enabled = true) {
  const title = document.createElement('div');
  document.body.appendChild(title);
  title.innerHTML = titlePoster(12);
  Object.assign(audio, { ready: allowed });
  vi.mocked(audio.unlock).mockImplementation(async () => { Object.assign(audio, { ready: true }); });
  const press = bindTitle(title, Promise.resolve(), enabled);
  return { press, button: title.querySelector<HTMLButtonElement>('.title-music')! };
}

it('plays the theme on arrival if the browser permits and lets the player stop it', async () => {
  const { button, press } = poster(true);
  await Promise.resolve();
  expect(audio.unlock).not.toHaveBeenCalled();
  expect(audio.playMenuMusic).toHaveBeenCalledOnce();
  expect(button.textContent).toContain('Stop music');
  press('KeyM');
  expect(audio.stopMenuMusic).toHaveBeenCalledOnce();
  expect(button.textContent).toContain('Play music');
});

it('works with a blocked AudioContext without sending a welcome or leaving the title', async () => {
  const { button } = poster(false);
  await Promise.resolve();
  expect(audio.playMenuMusic).not.toHaveBeenCalled();
  button.click();
  expect(audio.unlock).toHaveBeenCalledOnce();
  await vi.waitFor(() => expect(button.textContent).toContain('Stop music'));
  expect(audio.playMenuMusic).toHaveBeenCalledOnce();
});

it('respects a saved zero music volume', async () => {
  const { button, press } = poster(true, false);
  expect(button.hidden).toBe(true);
  press('KeyM');
  await Promise.resolve();
  expect(audio.playMenuMusic).not.toHaveBeenCalled();
});
