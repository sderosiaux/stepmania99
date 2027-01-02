import type { Settings } from '../types';
import {
  CMOD_OPTIONS,
  EFFECTS,
  EFFECTS_LABELS,
  PAD_DEBOUNCE_OPTIONS,
  RATE_OPTIONS,
  RECEPTOR_STYLES,
  RECEPTOR_STYLE_LABELS,
  SCROLL_DIRECTION_LABELS,
  JUDGE_LIMIT_MS,
} from '../types';
import { keyLabel } from '../arcade/keys';
import { activeAudioOutputName } from '../audio/output-device';
import { arrowLead, displayDelay } from '../render/display-delay';
import { activeKeyMapping } from '../input/key-mapping';

// ============================================================================
// Player options: what each one does, its hotkeys, one step of its value.
// The song-select bar keeps what changes from one run to the next (speed, rate);
// everything set once lives in the options panel. Hotkeys work from song select whether the panel is open or not,
// except those that play a lane: only in the panel.
// ============================================================================

export type OptionKind =
  | 'speed'
  | 'offset'
  | 'ahead'
  | 'judge'
  | 'perspective'
  | 'scroll'
  | 'assist'
  | 'rate'
  | 'hitms'
  | 'windows'
  | 'effects'
  | 'receptors'
  | 'nohands'
  | 'nomines'
  | 'debounce';
/** Options that open a screen instead of stepping a value */
export type OptionId = OptionKind | 'calibrate' | 'pad' | 'keys' | 'songsync';

export interface OptionDef {
  label: string;
  /** Hotkeys as printed on the keycaps */
  keys: string[];
  hint: string;
  value: (s: Settings) => string;
  /** The value keeps the run from setting a record */
  warn?: (s: Settings) => boolean;
  /** Steps on while its key is held (speed, rate, offset); the others act once per press */
  repeats?: boolean;
  /**
   * Not offered in a battle room: every player must play the same chart, at the same rate.
   * The screens that take over (calibration, pad setup) too: the battle would start underneath.
   */
  solo?: boolean;
}

export const OPTIONS: Record<OptionId, OptionDef> = {
  speed: { label: 'Speed', keys: ['−', '='], hint: 'Constant scroll speed, whatever the BPM', value: (s) => `C${s.cmod}`, repeats: true },
  rate: {
    label: 'Rate',
    keys: [',', '.'],
    hint: 'Music speed for practice; pitch follows. Records only at 1.00×',
    value: (s) => `${s.rate.toFixed(2)}×`,
    warn: (s) => s.rate !== 1,
    solo: true,
    repeats: true,
  },
  offset: {
    label: 'Offset',
    keys: ['[', ']'],
    hint: 'Auto-saved per audio output (speakers, wired headphones, AirPods…). Shift+[ / ] shifts one song',
    value: (s) => {
      const base = `${s.offsetMs > 0 ? '+' : ''}${s.offsetMs} ms`;
      const dev = activeAudioOutputName();
      return dev ? `${base} · ${dev}` : base;
    },
    repeats: true,
  },
  ahead: {
    label: 'Arrows ahead',
    keys: [],
    hint: 'Your screen shows arrows late. They are drawn that much sooner, to land with the music. The delay is measured as you press keys; Calibrate adjusts it to your eyes',
    value: (s) => (s.arrowsAhead ? `${Math.round(arrowLead(s))} ms${s.eyeMs ? ` (screen ${Math.round(displayDelay.ms)})` : ''}` : s.eyeMs ? `Off (eyes ${s.eyeMs} ms)` : 'Off'),
  },
  judge: {
    label: 'Judge',
    keys: [],
    hint: 'Where a press counts as exact, against its arrow. The results screen offers to move it when your hits are far off. Arrows and music do not move',
    value: (s) => (s.judgeMs ? `${s.judgeMs > 0 ? '+' : ''}${s.judgeMs} ms` : 'On the arrow'),
  },
  pad: {
    label: 'Dance pad',
    keys: ['B'],
    hint: 'Step on each arrow once so the game learns your pad’s buttons',
    value: (s) => (s.padMapping ? 'Custom' : 'Automatic'),
    solo: true,
  },
  debounce: {
    label: 'Pad debounce',
    keys: ['Z'],
    hint: 'Filters dance-pad contact bounce on release (15–40 ms) with zero press delay',
    value: (s) => (s.padDebounceMs > 0 ? `${s.padDebounceMs} ms` : 'Off'),
  },
  keys: {
    label: 'Keyboard',
    keys: ['K'],
    hint: 'Bind any 4 keys (D F J K, Z X , .…) alongside the arrow keys',
    value: (s) => activeKeyMapping(s.keyMapping).map(keyLabel).join(' '),
    solo: true,
  },
  calibrate: { label: 'Calibrate', keys: ['C'], hint: 'Tap along to a metronome to measure the offset, then line the arrows up with the claps', value: () => 'Tap test', solo: true },
  songsync: {
    label: 'Sync song',
    keys: ['U'],
    hint: 'Loop a section of this song, tap its beat to measure the offset, then check it with arrows',
    value: () => 'Beat sync',
    solo: true,
  },
  assist: { label: 'Assist tick', keys: ['T'], hint: 'A clap on every note: the quickest way to check sync', value: (s) => (s.assistTick ? 'On' : 'Off') },
  hitms: { label: 'Hit ms', keys: ['H'], hint: 'How early or late each hit was, under every judgment', value: (s) => (s.showHitMs ? 'Every hit' : 'Off') },
  windows: {
    label: 'Windows',
    keys: ['W'],
    hint: 'Tight drops the 135–180 ms Boo window so stray taps never chain-break fast streams',
    value: (s) => (s.noBoo ? 'Tight (no Boo)' : 'Standard (J4)'),
    solo: true,
  },
  perspective: { label: 'View', keys: ['P'], hint: 'Flat lanes, or a highway tilted into the distance', value: (s) => (s.perspective === 'flat' ? 'Classic' : 'Highway') },
  scroll: {
    label: 'Scroll',
    keys: ['D'],
    hint: 'Receptors at the top (Upscroll) or at the bottom (Downscroll) in Classic view',
    value: (s) => SCROLL_DIRECTION_LABELS[s.scroll],
  },
  receptors: { label: 'Receptors', keys: ['R'], hint: 'Look of the arrows notes are judged against', value: (s) => RECEPTOR_STYLE_LABELS[s.receptorStyle] },
  effects: {
    label: 'Effects',
    keys: ['V'],
    hint: 'Focus drops bloom, bursts and particles: only notes and receptors. Night is Focus on a black background, menus included, everything dimmed',
    value: (s) => EFFECTS_LABELS[s.effects],
  },
  nohands: {
    label: 'No hands',
    keys: ['N'],
    hint: '3 or 4 arrows at once become jumps',
    value: (s) => (s.noHands ? 'On' : 'Off'),
    solo: true,
  },
  nomines: {
    label: 'No mines',
    keys: ['X'],
    hint: 'Takes the mines out of the chart',
    value: (s) => (s.noMines ? 'On' : 'Off'),
    solo: true,
  },
};

/** Always on the song-select bar */
export const BAR_OPTIONS: OptionKind[] = ['speed', 'rate'];

export const PANEL_GROUPS: { title: string; ids: OptionId[] }[] = [
  { title: 'Timing', ids: ['offset', 'ahead', 'judge', 'calibrate', 'songsync', 'assist', 'hitms', 'windows'] },
  { title: 'Display', ids: ['perspective', 'scroll', 'receptors', 'effects'] },
  { title: 'Chart', ids: ['nohands', 'nomines'] },
  { title: 'Controller', ids: ['pad', 'debounce', 'keys'] },
];

/**
 * The option a key drives, and which way. Ctrl/Cmd+key is left to the browser (Cmd+X, C, V would
 * flip No mines, open calibration, switch effects). A held key repeats only the options that step.
 */
export function optionForKey(
  e: Pick<KeyboardEvent, 'code' | 'shiftKey'> & Partial<Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'repeat'>>
): { id: OptionId; dir: number } | null {
  if (e.ctrlKey || e.metaKey) return null;
  const hot = keyOption(e);
  return hot && (!e.repeat || OPTIONS[hot.id].repeats) ? hot : null;
}

function keyOption(e: Pick<KeyboardEvent, 'code' | 'shiftKey'>): { id: OptionId; dir: number } | null {
  switch (e.code) {
    case 'Minus':
      return { id: 'speed', dir: -1 };
    case 'Equal':
      return { id: 'speed', dir: 1 };
    case 'BracketLeft':
      return e.shiftKey ? null : { id: 'offset', dir: -1 };
    case 'BracketRight':
      return e.shiftKey ? null : { id: 'offset', dir: 1 };
    case 'Comma':
      return { id: 'rate', dir: -1 };
    case 'Period':
      return { id: 'rate', dir: 1 };
    case 'KeyP':
      return { id: 'perspective', dir: 1 };
    case 'KeyD':
      return { id: 'scroll', dir: 1 };
    case 'KeyT':
      return { id: 'assist', dir: 1 };
    case 'KeyU':
      return { id: 'songsync', dir: 1 };
    case 'KeyH':
      return { id: 'hitms', dir: 1 };
    case 'KeyW':
      return { id: 'windows', dir: 1 };
    case 'KeyV':
      return { id: 'effects', dir: e.shiftKey ? -1 : 1 };
    case 'KeyR':
      return { id: 'receptors', dir: e.shiftKey ? -1 : 1 };
    case 'KeyN':
      return { id: 'nohands', dir: 1 };
    case 'KeyX':
      return { id: 'nomines', dir: 1 };
    case 'KeyC':
      return { id: 'calibrate', dir: 1 };
    case 'KeyB':
      return { id: 'pad', dir: 1 };
    case 'KeyZ':
      return { id: 'debounce', dir: e.shiftKey ? -1 : 1 };
    case 'KeyK':
      return { id: 'keys', dir: 1 };
    default:
      return null;
  }
}

/** One step of an option; toggles flip whatever the direction */
export function stepOption(settings: Settings, kind: OptionKind, dir: number): Settings {
  const s = { ...settings };
  const step = (opts: readonly number[], cur: number, fallback: number) => {
    const i = opts.indexOf(cur);
    return opts[Math.max(0, Math.min(opts.length - 1, (i < 0 ? fallback : i) + dir))]!;
  };
  switch (kind) {
    case 'speed':
      s.cmod = step(CMOD_OPTIONS, s.cmod, 8);
      break;
    case 'offset':
      s.offsetMs = Math.max(-300, Math.min(300, s.offsetMs + dir * 5));
      break;
    case 'ahead':
      s.arrowsAhead = !s.arrowsAhead;
      break;
    case 'judge':
      s.judgeMs = Math.max(-JUDGE_LIMIT_MS, Math.min(JUDGE_LIMIT_MS, s.judgeMs + dir));
      break;
    case 'rate':
      s.rate = step(RATE_OPTIONS, s.rate, RATE_OPTIONS.indexOf(1));
      break;
    case 'perspective':
      s.perspective = s.perspective === 'flat' ? 'tilted' : 'flat';
      break;
    case 'scroll':
      s.scroll = s.scroll === 'up' ? 'down' : 'up';
      break;
    case 'assist':
      s.assistTick = !s.assistTick;
      break;
    case 'hitms':
      s.showHitMs = !s.showHitMs;
      break;
    case 'windows':
      s.noBoo = !s.noBoo;
      break;
    case 'nohands':
      s.noHands = !s.noHands;
      break;
    case 'nomines':
      s.noMines = !s.noMines;
      break;
    case 'effects':
      s.effects = EFFECTS[(EFFECTS.indexOf(s.effects) + dir + EFFECTS.length) % EFFECTS.length]!;
      break;
    case 'receptors': {
      const n = RECEPTOR_STYLES.length;
      s.receptorStyle = RECEPTOR_STYLES[(RECEPTOR_STYLES.indexOf(s.receptorStyle) + dir + n) % n]!;
      break;
    }
    case 'debounce': {
      const n = PAD_DEBOUNCE_OPTIONS.length;
      const cur = Math.max(0, PAD_DEBOUNCE_OPTIONS.indexOf(s.padDebounceMs as (typeof PAD_DEBOUNCE_OPTIONS)[number]));
      s.padDebounceMs = PAD_DEBOUNCE_OPTIONS[(cur + dir + n) % n]!;
      break;
    }
  }
  return s;
}
