import { audio } from '../../audio';
import type { Settings } from '../../types';
import type { Stage } from '../../render/stage';
import { escapeHtml } from '../../ui/dom';
import { emptyHistoryHtml, recentHtml } from '../history';
import type { RunStore } from '../storage';
import { actionsHtml, bigNumberHtml, cardHtml, optionHtml, tagHtml } from '../ui';
import { clean } from './match';
import {
  LANGS,
  LANG_LABEL,
  LIVES,
  RANK_BANDS,
  SPEEDUP,
  WORDS_PER_STEP,
  WordsSession,
  accuracyOf,
  bestRun,
  bestWpm,
  clearedOf,
  maxCards,
  pointsOf,
  speedStep,
  wordsRuns,
  wpmOf,
  type Card,
  type Grade,
  type WordsEvent,
  type WordsRun,
} from './rules';
import { wordsOf, type Lang, type VocabSource, type Vocabulary, type Word } from './vocab';

// ============================================================================
// Words screen: glass cards falling in three slots over the stage, the typed
// text at the bottom, the intro and results cards between runs.
//
// Typing goes through a real <input> kept focused but visually hidden, so the
// browser does the text: dead keys and IME composition (AZERTY ^ then e = ê),
// any layout, any OS. Nothing maps key codes to letters. The text is checked
// when it changes and when a composition ends, never on a pending "^".
//
// Cards are DOM (crisp text at any DPI); a cleared card breaks into DOM
// shards and the stage bursts at the same spot (screenToWorld of the card),
// Perfect in cyan, Good in green. A landed card explodes on the floor.
//
// The run's clock is frame time, stopped while paused: it moves the cards
// and measures words per minute. Esc pauses and blurs the cards; Esc again
// stops the run, which is not saved. Losing focus pauses.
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
/** The correct spelling after a Good */
const GOOD_REVEAL_MS = 1000;
const LANDED_FADE_MS = 900;
const PERFECT_POP_MS = 700;
const SHATTER_MS = 650;
/** Game over: the last card stays on screen this long before the results */
const ENDING_MS = 2000;
/** After a run, Enter starts the next only after this long: a late Enter must not */
const START_LOCK_MS = 800;
const BANNER_MS = 2200;
const RECENT_ROWS = 4;
const MAX_FRAME_MS = 100;

const FLAG: Record<Lang, string> = {
  en: `<svg viewBox="0 0 60 30" aria-hidden="true"><clipPath id="words-uk"><path d="M30,15h30v15zv15h-30zh-30v-15zv-15h30z"/></clipPath><path d="M0,0v30h60v-30z" fill="#012169"/><path d="M0,0L60,30M60,0L0,30" stroke="#fff" stroke-width="6"/><path d="M0,0L60,30M60,0L0,30" clip-path="url(#words-uk)" stroke="#c8102e" stroke-width="4"/><path d="M30,0v30M0,15h60" stroke="#fff" stroke-width="10"/><path d="M30,0v30M0,15h60" stroke="#c8102e" stroke-width="6"/></svg>`,
  fr: `<svg viewBox="0 0 3 2" aria-hidden="true"><path d="M0,0h1v2h-1z" fill="#0055a4"/><path d="M1,0h1v2h-1z" fill="#fff"/><path d="M2,0h1v2h-1z" fill="#ef4135"/></svg>`,
};
/** Enter on the main keyboard and on the numeric keypad */
const isEnter = (code: string): boolean => code === 'Enter' || code === 'NumpadEnter';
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
}

type Phase = 'card' | 'play' | 'paused' | 'ending';

interface Result {
  run: WordsRun;
  first: boolean;
  previousBest: number | null;
  previousWpm: number | null;
  /** False when storage refused the run */
  saved: boolean;
}

const wpmText = (v: number | null): string => (v === null ? '—' : `${Math.round(v)}`);

export class WordsScreen {
  private readonly root: HTMLElement;
  private readonly field: HTMLElement;
  private readonly input: HTMLInputElement;
  private readonly entryEl: HTMLElement;
  private visible = false;
  private raf = 0;
  private settings: Settings | null = null;
  private phase: Phase = 'card';
  private lang: Lang = 'en';
  private session: WordsSession | null = null;
  private pools: { vocab: Vocabulary; words: Record<Lang, Word[]> } | null = null;
  /** The run's clock (ms), stopped while paused */
  private gameT = 0;
  private lastFrame = 0;
  /** When the last results card appeared: Enter starts the next run only START_LOCK_MS later */
  private resultsAt = -Infinity;
  private endingUntil = 0;
  private composing = false;
  /** The card the typed text points at */
  private targetId: number | null = null;
  private readonly cardEls = new Map<number, HTMLElement>();
  /** Short-lived elements (shards, pops, landed cards), removed on frame time */
  private fx: { el: HTMLElement; until: number }[] = [];
  private result: Result | null = null;
  private notice = '';
  private readonly runs: RunStore<WordsRun>;

  constructor(
    parent: HTMLElement,
    private readonly stage: WordsStage,
    private readonly deps: WordsDeps,
    private readonly now: () => number = () => performance.now(),
    private readonly random: () => number = Math.random,
    private readonly date: () => number = () => Date.now()
  ) {
    this.runs = deps.runs ?? wordsRuns;
    this.root = document.createElement('div');
    this.root.className = 'words hidden';
    this.root.innerHTML = `
      <header class="words-hud">
        <div class="words-lives" title="Lives">${'<i></i>'.repeat(LIVES)}</div>
        <div class="words-count"><b>0</b><span>words</span></div>
        <div class="words-meta"><span class="words-lang"></span><span class="words-wpm"></span><span class="words-speed"></span><span class="words-points"></span></div>
      </header>
      <div class="words-banner"></div>
      <div class="words-field"></div>
      <div class="words-floor"></div>
      <div class="words-entry"><span class="words-typed"></span><i class="words-caret"></i></div>
      <p class="words-keys"><span>Type a word: it clears</span><span><kbd>Enter</kbd> Submit with an accent off</span><span><kbd>Esc</kbd> Pause</span></p>
      <input class="words-input" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="48" aria-label="Type the words" readonly>
      <div class="words-pause glass"><h2>Paused</h2><p class="words-pause-why"></p>${actionsHtml([
        [['Enter'], 'Resume'],
        [['Esc'], 'Stop the run'],
      ])}<p class="arc-hint">A stopped run is not saved.</p></div>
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
    this.resultsAt = -Infinity;
    this.notice = '';
    this.lang = this.runs.all().at(-1)?.lang ?? this.lang;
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
      this.apply(s.tick(this.gameT), now);
      // A click elsewhere must not leave the player typing into nothing
      if (this.phase === 'play' && document.activeElement !== this.input && document.hasFocus()) this.input.focus();
      // Cards fall at their own speed: the lowest card the text fits can change between two keys
      if (this.phase === 'play') this.aim();
      this.updateWpm();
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
    if (this.pools?.vocab !== vocab) this.pools = { vocab, words: { en: wordsOf(vocab, 'en'), fr: wordsOf(vocab, 'fr') } };
    this.session = new WordsSession(this.pools.words[this.lang], this.lang, 0, this.random);
    this.gameT = 0;
    this.phase = 'play';
    this.result = null;
    this.notice = '';
    this.targetId = null;
    // A composition cut by the end of the last run never sent its compositionend
    this.composing = false;
    this.clearField();
    this.root.classList.add('running');
    this.root.classList.remove('paused', 'ending');
    this.root.dataset.lang = this.lang;
    this.root.querySelectorAll('.words-lives i').forEach((i) => i.classList.remove('lost'));
    (this.root.querySelector('.words-lang') as HTMLElement).innerHTML = `${FLAG[this.lang]}${LANG_LABEL[this.lang]}`;
    this.updateHud();
    this.updateWpm();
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
    for (const e of events) {
      switch (e.type) {
        case 'spawn':
          this.addCard(e.card);
          break;
        case 'clear': {
          this.shatter(e.card, e.grade, now);
          const banner = this.milestone(s.cleared);
          if (banner) this.banner(banner);
          break;
        }
        case 'wrong':
          this.entryEl.animate?.(SHAKE, { duration: 320, easing: 'ease-out' });
          audio.play1('combo-break', { gain: 0.4 });
          break;
        case 'land':
          this.land(e.card, now);
          break;
        case 'over':
          for (const el of this.cardEls.values()) this.fadeOut(el, now);
          this.cardEls.clear();
          this.end(now);
          break;
      }
    }
    this.updateHud();
    if (this.phase === 'play') this.aim();
  }

  /** What changes at this word count: faster every 10, more cards at 10 and 20, rarer words at 15 and 30 */
  private milestone(cleared: number): string {
    const parts: string[] = [];
    if (cleared % WORDS_PER_STEP === 0) {
      const cards = maxCards(cleared);
      parts.push(`Faster${cards > maxCards(cleared - 1) ? ` · ${cards} cards` : ''}`);
    }
    if (cleared > 0 && RANK_BANDS.some((b) => b.from === cleared)) parts.push('Rarer words');
    return parts.join(' · ');
  }

  /** The text changed: typed exactly, a card's word clears at once */
  private onTyped(): void {
    const s = this.session;
    if (this.phase !== 'play' || !s) return;
    const events = s.input(this.input.value, this.gameT);
    if (events.length) {
      this.input.value = '';
      this.mirror();
      this.apply(events, this.now());
    } else this.aim();
  }

  private submit(): void {
    const s = this.session;
    const text = this.input.value;
    // Nothing typed, or no card to answer: Enter is no submit, and the text waits for the next card
    if (!s || s.cards.length === 0 || clean(text) === '') return;
    this.input.value = '';
    this.mirror();
    this.apply(s.submit(text, this.gameT), this.now());
  }

  /** The glow and the target card for the text typed so far; read after a composition, never during one */
  private aim(): void {
    const s = this.session;
    if (!s || this.composing) return;
    const { glow, target } = s.aim(this.input.value, this.gameT);
    this.setGlow(glow);
    this.targetId = target?.id ?? null;
  }

  /** Game over: the last card stays a moment, then the results */
  private end(now: number): void {
    const s = this.session!;
    const before = this.runs.all();
    const run = s.run(this.date());
    const best = bestRun(before, run.lang);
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
      first: !before.some((r) => r.lang === run.lang),
      previousBest: best ? clearedOf(best) : null,
      previousWpm: bestWpm(before, run.lang),
      saved,
    };
    this.phase = 'ending';
    this.endingUntil = now + ENDING_MS;
    this.targetId = null;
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
    // The lock starts when the results appear; a language change on them does not start it again
    this.resultsAt = this.now();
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
    this.onTyped();
  }

  /** Esc in the pause: the run ends here, not saved */
  private stop(): void {
    const s = this.session;
    if (!s) return;
    s.stop();
    this.session = null;
    this.result = null;
    this.notice = 'Run stopped, not saved.';
    this.clearField();
    this.phase = 'card';
    this.showCard();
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
          if (this.now() - this.resultsAt >= START_LOCK_MS) this.start();
        } else if (code === 'ArrowLeft' || code === 'ArrowRight') {
          e.preventDefault();
          this.changeLang(code === 'ArrowLeft' ? -1 : 1);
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
        } else if (code === 'Tab' || code === 'ArrowLeft' || code === 'ArrowRight' || code === 'ArrowUp' || code === 'ArrowDown' || code === 'Home' || code === 'End') {
          // The caret stays at the end (the mirror shows no caret inside the word), and Tab keeps the focus here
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
    // "^" waiting for its letter says nothing yet: the text is read when the composition ends
    if (this.composing || (e as InputEvent).isComposing) return;
    this.onTyped();
  };

  private onBlur = () => {
    if (this.phase === 'play' && (document.hidden || !document.hasFocus())) this.pause('The window lost focus.');
  };

  private changeLang(step: -1 | 1): void {
    const i = LANGS.indexOf(this.lang) + step;
    if (i < 0 || i >= LANGS.length) return;
    this.lang = LANGS[i]!;
    audio.play1('ui-change', { gain: 0.6 });
    this.showCard();
  }

  /** Tear down: listeners, frames, what the stage shows. Safe to call more than once */
  close(): void {
    if (!this.visible) return;
    // Leaving mid-run is a stop: the run is not saved
    this.session?.stop();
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
    el.className = 'words-card';
    el.dataset.slot = `${card.slot}`;
    el.style.left = `${SLOT_X[card.slot]! * 100}%`;
    el.innerHTML = `<div class="words-glass"><b class="words-word">${escapeHtml(card.word.text)}</b></div>`;
    this.field.appendChild(el);
    this.cardEls.set(card.id, el);
  }

  /** Cleared: the card breaks into shards in the grade's color, the stage bursts there; a Good shows the spelling */
  private shatter(card: Card, grade: Grade, now: number): void {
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
    pop.innerHTML = grade === 'perfect' ? '<b>Perfect</b>' : `<b>Good</b><span>${escapeHtml(card.word.text)}</span>`;
    pop.style.left = `${sx * 100}%`;
    pop.style.top = `${sy * 100}%`;
    this.field.appendChild(pop);
    this.fx.push({ el: pop, until: now + (grade === 'perfect' ? PERFECT_POP_MS : GOOD_REVEAL_MS) });
  }

  /** Landed: a life goes, the card flashes red on the floor and is gone */
  private land(card: Card, now: number): void {
    const el = this.cardEls.get(card.id);
    this.cardEls.delete(card.id);
    const lives = [...this.root.querySelectorAll('.words-lives i')];
    lives[this.session ? this.session.lives : 0]?.classList.add('lost');
    audio.play1('mine-explode', { gain: 0.45 });
    const [x, y] = this.stage.screenToWorld(SLOT_X[card.slot]!, FLOOR);
    this.stage.playfield.explodeAt(x, y);
    // The text typed for it is no use any more: it goes, unless it fits another card or a composition is open
    if (this.targetId === card.id && !this.composing && this.session && this.session.aim(this.input.value, this.gameT).glow === 'wrong') {
      this.input.value = '';
      this.mirror();
    }
    if (!el) return;
    el.style.top = `${FLOOR * 100}%`;
    el.classList.remove('target');
    el.classList.add('landed');
    this.fx.push({ el, until: now + LANDED_FADE_MS });
  }

  /** On screen when the run ends: it fades where it was */
  private fadeOut(el: HTMLElement, now: number): void {
    el.classList.remove('target');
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
    this.targetId = null;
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
      el.classList.toggle('target', card.id === this.targetId);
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
    (this.root.querySelector('.words-speed') as HTMLElement).textContent = `Speed ×${(SPEEDUP ** speedStep(s.cleared)).toFixed(2)}`;
    (this.root.querySelector('.words-points') as HTMLElement).textContent = `${s.points} pts`;
  }

  /** Words per minute so far, on the run's clock */
  private updateWpm(): void {
    const s = this.session;
    if (!s) return;
    const wpm = s.cleared ? wpmOf({ chars: s.chars, playMs: this.gameT }) : null;
    (this.root.querySelector('.words-wpm') as HTMLElement).textContent = `${wpmText(wpm)} wpm`;
  }

  // --------------------------------------------------------------------------
  // Cards between runs
  // --------------------------------------------------------------------------

  private showCard(): void {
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

  private langHtml(): string {
    const i = LANGS.indexOf(this.lang);
    return optionHtml('Language', `${FLAG[this.lang]}${LANG_LABEL[this.lang]}`, i > 0, i < LANGS.length - 1);
  }

  private introHtml(): string {
    const ready = this.vocab() !== null;
    return `
      <h2>Words</h2>
      <p class="arc-lead">Type the word on a falling card and it shatters; three cards that land end the run. With an accent off, Enter still takes it for half the points.</p>
      ${this.langHtml()}
      ${this.notice ? `<p class="arc-notice">${this.notice}</p>` : ''}
      ${this.availability()}
      ${actionsHtml([
        ...(ready ? [[['Enter'], 'Start'] as const] : []),
        [['←', '→'], 'Language'],
        [['Esc'], 'Back'],
      ])}`;
  }

  private resultHtml(res: Result): string {
    const r = res.run;
    const cleared = clearedOf(r);
    const wpm = Math.round(wpmOf(r));
    let tag: string;
    if (res.first) tag = tagHtml(`First run in ${LANG_LABEL[r.lang]}`);
    else if (res.previousBest === null || cleared > res.previousBest) tag = tagHtml(`New best${res.previousBest === null ? '' : ` · +${cleared - res.previousBest}`}`, 'best');
    else tag = tagHtml(`Best ${res.previousBest}`, cleared === res.previousBest ? 'good' : 'plain');
    const fasterTag = !res.first && res.previousWpm !== null && wpm > res.previousWpm ? tagHtml(`Fastest yet · ${wpm} wpm`, 'good') : '';
    const acc = accuracyOf(r);
    return `
      ${bigNumberHtml('Words', `${cleared}`)}
      <div class="words-tags">${tag}${fasterTag}</div>
      ${res.saved ? '' : '<p class="arc-notice words-unsaved">This run could not be saved: the browser\'s storage refused it.</p>'}
      <p class="arc-sub words-stats"><b>${wpm}</b> wpm · accuracy <b>${acc === null ? '—' : `${Math.round(acc * 100)} %`}</b> · Perfect <b>${r.perfect}</b> · Good <b>${r.good}</b></p>
      <p class="arc-hint">${r.wrong} wrong · ${r.landed} landed · ${pointsOf(r)} points</p>
      ${this.langHtml()}
      ${actionsHtml([
        [['Enter'], 'Again'],
        [['←', '→'], 'Language'],
        [['Esc'], 'Back'],
      ])}`;
  }

  private sideHtml(runs: readonly WordsRun[], current: WordsRun | null): string {
    const mine = runs.filter((r) => r.lang === this.lang);
    const label = LANG_LABEL[this.lang];
    if (!mine.length) return emptyHistoryHtml(`Every run is kept, per language. Your best words and your best speed in ${label}, and your last four runs, show here.`);
    const best = bestRun(mine, this.lang);
    return `<h3>${label} · ${mine.length} run${mine.length === 1 ? '' : 's'}</h3>
      <ul class="words-bests">
        <li><span>Best</span><b>${best ? clearedOf(best) : 0}</b><small>words</small></li>
        <li><span>Best</span><b>${wpmText(bestWpm(mine, this.lang))}</b><small>wpm</small></li>
      </ul>
      ${recentHtml(
        mine
          .slice(-RECENT_ROWS)
          .reverse()
          .map((r) => ({ date: r.date, value: `${clearedOf(r)} words · ${Math.round(wpmOf(r))} wpm`, best: r === best, now: current !== null && r.date === current.date }))
      )}`;
  }
}

/** On `translate`, not `transform`: the shaken element keeps its own centering */
const SHAKE: Keyframe[] = [
  { translate: '0' },
  { translate: '-10px' },
  { translate: '9px' },
  { translate: '-6px' },
  { translate: '3px' },
  { translate: '0' },
];
