// ============================================================================
// Words: how typed text is compared with a card's word (spec B9, Matching).
//
// The player types the word they see. Case, the spaces at the ends and how
// many spaces sit between two words (non-breaking ones included) never
// matter. Typed exactly, the word clears at once (Perfect). Enter takes the
// same letters with a wrong or missing accent (Good): French accents and
// ligatures (é è ê à ç ù û î ï ô œ) are the hard part of typing French, and
// a slip there costs points, not a life. Any other difference is wrong.
//
// The glow speaks about prefixes, accents folded: it stays right through an
// accent slip, because Enter would take that word as a Good, and it never
// shows which letter comes next.
// ============================================================================

/**
 * Case, outer spaces and runs of spaces (NBSP included) dropped; one apostrophe (macOS may type ’ where
 * the word shows '); one Unicode form, so a dead key's é and a precomposed é are the same letter
 */
export const clean = (s: string): string =>
  s
    .normalize('NFC')
    .replace(/[‘’ʼ]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

/** Accents and ligatures folded: "fete" meets "fête", "coeur" meets "cœur" */
const foldLetters = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFC');

/** clean(), then accents folded */
export const fold = (s: string): string => foldLetters(clean(s));

/** Typed exactly (Perfect) */
export const exact = (typed: string, word: string): boolean => clean(typed) !== '' && clean(typed) === clean(word);

/** The same letters, accents aside (Good when not exact) */
export const loose = (typed: string, word: string): boolean => fold(typed) !== '' && fold(typed) === fold(word);

/**
 * Typed so far, as the glow reads it: cleaned, but a space typed last is kept (as one), since it says a
 * word ended: "tout " is on the way to "tout le monde", "je " is not on the way to "jeter"
 */
const sofar = (typed: string): string => {
  const lead = typed.normalize('NFC').replace(/[‘’ʼ]/g, "'").replace(/\s+/g, ' ').replace(/^ /, '').toLowerCase();
  return foldLetters(lead);
};

/** Can what was typed still become this word (accents folded)? A finished word with a stray space is still it */
export const onTheWay = (typed: string, word: string): boolean => {
  const w = fold(word);
  const s = sofar(typed);
  return s !== '' && (w.startsWith(s) || fold(typed) === w);
};
