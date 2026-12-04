import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../src/audio', () => ({ audio: { play1: vi.fn(), stopPreview: vi.fn(), stopMenuMusic: vi.fn() } }));

import { FLOOR, SLOT_X, WordsScreen, type WordsStage } from '../../../../src/arcade/words/screen';
import { BREATH_MS, FALL_START_MS, RUNS_KEY, wordsRuns, type WordsRun } from '../../../../src/arcade/words/rules';
import type { RunStore } from '../../../../src/arcade/storage';
import { wordsStatus } from '../../../../src/arcade/words';
import type { VocabSource, VocabState, Vocabulary } from '../../../../src/arcade/words/vocab';
import { DEFAULT_SETTINGS } from '../../../../src/types';
import { entry, vocabOf } from './fixtures';

const PARTY = entry('party', 1, ['party'], ['fête']);
const VOCAB: Vocabulary = vocabOf([PARTY]);

/** A word list source in a given state; `load` settles it */
function source(state: VocabState, next: VocabState = state): VocabSource & { state: VocabState } {
  const s = {
    state,
    load: vi.fn(async () => {
      await Promise.resolve();
      s.state = next;
      return next.kind === 'ready' ? next.vocab : null;
    }),
  };
  return s;
}

describe('Words screen', () => {
  let parent: HTMLElement;
  let screen: WordsScreen;
  let clock: number;
  let date: number;
  let onClose: ReturnType<typeof vi.fn>;
  let vocab: ReturnType<typeof source>;
  let animate: ReturnType<typeof vi.fn>;

  const playfield = { hitAt: vi.fn(), flashAt: vi.fn(), explodeAt: vi.fn(), updateFree: vi.fn() };
  /** Screen 0..1 maps to a 16 × 9 world centered on 0 */
  const stage = {
    playfield,
    background: { update: vi.fn() },
    size: { width: 1600, height: 900 },
    render: vi.fn(),
    setPerspective: vi.fn(),
    setFocus: vi.fn(),
    screenToWorld: (sx: number, sy: number): [number, number] => [(sx - 0.5) * 16, (0.5 - sy) * 9],
  } as unknown as WordsStage;

  const q = <T extends Element = HTMLElement>(sel: string) => parent.querySelector(sel) as T | null;
  const text = (sel: string) => q(sel)?.textContent?.trim() ?? '';
  const input = () => q<HTMLInputElement>('.words-input')!;
  const key = (code: string, init: KeyboardEventInit = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { code, ...init }));
  const frame = (t: number) => {
    clock = t;
    screen.frame(t);
  };
  /** Frames every 50 ms for `ms` */
  const run = (ms: number) => {
    const end = clock + ms;
    while (clock < end) frame(Math.min(end, clock + 50));
  };
  /** The field now holds `value`, as the browser would leave it after a key */
  const type = (value: string) => {
    input().value = value;
    input().dispatchEvent(new InputEvent('input', { data: value.slice(-1) }));
  };
  /** Types `word` letter by letter */
  const typeOut = (word: string) => {
    for (let i = 1; i <= word.length; i++) type(word.slice(0, i));
  };
  const glow = () => q('.words-entry')!.dataset.state;
  const cards = () => [...parent.querySelectorAll<HTMLElement>('.words-field .words-card:not(.landed):not(.dropped)')];
  const word = (card: HTMLElement) => card.querySelector('.words-word')!.textContent;

  const open = (src = source({ kind: 'ready', vocab: VOCAB }), runs?: RunStore<WordsRun>) => {
    vocab = src;
    screen = new WordsScreen(parent, stage, { onClose, vocab, ...(runs ? { runs } : {}) }, () => clock, () => 0, () => ++date);
    screen.show({ ...DEFAULT_SETTINGS });
  };
  /** Enter on the intro, then frames until the first card shows */
  const startWithCard = () => {
    key('Enter');
    run(BREATH_MS + 50);
    expect(cards()).toHaveLength(1);
  };
  const startFrench = () => {
    key('ArrowRight');
    startWithCard();
    expect(word(cards()[0]!)).toBe('fête');
  };
  /** Lets every card land until the run is over and its results show */
  const loseAll = () => {
    for (let i = 0; i < 3; i++) run(BREATH_MS + FALL_START_MS + 100);
    run(2500);
  };

  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    animate = vi.fn(() => ({ cancel: vi.fn() }));
    (HTMLElement.prototype as unknown as { animate: unknown }).animate = animate;
    vi.clearAllMocks();
    clock = 0;
    date = 1_000_000;
    onClose = vi.fn();
    parent = document.createElement('div');
    document.body.appendChild(parent);
  });

  afterEach(() => {
    screen.close();
    parent.remove();
    vi.unstubAllGlobals();
    delete (HTMLElement.prototype as unknown as { animate?: unknown }).animate;
  });

  it('opens on the intro: the rule, the language, an empty history that says what it will show', () => {
    open();
    expect(text('.arc-card h2')).toBe('Words');
    expect(text('.arc-lead')).toContain('Type the word');
    expect(text('.arc-option span')).toBe('Language');
    expect(text('.arc-option b')).toBe('English');
    expect(text('.arc-empty')).toContain('per language');
    expect(stage.setPerspective).toHaveBeenCalledWith(DEFAULT_SETTINGS.perspective, true);
  });

  it('← → choose the language: English or Français', () => {
    open();
    key('ArrowRight');
    expect(text('.arc-option b')).toBe('Français');
    key('ArrowRight');
    expect(text('.arc-option b')).toBe('Français');
    key('ArrowLeft');
    expect(text('.arc-option b')).toBe('English');
    key('ArrowLeft');
    expect(text('.arc-option b')).toBe('English');
  });

  it('a word list that fails to load: the card says so, Enter does nothing, the tile says so', async () => {
    open(source({ kind: 'idle' }, { kind: 'failed' }));
    await vi.waitFor(() => expect(q('.words-unavailable')).not.toBeNull());
    key('Enter');
    expect(screen.running).toBe(false);
    expect(text('.arc-card .arc-actions')).not.toContain('Start');
    expect(wordsStatus(vocab)).toBe('Word list unavailable');
  });

  it('the card waits for the word list, then offers to start', async () => {
    open(source({ kind: 'loading' }, { kind: 'ready', vocab: VOCAB }));
    expect(text('.arc-main')).toContain('Loading the word list');
    key('Enter');
    expect(screen.running).toBe(false);
    await vi.waitFor(() => expect(text('.arc-card .arc-actions')).toContain('Start'));
    key('Enter');
    expect(screen.running).toBe(true);
  });

  it('Enter starts: a glass card falls with one English word on it, nothing else', () => {
    open();
    startWithCard();
    const card = cards()[0]!;
    expect(card.textContent!.trim()).toBe('party');
    expect(text('.words-lang')).toBe('English');
    expect(document.activeElement).toBe(input());
    const top = parseFloat(card.style.top);
    run(FALL_START_MS / 2);
    expect(parseFloat(card.style.top)).toBeGreaterThan(top);
  });

  it('English verbs show without their "to"', () => {
    open(source({ kind: 'ready', vocab: vocabOf([entry('eat', 1, ['to eat', 'eat'], ['manger'])]) }));
    startWithCard();
    expect(word(cards()[0]!)).toBe('eat');
  });

  it('typed exactly, the card shatters at once, no Enter: Perfect in cyan where it was; the count goes up, the field clears', () => {
    open();
    startFrench();
    type('fê');
    expect(glow()).toBe('right');
    expect(text('.words-typed')).toBe('fê');
    run(50);
    expect(cards()[0]!.classList.contains('target')).toBe(true);
    type('Fête');
    expect(cards()).toHaveLength(0);
    expect(q('.words-shatter.perfect')).not.toBeNull();
    expect(parent.querySelectorAll('.words-shatter .words-shard')).toHaveLength(8);
    expect(q('.words-pop.perfect')).not.toBeNull();
    const [x, y, grade] = playfield.hitAt.mock.calls[0]!;
    expect(grade).toBe('marvelous');
    // the cyan ring: lane 1's color
    expect(playfield.flashAt).toHaveBeenCalledWith(x, y, 1);
    // the left, middle or right slot, between the top and the floor
    expect(SLOT_X.map((s) => (s - 0.5) * 16)).toContain(x);
    expect(y).toBeLessThan(4.5);
    expect(y).toBeGreaterThan((0.5 - FLOOR) * 9);
    expect(text('.words-count b')).toBe('1');
    expect(text('.words-points')).toBe('100 pts');
    expect(input().value).toBe('');
    expect(glow()).toBe('');
    // the shards are gone after their flight
    run(1000);
    expect(q('.words-shatter')).toBeNull();
  });

  it('an accent slip: the glow stays right, the card waits; Enter clears it as a Good in green and shows the spelling', () => {
    open();
    startFrench();
    typeOut('fete');
    expect(glow()).toBe('right');
    expect(cards()).toHaveLength(1);
    key('Enter');
    expect(cards()).toHaveLength(0);
    expect(playfield.hitAt.mock.calls[0]![2]).toBe('great');
    expect(playfield.flashAt).not.toHaveBeenCalled();
    expect(q('.words-shatter.good')).not.toBeNull();
    expect(text('.words-pop.good span')).toBe('fête');
    expect(text('.words-points')).toBe('50 pts');
    expect(input().value).toBe('');
  });

  it('a wrong submit: the glow says so, Enter shakes the field and clears it; the card keeps falling', () => {
    open();
    startFrench();
    typeOut('fx');
    expect(glow()).toBe('wrong');
    const top = parseFloat(cards()[0]!.style.top);
    key('Enter');
    expect(cards()).toHaveLength(1);
    expect(input().value).toBe('');
    expect(animate.mock.contexts).toContain(q('.words-entry'));
    run(500);
    expect(parseFloat(cards()[0]!.style.top)).toBeGreaterThan(top);
  });

  it('Enter with nothing typed, or with no card on screen, does nothing: the text waits, no wrong is counted', () => {
    open();
    key('ArrowRight');
    key('Enter');
    run(BREATH_MS / 2);
    expect(cards()).toHaveLength(0);
    type('fx');
    key('Enter');
    expect(input().value).toBe('fx');
    expect(animate).not.toHaveBeenCalled();
    run(BREATH_MS);
    expect(cards()).toHaveLength(1);
    type('');
    key('Enter');
    expect(cards()).toHaveLength(1);
    expect(animate).not.toHaveBeenCalled();
    loseAll();
    expect(wordsRuns.all()[0]).toMatchObject({ wrong: 0 });
  });

  it('a dead key composes: the pending ^ says nothing, Enter during composition is no submit, the letter it makes clears the word', () => {
    open();
    startFrench();
    type('f');
    expect(glow()).toBe('right');
    input().dispatchEvent(new CompositionEvent('compositionstart'));
    input().value = 'f^';
    input().dispatchEvent(new InputEvent('input', { data: '^', isComposing: true }));
    expect(glow()).toBe('right');
    expect(text('.words-typed')).toBe('f^');
    key('Enter', { isComposing: true });
    expect(cards()).toHaveLength(1);
    run(100);
    expect(glow()).toBe('right');
    input().value = 'fê';
    input().dispatchEvent(new CompositionEvent('compositionend', { data: 'ê' }));
    expect(glow()).toBe('right');
    typeOut('fête');
    expect(cards()).toHaveLength(0);
    expect(q('.words-shatter.perfect')).not.toBeNull();
  });

  it('the keypad Enter starts, submits and resumes like Enter', () => {
    open();
    key('ArrowRight');
    key('NumpadEnter');
    expect(screen.running).toBe(true);
    run(BREATH_MS + 50);
    key('Escape');
    expect(screen.paused).toBe(true);
    key('NumpadEnter');
    expect(screen.paused).toBe(false);
    typeOut('fete');
    key('NumpadEnter');
    expect(cards()).toHaveLength(0);
  });

  it('a card that lands costs a life, explodes on the floor and is gone; the text typed for it goes too', () => {
    open();
    startFrench();
    typeOut('fê');
    run(FALL_START_MS);
    expect(parent.querySelectorAll('.words-lives i.lost')).toHaveLength(1);
    expect(q('.words-card.landed')).not.toBeNull();
    expect(playfield.explodeAt).toHaveBeenCalled();
    expect(input().value).toBe('');
    expect(glow()).toBe('');
    run(1000);
    expect(q('.words-card.landed')).toBeNull();
  });

  it('three landings end the run: the results card (words, wpm, accuracy, Perfect and Good), the run saved, the tile updated', () => {
    open();
    startFrench();
    run(1000);
    typeOut('fête');
    run(BREATH_MS + 50);
    typeOut('fete');
    key('Enter');
    run(BREATH_MS + 50);
    type('nope');
    key('Enter');
    loseAll();
    expect(screen.running).toBe(false);
    expect(text('.arc-big b')).toBe('2');
    expect(text('.arc-tag')).toBe('First run in Français');
    const runs = wordsRuns.all();
    expect(runs).toHaveLength(1);
    const r = runs[0]!;
    expect(r).toMatchObject({ lang: 'fr', perfect: 1, good: 1, wrong: 1, landed: 3, chars: 8 });
    // play time: the run's clock, from Enter to the third landing
    expect(r.playMs).toBeGreaterThan(3 * FALL_START_MS);
    expect(r.playMs).toBeLessThan(4 * FALL_START_MS);
    const wpm = Math.round(8 / 5 / (r.playMs / 60000));
    expect(text('.words-stats')).toBe(`${wpm} wpm · accuracy 33 % · Perfect 1 · Good 1`);
    expect(text('.arc-main .arc-hint')).toBe('1 wrong · 3 landed · 150 points');
    expect(text('.arc-side h3')).toBe('Français · 1 run');
    expect(text('.words-bests')).toContain('2words');
    expect(text('.arc-recent')).toContain(`2 words · ${wpm} wpm`);
    expect(wordsStatus(vocab)).toBe(`FR 2 words · ${wpm} wpm`);
    expect(localStorage.getItem(RUNS_KEY)).not.toBeNull();
  });

  it('the language chosen holds through the run, the results and the next visit', () => {
    open();
    key('ArrowRight');
    key('Enter');
    run(BREATH_MS + 50);
    // ← → during the run move nothing
    key('ArrowLeft');
    key('ArrowLeft');
    expect(text('.words-lang')).toBe('Français');
    for (let i = 0; i < 3; i++) {
      run(BREATH_MS + 50);
      expect(cards().map(word)).toEqual(['fête']);
      typeOut('fête');
    }
    loseAll();
    expect(text('.arc-option b')).toBe('Français');
    expect(wordsRuns.all()[0]!.lang).toBe('fr');
    screen.close();
    parent.innerHTML = '';
    open();
    expect(text('.arc-option b')).toBe('Français');
    expect(text('.arc-side h3')).toBe('Français · 1 run');
    key('ArrowLeft');
    expect(text('.arc-empty')).toContain('in English');
  });

  it('on the results, a late Enter does not start the next run; a language change does not lock Enter again', () => {
    open();
    key('Enter');
    while (!q('.arc-big')) run(50);
    // the results came up this frame: an Enter typed for the last word is not a new run
    key('Enter');
    expect(screen.running).toBe(false);
    run(1000);
    key('ArrowRight');
    key('Enter');
    expect(screen.running).toBe(true);
    expect(text('.words-lang')).toBe('Français');
  });

  it('Esc pauses: the cards stop and blur, the time stops; Enter resumes', () => {
    open();
    startWithCard();
    const card = cards()[0]!;
    key('Escape');
    expect(screen.paused).toBe(true);
    expect(parent.querySelector('.words')!.classList.contains('paused')).toBe(true);
    expect(input().readOnly).toBe(true);
    const top = card.style.top;
    run(5000);
    expect(card.style.top).toBe(top);
    key('Enter');
    expect(screen.paused).toBe(false);
    expect(input().readOnly).toBe(false);
    run(500);
    expect(parseFloat(card.style.top)).toBeGreaterThan(parseFloat(top));
    // the pause is not play time: the run ends when its three cards have fallen on the run's clock
    key('Escape');
    run(60000);
    key('Enter');
    loseAll();
    expect(wordsRuns.all()[0]!.playMs).toBeLessThan(4 * FALL_START_MS);
  });

  it('Esc twice stops the run: not saved; Esc on the card goes back', () => {
    open();
    startWithCard();
    typeOut('party');
    run(BREATH_MS + 50);
    key('Escape');
    key('Escape');
    expect(screen.running).toBe(false);
    expect(wordsRuns.all()).toEqual([]);
    expect(text('.arc-notice')).toContain('not saved');
    key('Escape');
    expect(onClose).toHaveBeenCalled();
  });

  it('losing focus pauses', () => {
    open();
    startWithCard();
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    window.dispatchEvent(new Event('blur'));
    focus.mockRestore();
    expect(screen.paused).toBe(true);
    expect(text('.words-pause-why')).toContain('lost focus');
  });

  it('a composition cut by a pause does not freeze the glow: the text is read again on resume', () => {
    open();
    startFrench();
    type('f');
    input().dispatchEvent(new CompositionEvent('compositionstart'));
    input().value = 'f^';
    input().dispatchEvent(new InputEvent('input', { data: '^', isComposing: true }));
    // the window loses focus mid-composition: no compositionend ever comes
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    window.dispatchEvent(new Event('blur'));
    focus.mockRestore();
    expect(screen.paused).toBe(true);
    // the blur dropped the pending accent and a stray letter came with it
    input().value = 'fx';
    key('Enter');
    expect(screen.paused).toBe(false);
    expect(glow()).toBe('wrong');
    expect(text('.words-typed')).toBe('fx');
    type('fê');
    expect(glow()).toBe('right');
    typeOut('fête');
    expect(cards()).toHaveLength(0);
  });

  it('a composition cut by the end of a run does not freeze the next run', () => {
    open();
    startWithCard();
    input().dispatchEvent(new CompositionEvent('compositionstart'));
    key('Escape');
    key('Escape');
    expect(screen.running).toBe(false);
    key('Enter');
    run(BREATH_MS + 50);
    type('px');
    expect(glow()).toBe('wrong');
  });

  it('several cards: the glow targets the lowest whose word starts with the text', () => {
    // ten words to clear first: from word 10 two cards share the screen. The random is 0: words come in rank order
    const many = vocabOf([...Array.from({ length: 10 }, (_, i) => entry(`w${i}`, i + 1, [`warm${i}x`], [`x${i}`])), entry('mansion', 20, ['mansion'], ['manoir']), entry('manger', 21, ['manger'], ['mangeoire'])]);
    open(source({ kind: 'ready', vocab: many }));
    key('Enter');
    for (let i = 0; i < 10; i++) {
      while (cards().length === 0) run(50);
      typeOut(word(cards()[0]!)!);
    }
    while (cards().length < 2) run(100);
    const [low, high] = cards();
    expect([word(low!), word(high!)]).toEqual(['mansion', 'manger']);
    expect(parseFloat(low!.style.top)).toBeGreaterThan(parseFloat(high!.style.top));
    const targeted = () => cards().filter((c) => c.classList.contains('target'));
    typeOut('man');
    run(16);
    expect(targeted()).toEqual([low]);
    expect(glow()).toBe('right');
    type('mang');
    run(16);
    expect(targeted()).toEqual([high]);
    type('manx');
    run(16);
    expect(targeted()).toEqual([]);
    expect(glow()).toBe('wrong');
  });

  it('a store that answers false (the arcade stores never throw) marks the run not saved', () => {
    const refusing: RunStore<WordsRun> = { all: () => [], add: () => false };
    open(undefined, refusing);
    key('Enter');
    loseAll();
    expect(text('.words-unsaved')).toContain('could not be saved');
  });

  it('a run that storage refuses with an error still gets its results, marked not saved, and the frames go on', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const refusing: RunStore<WordsRun> = {
      all: () => [],
      add: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    };
    open(undefined, refusing);
    key('Enter');
    loseAll();
    expect(text('.arc-big b')).toBe('0');
    expect(text('.words-unsaved')).toContain('could not be saved');
    expect(warn).toHaveBeenCalled();
    // and Enter starts the next run
    run(1000);
    key('Enter');
    expect(screen.running).toBe(true);
    warn.mockRestore();
  });

  it('an error in a frame never stops the frame loop', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    open();
    expect(frames).toHaveLength(1);
    (stage.render as ReturnType<typeof vi.fn>).mockImplementationOnce(() => {
      throw new Error('boom');
    });
    expect(() => frames[0]!(16)).toThrow('boom');
    expect(frames).toHaveLength(2);
    frames[1]!(32);
    expect(frames).toHaveLength(3);
    // once closed, the loop ends
    screen.close();
    frames[2]!(48);
    expect(frames).toHaveLength(3);
  });

  it('the tile tries a failed word list again, and plays once it comes', async () => {
    const src = source({ kind: 'failed' }, { kind: 'ready', vocab: VOCAB });
    vocab = src;
    expect(wordsStatus(src)).toBe('Word list unavailable');
    expect(src.load).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(src.state.kind).toBe('ready'));
    expect(wordsStatus(src)).toBeNull();
    expect(src.load).toHaveBeenCalledTimes(1);
    open(src);
  });

  it('the tile: the bests of the language last played', () => {
    const runs: WordsRun[] = [
      { date: 1, lang: 'en', perfect: 40, good: 2, wrong: 0, landed: 3, chars: 250, playMs: 60000 },
      { date: 2, lang: 'en', perfect: 10, good: 0, wrong: 0, landed: 3, chars: 61 * 5, playMs: 60000 },
      { date: 3, lang: 'fr', perfect: 5, good: 0, wrong: 0, landed: 3, chars: 25, playMs: 60000 },
    ];
    const store: RunStore<WordsRun> = { all: () => runs, add: () => true };
    const ready = source({ kind: 'ready', vocab: VOCAB });
    expect(wordsStatus(ready, store)).toBe('FR 5 words · 5 wpm');
    runs.pop();
    expect(wordsStatus(ready, store)).toBe('EN 42 words · 61 wpm');
    expect(wordsStatus(ready, { all: () => [], add: () => true })).toBeNull();
  });

  it('close leaves nothing listening and restores the layout', () => {
    open();
    startWithCard();
    screen.close();
    expect(stage.setPerspective).toHaveBeenLastCalledWith(DEFAULT_SETTINGS.perspective);
    key('Escape');
    key('Enter');
    expect(onClose).not.toHaveBeenCalled();
    expect(parent.querySelector('.words')!.classList.contains('hidden')).toBe(true);
    screen.close();
  });
});
