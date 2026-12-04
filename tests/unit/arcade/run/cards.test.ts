import { describe, expect, it } from 'vitest';
import {
  CARDS,
  CARD_IDS,
  STARTING_POOL,
  UNLOCK_ORDER,
  cardPool,
  cardTerms,
  floorEffects,
  offerCards,
  starsToNextUnlock,
  unlockedBy,
  type CardId,
  type TakenCard,
} from '../../../../src/arcade/run/cards';
import { seeded } from './fixtures';

const after = (card: CardId, floor: number): TakenCard => ({ card, after: floor });

describe('Run cards: the table', () => {
  it('twelve cards, kinds, spans and multipliers as in the spec', () => {
    expect(CARD_IDS).toHaveLength(12);
    const row = (id: CardId) => [CARDS[id].kind, CARDS[id].lasts, CARDS[id].multiplier];
    expect(row('second-wind')).toEqual(['boon', 'now', 1]);
    expect(row('shield')).toEqual(['boon', 'until-used', 1]);
    expect(row('steady-hands')).toEqual(['boon', 'next-floor', 1]);
    expect(row('clean-sweep')).toEqual(['boon', 'next-floor', 1]);
    expect(row('overdrive')).toEqual(['pact', 'next-floor', 1.25]);
    expect(row('sudden')).toEqual(['pact', 'next-floor', 1.2]);
    expect(row('no-regen')).toEqual(['pact', 'run', 1.3]);
    expect(row('glass')).toEqual(['pact', 'run', 1.4]);
    expect(row('vampire')).toEqual(['pact', 'run', 1.2]);
    expect(row('hidden')).toEqual(['pact', 'next-floor', 1.2]);
    expect(row('all-in')).toEqual(['pact', 'now', 2]);
    expect(row('breather')).toEqual(['boon', 'next-floor', 1]);
  });

  it('one line each, and how long it lasts on the card', () => {
    for (const id of CARD_IDS) expect(CARDS[id].text).not.toMatch(/\n/);
    expect(cardTerms(CARDS.overdrive)).toBe('Next floor · ×1.25 for the run');
    expect(cardTerms(CARDS.glass)).toBe('Rest of the run · ×1.4');
    expect(cardTerms(CARDS['all-in'])).toBe('Now · multiplier ×2 · once a run');
    expect(cardTerms(CARDS.shield)).toBe('Until used · up to 3 charges');
    expect(cardTerms(CARDS.breather)).toBe('Next floor');
  });

  it('the texts say what the cards do in this game', () => {
    expect(CARDS.glass.text).toBe('Only Perfect and better keep the combo; a Great or a Good costs 5 life');
    expect(CARDS['steady-hands'].text).toBe('Great, Good and Boo cost no life and keep the combo');
    expect(CARDS.shield.text).toContain('Great or Good under Glass');
    expect(CARDS['all-in'].text).toBe('The multiplier doubles; life drops to 30 if it is higher');
  });
});

describe('Run cards: pool and unlocks', () => {
  it('starts with 8, one more every 10 stars in the fixed order', () => {
    expect(STARTING_POOL).toHaveLength(8);
    expect(UNLOCK_ORDER).toEqual(['clean-sweep', 'vampire', 'hidden', 'all-in']);
    expect(unlockedBy(9)).toEqual([]);
    expect(unlockedBy(10)).toEqual(['clean-sweep']);
    expect(unlockedBy(39)).toEqual(['clean-sweep', 'vampire', 'hidden']);
    expect(unlockedBy(500)).toEqual(UNLOCK_ORDER);
    expect(cardPool(25)).toHaveLength(10);
    expect(new Set([...STARTING_POOL, ...UNLOCK_ORDER])).toEqual(new Set(CARD_IDS));
  });

  it('says what the next unlock is and how far', () => {
    expect(starsToNextUnlock(0)).toEqual({ card: 'clean-sweep', stars: 10 });
    expect(starsToNextUnlock(23)).toEqual({ card: 'hidden', stars: 7 });
    expect(starsToNextUnlock(40)).toBeNull();
  });
});

describe('Run cards: the offer', () => {
  it('three different cards, at least one boon and one pact', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const offer = offerCards(cardPool(40), [], 0, seeded(seed));
      expect(offer).toHaveLength(3);
      expect(new Set(offer).size).toBe(3);
      expect(offer.some((id) => CARDS[id].kind === 'boon')).toBe(true);
      expect(offer.some((id) => CARDS[id].kind === 'pact')).toBe(true);
    }
  });

  it('only from the pool: locked cards never show', () => {
    const seen = new Set<CardId>();
    for (let seed = 1; seed <= 300; seed++) offerCards(cardPool(0), [], 0, seeded(seed)).forEach((id) => seen.add(id));
    expect(seen).toEqual(new Set(STARTING_POOL));
  });

  it('no rest-of-the-run pact already in force, no Shield at 3 charges', () => {
    const taken = [after('glass', 1), after('no-regen', 2)];
    for (let seed = 1; seed <= 200; seed++) {
      const offer = offerCards(cardPool(40), taken, 3, seeded(seed));
      expect(offer).not.toContain('glass');
      expect(offer).not.toContain('no-regen');
      expect(offer).not.toContain('shield');
    }
    // Next-floor pacts come back
    const seen = new Set<CardId>();
    for (let seed = 1; seed <= 300; seed++) offerCards(cardPool(0), [after('overdrive', 1)], 0, seeded(seed)).forEach((id) => seen.add(id));
    expect(seen.has('overdrive')).toBe(true);
  });

  it('All In: offered at most once per run', () => {
    const seen = { before: false, after: false };
    for (let seed = 1; seed <= 300; seed++) {
      if (offerCards(cardPool(40), [], 0, seeded(seed)).includes('all-in')) seen.before = true;
      if (offerCards(cardPool(40), [after('all-in', 2)], 0, seeded(seed)).includes('all-in')) seen.after = true;
    }
    expect(seen).toEqual({ before: true, after: false });
  });

  it('the same seed gives the same offer', () => {
    expect(offerCards(cardPool(40), [], 0, seeded(7))).toEqual(offerCards(cardPool(40), [], 0, seeded(7)));
  });
});

describe('Run cards: what a floor is played with', () => {
  it('nothing taken: the normal game, shields carried', () => {
    expect(floorEffects([], 1, 0)).toEqual({ rate: 1, rules: { shields: 0 }, visibility: null, removeMines: false, targetShift: 0, active: [] });
    expect(floorEffects([], 3, 2).rules).toEqual({ shields: 2 });
  });

  it('next-floor cards change only the floor after the one they were taken on', () => {
    const taken = [after('overdrive', 1), after('sudden', 2), after('hidden', 3), after('clean-sweep', 4), after('breather', 5)];
    expect(floorEffects(taken, 2, 0)).toMatchObject({ rate: 1.1, visibility: null, active: ['overdrive'] });
    expect(floorEffects(taken, 3, 0)).toMatchObject({ rate: 1, visibility: { appearAt: 0.55 }, active: ['sudden'] });
    expect(floorEffects(taken, 4, 0)).toMatchObject({ visibility: { vanishAt: 0.4 }, active: ['hidden'] });
    expect(floorEffects(taken, 5, 0)).toMatchObject({ removeMines: true, rules: { comboHeal: { every: 50, life: 5 } }, active: ['clean-sweep'] });
    expect(floorEffects(taken, 6, 0)).toMatchObject({ targetShift: -1, removeMines: false, active: ['breather'] });
    expect(floorEffects(taken, 7, 0)).toMatchObject({ targetShift: 0, active: [] });
  });

  it('rest-of-the-run pacts change every floor after them', () => {
    const taken = [after('no-regen', 1), after('glass', 2), after('vampire', 3)];
    expect(floorEffects(taken, 2, 0).rules).toEqual({ shields: 0, noRegen: true });
    expect(floorEffects(taken, 7, 0).rules).toEqual({ shields: 0, noRegen: true, comboFrom: 'perfect', vampire: true });
    expect(floorEffects(taken, 7, 0).active).toEqual(['no-regen', 'glass', 'vampire']);
  });

  it('Steady Hands: Great, Good and Boo keep the combo (and so cost nothing) on its floor only', () => {
    expect(floorEffects([after('steady-hands', 1)], 2, 0).rules).toEqual({ shields: 0, comboFrom: 'boo' });
    expect(floorEffects([after('steady-hands', 1)], 3, 0).rules).toEqual({ shields: 0 });
  });

  it('Steady Hands wins over Glass for its floor, Glass is back after', () => {
    const taken = [after('glass', 1), after('steady-hands', 2)];
    expect(floorEffects(taken, 3, 0).rules.comboFrom).toBe('boo');
    expect(floorEffects(taken, 4, 0).rules.comboFrom).toBe('perfect');
  });

  it('Sudden and Hidden on one floor leave a band', () => {
    // Not reachable with one card a floor, but the effects compose if it ever is
    const taken = [after('sudden', 2), after('hidden', 2)];
    expect(floorEffects(taken, 3, 0).visibility).toEqual({ appearAt: 0.55, vanishAt: 0.4 });
  });
});
