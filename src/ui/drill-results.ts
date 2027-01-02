import type { Chart, Song } from '../types';
import { TIMING_WINDOWS } from '../types';
import { audio } from '../audio';
import { DRILL_JUDGMENT, type Drill, type DrillGrade, type Slip } from '../core/drill';
import { heldClock, shortClock } from '../core/held';
import { JUDGMENT_LABEL, THEME } from '../render/theme';
import { chartStats } from './chart-stats';
import { escapeHtml, fitCanvas } from './dom';
import type { PracticeRange } from './song-select';
import type { DrillRecord } from './storage';

// ============================================================================
// After a hold drill: the longest streak, how often an arrow gets away, and
// what to do next. The map shows where the slips are; the bars with the most of
// them are one key away, as a drill of their own.
// ============================================================================

export interface DrillReport {
  song: Song;
  chart: Chart;
  drill: Drill;
  /** The part of the chart it was played on, when not the whole of it */
  section?: PracticeRange | undefined;
  /** How the drill before it went */
  last: DrillRecord['last'];
  /** Not at another rate: there is no best to compare with either */
  saved: boolean;
}

export interface DrillResultsCallbacks {
  onBack: () => void;
  /** The same grade again on a section, or on the whole chart */
  onDrill: (section: PracticeRange | undefined) => void;
}

const LANES = ['←', '↓', '↑', '→'];
/** Late and early as the SLOW and FAST of the HUD */
const KINDS: Record<Slip['kind'], { label: string; color: string }> = {
  late: { label: 'late', color: '#ff8a3d' },
  early: { label: 'early', color: THEME.accent.cyan },
  missed: { label: 'missed', color: THEME.judgment.miss },
  freeze: { label: 'freezes let go', color: THEME.judgment.miss },
  mine: { label: 'mines', color: THEME.mine },
};
const MIN_SLIPS_TO_TELL = 5;

/** What the slips have in common, in a sentence or two. Nothing when they are too few, or too mixed, to have anything */
export function tendency(slips: readonly Slip[], grade: DrillGrade): string {
  const all = slips.length;
  if (all < MIN_SLIPS_TO_TELL) return '';
  const count = (...kinds: Slip['kind'][]) => slips.filter((s) => kinds.includes(s.kind)).length;
  const [late, early, missed, freezes, timed] = [count('late'), count('early'), count('missed'), count('freeze'), count('late', 'early')];
  const past = Math.round(slips.reduce((ms, s) => ms + s.ms, 0) / Math.max(1, timed) - TIMING_WINDOWS[DRILL_JUDGMENT[grade].keeps]);
  const more = Math.max(late, early);
  const lanes = LANES.map((_, l) => slips.filter((s) => s.lane === l).length);
  const lane = lanes.indexOf(Math.max(...lanes));
  const what =
    missed > all / 2
      ? `${missed} of ${all} were not hit at all: read it slower first, then work on the timing.`
      : freezes > all / 2
        ? `${freezes} of ${all} were freezes let go: keep them down to the tail.`
        : timed <= all / 2
          ? ''
          : more >= timed * 0.7
            ? `${more} of ${all} were ${late > early ? 'late' : 'early'}, ${past} ms past the window on average. Aim a little ${late > early ? 'earlier' : 'later'}.`
            : `As many early as late, ${past} ms past the window on average: a matter of steadiness, not of offset.`;
  return [what, lanes[lane]! >= all * 0.45 ? `${lanes[lane]} of ${all} were on ${LANES[lane]}.` : ''].filter(Boolean).join(' ');
}

const span = (s: PracticeRange): string => [s.from, s.to].map((ms) => heldClock(Math.round(ms / 1000) * 1000)).join('–');

export class DrillResultsScreen {
  private readonly root: HTMLElement;
  private report: DrillReport | null = null;

  constructor(
    parent: HTMLElement,
    private readonly cb: DrillResultsCallbacks
  ) {
    this.root = document.createElement('div');
    this.root.className = 'results hidden';
    parent.appendChild(this.root);
  }

  /** What to do after it: the worst bars, or the whole chart once a section is held. Null when it is the same again */
  private get next(): { label: string; section: PracticeRange | undefined } | null {
    const { drill, section } = this.report!;
    if (drill.whole && section) return { label: 'Whole song', section: undefined };
    const w = drill.worst;
    return w && { label: `Drill ${span(w)}`, section: { from: w.from, to: w.to } };
  }

  show(r: DrillReport): void {
    this.report = r;
    const { drill, song, chart } = r;
    const { slips, longest, before } = drill;
    const every = slips.length ? Math.round(drill.arrows / slips.length) : null;
    const last = r.last?.slips ? Math.round(r.last.arrows / r.last.slips) : null;
    const record = r.saved && longest.ms > before.ms;
    const { next } = this;
    const legend = (Object.keys(KINDS) as Slip['kind'][]).map((kind) => ({ ...KINDS[kind], n: slips.filter((s) => s.kind === kind).length, always: kind !== 'freeze' && kind !== 'mine' }));
    this.root.innerHTML = `
      <div class="results-inner">
        <header class="res-head">
          <div class="res-song"><div class="res-title">${escapeHtml(song.title)}</div><div class="res-artist">${escapeHtml(song.artist)}</div></div>
          <div class="res-chart" data-diff="${chart.difficulty}">${chart.difficulty.toUpperCase()} <b>${chart.level}</b></div>
          <div class="drill-goal">HOLD ${JUDGMENT_LABEL[DRILL_JUDGMENT[drill.grade].keeps]} <b data-grade="${drill.grade}">${drill.grade}</b>${r.section ? ` · ${span(r.section)}` : ''}</div>
        </header>
        <section class="drill-nums">
          <div><span>Longest hold</span><b data-grade="${drill.grade}">${shortClock(longest.ms)}</b><small>${longest.arrows} arrows in a row${record ? '' : r.saved ? ` · best ${shortClock(before.ms)}` : ' · not saved at this speed'}</small>${record ? '<em>NEW BEST</em>' : ''}</div>
          <div><span>One slip every</span><b>${every ?? '–'}</b><small>arrows${last ? ` · ${last} last time` : ''}</small></div>
          <div><span>Tries</span><b>${slips.length + 1}</b><small>${drill.complete ? 'to get to the end' : `${drill.arrows.toLocaleString('en-US')} arrows played`}</small></div>
        </section>
        <section class="res-timing glass">
          <div class="res-map-head"><span>${drill.whole ? `${drill.grade} from end to end` : 'Where it got away'}</span>${legend.filter((k) => k.always || k.n).map((k) => `<i style="--c:${k.color}">${k.n} ${k.label}</i>`).join('')}</div>
          <canvas class="res-life drill-map"></canvas>
          <p class="drill-tip">${tendency(slips, drill.grade)}</p>
        </section>
        <footer class="res-actions">
          <button class="btn btn-ghost" data-act="back"><kbd>Esc</kbd> Songs</button>
          ${next ? '<button class="btn" data-act="again"><kbd>R</kbd> Again</button>' : ''}
          <button class="btn btn-play" data-act="next"><kbd>Enter</kbd> ${next?.label ?? 'Again'}</button>
        </footer>
      </div>`;
    this.root.classList.remove('hidden');
    this.root.querySelector('[data-act="back"]')!.addEventListener('click', () => this.leave('back'));
    this.root.querySelector('[data-act="again"]')?.addEventListener('click', () => this.leave('again'));
    this.root.querySelector('[data-act="next"]')!.addEventListener('click', () => this.leave('next'));
    window.addEventListener('keydown', this.onKey);
    this.drawMap();
  }

  hide(): void {
    window.removeEventListener('keydown', this.onKey);
    this.root.classList.add('hidden');
  }

  private onKey = (e: KeyboardEvent) => {
    if (e.repeat) return;
    const to = ({ Escape: 'back', KeyR: 'again', Enter: 'next' } as const)[e.code];
    if (!to) return;
    e.preventDefault();
    this.leave(to);
  };

  private leave(to: 'back' | 'again' | 'next'): void {
    const { next } = this;
    const section = to === 'next' && next ? next.section : this.report!.section;
    audio.play1(to === 'back' ? 'ui-back' : 'ui-start');
    this.hide();
    if (to === 'back') this.cb.onBack();
    else this.cb.onDrill(section);
  }

  /** The chart's density, a tick per slip, and the bars Enter goes to */
  private drawMap(): void {
    const { drill, chart } = this.report!;
    const { ctx, w, h } = fitCanvas(this.root.querySelector('.drill-map') as HTMLCanvasElement);
    const st = chartStats(chart);
    const x = (t: number) => ((t - st.startMs) / Math.max(1, st.endMs - st.startMs)) * w;
    const max = Math.max(8, ...st.density);
    const worst = drill.worst;
    if (worst) {
      ctx.fillStyle = 'rgba(255, 210, 63, 0.16)';
      ctx.fillRect(x(worst.from), 0, x(worst.to) - x(worst.from), h);
    }
    ctx.beginPath();
    ctx.moveTo(0, h);
    st.density.forEach((d, i) => ctx.lineTo((i / Math.max(1, st.density.length - 1)) * w, h - (d / max) * (h - 4)));
    ctx.lineTo(w, h);
    ctx.fillStyle = 'rgba(160, 140, 255, 0.16)';
    ctx.fill();
    ctx.globalAlpha = 0.8;
    for (const s of drill.slips) {
      ctx.fillStyle = KINDS[s.kind].color;
      ctx.fillRect(Math.round(x(s.time)) - 1, h * 0.25, 2, h);
    }
    ctx.globalAlpha = 1;
  }
}
