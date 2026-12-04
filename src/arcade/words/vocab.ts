// ============================================================================
// Words: the vocabulary, read at runtime from public/arcade/words.json.
//
// About 2000 frequent English words with their French translations, written
// for this repo by one agent and checked entry by entry by another (spec,
// Settled questions). It is content, not code: it ships as a file the game
// fetches when the arcade asks for it, and every entry is checked on load. A
// malformed entry is dropped (a wrong translation would teach a mistake); a
// file that can't be read leaves the game unplayable, and the tile says so.
//
// Tiers follow frequency: ranks 1-300, 301-1000, 1001-2000.
//
// A French noun carries what its article depends on, form by form: the
// gender of each form (ami is m, amie is f: fr[0]'s gender alone would let
// "le copine" through) and whether a form is plural in French ("lunettes",
// "conseils"), since a plural takes les or des and a singular never does.
// Epicene forms (élève, prof, ado) are written with the generic masculine:
// the schema has no third value, so only "un élève" is accepted.
// ============================================================================

export const POS = ['noun', 'verb', 'adjective', 'adverb', 'pronoun', 'preposition', 'conjunction', 'determiner', 'number', 'interjection'] as const;
export type Pos = (typeof POS)[number];
export type Gender = 'm' | 'f';

export interface WordEntry {
  /** Unique, lowercase ASCII ("light_noun"): the key of the word's boxes */
  id: string;
  /** 1 = the most frequent English word */
  rank: number;
  pos: Pos;
  /** Accepted English answers; en[0] is shown on EN→FR cards */
  en: readonly string[];
  /** Accepted French answers, nouns without article; fr[0] is shown on FR→EN cards */
  fr: readonly string[];
  /** Nouns only: the gender of fr[0] (the one a FR→EN card shows) */
  gender?: Gender;
  /** Nouns with more than one French form: the gender of each, aligned with fr (genders[0] is gender) */
  genders?: readonly Gender[];
  /** Nouns plural in French: true when every form is ("lunettes"), else one flag per form ("conseil", "conseils") */
  plural?: true | readonly boolean[];
}

/** The gender of a noun's French form fr[i]; null when unknown, which only a hand-built entry can be */
export const genderOf = (e: WordEntry, i: number): Gender | null => e.genders?.[i] ?? (i === 0 ? (e.gender ?? null) : null);

/** Is a noun's French form fr[i] plural ("lunettes")? */
export const pluralOf = (e: WordEntry, i: number): boolean => e.plural === true || (typeof e.plural === 'object' && e.plural[i] === true);

export type Tier = 1 | 2 | 3;
export const TIERS: readonly { tier: Tier; from: number; to: number }[] = [
  { tier: 1, from: 1, to: 300 },
  { tier: 2, from: 301, to: 1000 },
  { tier: 3, from: 1001, to: 2000 },
];
export const MAX_RANK = 2000;

export const tierOf = (rank: number): Tier => (rank <= 300 ? 1 : rank <= 1000 ? 2 : 3);

export interface Vocabulary {
  entries: readonly WordEntry[];
  /** Entries left out on load: malformed, or a repeated id or rank */
  dropped: number;
}

/** Printable ASCII, no spaces, lowercase */
const ID = /^[!-~]+$/;

const isGender = (v: unknown): v is Gender => v === 'm' || v === 'f';
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const texts = (v: unknown): string[] | null => (Array.isArray(v) && v.length > 0 && v.every(isText) ? v.map((s: string) => s.trim()) : null);

/** One entry, or null when anything the game relies on is missing or wrong */
export function parseEntry(raw: unknown): WordEntry | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !ID.test(r.id) || r.id !== r.id.toLowerCase()) return null;
  if (!Number.isInteger(r.rank) || (r.rank as number) < 1 || (r.rank as number) > MAX_RANK) return null;
  if (!POS.includes(r.pos as Pos)) return null;
  const en = texts(r.en);
  const fr = texts(r.fr);
  if (!en || !fr) return null;
  const pos = r.pos as Pos;
  const entry: WordEntry = { id: r.id, rank: r.rank as number, pos, en, fr };
  if (pos === 'noun') {
    // The article a player may type is checked against the gender and number of the form it comes with
    if (!isGender(r.gender)) return null;
    entry.gender = r.gender;
    if (r.genders !== undefined || fr.length > 1) {
      const g = r.genders;
      if (!Array.isArray(g) || g.length !== fr.length || !g.every(isGender) || g[0] !== r.gender) return null;
      entry.genders = [...(g as Gender[])];
    }
    if (r.plural !== undefined) {
      const p = r.plural;
      if (p === true) entry.plural = true;
      else if (Array.isArray(p) && p.length === fr.length && p.every((x) => typeof x === 'boolean')) entry.plural = [...(p as boolean[])];
      else return null;
    }
  }
  return entry;
}

/** The file: null when it is not a version 1 vocabulary or keeps no valid entry */
export function parseVocabulary(raw: unknown): Vocabulary | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.version !== 1 || !Array.isArray(r.entries)) return null;
  const ids = new Set<string>();
  const ranks = new Set<number>();
  const entries: WordEntry[] = [];
  for (const item of r.entries) {
    const e = parseEntry(item);
    // A repeated id would share boxes; a repeated rank would blur the tiers: the first one stays
    if (!e || ids.has(e.id) || ranks.has(e.rank)) continue;
    ids.add(e.id);
    ranks.add(e.rank);
    entries.push(e);
  }
  if (entries.length === 0) return null;
  return { entries: entries.sort((a, b) => a.rank - b.rank), dropped: r.entries.length - entries.length };
}

// ----------------------------------------------------------------------------
// Loading: once, when the arcade first asks; a failed load is tried again on the next ask
// ----------------------------------------------------------------------------

export type VocabState = { kind: 'idle' } | { kind: 'loading' } | { kind: 'ready'; vocab: Vocabulary } | { kind: 'failed' };

export interface VocabSource {
  readonly state: VocabState;
  /** Resolves with the vocabulary, or null when it can't be read */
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
        console.warn('Words: no vocabulary', e);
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
