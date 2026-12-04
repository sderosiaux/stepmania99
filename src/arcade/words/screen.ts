import { audio } from '../../audio';
import type { Settings } from '../../types';
import type { Stage } from '../../render/stage';
import { escapeHtml } from '../../ui/dom';
import { emptyHistoryHtml, recentHtml } from '../history';
import type { RunStore, StateStore } from '../storage';
import { actionsHtml, bigNumberHtml, cardHtml, optionHtml, tagHtml } from '../ui';
import { AnswerIndex, prompt, type Direction } from './match';
import { mastery, UNLOCK_SHARE, type WordsMemory } from './memory';
import {
  MODES,
  MODE_LABEL,
  LIVES,
  WordsSession,
  accuracyOf,
  bestRun,
  clearedOf,
  maxCards,
  speedStep,
  SPEEDUP,
  WORDS_PER_STEP,
  wordsMemory,
  wordsRuns,
  type Card,
  type Mode,
  type WordsEvent,
  type WordsRun,
} from './rules';
import { TIERS, pluralOf, type Tier, type Vocabulary, type VocabSource, type WordEntry } from './vocab';

// ============================================================================
// Words screen: glass cards falling in three slots over the stage, one text
// field at the bottom, the intro and results cards between runs.
//
// Typing goes through a real <input> kept focused but visually hidden, so the
// browser does the text: dead keys and IME composition (AZERTY ^ then e = ê),
// any layout, any OS. Nothing maps key codes to letters. The glow is read when
// a composition ends, never on its pending "^".
//
// Cards are DOM (crisp text at any DPI); a cleared card breaks into DOM
// shards and the stage bursts at the same spot (screenToWorld of the card),
// Perfect in cyan, Good in green. A landed card explodes on the floor.
//
// The run's clock is frame time, stopped while paused: Words judges spelling,
// not timing. Esc pauses; Esc again stops the run, which is not saved, but
// the boxes it moved are (each card saves them).
//
// Storage may refuse a write (full, blocked): the frame loop outlives any
// error, and a run that could not be saved still gets its results card,
// which says so.
// ============================================================================

/** Horizontal centers of the three slots (share of the screen width) */
export const SLOT_X = [0.2, 0.5, 0.8] as const;
/** A card's bottom edge: where it enters, where it lands (share of the screen height) */
export const FIELD_TOP = 0.27;
export const FLOOR = 0.79;
/** The correct spelling after a Good, the answer of a landed card */
const GOOD_REVEAL_MS = 1000;
const LANDED_REVEAL_MS = 2000;
const PERFECT_POP_MS = 700;
const SHATTER_MS = 650;
/** Game over: the last answer stays on screen this long before the results */
const ENDING_MS = 2000;
/** After a run, Enter starts the next only after this long: a late Enter must not */
const START_LOCK_MS = 800;
const BANNER_MS = 2200;
const RECENT_ROWS = 4;
const MAX_FRAME_MS = 100;

const FLAG: Record<Direction, string> = {
  en: `<svg viewBox="0 0 60 30" aria-hidden="true"><clipPath id="words-uk"><path d="M30,15h30v15zv15h-30zh-30v-15zv-15h30z"/></clipPath><path d="M0,0v30h60v-30z" fill="#012169"/><path d="M0,0L60,30M60,0L0,30" stroke="#fff" stroke-width="6"/><path d="M0,0L60,30M60,0L0,30" clip-path="url(#words-uk)" stroke="#c8102e" stroke-width="4"/><path d="M30,0v30M0,15h60" stroke="#fff" stroke-width="10"/><path d="M30,0v30M0,15h60" stroke="#c8102e" stroke-width="6"/></svg>`,
  fr: `<svg viewBox="0 0 3 2" aria-hidden="true"><path d="M0,0h1v2h-1z" fill="#0055a4"/><path d="M1,0h1v2h-1z" fill="#fff"/><path d="M2,0h1v2h-1z" fill="#ef4135"/></svg>`,
};
const LANG: Record<Direction, string> = { en: 'EN', fr: 'FR' };
/** Enter on the main keyboard and on the numeric keypad */
const isEnter = (code: string): boolean => code === 'Enter' || code === 'NumpadEnter';
const POS_LABEL: Record<WordEntry['pos'], string> = {
  noun: 'noun',
  verb: 'verb',
  adjective: 'adj.',
  adverb: 'adv.',
  pronoun: 'pron.',
  preposition: 'prep.',
  conjunction: 'conj.',
  determiner: 'det.',
  number: 'number',
  interjection: 'interj.',
};
/** Shards a cleared card breaks into: a fan of triangles around its center (percent polygons) */
const SHARDS: readonly (readonly [number, number])[] = [
  [0, 0],
  [50, 0],
  [100, 0],
  [100, 50],
  [100, 100],
  [50, 100],
  [0, 100],
  [0, 50],
];

export type WordsStage = Pick<Stage, 'playfield' | 'background' | 'size' | 'render' | 'setPerspective' | 'setFocus' | 'screenToWorld'>;

export interface WordsDeps {
  /** Esc on a card: back to the mosaic (the arcade then calls close()) */
  onClose: () => void;
  vocab: VocabSource;
  runs?: RunStore<WordsRun>;
  memory?: StateStore<WordsMemory>;
}

type Phase = 'card' | 'play' | 'paused' | 'ending';

interface Result {
  run: WordsRun;
  first: boolean;
  previousBest: number | null;
  unlocked: Tier | null;
  missed: { entry: WordEntry; dir: Direction }[];
  /** False when storage refused the run */
  saved: boolean;
}

/** What a card asks for, written out: "maison", "to eat" (the gender comes apart, see genderLabel) */
export function answerLabel(e: WordEntry, dir: Direction): string {
  return dir === 'en' ? e.fr[0]! : e.en[0]!;
}

/** What a French noun shows next to fr[0]: its gender, and its number when plural ("f.", "f. pl.") */
export const genderLabel = (e: WordEntry): string => (e.gender ? `${e.gender}.${pluralOf(e, 0) ? ' pl.' : ''}` : '');

export class WordsScreen {
  private readonly root: HTMLElement;
  private readonly field: HTMLElement;
  private readonly input: HTMLInputElement;
  private readonly entryEl: HTMLElement;
  private visible = false;
  private raf = 0;
  private settings: Settings | null = null;
  private phase: Phase = 'card';
  private mode: Mode = 'en';
  private session: WordsSession | null = null;
  private index: { vocab: Vocabulary; answers: AnswerIndex } | null = null;
  /** The run's clock (ms), stopped while paused */
  private gameT = 0;
  private lastFrame = 0;
  private cardAt = 0;
  private endingUntil = 0;
  private composing = false;
  private readonly cardEls = new Map<number, HTMLElement>();
  /** Short-lived elements (shards, pops, landed cards), removed on frame time */
  private fx: { el: HTMLElement; until: number }[] = [];
  private result: Result | null = null;
  private unlockedThisRun: Tier | null = null;
  private notice = '';
  private readonly runs: RunStore<WordsRun>;
  private readonly memory: StateStore<WordsMemory>;

  constructor(
    parent: HTMLElement,
    private readonly stage: WordsStage,
    private readonly deps: WordsDeps,
    private readonly now: () => number = () => performance.now(),
    private readonly random: () => number = Math.random,
    private readonly date: () => number = () => Date.now()
  ) {
    this.runs = deps.runs ?? wordsRuns;
    this.memory = deps.memory ?? wordsMemory;
    this.root = document.createElement('div');
    this.root.className = 'words hidden';
    this.root.innerHTML = `
      <header class="words-hud">
        <div class="words-lives" title="Lives">${'<i></i>'.repeat(LIVES)}</div>
        <div class="words-count"><b>0</b><span>words</span></div>
        <div class="words-meta"><span class="words-mode"></span><span class="words-speed"></span><span class="words-points"></span></div>
      </header>
      <div class="words-banner"></div>
      <div class="words-field"></div>
      <div class="words-floor"></div>
      <div class="words-entry"><span class="words-typed"></span><i class="words-caret"></i></div>
      <p class="words-keys"><span><kbd>Enter</kbd> Answer</span><span><kbd>Tab</kbd> or <kbd>↓</kbd> Next card</span><span><kbd>Esc</kbd> Pause</span></p>
      <input class="words-input" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="48" aria-label="Your answer" readonly>
      <div class="words-pause glass"><h2>Paused</h2><p class="words-pause-why"></p>${actionsHtml([
        [['Enter'], 'Resume'],
        [['Esc'], 'Stop the run'],
      ])}<p class="arc-hint">A stopped run is not saved. The words it moved keep their boxes.</p></div>
      <div class="arc-card glass"></div>`;
    this.field = this.root.querySelector('.words-field') as HTMLElement;
    this.input = this.root.querySelector('.words-input') as HTMLInputElement;
    this.input.setAttribute('autocorrect', 'off');
    this.entryEl = this.root.querySelector('.words-entry') as HTMLElement;
    this.input.addEventListener('compositionstart', this.onCompositionStart);
    this.input.addEventListener('compositionend', this.onCompositionEnd);
    this.input.addEventListener('input', this.onInput);
    parent.appendChild(this.root);
  }

  get running(): boolean {
    return this.phase === 'play' || this.phase === 'paused';
  }

  get paused(): boolean {
    return this.phase === 'paused';
  }

  show(settings: Settings): void {
    this.settings = settings;
    this.visible = true;
    this.phase = 'card';
    this.result = null;
    this.notice = '';
    this.mode = this.runs.all().at(-1)?.mode ?? this.mode;
    this.stage.setPerspective(settings.perspective, true);
    this.stage.setFocus(settings.effects !== 'full');
    audio.stopPreview(150);
    audio.stopMenuMusic(300);
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('visibilitychange', this.onBlur);
    this.root.classList.remove('hidden');
    this.showCard();
    // The word list comes in behind the card; a failed load is tried again on each visit
    void this.deps.vocab.load().then(() => {
      if (this.visible && this.phase === 'card') this.showCard();
    });
    this.lastFrame = this.now();
    cancelAnimationFrame(this.raf);
    const loop = (t: number) => {
      if (!this.visible) return;
      // An error in one frame (a storage write refused...) is reported, and the next frame still comes
      try {
        this.frame(t);
      } finally {
        if (this.visible) this.raf = requestAnimationFrame(loop);
      }
    };
    this.raf = requestAnimationFrame(loop);
  }

  /** One frame at `now` (rAF time) */
  frame(now: number): void {
    const step = Math.min(MAX_FRAME_MS, Math.max(0, now - this.lastFrame));
    this.lastFrame = now;
    const s = this.session;
    if (s && this.phase === 'play') {
      this.gameT += step;
      this.apply(s.tick(this.gameT, this.date()), now);
      // A click elsewhere must not leave the player typing into nothing
      if (this.phase === 'play' && document.activeElement !== this.input && document.hasFocus()) this.input.focus();
    }
    if (this.phase === 'ending' && now >= this.endingUntil) this.showResults();
    this.expireFx(now);
    this.drawCards();
    this.draw(now, step / 1000);
  }

  // --------------------------------------------------------------------------
  // Run
  // --------------------------------------------------------------------------

  private vocab(): Vocabulary | null {
    const st = this.deps.vocab.state;
    return st.kind === 'ready' ? st.vocab : null;
  }

  private start(): void {
    const vocab = this.vocab();
    if (!vocab) return;
    if (this.index?.vocab !== vocab) this.index = { vocab, answers: new AnswerIndex(vocab.entries) };
    this.session = new WordsSession(vocab, this.memory.get(), this.mode, 0, this.random, this.index.answers);
    this.gameT = 0;
    this.phase = 'play';
    this.result = null;
    this.unlockedThisRun = null;
    this.notice = '';
    // A composition cut by the end of the last run never sent its compositionend
    this.composing = false;
    this.clearField();
    this.root.classList.add('running');
    this.root.classList.remove('paused', 'ending');
    this.root.querySelectorAll('.words-lives i').forEach((i) => i.classList.remove('lost'));
    this.updateHud();
    this.input.value = '';
    this.input.readOnly = false;
    this.mirror();
    this.setGlow(null);
    this.input.focus();
    audio.play1('ui-start', { gain: 0.6 });
  }

  private apply(events: WordsEvent[], now: number): void {
    const s = this.session;
    if (!s || events.length === 0) return;
    /** The focused card changed: the glow must speak about the new one */
    let refocus = false;
    /** A box moved: saved now, so a run that ends early keeps it */
    let learned = false;
    for (const e of events) {
      switch (e.type) {
        case 'spawn':
          this.addCard(e.card);
          refocus = true;
          break;
        case 'clear':
          this.shatter(e.card, e.grade, e.text, now);
          refocus = learned = true;
          if (s.cleared % WORDS_PER_STEP === 0) {
            const cards = maxCards(s.cleared);
            this.banner(`Faster${cards > maxCards(s.cleared - 1) ? ` · ${cards} cards` : ''}`);
          }
          break;
        case 'wrong':
          if (e.card) this.cardEls.get(e.card.id)?.querySelector('.words-glass')?.animate?.(SHAKE, { duration: 320, easing: 'ease-out' });
          this.entryEl.animate?.(SHAKE, { duration: 320, easing: 'ease-out' });
          audio.play1('combo-break', { gain: 0.4 });
          break;
        case 'land':
          this.land(e.card, now);
          refocus = learned = true;
          break;
        case 'unlock':
          this.unlockedThisRun = e.tier;
          this.banner(`Tier ${e.tier} unlocked`);
          audio.play1('milestone', { gain: 0.7 });
          break;
        case 'over':
          for (const c of e.abandoned) this.dropCard(c, now);
          learned = true;
          this.end(now);
          break;
      }
    }
    if (learned) this.saveMemory();
    this.updateHud();
    if (refocus && this.phase === 'play') this.setGlow(this.input.value ? s.typed(this.input.value, this.gameT, false) : null);
  }

  private submit(): void {
    const s = this.session;
    // No card to answer: Enter is no submit, and the text waits for the next card
    if (!s || s.cards.length === 0) return;
    const text = this.input.value;
    this.input.value = '';
    this.mirror();
    this.setGlow(null);
    this.apply(s.submit(text, this.gameT, this.date()), this.now());
  }

  /** Game over: the last answer stays a moment, then the results */
  private end(now: number): void {
    const s = this.session!;
    const before = this.runs.all();
    const run = s.run(this.date());
    const best = bestRun(before, run.mode);
    // A store refusing the write (storage full) answers false; a store that throws is guarded too, the frame must go on
    let saved: boolean;
    try {
      saved = this.runs.add(run);
    } catch (e) {
      saved = false;
      console.warn('Words: run not saved', e);
    }
    this.result = {
      run,
      first: !before.some((r) => r.mode === run.mode),
      previousBest: best ? clearedOf(best) : null,
      unlocked: this.unlockedThisRun,
      missed: [...s.missed],
      saved,
    };
    this.phase = 'ending';
    this.endingUntil = now + ENDING_MS;
    this.input.readOnly = true;
    this.input.blur();
    this.root.classList.add('ending');
    audio.play1('fail', { gain: 0.6 });
  }

  private showResults(): void {
    const res = this.result;
    this.session = null;
    this.clearField();
    this.phase = 'card';
    const record = res !== null && !res.first && (res.previousBest === null || clearedOf(res.run) > res.previousBest);
    audio.play1(record ? 'clear-fanfare' : 'ui-select', { gain: 0.7 });
    this.showCard();
  }

  private pause(why: string): void {
    if (this.phase !== 'play') return;
    this.phase = 'paused';
    this.input.readOnly = true;
    this.input.blur();
    this.root.classList.add('paused');
    (this.root.querySelector('.words-pause-why') as HTMLElement).textContent = why;
  }

  private resume(): void {
    if (this.phase !== 'paused') return;
    this.phase = 'play';
    this.root.classList.remove('paused');
    this.input.readOnly = false;
    this.input.focus();
    // The pause does not count: the next frame's step starts now
    this.lastFrame = this.now();
    // A composition the pause's blur cut short may never send compositionend: the field is read afresh
    this.composing = false;
    this.mirror();
    this.setGlow(this.input.value && this.session ? this.session.typed(this.input.value, this.gameT, false) : null);
  }

  /** Esc in the pause: the run is not saved; the boxes it moved are, abandoned cards back to 0 */
  private stop(): void {
    const s = this.session;
    if (!s) return;
    s.stop(this.date());
    this.saveMemory();
    this.session = null;
    this.result = null;
    this.notice = 'Run stopped, not saved. The words you answered keep their boxes.';
    this.clearField();
    this.phase = 'card';
    this.showCard();
  }

  private saveMemory(): void {
    if (!this.session) return;
    try {
      this.memory.set(this.session.memory);
    } catch (e) {
      console.warn('Words: boxes not saved', e);
    }
  }

  // --------------------------------------------------------------------------
  // Input
  // --------------------------------------------------------------------------

  private onKey = (e: KeyboardEvent) => {
    if (!this.visible) return;
    // An IME or a dead key owns Enter and Esc while it composes
    if (e.isComposing || e.keyCode === 229) return;
    const code = e.code;
    switch (this.phase) {
      case 'card':
        if (code === 'Escape') {
          e.preventDefault();
          this.deps.onClose();
        } else if (isEnter(code) && !e.repeat) {
          e.preventDefault();
          if (this.now() - this.cardAt >= START_LOCK_MS || this.result === null) this.start();
        } else if (code === 'ArrowLeft' || code === 'ArrowRight') {
          e.preventDefault();
          this.changeMode(code === 'ArrowLeft' ? -1 : 1);
        }
        return;
      case 'play':
        if (code === 'Escape') {
          e.preventDefault();
          audio.play1('ui-back', { gain: 0.6 });
          this.pause('Esc again stops the run.');
        } else if (isEnter(code)) {
          e.preventDefault();
          if (!e.repeat) this.submit();
        } else if (code === 'Tab' || code === 'ArrowDown' || code === 'ArrowUp') {
          e.preventDefault();
          this.session?.moveFocus(code === 'ArrowUp' || (code === 'Tab' && e.shiftKey) ? -1 : 1);
          if (this.input.value) this.setGlow(this.session?.typed(this.input.value, this.gameT, false) ?? null);
          audio.play1('ui-move', { gain: 0.35 });
        } else if (code === 'ArrowLeft' || code === 'ArrowRight' || code === 'Home' || code === 'End') {
          // The caret stays at the end: the mirror shows no caret inside the word
          e.preventDefault();
        } else if (document.activeElement !== this.input) this.input.focus();
        return;
      case 'paused':
        if (code === 'Escape') {
          e.preventDefault();
          audio.play1('ui-back', { gain: 0.6 });
          this.stop();
        } else if (isEnter(code) && !e.repeat) {
          e.preventDefault();
          this.resume();
        }
        return;
      case 'ending':
        if (isEnter(code) || code === 'Escape' || code === 'Tab') e.preventDefault();
        return;
    }
  };

  private onCompositionStart = () => {
    this.composing = true;
  };

  private onCompositionEnd = () => {
    this.composing = false;
    this.mirror();
    this.onTyped();
  };

  private onInput = (e: Event) => {
    this.mirror();
    // "^" waiting for its letter says nothing yet: the glow is read when the composition ends
    if (this.composing || (e as InputEvent).isComposing) return;
    this.onTyped();
  };

  private onTyped(): void {
    if (this.phase !== 'play' || !this.session) return;
    this.setGlow(this.session.typed(this.input.value, this.gameT));
  }

  private onBlur = () => {
    if (this.phase === 'play' && (document.hidden || !document.hasFocus())) this.pause('The window lost focus.');
  };

  private changeMode(step: -1 | 1): void {
    const i = MODES.indexOf(this.mode) + step;
    if (i < 0 || i >= MODES.length) return;
    this.mode = MODES[i]!;
    audio.play1('ui-change', { gain: 0.6 });
    this.showCard();
  }

  /** Tear down: listeners, frames, what the stage shows. Safe to call more than once */
  close(): void {
    if (!this.visible) return;
    // Leaving mid-run is a stop: the boxes are kept, the run is not
    if (this.session && this.phase !== 'ending') this.session.stop(this.date());
    this.saveMemory();
    this.visible = false;
    cancelAnimationFrame(this.raf);
    this.session = null;
    this.phase = 'card';
    this.clearField();
    this.input.blur();
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('blur', this.onBlur);
    document.removeEventListener('visibilitychange', this.onBlur);
    this.root.classList.add('hidden');
    if (this.settings) this.stage.setPerspective(this.settings.perspective);
  }

  // --------------------------------------------------------------------------
  // Cards and effects
  // --------------------------------------------------------------------------

  private addCard(card: Card): void {
    const el = document.createElement('div');
    el.className = `words-card${card.isNew ? ' new' : ''}`;
    el.dataset.dir = card.dir;
    el.dataset.slot = `${card.slot}`;
    el.style.left = `${SLOT_X[card.slot]! * 100}%`;
    const e = card.entry;
    const pos = POS_LABEL[e.pos] + (card.dir === 'fr' && e.gender ? ` · ${genderLabel(e)}` : '');
    el.innerHTML = `<div class="words-glass">
      <span class="words-flag">${FLAG[card.dir]}<b>${LANG[card.dir]}</b></span>
      <b class="words-word">${escapeHtml(prompt(e, card.dir))}</b>
      <small class="words-pos">${pos}</small>
    </div>`;
    this.field.appendChild(el);
    this.cardEls.set(card.id, el);
  }

  /** Right answer: the card breaks into shards in the grade's color, the stage bursts there */
  private shatter(card: Card, grade: 'perfect' | 'good', text: string, now: number): void {
    const el = this.cardEls.get(card.id);
    this.cardEls.delete(card.id);
    if (!el) return;
    const [sx, sy] = this.centerOf(el, card);
    const [x, y] = this.stage.screenToWorld(sx, sy);
    // Great's burst is the theme's green. Marvelous is near white, so a Perfect adds the ring of
    // lane 1, the theme's cyan: no grade burst is cyan, and the playfield needs no new color
    const pf = this.stage.playfield;
    pf.hitAt(x, y, grade === 'perfect' ? 'marvelous' : 'great');
    if (grade === 'perfect') pf.flashAt(x, y, 1);
    audio.play1(grade === 'perfect' ? 'assist-clap' : 'ui-change', { gain: 0.55 });
    const glass = el.querySelector('.words-glass') as HTMLElement;
    const burst = document.createElement('div');
    burst.className = `words-shatter ${grade}`;
    burst.style.left = el.style.left;
    burst.style.top = el.style.top;
    SHARDS.forEach(([ax, ay], i) => {
      const [bx, by] = SHARDS[(i + 1) % SHARDS.length]!;
      const shard = glass.cloneNode(true) as HTMLElement;
      shard.classList.add('words-shard');
      shard.style.clipPath = `polygon(50% 50%, ${ax}% ${ay}%, ${bx}% ${by}%)`;
      burst.appendChild(shard);
      const dx = (ax + bx) / 2 - 50;
      const dy = (ay + by) / 2 - 50;
      const spin = (this.random() - 0.5) * 120;
      shard.animate?.(
        [
          { transform: 'translate(0, 0) rotate(0deg)', opacity: 1 },
          { transform: `translate(${dx * 1.3}%, ${dy * 1.6 + 60}%) rotate(${spin}deg) scale(0.85)`, opacity: 0 },
        ],
        { duration: SHATTER_MS, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)', fill: 'forwards' }
      );
    });
    el.replaceWith(burst);
    this.fx.push({ el: burst, until: now + SHATTER_MS });
    const pop = document.createElement('div');
    pop.className = `words-pop ${grade}`;
    pop.innerHTML = grade === 'perfect' ? '<b>Perfect</b>' : `<b>Good</b><span>${escapeHtml(text)}</span>`;
    pop.style.left = `${sx * 100}%`;
    pop.style.top = `${sy * 100}%`;
    this.field.appendChild(pop);
    this.fx.push({ el: pop, until: now + (grade === 'perfect' ? PERFECT_POP_MS : GOOD_REVEAL_MS) });
  }

  /** Landed: it explodes on the floor and shows its answer for 2 s */
  private land(card: Card, now: number): void {
    const el = this.cardEls.get(card.id);
    this.cardEls.delete(card.id);
    const lives = [...this.root.querySelectorAll('.words-lives i')];
    lives[this.session ? this.session.lives : 0]?.classList.add('lost');
    audio.play1('mine-explode', { gain: 0.45 });
    if (!el) return;
    el.style.top = `${FLOOR * 100}%`;
    el.classList.remove('focus');
    el.classList.add('landed');
    const answer = document.createElement('div');
    answer.className = 'words-answer';
    const e = card.entry;
    answer.innerHTML = `${escapeHtml(answerLabel(e, card.dir))}${card.dir === 'en' && e.gender ? `<small>${genderLabel(e)}</small>` : ''}`;
    el.querySelector('.words-glass')!.appendChild(answer);
    this.fx.push({ el, until: now + LANDED_REVEAL_MS });
    const [x, y] = this.stage.screenToWorld(SLOT_X[card.slot]!, FLOOR);
    this.stage.playfield.explodeAt(x, y);
  }

  /** Abandoned when the run ends: it fades where it was */
  private dropCard(card: Card, now: number): void {
    const el = this.cardEls.get(card.id);
    this.cardEls.delete(card.id);
    if (!el) return;
    el.classList.add('dropped');
    this.fx.push({ el, until: now + ENDING_MS });
  }

  /** Center of a card on screen (0..1), from layout when there is one, from the model otherwise */
  private centerOf(el: HTMLElement, card: Card): [number, number] {
    const r = el.getBoundingClientRect();
    const box = this.root.getBoundingClientRect();
    if (r.height > 0 && box.width > 0 && box.height > 0) return [(r.left + r.width / 2 - box.left) / box.width, (r.top + r.height / 2 - box.top) / box.height];
    const p = this.session ? Math.min(1, this.session.progress(card, this.gameT)) : 0;
    return [SLOT_X[card.slot]!, FIELD_TOP + p * (FLOOR - FIELD_TOP)];
  }

  private expireFx(now: number): void {
    if (this.fx.length === 0) return;
    this.fx = this.fx.filter((f) => {
      if (now < f.until) return true;
      f.el.remove();
      return false;
    });
  }

  private clearField(): void {
    this.field.innerHTML = '';
    this.cardEls.clear();
    this.fx = [];
    this.root.classList.remove('running', 'paused', 'ending');
    (this.root.querySelector('.words-banner') as HTMLElement).classList.remove('on');
  }

  private banner(text: string): void {
    const el = this.root.querySelector('.words-banner') as HTMLElement;
    el.textContent = text;
    el.classList.remove('on');
    el.getAnimations?.().forEach((a) => a.cancel());
    el.animate?.(
      [
        { transform: 'translate(-50%, 0) scale(1.3)', opacity: 0 },
        { transform: 'translate(-50%, 0) scale(1)', opacity: 1, offset: 0.12 },
        { transform: 'translate(-50%, 0) scale(1)', opacity: 1, offset: 0.8 },
        { transform: 'translate(-50%, -20%) scale(1)', opacity: 0 },
      ],
      { duration: BANNER_MS, easing: 'ease-out', fill: 'forwards' }
    );
    el.classList.add('on');
  }

  // --------------------------------------------------------------------------
  // Drawing
  // --------------------------------------------------------------------------

  private drawCards(): void {
    const s = this.session;
    if (!s) return;
    for (const card of s.cards) {
      const el = this.cardEls.get(card.id);
      if (!el) continue;
      const p = Math.min(1, s.progress(card, this.gameT));
      el.style.top = `${(FIELD_TOP + p * (FLOOR - FIELD_TOP)) * 100}%`;
      // Red creeps into the edge over the last 40 % of the fall
      el.style.setProperty('--danger', `${Math.max(0, (p - 0.6) / 0.4).toFixed(3)}`);
      el.classList.toggle('focus', card.id === s.focus);
    }
  }

  private draw(now: number, dt: number): void {
    const { width, height } = this.stage.size;
    const energy = 0.2 + Math.min(0.5, (this.session ? speedStep(this.session.cleared) : 0) * 0.06);
    // Beat -1: no pulse. Words is silent: a beat would only be noise to type against
    this.stage.background.update({ width, height, time: now / 1000, beat: -1, energy, danger: this.session && this.session.lives === 1 ? 0.4 : 0, dt });
    this.stage.playfield.updateFree({ time: now / 1000, dt, arrows: [] });
    this.stage.render(dt);
  }

  private mirror(): void {
    (this.root.querySelector('.words-typed') as HTMLElement).textContent = this.input.value;
  }

  private setGlow(state: 'right' | 'wrong' | null): void {
    this.entryEl.dataset.state = state ?? '';
  }

  private updateHud(): void {
    const s = this.session;
    if (!s) return;
    (this.root.querySelector('.words-count b') as HTMLElement).textContent = `${s.cleared}`;
    (this.root.querySelector('.words-mode') as HTMLElement).textContent = MODE_LABEL[s.mode];
    (this.root.querySelector('.words-speed') as HTMLElement).textContent = `Speed ×${(SPEEDUP ** speedStep(s.cleared)).toFixed(2)}`;
    (this.root.querySelector('.words-points') as HTMLElement).textContent = `${s.points} pts`;
  }

  // --------------------------------------------------------------------------
  // Cards between runs
  // --------------------------------------------------------------------------

  private showCard(): void {
    this.cardAt = this.now();
    this.root.classList.remove('running', 'paused', 'ending');
    this.input.readOnly = true;
    const runs = this.runs.all();
    const res = this.result;
    const main = res ? this.resultHtml(res) : this.introHtml();
    (this.root.querySelector('.arc-card') as HTMLElement).innerHTML = cardHtml(main, this.sideHtml(runs, res?.run ?? null));
  }

  private availability(): string {
    const st = this.deps.vocab.state;
    if (st.kind === 'failed') return '<p class="arc-notice words-unavailable">The word list could not be loaded: Words can\'t be played right now.</p>';
    if (st.kind !== 'ready') return '<p class="arc-hint">Loading the word list…</p>';
    return '';
  }

  private modeHtml(): string {
    const i = MODES.indexOf(this.mode);
    return optionHtml('Direction', MODE_LABEL[this.mode], i > 0, i < MODES.length - 1);
  }

  private introHtml(): string {
    const ready = this.vocab() !== null;
    return `
      <h2>Words</h2>
      <p class="arc-lead">Cards fall with a word on them: type its translation and press Enter before the card lands. Words you miss come back soon, words you know come back rarely.</p>
      ${this.modeHtml()}
      ${this.notice ? `<p class="arc-notice">${this.notice}</p>` : ''}
      ${this.availability()}
      ${actionsHtml([
        ...(ready ? [[['Enter'], 'Start'] as const] : []),
        [['←', '→'], 'Direction'],
        [['Esc'], 'Back'],
      ])}`;
  }

  private resultHtml(res: Result): string {
    const cleared = clearedOf(res.run);
    let tag: string;
    if (res.first) tag = tagHtml(`First run ${MODE_LABEL[res.run.mode]}`);
    else if (res.previousBest === null || cleared > res.previousBest) tag = tagHtml(`New best${res.previousBest === null ? '' : ` · +${cleared - res.previousBest}`}`, 'best');
    else tag = tagHtml(`Best ${res.previousBest}`, cleared === res.previousBest ? 'good' : 'plain');
    const acc = accuracyOf(res.run);
    const r = res.run;
    const missed = res.missed
      .slice(0, 6)
      .map(({ entry, dir }) => `<li><span>${escapeHtml(prompt(entry, dir))}</span><b>${escapeHtml(answerLabel(entry, dir))}</b></li>`)
      .join('');
    return `
      ${bigNumberHtml('Words', `${cleared}`)}
      ${tag}${res.unlocked ? tagHtml(`Tier ${res.unlocked} unlocked`, 'good') : ''}
      ${res.saved ? '' : '<p class="arc-notice words-unsaved">This run could not be saved: the browser\'s storage refused it.</p>'}
      <p class="arc-sub">Accuracy ${acc === null ? '—' : `${Math.round(acc * 100)} %`} · ${r.movedUp} moved up · ${r.newWords} new word${r.newWords === 1 ? '' : 's'}</p>
      <p class="arc-hint">Perfect ${r.perfect} · Good ${r.good} · ${r.points} points · ${MODE_LABEL[r.mode]}</p>
      ${missed ? `<h3>Missed</h3><ul class="words-missed">${missed}</ul>` : ''}
      ${this.modeHtml()}
      ${actionsHtml([
        [['Enter'], 'Again'],
        [['←', '→'], 'Direction'],
        [['Esc'], 'Back'],
      ])}`;
  }

  private sideHtml(runs: readonly WordsRun[], current: WordsRun | null): string {
    const mine = runs.filter((r) => r.mode === this.mode);
    const best = bestRun(mine, this.mode);
    const history = mine.length
      ? `<h3>${MODE_LABEL[this.mode]} · ${mine.length} run${mine.length === 1 ? '' : 's'} · best <b>${best ? clearedOf(best) : 0}</b> words</h3>
        ${recentHtml(
          mine
            .slice(-RECENT_ROWS)
            .reverse()
            .map((r) => ({ date: r.date, value: `${clearedOf(r)} words`, best: r === best, now: current !== null && r.date === current.date }))
        )}`
      : emptyHistoryHtml(`Every run is kept, per direction. Your best ${MODE_LABEL[this.mode]} run and your last four show here, with the words each cleared.`);
    return `${history}${this.tiersHtml()}`;
  }

  /** Tier mastery: share of the tier's words at box 3 or more, the unlock mark at 80 % */
  private tiersHtml(): string {
    const vocab = this.vocab();
    if (!vocab) return '';
    const memory = this.memory.get();
    const rows = TIERS.map(({ tier, from, to }) => {
      const share = mastery(memory, vocab.entries, tier);
      const state = tier > memory.tier ? 'locked' : tier === memory.tier ? 'current' : 'open';
      return `<li class="${state}" style="--m: ${share.toFixed(3)}; --unlock: ${UNLOCK_SHARE}">
        <span>Tier ${tier}</span><small>${state === 'locked' ? 'locked' : `words ${from}–${to}`}</small>
        <i><em></em></i><b>${Math.round(share * 100)} %</b></li>`;
    }).join('');
    return `<h3>Tiers · mastered words</h3><ul class="words-tiers">${rows}</ul><p class="arc-hint">A tier opens when ${Math.round(UNLOCK_SHARE * 100)} % of the one before is mastered.</p>`;
  }
}

/** On `translate`, not `transform`: the shaken elements keep their own centering and focus scale */
const SHAKE: Keyframe[] = [
  { translate: '0' },
  { translate: '-10px' },
  { translate: '9px' },
  { translate: '-6px' },
  { translate: '3px' },
  { translate: '0' },
];
