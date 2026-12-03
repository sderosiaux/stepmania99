import { describe, expect, it } from 'vitest';

// The arcade Run's Sudden and Hidden: parts of the field where notes are not drawn, counted from the
// receptors. Without a visibility every note in range is drawn, as always.

import { Playfield, visibleRange, type PlayfieldFrame } from '../../../src/render/playfield';
import { DIRECTIONS, type Note, type NoteType } from '../../../src/types';
import type { NoteRuntime } from '../../../src/core/judge';

describe('visibleRange', () => {
  it('everything without a visibility', () => {
    expect(visibleRange(8, undefined)).toEqual({ near: -Infinity, far: Infinity });
    expect(visibleRange(8, {})).toEqual({ near: -Infinity, far: Infinity });
  });

  it('Sudden cuts the far end, Hidden the near one, both together leave a band', () => {
    expect(visibleRange(10, { appearAt: 0.55 })).toEqual({ near: -Infinity, far: 5.5 });
    expect(visibleRange(10, { vanishAt: 0.4 })).toEqual({ near: 4, far: Infinity });
    expect(visibleRange(20, { appearAt: 0.55, vanishAt: 0.4 })).toEqual({ near: 8, far: 11 });
  });
});

describe('Playfield with Sudden / Hidden', () => {
  // Flat layout: the field is 8.2 units long; C-mod 640 is 10 units a second, so a note 1000 ms away is 10 units out
  const at = (id: number, d: number, type: NoteType = 'tap', tail?: number): Note => ({
    id,
    time: d * 100,
    beat: d,
    lane: id % 4,
    direction: DIRECTIONS[id % 4]!,
    type,
    quant: 4,
    ...(tail !== undefined ? { endTime: tail * 100, endBeat: tail } : {}),
  });
  const notes = [at(0, 1), at(1, 3), at(2, 5), at(3, 7), at(4, 2, 'mine')];
  const frame = (over: Partial<PlayfieldFrame> = {}, list: Note[] = notes): PlayfieldFrame => ({
    songTime: 0,
    beat: 0,
    time: 0,
    dt: 0.016,
    cmod: 640,
    rate: 1,
    notes: list,
    runtime: (n): NoteRuntime => (n.type === 'hold' ? { resolved: false, hold: { active: false, life: 1 } } : { resolved: false }),
    held: [false, false, false, false],
    combo: 0,
    ...over,
  });
  const drawn = (pf: Playfield) => {
    const p = pf as unknown as { notes: { count: number }; mines: { count: number }; holdPool: { mesh: { visible: boolean; scale: { y: number } } }[] };
    return { notes: p.notes.count, mines: p.mines.count, holds: p.holdPool.filter((h) => h.mesh.visible).map((h) => h.mesh.scale.y) };
  };

  it('draws every note without a visibility', () => {
    const pf = new Playfield();
    pf.update(frame());
    expect(drawn(pf)).toMatchObject({ notes: 4, mines: 1 });
  });

  it('Sudden: only the 55 % nearest the receptors (4.51 units of 8.2)', () => {
    const pf = new Playfield();
    pf.update(frame({ visibility: { appearAt: 0.55 } }));
    expect(drawn(pf)).toMatchObject({ notes: 2, mines: 1 });
  });

  it('Hidden: nothing in the 40 % nearest the receptors (3.28 units)', () => {
    const pf = new Playfield();
    pf.update(frame({ visibility: { vanishAt: 0.4 } }));
    expect(drawn(pf)).toMatchObject({ notes: 2, mines: 0 });
  });

  it('a hold body is cut to what can be seen', () => {
    const pf = new Playfield();
    pf.update(frame({}, [at(0, 1, 'hold', 7)]));
    expect(drawn(pf).holds[0]).toBeCloseTo(6);
    pf.update(frame({ visibility: { appearAt: 0.55 } }, [at(0, 1, 'hold', 7)]));
    expect(drawn(pf).holds[0]).toBeCloseTo(4.51 - 1);
    pf.update(frame({ visibility: { vanishAt: 0.4 } }, [at(0, 1, 'hold', 7)]));
    expect(drawn(pf)).toMatchObject({ notes: 0 });
    expect(drawn(pf).holds[0]).toBeCloseTo(7 - 3.28);
  });
});
