import { describe, expect, it } from 'vitest';
import { AnswerIndex, answerTexts, clean, entryAnswers, fold, judge, onTheWay, sameInBoth } from '../../../../src/arcade/words/match';
import { ALREADY, EAT, HEART, HOUSE, TABLE, TODAY, WATER, noun, verb, word } from './fixtures';

const MAIL = noun('mail', 60, ['mail'], ['mail'], 'm');
const fr = (e: Parameters<typeof entryAnswers>[0]) => entryAnswers(e, 'en');
const en = (e: Parameters<typeof entryAnswers>[0]) => entryAnswers(e, 'fr');

describe('normalizing', () => {
  it('drops case and outer spaces, unifies apostrophes', () => {
    expect(clean('  Maison ')).toBe('maison');
    expect(clean('Aujourd’hui')).toBe("aujourd'hui");
    expect(clean('ÉTÉ')).toBe('été');
    // the same letter written decomposed (e + combining accent) is the same text
    expect(clean('déjà')).toBe('déjà');
  });

  it('folding keeps the letters only', () => {
    expect(fold('Déjà')).toBe('deja');
    expect(fold('cœur')).toBe('coeur');
    expect(fold('garçon')).toBe('garcon');
  });
});

describe('judging an answer', () => {
  it('case and outer spaces never matter', () => {
    expect(judge(fr(HOUSE), 'MAISON')).toEqual({ grade: 'perfect', text: 'maison' });
    expect(judge(fr(HOUSE), '  maison  ')).toEqual({ grade: 'perfect', text: 'maison' });
  });

  it('exact accents are Perfect; wrong or missing ones are Good, with the right spelling', () => {
    expect(judge(fr(ALREADY), 'déjà')).toEqual({ grade: 'perfect', text: 'déjà' });
    expect(judge(fr(ALREADY), 'deja')).toEqual({ grade: 'good', text: 'déjà' });
    expect(judge(fr(ALREADY), 'dèjá')).toEqual({ grade: 'good', text: 'déjà' });
    expect(judge(fr(HEART), 'coeur')).toEqual({ grade: 'good', text: 'cœur' });
    expect(judge(fr(HEART), 'cœur')!.grade).toBe('perfect');
  });

  it('wrong letters are wrong, accents or not', () => {
    expect(judge(fr(ALREADY), 'deia')).toBeNull();
    expect(judge(fr(HOUSE), 'maisons')).toBeNull();
    expect(judge(fr(HOUSE), '')).toBeNull();
    expect(judge(fr(HOUSE), '   ')).toBeNull();
    // spaces inside are letters' places: only the ends are forgiven
    expect(judge(fr(HOUSE), 'la  maison')).toBeNull();
  });

  it('every accepted form counts', () => {
    expect(judge(en(HOUSE), 'home')).toEqual({ grade: 'perfect', text: 'home' });
    expect(judge(en(HOUSE), 'house')).toEqual({ grade: 'perfect', text: 'house' });
  });

  it('an apostrophe typed as ’ is the same apostrophe', () => {
    expect(judge(fr(TODAY), 'aujourd’hui')!.grade).toBe('perfect');
    expect(judge(fr(WATER), 'l’eau')!.grade).toBe('perfect');
  });
});

describe('French nouns: with or without their article', () => {
  it('a feminine noun takes la, une, les', () => {
    for (const t of ['maison', 'la maison', 'une maison', 'les maison', 'La Maison']) expect(judge(fr(HOUSE), t)?.grade).toBe('perfect');
  });

  it('the wrong gender is not accepted', () => {
    expect(judge(fr(HOUSE), 'le maison')).toBeNull();
    expect(judge(fr(HOUSE), 'un maison')).toBeNull();
    expect(judge(fr(HEART), 'la cœur')).toBeNull();
    expect(judge(fr(HEART), 'le cœur')!.grade).toBe('perfect');
  });

  it("l' before a vowel, and only there; h takes both", () => {
    expect(judge(fr(WATER), "l'eau")!.grade).toBe('perfect');
    expect(judge(fr(WATER), 'la eau')).toBeNull();
    expect(judge(fr(WATER), 'une eau')!.grade).toBe('perfect');
    expect(judge(fr(HOUSE), "l'maison")).toBeNull();
    const man = noun('man', 30, ['man'], ['homme'], 'm');
    const hero = noun('hero', 31, ['hero'], ['héros'], 'm');
    expect(judge(fr(man), "l'homme")!.grade).toBe('perfect');
    expect(judge(fr(hero), 'le héros')!.grade).toBe('perfect');
  });

  it('a form whose gender is unknown (not fr[0]) takes either', () => {
    const car = noun('car', 40, ['car'], ['voiture', 'véhicule'], 'f');
    expect(judge(fr(car), 'le véhicule')!.grade).toBe('perfect');
    expect(judge(fr(car), 'la véhicule')!.grade).toBe('perfect');
    expect(judge(fr(car), 'le voiture')).toBeNull();
    // lists that mix genders (gender only describes fr[0])
    const game = noun('game', 41, ['game'], ['jeu', 'partie', 'match'], 'm');
    const way = noun('way', 42, ['way'], ['façon', 'manière', 'chemin', 'moyen'], 'f');
    const friend = noun('friend', 43, ['friend'], ['ami', 'amie', 'copain', 'copine'], 'm');
    expect(judge(fr(game), 'la partie')!.grade).toBe('perfect');
    expect(judge(fr(way), 'le chemin')!.grade).toBe('perfect');
    expect(judge(fr(friend), 'une copine')!.grade).toBe('perfect');
    expect(judge(fr(friend), "l'amie")!.grade).toBe('perfect');
    expect(judge(fr(game), 'la jeu')).toBeNull();
  });

  it('accent slips in the noun stay Good with the article', () => {
    expect(judge(fr(HEART), 'le coeur')).toEqual({ grade: 'good', text: 'le cœur' });
  });

  it('no article on other parts of speech, nor on English answers', () => {
    expect(judge(fr(ALREADY), 'le déjà')).toBeNull();
    expect(judge(en(HOUSE), 'the house')).toBeNull();
  });
});

describe('English verbs: with or without "to"', () => {
  it('both ways, whichever the list has', () => {
    expect(judge(en(EAT), 'to eat')!.grade).toBe('perfect');
    expect(judge(en(EAT), 'eat')!.grade).toBe('perfect');
    const only = verb('drink', 50, ['drink'], ['boire']);
    expect(judge(en(only), 'to drink')!.grade).toBe('perfect');
    const toOnly = verb('sleep', 51, ['to sleep'], ['dormir']);
    expect(judge(en(toOnly), 'sleep')!.grade).toBe('perfect');
    expect(answerTexts(toOnly, 'fr')).toEqual(['to sleep', 'sleep']);
  });

  it('a French verb is the bare infinitive', () => {
    expect(judge(fr(EAT), 'manger')!.grade).toBe('perfect');
    expect(judge(fr(EAT), 'to manger')).toBeNull();
  });
});

describe('the prefix glow', () => {
  it('nothing typed says nothing', () => {
    expect(onTheWay(fr(HOUSE), '')).toBeNull();
    expect(onTheWay(fr(HOUSE), '  ')).toBeNull();
  });

  it('right so far on every prefix of an accepted answer, wrong after a wrong letter', () => {
    for (const t of ['m', 'ma', 'MAI', 'maison', 'maison ', ' mai', 'l', 'la', 'la ', 'la m', 'une']) expect(onTheWay(fr(HOUSE), t)).toBe(true);
    for (const t of ['x', 'mx', 'maisonn', 'le ', 'lo']) expect(onTheWay(fr(HOUSE), t)).toBe(false);
  });

  it('a missing accent stays on the way: the Good feedback teaches it', () => {
    expect(onTheWay(fr(ALREADY), 'dej')).toBe(true);
  });

  it('it says right or wrong, never the next letter: two answers that differ by one letter glow alike', () => {
    const a = onTheWay(fr(HOUSE), 'ma');
    const b = onTheWay(fr(MAIL), 'ma');
    expect([a, b]).toEqual([true, true]);
  });
});

describe('same spelling in both languages', () => {
  it('table is; house is not', () => {
    expect(sameInBoth(TABLE)).toBe(true);
    expect(sameInBoth(HOUSE)).toBe(false);
    expect(sameInBoth(EAT)).toBe(false);
  });
});

describe('shared prompts', () => {
  const big = word('big', 70, 'adjective', ['big'], ['grand']);
  const tall = word('tall', 71, 'adjective', ['tall'], ['grand']);
  const lightNoun = noun('light_noun', 72, ['light'], ['lumière'], 'f');
  const lightAdj = word('light_adj', 73, 'adjective', ['light'], ['léger']);
  const index = new AnswerIndex([big, tall, lightNoun, lightAdj, HOUSE]);

  it('entries showing the same word with the same part of speech share their answers', () => {
    expect(judge(index.answers(big, 'fr'), 'tall')!.grade).toBe('perfect');
    expect(judge(index.answers(tall, 'fr'), 'big')!.grade).toBe('perfect');
  });

  it('the part of speech keeps two senses apart', () => {
    expect(judge(index.answers(lightNoun, 'en'), 'léger')).toBeNull();
    expect(judge(index.answers(lightNoun, 'en'), 'la lumière')!.grade).toBe('perfect');
    expect(judge(index.answers(lightAdj, 'en'), 'léger')!.grade).toBe('perfect');
  });

  it('a word alone keeps its own answers', () => {
    expect(index.answers(HOUSE, 'en')).toEqual(fr(HOUSE));
  });
});
