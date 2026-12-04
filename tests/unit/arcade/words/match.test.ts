import { describe, expect, it } from 'vitest';
import { clean, exact, fold, loose, onTheWay } from '../../../../src/arcade/words/match';

/** Non-breaking spaces, as macOS types them with Option+Space and as French typography puts them */
const NBSP = String.fromCharCode(0xa0);
const NNBSP = String.fromCharCode(0x202f);

describe('normalizing', () => {
  it('drops case and outer spaces, unifies apostrophes and Unicode forms', () => {
    expect(clean('  Maison ')).toBe('maison');
    expect(clean('Aujourd’hui')).toBe("aujourd'hui");
    expect(clean('ÉTÉ')).toBe('été');
    // the same letters written decomposed (e + combining accent), as some dead keys send them
    expect(clean('déjà'.normalize('NFD'))).toBe('déjà');
  });

  it('any run of whitespace is one space, non-breaking ones included', () => {
    expect(clean('tout  le monde')).toBe('tout le monde');
    expect(clean(`tout${NBSP}le${NNBSP}monde`)).toBe('tout le monde');
    expect(clean(`tout \t${NBSP} le monde`)).toBe('tout le monde');
    expect(exact(`tout${NBSP} le monde`, 'tout le monde')).toBe(true);
  });

  it('folding drops accents and opens ligatures', () => {
    expect(fold('Déjà')).toBe('deja');
    expect(fold('cœur')).toBe('coeur');
    expect(fold('garçon')).toBe('garcon');
    expect(fold('maïs')).toBe('mais');
  });
});

describe('matching a word', () => {
  it('exact: case, outer spaces and inner runs of spaces aside', () => {
    expect(exact('fête', 'fête')).toBe(true);
    expect(exact('  FÊTE ', 'fête')).toBe(true);
    expect(exact(`Tout${NBSP} le  monde`, 'tout le monde')).toBe(true);
    expect(exact('I', 'I')).toBe(true);
    expect(exact('i', 'I')).toBe(true);
    expect(exact("aujourd’hui", "aujourd'hui")).toBe(true);
  });

  it('an accent off, missing or added is not exact', () => {
    expect(exact('fete', 'fête')).toBe(false);
    expect(exact('fète', 'fête')).toBe(false);
    expect(exact('coeur', 'cœur')).toBe(false);
    expect(exact('maïs', 'mais')).toBe(false);
  });

  it('loose: the same letters with any accent (the Good of Enter)', () => {
    expect(loose('fete', 'fête')).toBe(true);
    expect(loose('fète', 'fête')).toBe(true);
    expect(loose('coeur', 'cœur')).toBe(true);
    expect(loose('deja ', 'déjà')).toBe(true);
    expect(loose('Peut-Etre', 'peut-être')).toBe(true);
  });

  it('anything else is neither', () => {
    expect(loose('fet', 'fête')).toBe(false);
    expect(loose('fêtes', 'fête')).toBe(false);
    expect(loose('peut etre', 'peut-être')).toBe(false);
    expect(exact('', '')).toBe(false);
    expect(loose('  ', 'a')).toBe(false);
  });
});

describe('the prefix glow', () => {
  it('right while the text starts the word, accents folded', () => {
    expect(onTheWay('m', 'maison')).toBe(true);
    expect(onTheWay('MAIS', 'maison')).toBe(true);
    expect(onTheWay('fe', 'fête')).toBe(true);
    expect(onTheWay('fê', 'fête')).toBe(true);
    expect(onTheWay('coe', 'cœur')).toBe(true);
    expect(onTheWay(' m', 'maison')).toBe(true);
  });

  it('wrong once a letter differs', () => {
    expect(onTheWay('mx', 'maison')).toBe(false);
    expect(onTheWay('maisonx', 'maison')).toBe(false);
  });

  it('a space typed last says a word ended', () => {
    expect(onTheWay('tout ', 'tout le monde')).toBe(true);
    expect(onTheWay('tout  ', 'tout le monde')).toBe(true);
    expect(onTheWay(`tout${NBSP}le `, 'tout le monde')).toBe(true);
    expect(onTheWay('je ', 'jeter')).toBe(false);
    // a whole word with a stray space after it is still that word: Enter takes it
    expect(onTheWay('fete ', 'fête')).toBe(true);
  });

  it('nothing typed is no glow', () => {
    expect(onTheWay('', 'maison')).toBe(false);
    expect(onTheWay('   ', 'maison')).toBe(false);
  });
});
