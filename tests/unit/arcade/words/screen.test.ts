import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../src/audio', () => ({ audio: { play1: vi.fn(), stopPreview: vi.fn(), stopMenuMusic: vi.fn() } }));

import { FLOOR, SLOT_X, WordsScreen, type WordsStage } from '../../../../src/arcade/words/screen';
import { BREATH_MS, FALL_START_MS, MEMORY_KEY, wordsMemory, wordsRuns, type WordsRun } from '../../../../src/arcade/words/rules';
import type { RunStore } from '../../../../src/arcade/storage';
import { boxOf, recordRight, initialMemory } from '../../../../src/arcade/words/memory';
import { wordsStatus } from '../../../../src/arcade/words';
import type { VocabSource, VocabState, Vocabulary } from '../../../../src/arcade/words/vocab';
import { DEFAULT_SETTINGS } from '../../../../src/types';
import { noun, vocabOf } from './fixtures';

const PARTY = noun('party', 1, ['party'], ['fête'], 'f');
const VOCAB: Vocabulary = vocabOf([PARTY]);

/** A vocabulary source in a given state; `load` settles it */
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
  const type = (value: string) => {
    input().value = value;
    input().dispatchEvent(new InputEvent('input', { data: value }));
  };
  const glow = () => q('.words-entry')!.dataset.state;
  const cards = () => [...parent.querySelectorAll<HTMLElement>('.words-field .words-card:not(.landed):not(.dropped)')];

  const open = (src = source({ kind: 'ready', vocab: VOCAB }), runs?: RunStore<WordsRun>) => {
    vocab = src;
    screen = new WordsScreen(parent, stage, { onClose, vocab, ...(runs ? { runs } : {}) }, () => clock, () => 0, () => ++date);
    screen.show({ ...DEFAULT_SETTINGS });
  };
  const startWithCard = () => {
    key('Enter');
    run(BREATH_MS + 50);
    expect(cards()).toHaveLength(1);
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

  it('opens on the intro: the rule, the direction, an empty history that says what it will show, the tiers', () => {
    open();
    expect(text('.arc-card h2')).toBe('Words');
    expect(text('.arc-option b')).toBe('EN → FR');
    expect(text('.arc-empty')).toContain('per direction');
    expect(parent.querySelectorAll('.words-tiers li')).toHaveLength(3);
    expect(q('.words-tiers li.current')!.textContent).toContain('Tier 1');
    expect(stage.setPerspective).toHaveBeenCalledWith(DEFAULT_SETTINGS.perspective, true);
  });

  it('← → choose the direction', () => {
    open();
    key('ArrowRight');
    expect(text('.arc-option b')).toBe('FR → EN');
    key('ArrowRight');
    expect(text('.arc-option b')).toBe('Mixed');
    key('ArrowRight');
    expect(text('.arc-option b')).toBe('Mixed');
    key('ArrowLeft');
    expect(text('.arc-option b')).toBe('FR → EN');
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

  it('Enter starts: a glass card falls with its flag, its word and its part of speech', () => {
    open();
    startWithCard();
    const card = cards()[0]!;
    expect(card.dataset.dir).toBe('en');
    expect(card.querySelector('.words-flag')!.textContent).toBe('EN');
    expect(card.querySelector('.words-word')!.textContent).toBe('party');
    expect(card.querySelector('.words-pos')!.textContent).toBe('noun');
    expect(card.classList.contains('focus')).toBe(true);
    expect(document.activeElement).toBe(input());
    const top = parseFloat(card.style.top);
    run(FALL_START_MS / 2);
    expect(parseFloat(card.style.top)).toBeGreaterThan(top);
  });

  it('the glow says right so far or wrong so far, and the field mirrors the text', () => {
    open();
    startWithCard();
    type('fê');
    expect(glow()).toBe('right');
    expect(text('.words-typed')).toBe('fê');
    type('fx');
    expect(glow()).toBe('wrong');
    type('');
    expect(glow()).toBe('');
  });

  it('a dead key composes: the pending ^ does not turn the glow red; Enter during composition is not a submit', () => {
    open();
    startWithCard();
    type('f');
    expect(glow()).toBe('right');
    input().dispatchEvent(new CompositionEvent('compositionstart'));
    input().value = 'f^';
    input().dispatchEvent(new InputEvent('input', { data: '^', isComposing: true }));
    expect(glow()).toBe('right');
    expect(text('.words-typed')).toBe('f^');
    key('Enter', { isComposing: true });
    expect(cards()).toHaveLength(1);
    input().value = 'fê';
    input().dispatchEvent(new CompositionEvent('compositionend', { data: 'ê' }));
    expect(glow()).toBe('right');
    type('fête');
    key('Enter');
    expect(cards()).toHaveLength(0);
  });

  it('a Perfect shatters the card in cyan where it was on the stage; the count goes up, the field clears', () => {
    open();
    startWithCard();
    type('La Fête ');
    key('Enter');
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
    expect(input().value).toBe('');
    expect(boxOf(wordsMemory.get(), 'party', 'en')).toBe(1);
    // the shards are gone after their flight
    run(1000);
    expect(q('.words-shatter')).toBeNull();
  });

  it('Enter with no card on screen does nothing: the text waits, no wrong is counted', () => {
    open();
    key('Enter');
    run(BREATH_MS / 2);
    expect(cards()).toHaveLength(0);
    type('fête');
    key('Enter');
    expect(input().value).toBe('fête');
    expect(animate).not.toHaveBeenCalled();
    run(BREATH_MS);
    key('Enter');
    expect(cards()).toHaveLength(0);
    expect(text('.words-count b')).toBe('1');
    for (let i = 0; i < 3; i++) run(BREATH_MS + FALL_START_MS + 100);
    run(2500);
    expect(wordsRuns.all()[0]).toMatchObject({ perfect: 1, wrong: 0 });
  });

  it('the keypad Enter starts, answers and resumes like Enter', () => {
    open();
    key('NumpadEnter');
    expect(screen.running).toBe(true);
    run(BREATH_MS + 50);
    key('Escape');
    expect(screen.paused).toBe(true);
    key('NumpadEnter');
    expect(screen.paused).toBe(false);
    type('fête');
    key('NumpadEnter');
    expect(cards()).toHaveLength(0);
  });

  it('a Good bursts in green and shows the right spelling', () => {
    open();
    startWithCard();
    type('fete');
    key('Enter');
    expect(playfield.hitAt.mock.calls[0]![2]).toBe('great');
    expect(playfield.flashAt).not.toHaveBeenCalled();
    expect(text('.words-pop.good span')).toBe('fête');
    expect(text('.words-points')).toBe('50 pts');
  });

  it('a wrong submit shakes the card, clears the field; the card keeps falling', () => {
    open();
    startWithCard();
    type('maison');
    key('Enter');
    expect(cards()).toHaveLength(1);
    expect(input().value).toBe('');
    expect(animate.mock.contexts).toContain(cards()[0]!.querySelector('.words-glass'));
  });

  it('a landed card costs a life, explodes on the floor and shows its answer for 2 s', () => {
    open();
    startWithCard();
    run(FALL_START_MS);
    expect(parent.querySelectorAll('.words-lives i.lost')).toHaveLength(1);
    const landed = q('.words-card.landed')!;
    expect(landed.querySelector('.words-answer')!.textContent).toBe('fêtef.');
    expect(playfield.explodeAt).toHaveBeenCalled();
    expect(boxOf(wordsMemory.get(), 'party', 'en')).toBe(0);
    run(2100);
    expect(q('.words-card.landed')).toBeNull();
  });

  it('three landings end the run: the results card, the run saved, the boxes kept', () => {
    open();
    key('Enter');
    run(BREATH_MS + 50);
    type('fête');
    key('Enter');
    for (let i = 0; i < 3; i++) run(BREATH_MS + FALL_START_MS + 100);
    // the last answer stays a moment
    expect(screen.running).toBe(false);
    run(2500);
    expect(text('.arc-big b')).toBe('1');
    expect(text('.arc-tag')).toBe('First run EN → FR');
    expect(text('.words-missed')).toContain('fête');
    const runs = wordsRuns.all();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ mode: 'en', perfect: 1, good: 0, newWords: 1, movedUp: 1, points: 100 });
    expect(boxOf(wordsMemory.get(), 'party', 'en')).toBe(0);
    expect(text('.arc-side h3')).toContain('1 run');
    expect(wordsStatus(vocab)).toBe('Tier 1 · best 1 words');
  });

  it('Esc pauses: the cards stop and blur; Enter resumes', () => {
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
  });

  it('Esc twice stops the run: not saved, but the boxes it moved are, and the card on screen goes back to 0', () => {
    localStorage.setItem(MEMORY_KEY, JSON.stringify({ tier: 1, words: { party: { fr: [4, 1] } } }));
    open();
    startWithCard();
    type('fête');
    key('Enter');
    run(BREATH_MS + 50);
    key('Escape');
    key('Escape');
    expect(screen.running).toBe(false);
    expect(wordsRuns.all()).toEqual([]);
    expect(text('.arc-notice')).toContain('not saved');
    // answered once (box 1), then abandoned on screen (box 0); the other direction untouched
    expect(boxOf(wordsMemory.get(), 'party', 'en')).toBe(0);
    expect(boxOf(wordsMemory.get(), 'party', 'fr')).toBe(4);
    key('Escape');
    expect(onClose).toHaveBeenCalled();
  });

  it('a composition cut by a pause does not freeze the glow: it is read again on resume', () => {
    open();
    startWithCard();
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
    // typing goes on as usual
    type('fê');
    expect(glow()).toBe('right');
    type('fête');
    key('Enter');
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
    type('fx');
    expect(glow()).toBe('wrong');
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

  it('Tab and ↓ move the focus to the next card', () => {
    const big = vocabOf(Array.from({ length: 30 }, (_, i) => noun(`n${i}`, i + 1, [`n${i}`], [`nom${i}`], 'm')));
    open(source({ kind: 'ready', vocab: big }));
    // ten words cleared: two cards at once
    key('Enter');
    for (let i = 0; i < 10; i++) {
      while (cards().length === 0) run(50);
      type(`nom${cards()[0]!.querySelector('.words-word')!.textContent!.slice(1)}`);
      key('Enter');
    }
    while (cards().length < 2) run(100);
    const focused = () => cards().findIndex((c) => c.classList.contains('focus'));
    const first = focused();
    key('Tab');
    run(10);
    expect(focused()).not.toBe(first);
    key('ArrowDown');
    run(10);
    expect(focused()).toBe(first);
  });

  it('a saved word list in the other direction does not make a word new or old here', () => {
    wordsMemory.set(recordRight(initialMemory(), 'party', 'fr', 1));
    open();
    startWithCard();
    expect(cards()[0]!.classList.contains('new')).toBe(true);
  });

  it('a store that answers false (the arcade stores never throw) also marks the run not saved', () => {
    const refusing: RunStore<WordsRun> = { all: () => [], add: () => false };
    open(undefined, refusing);
    key('Enter');
    for (let i = 0; i < 3; i++) run(BREATH_MS + FALL_START_MS + 100);
    run(2500);
    expect(text('.words-unsaved')).toContain('could not be saved');
  });

  it('a run that storage refuses still gets its results, marked not saved, and the frames go on', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const refusing: RunStore<WordsRun> = {
      all: () => [],
      add: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    };
    open(undefined, refusing);
    key('Enter');
    for (let i = 0; i < 3; i++) run(BREATH_MS + FALL_START_MS + 100);
    run(2500);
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

  it('a FR→EN card of a noun shows its gender, and pl. when it is plural in French', () => {
    const glasses = { ...noun('glasses', 1, ['glasses'], ['lunettes'], 'f'), plural: true as const };
    open(source({ kind: 'ready', vocab: vocabOf([glasses]) }));
    key('ArrowRight');
    key('Enter');
    run(BREATH_MS + 50);
    expect(cards()[0]!.querySelector('.words-word')!.textContent).toBe('lunettes');
    expect(cards()[0]!.querySelector('.words-pos')!.textContent).toBe('noun · f. pl.');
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
