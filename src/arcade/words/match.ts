import { genderOf, pluralOf, type Gender, type WordEntry } from './vocab';

// ============================================================================
// Words: how a typed answer is judged (spec B9, Matching).
//
// Case, the spaces at the ends and the number of spaces inside never matter
// ("l' eau" is "l'eau"). The exact spelling, accents included, is Perfect;
// the right letters with a wrong or missing accent are Good (half points,
// and the right spelling is shown, so that spelling must always be a correct
// one). Every accepted form of the entry counts. English verbs come with or
// without "to ".
//
// French nouns may come with their article, and the article must fit the
// form it is typed with: a singular form takes le / un when masculine, la /
// une when feminine, l' before a vowel; a form plural in French ("lunettes")
// takes les or des and nothing else, so "les maison" is refused. Month names
// take none ("le mai" is not French). An h may be mute or aspirated (l'homme,
// le héros) and the vocabulary does not say which: both articles are accepted
// before it, and a Good on such a form shows it bare, never "le homme".
//
// A card's prompt may be shared by entries showing the same card ("grand",
// adjective: big and tall): its answers are the union of theirs, or a right
// translation would be called wrong.
//
// The prefix glow only ever says whether what was typed so far can still
// become an accepted answer: never which letter comes next, and never the
// gender. The other gender's articles are on the glow's list (never on the
// judge's), so "le m" glows right on the way to "maison" and the gender is
// only judged at Enter.
// ============================================================================

/** The card's source language: 'en' shows English and asks for French */
export type Direction = 'en' | 'fr';

export const prompt = (e: WordEntry, dir: Direction): string => (dir === 'en' ? e.en[0]! : e.fr[0]!);

/**
 * Case, outer spaces and runs of spaces (NBSP included) dropped; one apostrophe (macOS may type ’),
 * with no space after it; one Unicode form
 */
export const clean = (s: string): string =>
  s
    .normalize('NFC')
    .replace(/[‘’ʼ]/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/' /g, "'")
    .trim()
    .toLowerCase();

/** Letters only: accents and ligatures folded, so "deja" meets "déjà" and "coeur" meets "cœur" */
export const fold = (s: string): string =>
  clean(s)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae');

export interface Answer {
  /** What a Good shows as the right spelling */
  text: string;
  /** The answer as typed, cleaned (a Perfect matches it) and folded (a Good matches it) */
  exact: string;
  loose: string;
  /** On the glow's list only (an article of the other gender): never accepted */
  glowOnly?: true;
}
export type AnswerSet = readonly Answer[];

/** One way to type an answer, and what a Good on it shows */
interface Variant {
  typed: string;
  shown: string;
  glowOnly: boolean;
}

const accepted = (typed: string, shown = typed): Variant => ({ typed, shown, glowOnly: false });

/** Months take no article; folded, as fold() leaves them */
const MONTHS = new Set(['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre']);

/** A French noun form, bare and with every article that fits it (see the header) */
function nounVariants(form: string, gender: Gender | null, plural: boolean): Variant[] {
  const out = [accepted(form)];
  const folded = fold(form);
  if (MONTHS.has(folded)) return out;
  if (plural) return [...out, accepted(`les ${form}`), accepted(`des ${form}`)];
  const first = folded[0] ?? '';
  const vowel = 'aeiou'.includes(first);
  const h = first === 'h';
  /** `of`: the gender the article says (null: either); before an h the right article is unknown, a Good shows the form bare */
  const add = (article: string, of: Gender | null, unsure: boolean) => {
    const typed = article.endsWith("'") ? `${article}${form}` : `${article} ${form}`;
    // A form whose gender is unknown is only accepted bare: its articles stay on the glow's list
    const fits = gender !== null && (of === null || of === gender);
    out.push(fits ? accepted(typed, unsure ? form : typed) : { typed, shown: typed, glowOnly: true });
  };
  if (vowel || h) add("l'", null, h);
  if (!vowel) {
    add('le', 'm', h);
    add('la', 'f', h);
  }
  add('un', 'm', false);
  add('une', 'f', false);
  return out;
}

/** "to eat" and "eat" both */
const withTo = (form: string): string[] => (/^to\s/i.test(form) ? [form, form.slice(3).trim()] : [form, `to ${form}`]);

function variants(e: WordEntry, dir: Direction): Variant[] {
  if (dir === 'fr') return e.en.flatMap((form) => (e.pos === 'verb' ? withTo(form) : [form])).map((t) => accepted(t));
  if (e.pos !== 'noun') return e.fr.map((t) => accepted(t));
  return e.fr.flatMap((form, i) => nounVariants(form, genderOf(e, i), pluralOf(e, i)));
}

/** One answer per typed text; an accepted one wins over the glow's */
function toAnswers(vs: readonly Variant[]): Answer[] {
  const byText = new Map<string, Variant>();
  for (const v of vs) {
    const k = clean(v.typed);
    const had = byText.get(k);
    if (!had || (had.glowOnly && !v.glowOnly)) byText.set(k, v);
  }
  return [...byText.values()].map((v) => ({ text: v.shown, exact: clean(v.typed), loose: fold(v.typed), ...(v.glowOnly ? { glowOnly: true as const } : {}) }));
}

/** Every string accepted as an answer to this entry's card in this direction */
export const answerTexts = (e: WordEntry, dir: Direction): string[] => [...new Set(variants(e, dir).filter((v) => !v.glowOnly).map((v) => v.typed))];

/** Answers of one entry alone (with the glow's) */
export const entryAnswers = (e: WordEntry, dir: Direction): AnswerSet => toAnswers(variants(e, dir));

export type Grade = 'perfect' | 'good';

/** Perfect or Good with the correct spelling it matched, or null */
export function judge(answers: AnswerSet, typed: string): { grade: Grade; text: string } | null {
  const exact = clean(typed);
  if (!exact) return null;
  const perfect = answers.find((a) => !a.glowOnly && a.exact === exact);
  if (perfect) return { grade: 'perfect', text: perfect.text };
  const loose = fold(typed);
  const good = answers.find((a) => !a.glowOnly && a.loose === loose);
  return good ? { grade: 'good', text: good.text } : null;
}

/**
 * The glow: can what was typed so far still become an answer (Perfect or Good, any gender's article)?
 * null for nothing typed. Accents are folded: a missing accent is for the Good feedback to show
 */
export function onTheWay(answers: AnswerSet, typed: string): boolean | null {
  const loose = fold(typed);
  if (!loose) return null;
  // A space typed after "le" says the article ended: "le " is not on the way to "les"
  const sofar = fold(`${typed}.`).slice(0, -1);
  return answers.some((a) => a.loose.startsWith(sofar) || a.loose === loose);
}

/**
 * What a card shows, as a key: direction, part of speech, the word, and on a FR→EN noun the gender
 * and number it shows. Entries with the same key show the same card, so they share their answers
 */
export const cardKey = (e: WordEntry, dir: Direction): string =>
  `${dir}|${e.pos}|${dir === 'fr' && e.pos === 'noun' ? `${e.gender ?? ''}${pluralOf(e, 0) ? ' pl' : ''}` : ''}|${clean(prompt(e, dir))}`;

/** Answers per card, the words spelled the same in both languages, and which cards sit too close together */
export class AnswerIndex {
  private readonly groups = new Map<string, WordEntry[]>();
  private readonly cache = new Map<string, AnswerSet>();
  /** Per card: its word and its accepted answers, folded */
  private readonly shapes = new Map<string, { word: string; answers: ReadonlySet<string> }>();
  private same: ReadonlySet<string> | null = null;

  constructor(private readonly entries: readonly WordEntry[]) {
    for (const e of entries)
      for (const dir of ['en', 'fr'] as const) {
        const k = cardKey(e, dir);
        const g = this.groups.get(k);
        if (g) g.push(e);
        else this.groups.set(k, [e]);
      }
  }

  answers(e: WordEntry, dir: Direction): AnswerSet {
    const k = cardKey(e, dir);
    let set = this.cache.get(k);
    if (!set) {
      set = toAnswers((this.groups.get(k) ?? [e]).flatMap((g) => variants(g, dir)));
      this.cache.set(k, set);
    }
    return set;
  }

  /** Ids of the words whose card accepts its own prompt ("table"): mixed mode skips them. Worked out once */
  get sameInBoth(): ReadonlySet<string> {
    this.same ??= new Set(this.entries.filter((e) => judge(this.answers(e, 'en'), prompt(e, 'en')) !== null || judge(this.answers(e, 'fr'), prompt(e, 'fr')) !== null).map((e) => e.id));
    return this.same;
  }

  /**
   * Two cards that must not share the screen, nor follow each other closely: the same word shown on
   * both, or one card's word is an answer of the other ("woman" and "femme" would answer each other)
   */
  near(a: WordEntry, aDir: Direction, b: WordEntry, bDir: Direction): boolean {
    const x = this.shape(a, aDir);
    const y = this.shape(b, bDir);
    return x.word === y.word || x.answers.has(y.word) || y.answers.has(x.word);
  }

  private shape(e: WordEntry, dir: Direction): { word: string; answers: ReadonlySet<string> } {
    const k = `${dir}|${e.id}`;
    let s = this.shapes.get(k);
    if (!s) {
      s = { word: fold(prompt(e, dir)), answers: new Set(this.answers(e, dir).flatMap((a) => (a.glowOnly ? [] : [a.loose]))) };
      this.shapes.set(k, s);
    }
    return s;
  }
}
