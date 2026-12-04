import { clean, fold } from './match';

// ============================================================================
// Words: the word list, read at runtime from public/arcade/words.json.
//
// About 2000 frequent English words with their French translation, written
// for this repo (spec, Settled questions). Words is a typing game: a run
// shows the words of one language and never asks for a translation. The
// file keeps its translation fields (part of speech, genders, accepted
// forms) as they are; the game reads only what it shows: the English
// headword en[0] ("to eat" shown as "eat") and the French fr[0], with each
// entry's frequency rank, which decides when the word comes into a run.
//
// It is content, not code: it ships as a file the game fetches when the
// arcade asks for it, and every entry is checked on load. An entry the game
// can't show is dropped; a file that can't be read leaves the game
// unplayable, and the tile says so.
// ============================================================================

export interface WordEntry {
  /** Unique, lowercase ASCII ("light_noun") */
  id: string;
  /** 1 = the most frequent English word */
  rank: number;
  /** en[0] is the English word shown */
  en: readonly string[];
  /** fr[0] is the French word shown */
  fr: readonly string[];
}

export const MAX_RANK = 2000;

export interface Vocabulary {
  /** By rank */
  entries: readonly WordEntry[];
  /** Entries left out on load: malformed, or a repeated id or rank */
  dropped: number;
}

/** Printable ASCII, no spaces, lowercase */
const ID = /^[!-~]+$/;

const isText = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const texts = (v: unknown): string[] | null => (Array.isArray(v) && v.length > 0 && v.every(isText) ? v.map((s: string) => s.trim()) : null);

/** One entry, or null when anything the game shows is missing or wrong. Fields it does not show are not read */
export function parseEntry(raw: unknown): WordEntry | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !ID.test(r.id) || r.id !== r.id.toLowerCase()) return null;
  if (!Number.isInteger(r.rank) || (r.rank as number) < 1 || (r.rank as number) > MAX_RANK) return null;
  const en = texts(r.en);
  const fr = texts(r.fr);
  if (!en || !fr) return null;
  return { id: r.id, rank: r.rank as number, en, fr };
}

/** The file: null when it is not a version 1 word list or keeps no valid entry */
export function parseVocabulary(raw: unknown): Vocabulary | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.version !== 1 || !Array.isArray(r.entries)) return null;
  const ids = new Set<string>();
  const ranks = new Set<number>();
  const entries: WordEntry[] = [];
  for (const item of r.entries) {
    const e = parseEntry(item);
    // A repeated rank would blur when a word comes in: the first one stays
    if (!e || ids.has(e.id) || ranks.has(e.rank)) continue;
    ids.add(e.id);
    ranks.add(e.rank);
    entries.push(e);
  }
  if (entries.length === 0) return null;
  return { entries: entries.sort((a, b) => a.rank - b.rank), dropped: r.entries.length - entries.length };
}

// ----------------------------------------------------------------------------
// The words of one language
// ----------------------------------------------------------------------------

export type Lang = 'en' | 'fr';

export interface Word {
  /** As shown and as it must be typed: "eat", "fête", "tout le monde" */
  text: string;
  /** The entry's rank: rarer words come later in a run */
  rank: number;
  /** clean(text): two words with the same key are the same word */
  key: string;
  /** fold(text): the word with its accents folded */
  bare: string;
}

/** The English headword without its leading "to ": a verb shows "eat", not "to eat" */
export const englishWord = (headword: string): string => headword.replace(/^to\s+/i, '').trim();

/**
 * The words a run in `lang` draws from, by rank. A word met again further down the list ("light" the
 * noun, then "light" the adjective) is the same word to type: only its first, most frequent entry stays
 */
export function wordsOf(vocab: Vocabulary, lang: Lang): Word[] {
  const seen = new Set<string>();
  const out: Word[] = [];
  for (const e of vocab.entries) {
    const text = lang === 'en' ? englishWord(e.en[0]!) : e.fr[0]!;
    const key = clean(text);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ text, rank: e.rank, key, bare: fold(text) });
  }
  return out;
}

// ----------------------------------------------------------------------------
// Loading: once, when the arcade first asks; a failed load is tried again on the next ask
// ----------------------------------------------------------------------------

export type VocabState = { kind: 'idle' } | { kind: 'loading' } | { kind: 'ready'; vocab: Vocabulary } | { kind: 'failed' };

export interface VocabSource {
  readonly state: VocabState;
  /** Resolves with the word list, or null when it can't be read */
  load(): Promise<Vocabulary | null>;
}

export class VocabLoader implements VocabSource {
  state: VocabState = { kind: 'idle' };
  private pending: Promise<Vocabulary | null> | null = null;

  constructor(
    private readonly url: string,
    private readonly fetchJson: (url: string) => Promise<unknown> = defaultFetchJson
  ) {}

  load(): Promise<Vocabulary | null> {
    if (this.state.kind === 'ready') return Promise.resolve(this.state.vocab);
    if (this.pending) return this.pending;
    this.state = { kind: 'loading' };
    this.pending = this.fetchJson(this.url)
      .then(parseVocabulary, (e: unknown) => {
        console.warn('Words: no word list', e);
        return null;
      })
      .then((vocab) => {
        this.state = vocab ? { kind: 'ready', vocab } : { kind: 'failed' };
        this.pending = null;
        if (vocab?.dropped) console.warn(`Words: ${vocab.dropped} malformed or repeated entries left out`);
        return vocab;
      });
    return this.pending;
  }
}

async function defaultFetchJson(url: string): Promise<unknown> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

export const vocabulary = new VocabLoader(`${import.meta.env.BASE_URL}arcade/words.json`);
