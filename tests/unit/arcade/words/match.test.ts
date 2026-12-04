import { describe, expect, it } from 'vitest';
import { AnswerIndex, answerTexts, cardKey, clean, entryAnswers, fold, judge, onTheWay } from '../../../../src/arcade/words/match';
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

  it('any run of spaces is one space, non-breaking ones included; none after an apostrophe', () => {
    expect(clean('la  maison')).toBe('la maison');
    expect(clean('la\u00a0maison')).toBe('la maison');
    expect(clean('la \u202f\t maison')).toBe('la maison');
    expect(clean("l' eau")).toBe("l'eau");
    expect(clean('l’  eau')).toBe("l'eau");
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
  });

  it('the number of spaces inside does not matter; letters run together are still wrong', () => {
    expect(judge(fr(HOUSE), 'la  maison')!.grade).toBe('perfect');
    expect(judge(fr(HOUSE), 'la\u00a0maison')!.grade).toBe('perfect');
    expect(judge(fr(HOUSE), 'lamaison')).toBeNull();
    expect(judge(fr(WATER), "l' eau")!.grade).toBe('perfect');
    expect(judge(fr(WATER), "l'  éau")).toEqual({ grade: 'good', text: "l'eau" });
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
  it('a feminine noun takes la or une', () => {
    for (const t of ['maison', 'la maison', 'une maison', 'La Maison']) expect(judge(fr(HOUSE), t)?.grade).toBe('perfect');
  });

  it('a singular noun never takes les or des', () => {
    expect(judge(fr(HOUSE), 'les maison')).toBeNull();
    expect(judge(fr(HOUSE), 'des maison')).toBeNull();
    expect(judge(fr(WATER), 'les eau')).toBeNull();
  });

  it('a noun plural in French takes les or des, never a singular article', () => {
    const glasses = { ...noun('glasses', 32, ['glasses'], ['lunettes'], 'f'), plural: true as const };
    for (const t of ['lunettes', 'les lunettes', 'des lunettes']) expect(judge(fr(glasses), t)!.grade).toBe('perfect');
    for (const t of ['la lunettes', 'une lunettes', 'le lunettes', 'un lunettes']) expect(judge(fr(glasses), t)).toBeNull();
    const clothes = { ...noun('clothes', 33, ['clothes'], ['vêtements', 'habits'], 'm'), genders: ['m', 'm'] as const, plural: true as const };
    expect(judge(fr(clothes), 'les habits')!.grade).toBe('perfect');
    expect(judge(fr(clothes), "l'habits")).toBeNull();
    // no pluralizing: the singular is not an answer when the list does not hold it
    expect(judge(fr(glasses), 'lunette')).toBeNull();
  });

  it('when a list mixes singular and plural forms, each takes its own articles', () => {
    const advice = { ...noun('advice', 34, ['advice'], ['conseil', 'conseils'], 'm'), genders: ['m', 'm'] as const, plural: [false, true] as const };
    for (const t of ['le conseil', 'un conseil', 'les conseils', 'des conseils', 'conseils']) expect(judge(fr(advice), t)!.grade).toBe('perfect');
    for (const t of ['les conseil', 'le conseils', 'un conseils']) expect(judge(fr(advice), t)).toBeNull();
  });

  it('a month takes no article', () => {
    const may = noun('may', 35, ['May'], ['mai'], 'm');
    const august = noun('august', 36, ['August'], ['août'], 'm');
    expect(judge(fr(may), 'mai')!.grade).toBe('perfect');
    expect(judge(fr(may), 'le mai')).toBeNull();
    expect(judge(fr(may), 'un mai')).toBeNull();
    expect(judge(fr(august), "l'août")).toBeNull();
    expect(judge(fr(august), 'aout')).toEqual({ grade: 'good', text: 'août' });
  });

  it('the wrong gender is not accepted', () => {
    expect(judge(fr(HOUSE), 'le maison')).toBeNull();
    expect(judge(fr(HOUSE), 'un maison')).toBeNull();
    expect(judge(fr(HEART), 'la cœur')).toBeNull();
    expect(judge(fr(HEART), 'le cœur')!.grade).toBe('perfect');
  });

  it("l' before a vowel, and only there", () => {
    expect(judge(fr(WATER), "l'eau")!.grade).toBe('perfect');
    expect(judge(fr(WATER), 'la eau')).toBeNull();
    expect(judge(fr(WATER), 'une eau')!.grade).toBe('perfect');
    expect(judge(fr(HOUSE), "l'maison")).toBeNull();
  });

  it('before an h both articles pass (mute or aspirated is not known), and a Good shows the noun bare', () => {
    const man = noun('man', 30, ['man'], ['homme'], 'm');
    const hero = noun('hero', 31, ['hero'], ['héros'], 'm');
    expect(judge(fr(man), "l'homme")!.grade).toBe('perfect');
    expect(judge(fr(man), 'le homme')!.grade).toBe('perfect');
    expect(judge(fr(hero), 'le héros')!.grade).toBe('perfect');
    expect(judge(fr(man), 'la homme')).toBeNull();
    // "l'héros" is not French: the correct spelling shown must not be it
    expect(judge(fr(hero), "l'heros")).toEqual({ grade: 'good', text: 'héros' });
    expect(judge(fr(hero), 'le heros')).toEqual({ grade: 'good', text: 'héros' });
    // un / une are never elided: they are safe to show
    expect(judge(fr(hero), 'un heros')).toEqual({ grade: 'good', text: 'un héros' });
  });

  it('every form takes the article of its own gender', () => {
    const friend = { ...noun('friend', 43, ['friend'], ['ami', 'amie', 'copain', 'copine'], 'm'), genders: ['m', 'f', 'm', 'f'] as const };
    for (const t of ['un ami', "l'amie", 'une amie', 'le copain', 'la copine', 'une copine']) expect(judge(fr(friend), t)!.grade).toBe('perfect');
    for (const t of ['une ami', 'un amie', 'la copain', 'le copine', 'un copine']) expect(judge(fr(friend), t)).toBeNull();
    const game = { ...noun('game', 41, ['game'], ['jeu', 'partie', 'match'], 'm'), genders: ['m', 'f', 'm'] as const };
    expect(judge(fr(game), 'la partie')!.grade).toBe('perfect');
    expect(judge(fr(game), 'le partie')).toBeNull();
    expect(judge(fr(game), 'la jeu')).toBeNull();
    const customer = { ...noun('customer', 44, ['customer'], ['client', 'cliente'], 'm'), genders: ['m', 'f'] as const };
    expect(judge(fr(customer), 'le cliente')).toBeNull();
    expect(judge(fr(customer), 'la cliente')!.grade).toBe('perfect');
  });

  it('a second spelling of the same word keeps its gender: no "la coeur", no "le soeur"', () => {
    const heart = { ...noun('heart', 45, ['heart'], ['cœur', 'coeur'], 'm'), genders: ['m', 'm'] as const };
    const sister = { ...noun('sister', 46, ['sister'], ['sœur', 'soeur'], 'f'), genders: ['f', 'f'] as const };
    expect(judge(fr(heart), 'le coeur')!.grade).toBe('perfect');
    expect(judge(fr(heart), 'la coeur')).toBeNull();
    expect(judge(fr(heart), 'la cœur')).toBeNull();
    expect(judge(fr(sister), 'le soeur')).toBeNull();
    expect(judge(fr(sister), 'un sœur')).toBeNull();
    expect(judge(fr(sister), 'une soeur')!.grade).toBe('perfect');
  });

  it('a form without a known gender (a hand-built entry) is accepted bare only', () => {
    const car = noun('car', 40, ['car'], ['voiture', 'véhicule'], 'f');
    expect(judge(fr(car), 'véhicule')!.grade).toBe('perfect');
    expect(judge(fr(car), 'le véhicule')).toBeNull();
    expect(judge(fr(car), 'la véhicule')).toBeNull();
    expect(judge(fr(car), 'la voiture')!.grade).toBe('perfect');
  });

  it('accent slips in the noun stay Good with the article, and show a correct spelling', () => {
    expect(judge(fr(HEART), 'le coeur')).toEqual({ grade: 'good', text: 'le cœur' });
    expect(judge(fr(ALREADY), 'deja')).toEqual({ grade: 'good', text: 'déjà' });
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

  it('answerTexts lists what is accepted, never the glow-only articles', () => {
    expect(answerTexts(HOUSE, 'en')).toEqual(['maison', 'la maison', 'une maison']);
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
    for (const t of ['m', 'ma', 'MAI', 'maison', 'maison ', ' mai', 'l', 'la', 'la ', 'la m', 'une', 'la  m']) expect(onTheWay(fr(HOUSE), t)).toBe(true);
    for (const t of ['x', 'mx', 'maisonn', 'lo', 'les ', "l'"]) expect(onTheWay(fr(HOUSE), t)).toBe(false);
    expect(onTheWay(fr(WATER), "l' e")).toBe(true);
  });

  it("it never gives the gender away: the other gender's article glows right, and fails only at Enter", () => {
    for (const t of ['le ', 'le m', 'le maison', 'un m', 'un maison']) expect(onTheWay(fr(HOUSE), t)).toBe(true);
    expect(judge(fr(HOUSE), 'le maison')).toBeNull();
    const heart = { ...noun('heart', 45, ['heart'], ['cœur', 'coeur'], 'm'), genders: ['m', 'm'] as const };
    expect(onTheWay(fr(heart), 'la c')).toBe(true);
    expect(onTheWay(fr(heart), 'la coeur')).toBe(true);
    // the masculine and the feminine noun glow alike under either article
    for (const t of ['le ', 'la ', 'un ', 'une ']) expect([onTheWay(fr(HOUSE), t), onTheWay(fr(heart), t)]).toEqual([true, true]);
  });

  it('a plural noun glows right under les and des only', () => {
    const glasses = { ...noun('glasses', 32, ['glasses'], ['lunettes'], 'f'), plural: true as const };
    for (const t of ['les ', 'des l', 'lunettes']) expect(onTheWay(fr(glasses), t)).toBe(true);
    for (const t of ['la ', 'une l']) expect(onTheWay(fr(glasses), t)).toBe(false);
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
  it('table is; house is not; worked out once per vocabulary', () => {
    const index = new AnswerIndex([TABLE, HOUSE, EAT]);
    expect([...index.sameInBoth]).toEqual(['table']);
    expect(index.sameInBoth).toBe(index.sameInBoth);
  });

  it("it reads the card's answers: an entry sharing the card can make a word the same in both", () => {
    // both show "chance" as a feminine noun on FR→EN; only luck lists "chance" in English
    const luck = noun('luck', 50, ['luck', 'chance'], ['chance'], 'f');
    const opportunity = noun('opportunity', 51, ['opportunity'], ['chance', 'occasion'], 'f');
    expect([...new AnswerIndex([luck, opportunity]).sameInBoth].sort()).toEqual(['luck', 'opportunity']);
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

  it('a FR→EN noun card shows its gender: two nouns spelled alike but of two genders are two cards', () => {
    const tower = noun('tower', 74, ['tower'], ['tour'], 'f');
    const turn = noun('turn_noun', 75, ['turn'], ['tour'], 'm');
    expect(cardKey(tower, 'fr')).not.toBe(cardKey(turn, 'fr'));
    const both = new AnswerIndex([tower, turn]);
    expect(judge(both.answers(tower, 'fr'), 'turn')).toBeNull();
    expect(judge(both.answers(turn, 'fr'), 'turn')!.grade).toBe('perfect');
  });
});

describe('cards too close together', () => {
  const woman = noun('woman', 80, ['woman', 'wife'], ['femme'], 'f');
  const wife = noun('wife', 81, ['wife', 'woman'], ['femme', 'épouse'], 'f');
  const room = noun('room', 82, ['room'], ['pièce', 'chambre'], 'f');
  const bedroom = noun('bedroom', 83, ['bedroom', 'room'], ['chambre'], 'f');
  const big = word('big', 84, 'adjective', ['big'], ['grand']);
  const tall = word('tall', 85, 'adjective', ['tall'], ['grand']);
  const index = new AnswerIndex([woman, wife, room, bedroom, big, tall, HOUSE]);

  it("one card's word is the other's answer, either way round", () => {
    expect(index.near(woman, 'en', wife, 'fr')).toBe(true);
    expect(index.near(wife, 'fr', woman, 'en')).toBe(true);
    expect(index.near(room, 'en', bedroom, 'fr')).toBe(true);
    // the same word in its two directions
    expect(index.near(HOUSE, 'en', HOUSE, 'fr')).toBe(true);
  });

  it('the same word shown twice', () => {
    expect(index.near(big, 'fr', tall, 'fr')).toBe(true);
    expect(index.near(woman, 'fr', wife, 'fr')).toBe(true);
  });

  it('two cards that merely share an answer, or have nothing in common, may share the screen', () => {
    expect(index.near(big, 'en', tall, 'en')).toBe(false);
    expect(index.near(HOUSE, 'en', big, 'fr')).toBe(false);
  });
});
