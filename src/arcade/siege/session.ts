import type { JudgmentGrade, Note } from '../../types';
import { JudgeEngine, type JudgeEvent, type NoteRuntime } from '../../core/judge';
import { applyEvent, calculatePercentage, chartTotals, createScoreState, isFullCombo, type ScoreState } from '../../core/score';
import {
  HOLD_POINTS,
  INNER_QUARTER,
  KILL_GRADE,
  PIERCE_MS,
  PLATING_CORE,
  SHOCKWAVE_COMBO,
  SHOCKWAVE_MAX_CHARGES,
  TURRET_ENEMIES,
  TURRET_LEAD_MS,
  XP_PER_GRADE,
  coreDelta,
  drawUpgrades,
  eligibleUpgrades,
  levelThreshold,
  noStacks,
  pathFraction,
  tapPoints,
  weakestSide,
  type Stacks,
  type UpgradeId,
} from './rules';

// ============================================================================
// One Siege song, without a screen: the chart's judge, the score, the core,
// XP, level-ups and what every upgrade does.
//
// Driven by song times (already mapped through the audio clock and the
// player's offset), in order: press / release with each input's own time,
// shockwave with Space's, advance with the frame's. Judging is the game's
// JudgeEngine on the chart as it is; scoring state (counts, combo, accuracy,
// full combo) is score.ts's reducer.
//
// Upgrades destroy enemies the player never pressed (Pierce, Shockwave,
// Turret). The judge is not told: the note is marked destroyed here, scored
// as a Great (KILL_GRADE), and whatever the judge says about it later is
// ignored. A press near a wreck lands on it and does nothing, which is what
// it should do: the enemy it was meant for is already gone.
// ============================================================================

export type KillCause = 'pierce' | 'shockwave' | 'turret';

export type SiegeEvent =
  | { type: 'hit'; note: Note; grade: Exclude<JudgmentGrade, 'miss'>; offset: number; time: number }
  | { type: 'miss'; note: Note; time: number }
  | { type: 'kill'; note: Note; cause: KillCause; time: number }
  | { type: 'hold'; note: Note; ok: boolean; time: number }
  | { type: 'mine'; note: Note; time: number }
  | { type: 'heal'; note: Note; amount: number; time: number }
  | { type: 'charge'; charges: number }
  | { type: 'shockwave'; time: number; killed: number }
  /** A level reached; `session.offer` holds its choice, unless every upgrade is maxed */
  | { type: 'level'; level: number }
  | { type: 'defeat'; time: number };

export interface Turret {
  lane: number;
  /** Enemies it still guards, in time order */
  notes: Note[];
}

export interface SiegeSummary {
  score: number;
  accuracy: number;
  fullCombo: boolean;
  level: number;
  upgrades: UpgradeId[];
  maxCombo: number;
  counts: Readonly<Record<JudgmentGrade, number>>;
}

export interface SiegeSessionOptions {
  notes: readonly Note[];
  /** Chart beat at a song time: Leech heals per beat */
  beatAt: (ms: number) => number;
  /** Unlocks Turret (2) and Leech (3) */
  rank: number;
  random?: () => number;
}

const CORE_MAX = 100;
const isLong = (n: Note): boolean => n.type === 'hold' || n.type === 'roll';

export class SiegeSession {
  readonly judge: JudgeEngine;
  private score: ScoreState;
  core: number;
  coreMax = CORE_MAX;
  /** Siege score (tapPoints, HOLD_POINTS) */
  points = 0;
  xp = 0;
  /** Level reached: 1 + XP thresholds crossed */
  level = 1;
  readonly stacks: Stacks = noStacks();
  readonly taken: UpgradeId[] = [];
  charges = 0;
  /** The level-up choice waiting for the player (← ↑ →), null when none */
  offer: UpgradeId[] | null = null;
  defeated = false;
  /** Misses per side, for Turret */
  readonly misses = [0, 0, 0, 0];
  readonly turrets: Turret[] = [];
  private readonly lastMissAt = [-Infinity, -Infinity, -Infinity, -Infinity];
  private pendingLevels = 0;
  private readonly destroyed = new Map<number, KillCause>();
  /** Beats of each hold already counted for Leech */
  private readonly leeched = new Map<number, number>();
  /** Latest song time processed */
  private now = -Infinity;
  private readonly byLane: Note[][] = [[], [], [], []];
  private readonly laneIndex = new Map<number, number>();
  private readonly longNotes: Note[];
  private readonly enemies: Note[];
  private readonly random: () => number;

  constructor(private readonly opts: SiegeSessionOptions) {
    this.judge = new JudgeEngine(opts.notes, 1);
    const totals = chartTotals({ notes: opts.notes });
    this.score = createScoreState(totals.steps, totals.freezes);
    // The game's starting life, on a core whose max Plating can raise
    this.core = this.score.life;
    this.random = opts.random ?? Math.random;
    this.enemies = this.judge.getNotes().filter((n) => n.type !== 'mine');
    for (const n of this.enemies) {
      this.laneIndex.set(n.id, this.byLane[n.lane]!.length);
      this.byLane[n.lane]!.push(n);
    }
    this.longNotes = this.enemies.filter(isLong);
  }

  // --------------------------------------------------------------------------
  // State
  // --------------------------------------------------------------------------

  get combo(): number {
    return this.score.combo;
  }

  get accuracy(): number {
    return calculatePercentage(this.score);
  }

  /** Every note judged or destroyed, tails included */
  get complete(): boolean {
    return this.judge.isComplete();
  }

  get overcharge(): boolean {
    return this.stacks.overcharge > 0;
  }

  runtime(note: Note): NoteRuntime {
    return this.judge.get(note);
  }

  /** Destroyed by an upgrade */
  isDestroyed(note: Note): boolean {
    return this.destroyed.has(note.id);
  }

  /** Still coming: not judged, not destroyed */
  isPending(note: Note): boolean {
    return this.judge.get(note).grade === undefined && !this.destroyed.has(note.id);
  }

  summary(): SiegeSummary {
    const s = this.score;
    return {
      score: this.points,
      accuracy: calculatePercentage(s),
      fullCombo: isFullCombo(s),
      level: this.level,
      upgrades: [...this.taken],
      maxCombo: s.maxCombo,
      counts: { ...s.counts },
    };
  }

  // --------------------------------------------------------------------------
  // Inputs, in time order
  // --------------------------------------------------------------------------

  press(lane: number, t: number): SiegeEvent[] {
    const out: SiegeEvent[] = [];
    if (this.defeated) return out;
    this.stepTo(t, out);
    if (!this.defeated) this.handle(this.judge.press(lane, t), out);
    return out;
  }

  release(lane: number, t: number): SiegeEvent[] {
    const out: SiegeEvent[] = [];
    if (this.defeated) return out;
    this.stepTo(t, out);
    if (!this.defeated) this.handle(this.judge.release(lane, t), out);
    return out;
  }

  /** The clock moved to `t`: misses, tails, mines crossed, turret shots, Leech */
  advance(t: number): SiegeEvent[] {
    const out: SiegeEvent[] = [];
    if (!this.defeated) this.stepTo(t, out);
    return out;
  }

  /** Restore a lane's held state after a pause, without judging anything */
  setHeld(lane: number, held: boolean): void {
    this.judge.setHeld(lane, held);
  }

  /** Space: spend a charge, destroy every enemy in the inner quarter of every side */
  shockwave(t: number): SiegeEvent[] {
    const out: SiegeEvent[] = [];
    if (this.defeated || this.stacks.shockwave === 0 || this.charges < 1) return out;
    this.stepTo(t, out);
    if (this.defeated) return out;
    this.charges--;
    const caught = this.enemies.filter((n) => this.isPending(n) && pathFraction(n.time - t, this.stacks.slow) <= INNER_QUARTER);
    out.push({ type: 'shockwave', time: t, killed: caught.length });
    for (const n of caught) this.kill(n, 'shockwave', t, out);
    return out;
  }

  /** Take the offer's upgrade at `index` (0 ←, 1 ↑, 2 →); the next pending level-up's offer follows */
  choose(index: number): UpgradeId | null {
    const id = this.offer?.[index];
    if (!id) return null;
    this.offer = null;
    this.take(id);
    this.nextOffer();
    return id;
  }

  // --------------------------------------------------------------------------
  // Rules
  // --------------------------------------------------------------------------

  /** Everything due up to `t`: turret shots at their own times, Leech, then the judge */
  private stepTo(t: number, out: SiegeEvent[]): void {
    for (;;) {
      let next: { turret: Turret; at: number } | null = null;
      for (const turret of this.turrets) {
        const n = turret.notes[0];
        if (!n) continue;
        const at = n.time - TURRET_LEAD_MS;
        if (at <= t && (!next || at < next.at)) next = { turret, at };
      }
      if (!next) break;
      const at = Math.max(next.at, this.now);
      this.handle(this.judge.advance(at), out);
      this.now = Math.max(this.now, at);
      if (this.defeated) return;
      const note = next.turret.notes.shift()!;
      if (this.isPending(note)) this.kill(note, 'turret', at, out);
    }
    for (let i = this.turrets.length - 1; i >= 0; i--) if (this.turrets[i]!.notes.length === 0) this.turrets.splice(i, 1);
    // Leech before the judge closes holds that end by `t`: their last beat counts
    this.leech(t, out);
    this.handle(this.judge.advance(t), out);
    this.now = Math.max(this.now, t);
  }

  private handle(events: readonly JudgeEvent[], out: SiegeEvent[]): void {
    for (const e of events) {
      if (this.defeated) return;
      // A wreck: the judge still sees the note, the game already scored it
      if (this.destroyed.has(e.note.id)) continue;
      const prevCombo = this.score.combo;
      this.score = applyEvent(this.score, e, false);
      this.hurtOrHeal(coreDelta(e, this.overcharge));
      if (e.kind === 'tap') {
        this.points += tapPoints(e.grade, this.overcharge);
        if (e.grade === 'miss') {
          this.misses[e.note.lane]!++;
          this.lastMissAt[e.note.lane] = e.time;
          out.push({ type: 'miss', note: e.note, time: e.time });
        } else {
          out.push({ type: 'hit', note: e.note, grade: e.grade, offset: e.offset, time: e.time });
        }
      } else if (e.kind === 'hold') {
        if (e.grade === 'ok') this.points += HOLD_POINTS;
        out.push({ type: 'hold', note: e.note, ok: e.grade === 'ok', time: e.time });
      } else {
        out.push({ type: 'mine', note: e.note, time: e.time });
      }
      this.charge(prevCombo, out);
      if (this.core <= 0) {
        this.defeated = true;
        out.push({ type: 'defeat', time: e.time });
        return;
      }
      if (e.kind === 'tap') {
        this.gainXp(XP_PER_GRADE[e.grade], out);
        if (e.grade === 'marvelous' && this.stacks.pierce > 0) this.pierce(e.note, e.time, out);
      }
    }
  }

  private hurtOrHeal(delta: number): void {
    this.core = Math.max(0, Math.min(this.coreMax, this.core + delta));
  }

  /** An enemy destroyed by an upgrade: a Great, and an OK tail for a hold */
  private kill(note: Note, cause: KillCause, t: number, out: SiegeEvent[]): void {
    this.destroyed.set(note.id, cause);
    const prevCombo = this.score.combo;
    const tap: JudgeEvent = { kind: 'tap', note, grade: KILL_GRADE, offset: 0, time: t };
    this.score = applyEvent(this.score, tap, false);
    this.hurtOrHeal(coreDelta(tap, this.overcharge));
    this.points += tapPoints(KILL_GRADE, this.overcharge);
    if (isLong(note)) {
      const tail: JudgeEvent = { kind: 'hold', note, grade: 'ok', time: t };
      this.score = applyEvent(this.score, tail, false);
      this.hurtOrHeal(coreDelta(tail, this.overcharge));
      this.points += HOLD_POINTS;
    }
    out.push({ type: 'kill', note, cause, time: t });
    this.charge(prevCombo, out);
    this.gainXp(XP_PER_GRADE[KILL_GRADE], out);
  }

  /** Pierce: the next enemy on the side, if close enough, goes down with this one */
  private pierce(note: Note, t: number, out: SiegeEvent[]): void {
    const window = PIERCE_MS[Math.min(this.stacks.pierce, PIERCE_MS.length) - 1]!;
    const lane = this.byLane[note.lane]!;
    for (let i = (this.laneIndex.get(note.id) ?? 0) + 1; i < lane.length; i++) {
      const next = lane[i]!;
      if (next.time - note.time > window) return;
      if (this.isPending(next)) {
        this.kill(next, 'pierce', t, out);
        return;
      }
    }
  }

  /** Shockwave charges from combo milestones, every 40 (30 with two stacks) */
  private charge(prevCombo: number, out: SiegeEvent[]): void {
    const stack = this.stacks.shockwave;
    if (stack === 0) return;
    const every = SHOCKWAVE_COMBO[Math.min(stack, SHOCKWAVE_COMBO.length) - 1]!;
    for (let c = prevCombo + 1; c <= this.score.combo; c++) {
      if (c % every !== 0 || this.charges >= SHOCKWAVE_MAX_CHARGES) continue;
      this.charges++;
      out.push({ type: 'charge', charges: this.charges });
    }
  }

  private gainXp(xp: number, out: SiegeEvent[]): void {
    if (xp <= 0) return;
    this.xp += xp;
    while (this.xp >= levelThreshold(this.level)) {
      this.level++;
      this.pendingLevels++;
      out.push({ type: 'level', level: this.level });
    }
    if (!this.offer) this.nextOffer();
  }

  /** The next level-up's three upgrades; a level with nothing left to offer passes without a choice */
  private nextOffer(): void {
    while (this.pendingLevels > 0) {
      this.pendingLevels--;
      const offer = drawUpgrades(eligibleUpgrades(this.stacks, this.opts.rank, this.missCount), this.random);
      if (offer.length) {
        this.offer = offer;
        return;
      }
    }
    this.offer = null;
  }

  /** The level the current offer is for (more levels may wait behind it) */
  get offerLevel(): number {
    return this.level - this.pendingLevels;
  }

  get missCount(): number {
    return this.misses.reduce((a, b) => a + b, 0);
  }

  /** Turret's side if it were taken now */
  turretSide(): { lane: number; misses: number } | null {
    const lane = weakestSide(this.misses, this.lastMissAt);
    return lane === null ? null : { lane, misses: this.misses[lane]! };
  }

  /** An upgrade takes effect now (what choose() does with the picked one) */
  take(id: UpgradeId): void {
    this.stacks[id]++;
    this.taken.push(id);
    if (id === 'plating') {
      this.coreMax += PLATING_CORE;
      this.hurtOrHeal(PLATING_CORE);
    } else if (id === 'turret') {
      const side = weakestSide(this.misses, this.lastMissAt);
      if (side === null) return;
      const guarded = new Set(this.turrets.flatMap((t) => t.notes.map((n) => n.id)));
      // Enemies still to come: one already at the ring is the player's
      const notes = this.byLane[side]!.filter((n) => n.time > this.now && this.isPending(n) && !guarded.has(n.id)).slice(0, TURRET_ENEMIES);
      if (notes.length) this.turrets.push({ lane: side, notes });
    }
  }

  /** Leech: each whole beat a hold is held past its head heals the core */
  private leech(t: number, out: SiegeEvent[]): void {
    const per = this.stacks.leech;
    if (per === 0) return;
    for (const n of this.longNotes) {
      const rt = this.judge.get(n);
      if (!rt.hold?.active || rt.grade === undefined || rt.grade === 'miss' || this.destroyed.has(n.id)) continue;
      const endBeat = n.endBeat ?? this.opts.beatAt(n.endTime!);
      const beats = Math.floor(Math.min(this.opts.beatAt(Math.min(t, n.endTime!)), endBeat) - n.beat);
      const counted = this.leeched.get(n.id) ?? 0;
      if (beats <= counted) continue;
      this.leeched.set(n.id, beats);
      // A roll stays alive by tapping, not by holding: alive is held
      if (n.type === 'hold' && !this.judge.isHeld(n.lane)) continue;
      const before = this.core;
      this.hurtOrHeal((beats - counted) * per);
      if (this.core > before) out.push({ type: 'heal', note: n, amount: this.core - before, time: t });
    }
  }
}
