import type { Pos, WordEntry } from './vocab';

// ============================================================================
// Words: how a typed answer is judged (spec B9, Matching).
//
// Case and the spaces at the ends never matter. The exact spelling, accents
// included, is Perfect; the right letters with a wrong or missing accent are
// Good (half points, and the right spelling is shown). Every accepted form of
// the entry counts. French nouns may come with their article (le, la, l',
// les, un, une), English verbs with or without "to ".
//
// "Their article": le / un for a masculine noun, la / une for a feminine one,
// l' before a vowel, les for any. The gender is only known for fr[0], so the
// other forms take le, la, un and une alike. An h may be mute or aspirated
// (l'homme, le héros): both are accepted before it.
//
// A card's prompt may be shared by entries of the same part of speech
// ("grand": big and tall): its answers are the union of theirs, or a right
// translation would be called wrong.
//
// The prefix glow only ever says whether what was typed so far can still
// become an accepted answer: never which letter comes next.
// ============================================================================

/** The card's source language: 'en' shows English and asks for French */
export type Direction = 'en' | 'fr';

export const prompt = (e: WordEntry, dir: Direction): string => (dir === 'en' ? e.en[0]! : e.fr[0]!);

/** Case and outer spaces dropped; one apostrophe (macOS may type ’), one Unicode form */
export const clean = (s: string): string =>
  s
    .normalize('NFC')
    .replace(/[‘’ʼ]/g, "'")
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
  /** As written in the vocabulary, article included when typed with one */
  text: string;
  exact: string;
  loose: string;
}
export type AnswerSet = readonly Answer[];

const answer = (text: string): Answer => ({ text, exact: clean(text), loose: fold(text) });

/** The article forms a French noun may be typed with */
function withArticles(form: string, gender: 'm' | 'f' | null): string[] {
  const first = fold(form)[0] ?? '';
  const vowel = 'aeiou'.includes(first);
  const h = first === 'h';
  const out = [form, `les ${form}`];
  if (vowel || h) out.push(`l'${form}`);
  if (!vowel) {
    if (gender !== 'f') out.push(`le ${form}`);
    if (gender !== 'm') out.push(`la ${form}`);
  }
  if (gender !== 'f') out.push(`un ${form}`);
  if (gender !== 'm') out.push(`une ${form}`);
  return out;
}

/** "to eat" and "eat" both */
const withTo = (form: string): string[] => (/^to\s/i.test(form) ? [form, form.slice(3).trim()] : [form, `to ${form}`]);

/** Every string accepted as an answer to this entry's card in this direction */
export function answerTexts(e: WordEntry, dir: Direction): string[] {
  const out: string[] = [];
  if (dir === 'en') {
    e.fr.forEach((form, i) => out.push(...(e.pos === 'noun' ? withArticles(form, i === 0 ? (e.gender ?? null) : null) : [form])));
  } else {
    for (const form of e.en) out.push(...(e.pos === 'verb' ? withTo(form) : [form]));
  }
  return [...new Set(out)];
}

/** Answers of one entry alone */
export const entryAnswers = (e: WordEntry, dir: Direction): AnswerSet => answerTexts(e, dir).map(answer);

export type Grade = 'perfect' | 'good';

/** Perfect or Good with the accepted spelling it matched, or null */
export function judge(answers: AnswerSet, typed: string): { grade: Grade; text: string } | null {
  const exact = clean(typed);
  if (!exact) return null;
  const perfect = answers.find((a) => a.exact === exact);
  if (perfect) return { grade: 'perfect', text: perfect.text };
  const loose = fold(typed);
  const good = answers.find((a) => a.loose === loose);
  return good ? { grade: 'good', text: good.text } : null;
}

/**
 * The glow: can what was typed so far still become an accepted answer (Perfect or Good)?
 * null for nothing typed. Accents are folded: a missing accent is for the Good feedback to show
 */
export function onTheWay(answers: AnswerSet, typed: string): boolean | null {
  const loose = fold(typed);
  if (!loose) return null;
  // A space typed after "le" says the article ended: "le " is not on the way to "les"
  const sofar = fold(`${typed}.`).slice(0, -1);
  return answers.some((a) => a.loose.startsWith(sofar) || a.loose === loose);
}

/** A word whose prompt is itself an accepted answer in the other language ("table"): mixed mode skips it */
export const sameInBoth = (e: WordEntry): boolean => judge(entryAnswers(e, 'en'), prompt(e, 'en')) !== null || judge(entryAnswers(e, 'fr'), prompt(e, 'fr')) !== null;

/**
 * Answers per card: entries that show the same prompt with the same part of speech share them.
 * The card shows its part of speech, so "light" the noun and "light" the adjective stay apart
 */
export class AnswerIndex {
  private readonly groups = new Map<string, WordEntry[]>();
  private readonly cache = new Map<string, AnswerSet>();

  constructor(entries: readonly WordEntry[]) {
    for (const e of entries)
      for (const dir of ['en', 'fr'] as const) {
        const k = AnswerIndex.key(e.pos, dir, prompt(e, dir));
        const g = this.groups.get(k);
        if (g) g.push(e);
        else this.groups.set(k, [e]);
      }
  }

  private static key = (pos: Pos, dir: Direction, shown: string): string => `${dir}|${pos}|${clean(shown)}`;

  answers(e: WordEntry, dir: Direction): AnswerSet {
    const k = AnswerIndex.key(e.pos, dir, prompt(e, dir));
    let set = this.cache.get(k);
    if (!set) {
      const texts = new Set((this.groups.get(k) ?? [e]).flatMap((g) => answerTexts(g, dir)));
      set = [...texts].map(answer);
      this.cache.set(k, set);
    }
    return set;
  }
}
