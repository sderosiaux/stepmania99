import { describe, expect, it } from 'vitest';
import { SiegeSession, type SiegeEvent } from '../../../../src/arcade/siege/session';
import { TURRET_ENEMIES, TURRET_LEAD_MS, UPGRADE_IDS } from '../../../../src/arcade/siege/rules';
import type { Note, NoteType } from '../../../../src/types';
import { DIRECTIONS } from '../../../../src/types';

// 120 BPM: a beat every 500 ms
let nextId = 0;
const note = (lane: number, time: number, type: NoteType = 'tap', endTime?: number): Note => ({
  id: nextId++,
  time,
  beat: time / 500,
  lane,
  direction: DIRECTIONS[lane]!,
  type,
  quant: 4,
  ...(endTime !== undefined ? { endTime, endBeat: endTime / 500 } : {}),
});

const session = (notes: Note[], rank = 1, random: () => number = () => 0.5) => new SiegeSession({ notes, beatAt: (ms) => ms / 500, rank, random });

/** Taps on one side every `gap` ms from `from` */
const stream = (lane: number, from: number, count: number, gap = 300) => Array.from({ length: count }, (_, i) => note(lane, from + i * gap));

/** Press and release each note right on time */
function hitAll(s: SiegeSession, notes: readonly Note[], offset = 0): SiegeEvent[] {
  const out: SiegeEvent[] = [];
  for (const n of notes) {
    out.push(...s.press(n.lane, n.time + offset), ...s.release(n.lane, n.time + offset + 30));
  }
  return out;
}

const types = (events: SiegeEvent[]) => events.map((e) => e.type);

describe('judging and the core', () => {
  it("the game's windows and life rules on the core, 50 to start; Good and Boo destroy the enemy but chip the core", () => {
    const notes = [note(0, 1000), note(1, 2000), note(2, 3000), note(3, 4000)];
    const s = session(notes);
    expect(s.core).toBe(50);
    expect(s.press(0, 1010)).toMatchObject([{ type: 'hit', grade: 'marvelous', core: 1 }]);
    expect(s.core).toBe(51);
    expect(s.press(1, 2120)).toMatchObject([{ type: 'hit', grade: 'good', core: -2 }]);
    expect(s.core).toBe(49);
    expect(s.press(2, 3170)).toMatchObject([{ type: 'hit', grade: 'boo', core: -5 }]);
    expect(s.core).toBe(44);
    expect(types(s.advance(4300))).toEqual(['miss']);
    expect(s.core).toBe(34);
    expect(s.misses).toEqual([0, 0, 0, 1]);
    expect(s.complete).toBe(true);
  });

  it('points per enemy; accuracy is the game percentage', () => {
    const notes = [note(0, 1000), note(0, 2000)];
    const s = session(notes);
    s.press(0, 1000);
    s.press(0, 2040);
    expect(s.points).toBe(1000 + 980);
    expect(s.accuracy).toBeCloseTo(99);
  });

  it('a mine at the ring hurts the core when its side is pressed', () => {
    const s = session([note(2, 1000, 'mine'), note(2, 2000)]);
    expect(s.press(2, 1020)).toMatchObject([{ type: 'mine' }]);
    expect(s.core).toBe(40);
  });

  it('a hold must be held until its tail reaches the ring', () => {
    const s = session([note(1, 1000, 'hold', 2000), note(3, 1000, 'hold', 2000)]);
    s.press(1, 1000);
    s.press(3, 1000);
    s.release(3, 1200);
    const events = s.advance(2100);
    expect(events).toContainEqual(expect.objectContaining({ type: 'hold', ok: true }));
    expect(events).toContainEqual(expect.objectContaining({ type: 'hold', ok: false }));
    expect(s.points).toBe(1000 + 1000 + 1000);
  });

  it('an empty core is a defeat; nothing is judged after it', () => {
    const notes = stream(0, 1000, 8);
    const s = session(notes);
    const events = s.advance(4000);
    expect(types(events).filter((t) => t === 'miss')).toHaveLength(5);
    expect(events.at(-1)).toMatchObject({ type: 'defeat' });
    expect(s.defeated).toBe(true);
    expect(s.core).toBe(0);
    expect(s.press(0, 3100)).toEqual([]);
    expect(s.advance(9000)).toEqual([]);
  });
});

describe('XP and level-ups', () => {
  it('Marvelous 3, Perfect 2, Great 1; the first level at 30 XP offers three upgrades of the starting pool', () => {
    const notes = stream(0, 1000, 13);
    const s = session(notes);
    hitAll(s, notes.slice(0, 2), 30); // 2 Perfect
    hitAll(s, notes.slice(2, 4), 60); // 2 Great
    expect(s.xp).toBe(6);
    const events = hitAll(s, notes.slice(4, 12)); // 8 Marvelous: 30
    expect(s.xp).toBe(30);
    expect(events.filter((e) => e.type === 'level')).toEqual([{ type: 'level', level: 2 }]);
    expect(s.level).toBe(2);
    expect(s.offer).toHaveLength(3);
    expect(new Set(s.offer).size).toBe(3);
    expect(s.offer!.every((id) => ['pierce', 'shockwave', 'plating', 'slow', 'overcharge'].includes(id))).toBe(true);
  });

  it('choosing takes the upgrade; the offer closes', () => {
    const notes = stream(0, 1000, 11);
    const s = session(notes);
    hitAll(s, notes.slice(0, 10));
    const pick = s.offer![1]!;
    expect(s.choose(1)).toBe(pick);
    expect(s.offer).toBeNull();
    expect(s.stacks[pick]).toBe(1);
    expect(s.taken).toEqual([pick]);
    expect(s.choose(0)).toBeNull();
  });

  it('two levels at once: the second choice follows the first', () => {
    const notes = stream(0, 1000, 25, 200);
    const s = session(notes);
    hitAll(s, notes.slice(0, 24)); // 72 XP: levels 2 and 3
    expect(s.level).toBe(3);
    expect(s.offerLevel).toBe(2);
    s.choose(0);
    expect(s.offer).toHaveLength(3);
    expect(s.offerLevel).toBe(3);
    s.choose(0);
    expect(s.offer).toBeNull();
  });

  it('with every upgrade maxed a level passes without a choice', () => {
    const notes = stream(0, 1000, 11);
    const s = session(notes);
    for (const id of UPGRADE_IDS)
      if (id !== 'turret' && id !== 'leech') while (s.stacks[id] < { pierce: 3, shockwave: 2, plating: 3, slow: 2, overcharge: 1 }[id]!) s.take(id);
    const events = hitAll(s, notes.slice(0, 10));
    expect(events).toContainEqual({ type: 'level', level: 2 });
    expect(s.offer).toBeNull();
  });

  it('Turret and Leech join the offers at ranks 2 and 3', () => {
    const offered = (rank: number) => {
      const seen = new Set<string>();
      for (let i = 0; i < 40; i++) {
        const notes = [note(3, 500), ...stream(0, 1000, 11), note(3, 9000)];
        const s = session(notes, rank, Math.random);
        s.advance(800); // one miss on a side with an enemy to come: Turret has a side to cover
        hitAll(s, notes.slice(1, 11));
        s.offer!.forEach((id) => seen.add(id));
      }
      return seen;
    };
    expect(offered(1).has('turret')).toBe(false);
    expect(offered(2).has('turret')).toBe(true);
    expect(offered(2).has('leech')).toBe(false);
    expect(offered(3).has('leech')).toBe(true);
  });

  it('Turret is not offered when the only sides that missed have no enemy left to come', () => {
    for (let i = 0; i < 40; i++) {
      const notes = [note(3, 500), ...stream(0, 1000, 11)];
      const s = session(notes, 2, Math.random);
      s.advance(800);
      expect(s.turretSide()).toBeNull();
      hitAll(s, notes.slice(1, 11));
      expect(s.offer).not.toContain('turret');
    }
  });

  it('no level-up once no enemy is left: the level counts, nothing is offered or taken', () => {
    const notes = stream(0, 1000, 10);
    const s = session(notes);
    const events = hitAll(s, notes);
    expect(events).toContainEqual({ type: 'level', level: 2 });
    expect(s.level).toBe(2);
    expect(s.enemiesLeft).toBe(0);
    expect(s.offer).toBeNull();
    expect(s.summary().upgrades).toEqual([]);
  });

  it('an offer still waiting when the last enemy goes is dropped', () => {
    const notes = [note(0, 1000), note(1, 1050)];
    const s = session(notes);
    s.xp = 27;
    s.press(0, 1000);
    expect(s.offer).toHaveLength(3);
    // In the same frame, the last enemy is missed
    s.advance(1300);
    expect(s.enemiesLeft).toBe(0);
    expect(s.offer).toBeNull();
    expect(s.choose(0)).toBeNull();
    expect(s.taken).toEqual([]);
  });
});

describe('upgrades', () => {
  it('Pierce: a Marvelous also destroys the next enemy on its side within 120 ms, as a Great', () => {
    const notes = [note(0, 1000), note(0, 1110), note(0, 1300), note(1, 1050)];
    const s = session(notes);
    s.take('pierce');
    const events = s.press(0, 1005);
    expect(events).toMatchObject([
      { type: 'hit', grade: 'marvelous' },
      { type: 'kill', cause: 'pierce', note: notes[1] },
    ]);
    expect(s.combo).toBe(2);
    expect(s.points).toBe(1000 + 650);
    // A press on the wreck's time: the wreck is out of the judge, the next enemy out of reach
    expect(s.press(0, 1110)).toEqual([]);
    // No double count: the wreck is never missed either
    expect(types(s.advance(1600)).filter((t) => t === 'miss')).toEqual(['miss', 'miss']);
    expect(s.summary().counts).toMatchObject({ marvelous: 1, great: 1, miss: 2 });
  });

  it('Pierce reaches 150 then 180 ms with stacks; a Perfect never pierces', () => {
    const at = (stacks: number, gap: number, offset = 0) => {
      const notes = [note(2, 1000), note(2, 1000 + gap)];
      const s = session(notes);
      for (let i = 0; i < stacks; i++) s.take('pierce');
      return types(s.press(2, 1000 + offset));
    };
    expect(at(1, 125)).toEqual(['hit']);
    expect(at(2, 145)).toEqual(['hit', 'kill']);
    expect(at(2, 155)).toEqual(['hit']);
    expect(at(3, 180)).toEqual(['hit', 'kill']);
    expect(at(3, 100, 30)).toEqual(['hit']);
  });

  it('Shockwave: a charge every 40 combo, 2 at most; Space clears the inner quarter of every side', () => {
    const notes = stream(0, 1000, 80, 100);
    const s = session(notes);
    s.take('shockwave');
    const charges = hitAll(s, notes.slice(0, 39)).filter((e) => e.type === 'charge');
    expect(charges).toEqual([]);
    expect(hitAll(s, notes.slice(39, 40)).filter((e) => e.type === 'charge')).toEqual([{ type: 'charge', charges: 1 }]);
    hitAll(s, notes.slice(40, 80));
    expect(s.charges).toBe(2);

    const wave = session([note(0, 5000), note(1, 5390), note(2, 5250), note(3, 5410), note(3, 5900), note(1, 5100, 'mine')]);
    wave.take('shockwave');
    wave.charges = 1;
    const events = wave.shockwave(5000 - 5);
    expect(events[0]).toEqual({ type: 'shockwave', time: 4995, killed: 3 });
    expect(events.filter((e) => e.type === 'kill').map((e) => (e as { note: Note }).note.time)).toEqual([5000, 5390, 5250]);
    expect(wave.charges).toBe(0);
    // No charge left: Space does nothing
    expect(wave.shockwave(5500)).toEqual([]);
  });

  it('Shockwave II charges every 30 combo; without the upgrade Space does nothing', () => {
    const notes = stream(1, 1000, 30, 100);
    const s = session(notes);
    s.take('shockwave');
    s.take('shockwave');
    hitAll(s, notes);
    expect(s.charges).toBe(1);
    const none = session([note(0, 1000)]);
    none.charges = 2;
    expect(none.shockwave(900)).toEqual([]);
  });

  it('Slow Field widens what a Shockwave reaches (it acts on the picture, not the timing)', () => {
    const s = session([note(0, 5000), note(3, 5000)]);
    s.take('shockwave');
    s.take('slow');
    s.charges = 1;
    // 550 ms out: beyond the inner quarter without Slow Field, inside it with one stack
    expect(s.shockwave(4450)[0]).toMatchObject({ killed: 2 });
  });

  it('Plating: +20 core max and heal 20', () => {
    const s = session([note(0, 1000)]);
    s.take('plating');
    expect([s.core, s.coreMax]).toEqual([70, 120]);
    s.take('plating');
    expect([s.core, s.coreMax]).toEqual([90, 140]);
  });

  it('Overcharge: Marvelous scores double, Good and Boo hurt twice as much', () => {
    const s = session([note(0, 1000), note(1, 2000), note(2, 3000), note(3, 4000)]);
    s.take('overcharge');
    s.press(0, 1000);
    expect(s.press(1, 2170)).toMatchObject([{ grade: 'boo', core: -10 }]);
    expect(s.points).toBe(2000);
    expect(s.core).toBe(41);
    expect(s.press(2, 3120)).toMatchObject([{ grade: 'good', core: -4 }]);
    expect(s.core).toBe(37);
  });

  it('Turret: the side with the most misses defends itself for its next 24 enemies, shot before they reach the ring', () => {
    const left = stream(0, 2000, 30, 250);
    const notes = [note(3, 500), note(3, 700), note(0, 900), ...left];
    const s = session(notes);
    s.advance(1200);
    expect(s.misses).toEqual([1, 0, 0, 2]);
    // → missed most but has no enemy left to come: the weakest side that has is ←, the card names it
    expect(s.turretSide()).toEqual({ lane: 0, misses: 1 });
    s.take('turret');
    expect(s.turrets).toMatchObject([{ lane: 0 }]);

    const s2 = session([note(0, 500), note(0, 700), note(3, 900), ...left]);
    s2.core = 100;
    s2.advance(1200);
    s2.take('turret');
    expect(s2.turrets).toMatchObject([{ lane: 0 }]);
    expect(s2.turrets[0]!.notes).toHaveLength(TURRET_ENEMIES);
    // Not before its lead time
    expect(types(s2.advance(2000 - TURRET_LEAD_MS - 1))).toEqual([]);
    expect(s2.advance(2000 - TURRET_LEAD_MS)).toMatchObject([{ type: 'kill', cause: 'turret', time: 1800 }]);
    const later = s2.advance(2000 + 250 * 29 + 200);
    expect(later.filter((e) => e.type === 'kill')).toHaveLength(TURRET_ENEMIES - 1);
    expect(later.filter((e) => e.type === 'miss')).toHaveLength(30 - TURRET_ENEMIES);
    expect(s2.turrets).toEqual([]);
  });

  it('Leech: a hold heals 1 per beat held, 2 with two stacks; not while let go', () => {
    const run = (stacks: number, letGo: boolean) => {
      const s = session([note(0, 1000, 'hold', 3000)]);
      for (let i = 0; i < stacks; i++) s.take('leech');
      s.core = 40;
      s.press(0, 1000);
      if (letGo) s.release(0, 1100);
      const events = [...s.advance(1600), ...s.advance(2100), ...s.advance(2600), ...s.advance(3100)];
      return { core: s.core, heals: events.filter((e) => e.type === 'heal').length };
    };
    // Head +1, beats 1-4 held, tail OK +1
    expect(run(1, false)).toEqual({ core: 40 + 1 + 4 + 1, heals: 4 });
    expect(run(2, false)).toEqual({ core: 40 + 1 + 8 + 1, heals: 4 });
    expect(run(1, true).heals).toBe(0);
  });

  it('enemies destroyed by upgrades keep a full combo', () => {
    const notes = [note(0, 1000), note(0, 1080), note(1, 2000)];
    const s = session(notes);
    s.take('pierce');
    s.press(0, 1000);
    s.press(1, 2000);
    expect(s.complete).toBe(true);
    expect(s.enemiesLeft).toBe(0);
    expect(s.summary()).toMatchObject({ fullCombo: true, upgrades: ['pierce'], maxCombo: 3 });
  });
});

describe('wrecks take no press: one closer to a wreck than to the next enemy still reaches that enemy', () => {
  it('Pierce II: Marvelous at 1000 destroys 1150; a press at 1220 is 80 ms early for 1300, a Great', () => {
    const notes = [note(2, 1000), note(2, 1150), note(2, 1300)];
    const s = session(notes);
    s.take('pierce');
    s.take('pierce');
    expect(s.press(2, 1000)).toMatchObject([
      { type: 'hit', grade: 'marvelous' },
      { type: 'kill', cause: 'pierce', note: notes[1] },
    ]);
    s.release(2, 1030);
    expect(s.press(2, 1220)).toMatchObject([{ type: 'hit', grade: 'great', note: notes[2] }]);
    expect(s.advance(2000)).toEqual([]);
    expect(s.summary().counts).toMatchObject({ marvelous: 1, great: 2, miss: 0 });
  });

  it('Shockwave: a wreck at 1000, a press at 1070 goes to the enemy at 1150', () => {
    const notes = [note(0, 1000), note(0, 1150)];
    const s = session(notes);
    s.take('shockwave');
    s.charges = 1;
    expect(s.shockwave(700)).toMatchObject([{ type: 'shockwave', killed: 1 }, { type: 'kill', note: notes[0] }]);
    expect(s.press(0, 1070)).toMatchObject([{ type: 'hit', grade: 'great', note: notes[1] }]);
    expect(s.advance(2000)).toEqual([]);
    expect(s.summary().counts.miss).toBe(0);
  });

  it("Turret: its last kill at 7750, a press at 7820 goes to the first enemy it does not guard, at 7900", () => {
    const guarded = stream(0, 2000, TURRET_ENEMIES, 250);
    const live = note(0, 2000 + 250 * TURRET_ENEMIES - 100);
    const s = session([note(0, 500), ...guarded, live]);
    s.advance(1200);
    s.take('turret');
    expect(s.turrets[0]!.notes).toEqual(guarded);
    const kills = s.advance(live.time - 80);
    expect(kills.filter((e) => e.type === 'kill')).toHaveLength(TURRET_ENEMIES);
    expect(s.press(0, live.time - 80)).toMatchObject([{ type: 'hit', grade: 'great', note: live }]);
    expect(s.summary().counts.miss).toBe(1);
  });
});
