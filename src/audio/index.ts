import { OutputClock } from './clock';
import { Mood, type MoodState } from './mood';
import { Levels } from './levels';
import { mp3SilenceMs } from './mp3';

/** Lane tones: a Cmaj7 chord, C4 E4 G4 B4, in lane order */
const LANE_TONE_HZ = [261.63, 329.63, 392.0, 493.88];

// ============================================================================
// Audio engine
//
// One AudioContext, three buses (music, sfx, voice) and one song timeline:
//   songMs(ctxTime) = (ctxTime - songStartCtx) * 1000
// The music bus goes through a tone stage that follows the run (mood.ts) and
// adds no latency. The music source is started *on* that timeline, assist claps and announcer
// cues are scheduled on it too, so they are sample-aligned with the music.
// The game reads it through the output clock, i.e. as heard by the player.
// ============================================================================

export type SfxId =
  | 'ui-move' | 'ui-change' | 'ui-select' | 'ui-back' | 'ui-start' | 'ui-title'
  | 'assist-clap' | 'go-sweep' | 'mine-explode' | 'combo-break' | 'milestone' | 'fail' | 'clear-fanfare'
  | 'grade-slam' | 'score-tick' | 'whoosh' | 'eliminated'
  | 'vo-ready' | 'vo-go' | 'vo-full-combo' | 'vo-perfect-full-combo' | 'vo-marvelous-full-combo'
  | 'vo-cleared' | 'vo-failed' | 'vo-new-record' | 'vo-combo-100' | 'vo-combo-200' | 'vo-combo-500'
  | 'vo-combo-100-alt' | 'vo-combo-200-alt' | 'vo-combo-500-alt'
  | 'vo-grade-aaaa' | 'vo-grade-aaa' | 'vo-grade-aa' | 'vo-grade-a' | 'vo-grade-b' | 'vo-grade-c' | 'vo-grade-d'
  | 'vo-welcome';

interface SfxManifest {
  assets: Record<string, { file: string; kind: 'sfx' | 'voice' | 'music'; tailMs?: number; bpm?: number; loopStartMs?: number; loopEndMs?: number; beatOffsetMs?: number }>;
}

interface Sample {
  buffer: AudioBuffer;
  kind: 'sfx' | 'voice';
  onset: number;
  /** Seconds of speech before the reverb tail */
  speech: number;
}

interface Cue {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

export interface MusicFile {
  /** Bytes: another size is another recording */
  size: number;
  /** Silence StepMania would have played first (mp3.ts) */
  silenceMs: number;
}

/** Menu loop: title, song select (until a preview takes over) and results */
const MENU_MUSIC = 'music-menu';
const TITLE_SAMPLES = new Set([MENU_MUSIC, 'ui-title', 'vo-welcome', 'ui-select']);

const SCHEDULE_MARGIN_S = 0.03;
/**
 * Decoded music kept around: the song just previewed starts at once. PCM weighs about 22 MB a minute, so the limit is a
 * size and not a number of songs: four long trance tracks were 600 MB. The last two asked for stay whatever they weigh:
 * a review goes back and forth between two mixes.
 */
const MUSIC_CACHE_BYTES = 150e6;
/** -40 dBFS: first sample louder than this is the attack */
const ONSET_THRESHOLD = 0.01;
/** Only codec padding is skipped; longer quiet intros are content */
const MAX_PADDING_S = 0.03;

/** Leading silence to skip (≤ 30 ms), whatever the decoder did with MP3 encoder delay */
export function onsetSeconds(buffer: AudioBuffer): number {
  let first = buffer.length;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    const limit = Math.min(first, data.length);
    for (let i = 0; i < limit; i++) {
      if (Math.abs(data[i]!) > ONSET_THRESHOLD) {
        first = i;
        break;
      }
    }
  }
  return first === buffer.length ? 0 : Math.min(MAX_PADDING_S, first / buffer.sampleRate);
}
const BASE = import.meta.env.BASE_URL;

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private clock: OutputClock | null = null;
  private buses: { master: GainNode; music: GainNode; duck: GainNode; sfx: GainNode; voice: GainNode } | null = null;
  private moodStage: Mood | null = null;
  private meter: Levels | null = null;

  private readonly files = new WeakMap<AudioBuffer, MusicFile>();
  /** Oldest first. `bytes` is 0 until it is decoded */
  private musicCache = new Map<string, { load: Promise<AudioBuffer>; bytes: number }>();
  private sfx = new Map<string, Sample>();
  private alternateNext = new Set<SfxId>();
  private voice: (Cue & { id: SfxId }) | null = null;
  private title: Cue | null = null;
  private menuTrack: { buffer: AudioBuffer; bpm: number; loopStart: number; loopEnd: number; beatOffset: number } | null = null;
  private menu: { source: AudioBufferSourceNode; gain: GainNode; startCtx: number } | null = null;
  private manifest: Promise<SfxManifest> | null = null;
  private titleLoading: Promise<void> | null = null;
  private sfxLoading: Promise<void> | null = null;

  // Song timeline
  private song: AudioBuffer | null = null;
  private songSource: AudioBufferSourceNode | null = null;
  private songGain: GainNode | null = null;
  private songStartCtx = 0;
  /** Music rate: song ms advance `rate` times faster than real ms */
  private rate = 1;
  private pausedAtMs: number | null = null;
  private scheduled = new Set<AudioScheduledSourceNode>();

  // Preview
  private preview: { source: AudioBufferSourceNode; gain: GainNode; url: string; startCtx: number; start: number; end: number } | null = null;
  private previewToken = 0;

  /** Decoding is allowed even when playback must wait for a user gesture. */
  private prepareContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.clock = new OutputClock(this.ctx);
      const master = this.ctx.createGain();
      const music = this.ctx.createGain();
      const duck = this.ctx.createGain();
      const sfx = this.ctx.createGain();
      const voice = this.ctx.createGain();
      this.moodStage = new Mood(this.ctx);
      music.connect(this.moodStage.input);
      this.meter = new Levels(this.ctx);
      music.connect(this.meter.input);
      this.moodStage.output.connect(duck).connect(master);
      sfx.connect(master);
      voice.connect(master);
      master.connect(this.ctx.destination);
      this.buses = { master, music, duck, sfx, voice };
    }
    return this.ctx;
  }

  /** Call resume synchronously from the gesture, before waiting on any downloads. */
  async unlock(): Promise<void> {
    const ctx = this.prepareContext();
    if (ctx.state !== 'running') await ctx.resume();
  }

  get context(): AudioContext {
    if (!this.ctx) throw new Error('AudioEngine not unlocked');
    return this.ctx;
  }

  get ready(): boolean {
    return this.ctx?.state === 'running';
  }

  setVolumes(v: { music: number; sfx: number; voice: number }): void {
    if (!this.buses) return;
    this.buses.music.gain.value = v.music;
    this.buses.sfx.gain.value = v.sfx;
    this.buses.voice.gain.value = v.voice;
    if (v.voice === 0) this.stopVoice();
  }

  /** What is being heard of the music, 0..1 per band into `out` (levels.ts). False when nothing plays */
  levels(out: Float32Array): boolean {
    return this.ready && this.meter !== null && this.meter.read(out);
  }

  /** Gameplay, once per frame: the music's tone follows the run. Null: the recording as it is */
  mood(m: MoodState | null): void {
    this.moodStage?.set(m);
  }

  /** A blow to the ears, 0..1 (a mine, a long combo lost): the music goes dull and comes back */
  stun(depth: number): void {
    this.moodStage?.stun(depth);
  }

  /** A panel is open over the menu */
  muffle(on: boolean): void {
    this.moodStage?.muffle(on);
  }

  // --------------------------------------------------------------------------
  // Loading
  // --------------------------------------------------------------------------

  loadMusic(url: string): Promise<AudioBuffer> {
    let song = this.musicCache.get(url);
    // LRU: move to the most recent position
    this.musicCache.delete(url);
    if (!song) {
      const load = (async () => {
        await this.unlock();
        const res = await fetch(url);
        if (!res.ok) throw new Error(`Failed to load ${url} (${res.status})`);
        const file = await res.arrayBuffer();
        // Read first: decoding takes the bytes away
        const facts = { size: file.byteLength, silenceMs: mp3SilenceMs(file) };
        const buffer = await this.context.decodeAudioData(file);
        this.files.set(buffer, facts);
        return buffer;
      })();
      const fresh = { load, bytes: 0 };
      load.then(
        (b) => {
          fresh.bytes = b.length * b.numberOfChannels * Float32Array.BYTES_PER_ELEMENT;
          this.trimMusic();
        },
        () => this.musicCache.get(url) === fresh && this.musicCache.delete(url)
      );
      song = fresh;
    }
    this.musicCache.set(url, song);
    return song.load;
  }

  /** The file a song given by loadMusic() came from */
  fileOf(buffer: AudioBuffer): MusicFile | undefined {
    return this.files.get(buffer);
  }

  private trimMusic(): void {
    let bytes = [...this.musicCache.values()].reduce((sum, s) => sum + s.bytes, 0);
    for (const [url, s] of this.musicCache) {
      if (bytes <= MUSIC_CACHE_BYTES || this.musicCache.size <= 2) return;
      this.musicCache.delete(url);
      bytes -= s.bytes;
    }
  }

  /** The poster can play the theme without waiting for every combo and grade. */
  loadTitle(): Promise<void> {
    return this.titleLoading ??= this.loadBank(true);
  }

  loadSfx(): Promise<void> {
    return this.sfxLoading ??= Promise.all([this.loadTitle(), this.loadBank(false)]).then(() => {});
  }

  private async loadBank(title: boolean): Promise<void> {
    const ctx = this.prepareContext();
    this.manifest ??= fetch(`${BASE}sfx/manifest.json`).then(async (res): Promise<SfxManifest> => {
      if (!res.ok) throw new Error(`SFX manifest: ${res.status}`);
      return res.json();
    }).catch((error) => {
      console.warn('Sound bank unavailable', error);
      return { assets: {} };
    });
    const { assets } = await this.manifest;
    const entries = Object.entries(assets).filter(([id]) => TITLE_SAMPLES.has(id) === title);
    await Promise.all(entries.map(async ([id, a]) => {
      try {
        const r = await fetch(`${BASE}sfx/${a.file}`);
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const buffer = await ctx.decodeAudioData(await r.arrayBuffer());
        if (a.kind === 'music') {
          if (id === MENU_MUSIC) {
            this.menuTrack = {
              buffer,
              bpm: a.bpm ?? 120,
              loopStart: (a.loopStartMs ?? 0) / 1000,
              loopEnd: (a.loopEndMs ?? buffer.duration * 1000) / 1000,
              beatOffset: (a.beatOffsetMs ?? 0) / 1000,
            };
          }
        } else {
          const onset = onsetSeconds(buffer);
          const speech = Math.max(0, buffer.duration - onset - (a.tailMs ?? 0) / 1000);
          this.sfx.set(id, { buffer, kind: a.kind, onset, speech });
        }
      } catch (e) {
        console.warn(`SFX ${id} failed to load`, e);
      }
    }));
  }

  // --------------------------------------------------------------------------
  // Song timeline
  // --------------------------------------------------------------------------

  /** Prepare a song (null = silent clock only) at a music rate (pitch follows the rate) */
  setSong(buffer: AudioBuffer | null, rate = 1): void {
    this.stopSong();
    this.song = buffer;
    this.rate = rate;
    this.pausedAtMs = null;
    // Keep the already-converged hardware clock when the AudioContext is actively running
    if (this.ctx?.state !== 'running') this.clock?.reset();
  }

  /**
   * How far ahead of the scheduling clock play() starts the music, in song ms. A loop that restarts
   * this early, read on scheduledSongTimeMs(), lands its first sample where the old pass would have
   * reached the loop end: the pulse carries across the seam instead of slipping by the margin.
   */
  get scheduleLeadMs(): number {
    return SCHEDULE_MARGIN_S * 1000 * this.rate;
  }

  /** Start the timeline so that song time `fromMs` is heard ~now. Negative = lead-in before the music. */
  play(fromMs: number, fadeInMs = 0): void {
    const ctx = this.context;
    this.stopSource();
    const when = ctx.currentTime + SCHEDULE_MARGIN_S;
    this.songStartCtx = when - fromMs / 1000 / this.rate;
    this.pausedAtMs = null;

    if (!this.song) return;
    const source = ctx.createBufferSource();
    source.buffer = this.song;
    source.playbackRate.value = this.rate;
    const gain = ctx.createGain();
    source.connect(gain).connect(this.buses!.music);
    if (fadeInMs > 0) {
      gain.gain.setValueAtTime(0, Math.max(when, this.songStartCtx));
      gain.gain.linearRampToValueAtTime(1, Math.max(when, this.songStartCtx) + fadeInMs / 1000);
    }
    if (fromMs >= 0) source.start(when, fromMs / 1000);
    else source.start(this.songStartCtx, 0);
    this.songSource = source;
    this.songGain = gain;
  }

  /** Arcade "power down": pitch and volume dive to zero. The timeline is meaningless afterwards. */
  tapeStop(seconds = 1.4): void {
    const ctx = this.ctx;
    if (!ctx || !this.songSource || !this.songGain) return;
    const now = ctx.currentTime;
    this.songSource.playbackRate.setValueAtTime(this.rate, now);
    this.songSource.playbackRate.exponentialRampToValueAtTime(0.05, now + seconds);
    this.songGain.gain.setValueAtTime(this.songGain.gain.value, now);
    this.songGain.gain.linearRampToValueAtTime(0, now + seconds);
  }

  /** Fade the music out (song end, quit) */
  fadeOut(seconds = 0.8): void {
    const ctx = this.ctx;
    if (!ctx || !this.songGain) return;
    const now = ctx.currentTime;
    this.songGain.gain.setValueAtTime(this.songGain.gain.value, now);
    this.songGain.gain.linearRampToValueAtTime(0, now + seconds);
  }

  pause(atMs: number): void {
    this.stopSource();
    this.pausedAtMs = atMs;
  }

  /** The timeline is over, and the song is let go: setSong() gives the next one */
  stopSong(): void {
    this.stopSource();
    this.song = null;
    this.pausedAtMs = null;
  }

  /** Cancel pending scheduled cues (e.g. assist claps) without interrupting the music source */
  clearScheduled(): void {
    for (const s of this.scheduled) {
      try {
        s.stop();
      } catch {
        /* not started */
      }
    }
    this.scheduled.clear();
  }

  private stopSource(): void {
    this.stopVoice();
    this.clearScheduled();
    if (this.songSource) {
      try {
        this.songSource.stop();
      } catch {
        /* already stopped */
      }
      this.songSource.disconnect();
      this.songGain?.disconnect();
      this.songSource = null;
      this.songGain = null;
    }
  }

  /** Call once per frame before reading time */
  sync(): void {
    this.clock?.update();
  }

  /** Force OutputClock to snap on the next frame (used when the active audio output device changes) */
  resetClock(): void {
    this.clock?.reset();
  }

  /** Song time (ms, audio-file timeline) heard at `perfMs` */
  songTimeAt(perfMs: number): number {
    if (this.pausedAtMs !== null) return this.pausedAtMs;
    if (!this.clock) return 0;
    return (this.clock.ctxTimeAt(perfMs) - this.songStartCtx) * 1000 * this.rate;
  }

  /**
   * The song timeline is paused: pausing cancelled what was scheduled, and scheduleAt / tone({ at }) do nothing until
   * it plays again. False does not mean a timeline is running: after stopSong() and before the first play() it is
   * false too, and anything scheduled then lands on a stale timeline. Schedule only between play() and stopSong().
   */
  get paused(): boolean {
    return this.pausedAtMs !== null;
  }

  /** Song time at the AudioContext's scheduling clock (ahead of what is heard) */
  scheduledSongTimeMs(): number {
    if (!this.ctx || this.pausedAtMs !== null) return this.pausedAtMs ?? 0;
    return (this.ctx.currentTime - this.songStartCtx) * 1000 * this.rate;
  }

  get songDurationMs(): number {
    return this.song ? this.song.duration * 1000 : 0;
  }

  /** The sweep runs at its native speed. Its impact is 300 real ms in,
   * so scale the lead by the song rate to land on GO at every speed. */
  scheduleCountdown(readyMs: number, goMs: number): void {
    this.scheduleAt('vo-ready', readyMs);
    this.scheduleAt('go-sweep', goMs - 300 * this.rate, 0.88);
    this.scheduleAt('vo-go', goMs);
  }

  /** Schedule a sample exactly at a song time (assist clap, announcer cue). Cancelled by pause/stop. */
  scheduleAt(id: SfxId, songMs: number, gain = 1): void {
    const ctx = this.ctx;
    const entry = this.sfx.get(id);
    if (!ctx || !entry || !this.buses || this.pausedAtMs !== null) return;
    const when = this.songStartCtx + songMs / 1000 / this.rate;
    if (when < ctx.currentTime) return;
    const bus = entry.kind === 'voice' ? this.buses.voice : this.buses.sfx;
    let src: AudioBufferSourceNode;
    if (gain === 1) {
      src = ctx.createBufferSource();
      src.buffer = entry.buffer;
      src.connect(bus);
    } else {
      src = this.makeSource(entry, gain).source;
    }
    // Start at the measured attack: decoders disagree on MP3 encoder delay (~25 ms)
    src.start(when, entry.onset);
    this.scheduled.add(src);
    src.onended = () => {
      this.scheduled.delete(src);
    };
  }

  // --------------------------------------------------------------------------
  // One-shots
  // --------------------------------------------------------------------------

  /** Speech only. The next line can start while the room is still ringing. */
  speechMs(id: SfxId): number {
    return (this.sfx.get(id)?.speech ?? 0) * 1000;
  }

  play1(id: SfxId, opts: { gain?: number; rate?: number; duck?: boolean; delay?: number } = {}): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.buses) return;
    let entry = this.sfx.get(id);
    const alt = id.startsWith('vo-combo-') ? this.sfx.get(`${id}-alt`) : undefined;
    entry ??= alt;
    if (!entry) return;
    if (entry.kind === 'voice') {
      if (!this.buses.voice.gain.value || opts.gain === 0) return;
      this.stopVoice();
      // Alternate independently per milestone, including across retries.
      if (alt && alt !== entry) {
        if (this.alternateNext.delete(id)) entry = alt;
        else this.alternateNext.add(id);
      }
    }
    const cue = this.makeSource(entry, opts.gain ?? 1);
    const when = ctx.currentTime + (opts.delay ?? 0);
    const rate = opts.rate ?? 1;
    cue.source.playbackRate.value = rate;
    cue.source.start(when, entry.onset);
    if (entry.kind === 'voice') {
      this.voice = { ...cue, id };
      cue.source.onended = () => {
        if (this.voice?.source === cue.source) this.voice = null;
      };
      if (opts.duck) {
        // Let the beat breathe under a combo. Bring it back on the last
        // syllable, without waiting for the printed reverb to fade out.
        const depth = id.startsWith('vo-combo-') ? 0.23 : 0.36;
        const level = Math.min(1, this.buses.voice.gain.value * cue.gain.gain.value);
        const duck = this.buses.duck.gain;
        duck.cancelScheduledValues(ctx.currentTime);
        duck.setTargetAtTime(1 - depth * level, when, 0.025);
        duck.setTargetAtTime(1, when + entry.speech / rate, 0.095);
      }
    } else if (id === 'ui-title') {
      this.title = cue;
      cue.source.onended = () => {
        if (this.title === cue) this.title = null;
      };
    }
  }

  private fadeCue(cue: Cue): void {
    const now = this.context.currentTime;
    cue.gain.gain.setValueAtTime(cue.gain.gain.value, now);
    cue.gain.gain.linearRampToValueAtTime(0, now + 0.04);
    cue.source.stop(now + 0.05);
  }

  /** A new call, a paused song or a quick exit supersedes the current line. */
  stopVoice(): void {
    if (!this.voice) return;
    this.fadeCue(this.voice);
    this.voice = null;
    const now = this.context.currentTime;
    const duck = this.buses!.duck.gain;
    duck.cancelScheduledValues(now);
    duck.setTargetAtTime(1, now, 0.035);
  }

  /**
   * A lane tone: one short synthesized note of a Cmaj7 chord per lane (← C4, ↓ E4, ↑ G4, → B4), on the sfx bus.
   * `at`: a song time to schedule it on the song timeline (cancelled by pause/stop, like scheduleAt); now otherwise.
   * `bend`: semitones the pitch glides by over the note (Memory's falling tone before a reverse round).
   */
  tone(lane: number, opts: { at?: number; gain?: number; durationMs?: number; bend?: number } = {}): void {
    const ctx = this.ctx;
    const hz = LANE_TONE_HZ[lane];
    if (!ctx || ctx.state !== 'running' || !this.buses || hz === undefined) return;
    let when = ctx.currentTime;
    if (opts.at !== undefined) {
      if (this.pausedAtMs !== null) return;
      when = this.songStartCtx + opts.at / 1000 / this.rate;
      if (when < ctx.currentTime) return;
    }
    const dur = (opts.durationMs ?? 220) / 1000;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = hz;
    if (opts.bend) {
      osc.frequency.setValueAtTime(hz, when);
      osc.frequency.exponentialRampToValueAtTime(hz * 2 ** (opts.bend / 12), when + dur);
    }
    const g = ctx.createGain();
    const peak = 0.35 * (opts.gain ?? 1);
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(peak, when + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    osc.connect(g).connect(this.buses.sfx);
    osc.start(when);
    osc.stop(when + dur + 0.02);
    if (opts.at !== undefined) {
      this.scheduled.add(osc);
      osc.onended = () => {
        this.scheduled.delete(osc);
      };
    }
  }

  has(id: SfxId): boolean {
    return this.sfx.has(id);
  }

  private makeSource(entry: Sample, gain: number): Cue {
    const ctx = this.context;
    const src = ctx.createBufferSource();
    src.buffer = entry.buffer;
    const g = ctx.createGain();
    g.gain.value = gain;
    src.connect(g).connect(entry.kind === 'voice' ? this.buses!.voice : this.buses!.sfx);
    return { source: src, gain: g };
  }

  // --------------------------------------------------------------------------
  // Menu music: a seamless loop that yields to song previews and gameplay
  // --------------------------------------------------------------------------

  /** Schedule the welcome on the second beat of the 120 BPM title sting. */
  playIntro(): void {
    this.playMenuMusic(900);
    this.play1('ui-title');
    this.play1('vo-welcome', { delay: 0.5, duck: true });
  }

  playMenuMusic(fadeInMs = 1200): boolean {
    const ctx = this.ctx;
    const track = this.menuTrack;
    if (!ctx || ctx.state !== 'running' || !track || this.preview) return false;
    if (this.menu) return true;
    const source = ctx.createBufferSource();
    source.buffer = track.buffer;
    source.loop = true;
    source.loopStart = track.loopStart;
    source.loopEnd = track.loopEnd;
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(0.75, now + fadeInMs / 1000);
    source.connect(gain).connect(this.buses!.music);
    const startCtx = now + SCHEDULE_MARGIN_S;
    source.start(startCtx, track.loopStart);
    this.menu = { source, gain, startCtx };
    return true;
  }

  stopMenuMusic(fadeMs = 400): void {
    if (this.voice?.id === 'vo-welcome') this.stopVoice();
    this.fadeMenu(fadeMs);
  }

  private fadeMenu(fadeMs: number): void {
    if (this.title) {
      this.fadeCue(this.title);
      this.title = null;
    }
    const m = this.menu;
    if (!m || !this.ctx) return;
    this.menu = null;
    const now = this.ctx.currentTime;
    m.gain.gain.cancelScheduledValues(now);
    m.gain.gain.setValueAtTime(m.gain.gain.value, now);
    m.gain.gain.linearRampToValueAtTime(0, now + fadeMs / 1000);
    m.source.stop(now + fadeMs / 1000 + 0.02);
  }

  /** Beat of the menu loop heard at `perfMs`, or null when it is not playing */
  menuBeatAt(perfMs: number): number | null {
    const m = this.menu;
    const t = this.menuTrack;
    if (!m || !t || !this.clock) return null;
    const elapsed = this.clock.ctxTimeAt(perfMs) - m.startCtx;
    if (elapsed < 0) return null;
    const pos = t.loopStart + (elapsed % (t.loopEnd - t.loopStart));
    return ((pos - t.beatOffset) * t.bpm) / 60;
  }

  /** The wheel moved. Ignore pending decodes without cutting the music under the next row. */
  cancelPreviewLoad(): void {
    this.previewToken++;
  }

  async playPreview(url: string, startSec: number, lengthSec: number): Promise<boolean> {
    // Going A → B → A while B loads must invalidate B without restarting A.
    const token = ++this.previewToken;
    if (this.preview?.url === url) return true;
    let buffer: AudioBuffer;
    try {
      buffer = await this.loadMusic(url);
    } catch {
      if (token !== this.previewToken || !this.menuTrack) return false;
      this.stopPreview(500);
      this.playMenuMusic(500);
      return false;
    }
    if (token !== this.previewToken || !this.ctx) return false;
    // Crossfade from either the menu or the previous preview only once the
    // new buffer is ready. Scrolling should still let the welcome finish.
    this.stopPreview(500);
    this.fadeMenu(500);
    const ctx = this.ctx;
    const start = Math.min(Math.max(0, startSec), Math.max(0, buffer.duration - 1));
    const end = Math.min(buffer.duration, start + Math.max(4, lengthSec));
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.loopStart = start;
    source.loopEnd = end;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0.8, ctx.currentTime + 0.6);
    source.connect(gain).connect(this.buses!.music);
    const startCtx = ctx.currentTime + SCHEDULE_MARGIN_S;
    source.start(startCtx, start);
    this.preview = { source, gain, url, startCtx, start, end };
    return true;
  }

  /** Position (ms, audio-file timeline) of the preview heard at `perfMs`, or null */
  previewTimeAt(perfMs: number): number | null {
    const p = this.preview;
    if (!p || !this.clock) return null;
    const elapsed = this.clock.ctxTimeAt(perfMs) - p.startCtx;
    if (elapsed < 0) return null;
    const loop = p.end - p.start;
    return (p.start + (elapsed % loop)) * 1000;
  }

  stopPreview(fadeMs = 250): void {
    this.cancelPreviewLoad();
    const p = this.preview;
    if (!p || !this.ctx) return;
    this.preview = null;
    const now = this.ctx.currentTime;
    p.gain.gain.cancelScheduledValues(now);
    p.gain.gain.setValueAtTime(p.gain.gain.value, now);
    p.gain.gain.linearRampToValueAtTime(0, now + fadeMs / 1000);
    p.source.stop(now + fadeMs / 1000 + 0.02);
  }
}

export const audio = new AudioEngine();
