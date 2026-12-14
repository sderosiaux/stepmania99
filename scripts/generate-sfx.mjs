// Build the MP3 bank offline with ffmpeg and ffprobe. Local synth cues need no keys.
// Usage: ELEVENLABS_API_KEY=... GEMINI_API_KEY=... node scripts/generate-sfx.mjs [--force] [--only id1,id2] [--reprocess]

import { effects, mixCrowd, renderEffect, renderVoice } from './sound-design.mjs';
import { beatPeriod, beatPhase, parabolic } from './music-grid.mjs';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(projectRoot, 'public', 'sfx');
const manifestPath = path.join(outDir, 'manifest.json');
// Raw API downloads are cached outside the repo so prompt-independent tweaks
// (trim thresholds, loudness targets) can be re-applied with --reprocess without spending credits.
const rawDir = path.join(os.tmpdir(), 'stepmania99-sfx-raw');

// Shared ElevenLabs take (3.5 s stadium cheer, fast attack, no music or
// whistles). Keep the source in the repo so every cue uses the same crowd.
// [entrance in ms, level, tape speed] before the final loudness pass.
const CROWD = {
  'ui-title': [1520, 0.45, 1],
  'clear-fanfare': [520, 0.55, 0.95],
  'vo-combo-500': [120, 0.79, 1.11],
  'vo-combo-500-alt': [625, 0.79, 1.11],
};

const API = 'https://api.elevenlabs.io/v1';
const VOICE_ID = 'Algenib';
const VOICE_MODEL = 'gemini-3.8-flash-tts';
const MC = 'Urban American live stadium MC. SHOUT at the very top of your lungs with a huge grin and a gritty soulful growl, like a pro wrestling announcer meets a party DJ hyping a sold out dance battle. Supercharged, syncopated, punchy and FAST. Great projection, musical pitch bends, big swagger. Dry studio voice only.';
const COMBO = 'Super fast, tight rhythmic shouts at breakneck speed, sprint through each short phrase. American dance battle MC. Scream with a huge grin and a gritty soulful growl. Powerful baritone, pitch bends, great swagger. Crisp dry studio isolated voice.';
const GEMINI_API = 'https://generativelanguage.googleapis.com/v1beta';
const MUSIC_MODEL = 'lyria-3.5';
// Each side of a music loop carries this much periodic extension (the loop's own tail before, its head after),
// so a decoder that ignores the MP3 encoder-delay header (~25 ms shift) still lands loop points inside periodic audio.
const MUSIC_PAD_MS = 100;
// The first seconds of a generation tend to settle (intro fills, mix still opening), so the loop starts after this.
const MUSIC_SKIP_SEC = 10;
const MUSIC_XFADE_SEC = 0.03;

// Integrated-loudness targets (LUFS) per kind; gainDb is an offset from these.
const TARGET_LUFS = { voice: -14, sfx: -18, music: -16 };
const PEAK_CEILING_DB = -1;

// Fit the spoken part to its slot by adjusting the tempo. Shorter tails
// on countdown and combo calls leave space for the next cue or beat.
function voice(id, maxMs, tailMs, text, direction, style = MC) {
  return { id: 'vo-' + id, kind: 'voice', maxMs, tailMs, text, style: style + ' ' + direction };
}

const ASSETS = [
  ...Object.entries(effects).map(([id, props]) => ({ id, kind: 'sfx', ...props })),
  // Calibration and assist share this single dry transient.
  { id: 'assist-clap', kind: 'sfx', duration: 0.5, maxMs: 80, fadeOutMs: 60, mono: true, gainDb: -2, influence: 0.7,
    prompt: 'Loud punchy hand clap, single clap, very short, dry' },

  voice('welcome', 2450, 680, '[shouts] Welcome to StepMania NINETY-NINE!',
    'Smile and build anticipation on the first words, then belt out the title in one breath! Hit the last NINE hard.'),
  voice('combo-100', 1080, 320, 'One hundred combo!',
    'In one second. Rush the first three syllables with a smile then punch the COMBO.', COMBO),
  voice('combo-200', 1540, 360, 'Two hundred! On FIRE!',
    'Overjoyed and astonished. Fast and bouncy. Sprint through the whole line in a second, hit FIRE up high.'),
  voice('combo-500', 1500, 520, '[shouts] FIVE HUNDRED COMBO!!',
    'Lose your mind with excitement, a game-winning yell. Long gravelly start from deep down, then jump right up and scream the last syllable in triumph! Sprint through the line.'),
  voice('combo-100-alt', 1050, 320, 'That\'s a HUNDRED!',
    'Playful, impressed with the player. Fast, conversational at first then a big rising pitch bend and a grin on the last word.'),
  voice('combo-200-alt', 1140, 360, '[excited] TWO hundred combo!',
    'Just four speedy syllables, jump up in pitch on two.', COMBO),
  voice('combo-500-alt', 1990, 480, 'FIVE hundred! [shouts] Unstoppable!',
    'Explode with joy. Astonished, big pitch swoop up to a pitched roar. Quick, two big punchy shouts.'),
  voice('ready', 670, 285, 'Ready?!',
    'Incite the crowd, low conspiratorial to way up high. An exuberant upward pitch bend like a challenge. One sharp half-second question!'),
  voice('go', 700, 400, 'GO!!',
    'A big resounding shout, a bright, wide open oh, like a starting signal. Sing it out for half of a second!'),
  voice('cleared', 1090, 500, 'Stage clear!',
    'Satisfying, big victorious shout. Sharp upward swoop into clear.'),
  voice('full-combo', 1230, 540, 'FULL combo!',
    'Game winning moment. Triumphant, proud and loud. Up and over pitch arc.'),
  voice('perfect-full-combo', 1590, 550, 'PERFECT full combo!',
    'Joyful disbelief at their skill, announce a champion with a high note on perfect, then rapidly descend.'),
  voice('marvelous-full-combo', 1890, 650, 'MARVELOUS full combo!',
    'Once in a lifetime moment, ecstatic, smash out the first syllable, legendary victory roar.'),
  voice('new-record', 1030, 500, 'NEW RECORD!',
    'Explosive joy, huge leap in pitch on the first syllable of record, celebratory growl.'),
  voice('grade-aaaa', 1760, 525, 'Quad A! Flawless!',
    'Incredulous. The greatest achievement in the world. Two quick exclamations at the height of emotion.'),
  voice('grade-aaa', 1020, 440, 'TRIPLE A!',
    'Explode in joy, rapid triumph. Make the letter A soar!'),
  voice('grade-aa', 960, 420, 'Double A!',
    'A loud high five, rising up to punch the letter A!'),
  voice('grade-a', 890, 390, 'A rank!',
    'Proud and direct, short triumphant punch on the letter A.'),
  voice('grade-b', 870, 375, 'B rank!',
    'With a warm grin, upbeat and approving, a quick upbeat staccato shout.'),
  voice('grade-c', 870, 375, 'C rank!',
    'Friendly and playful, matter-of-fact, still room for improvement. Short, crisp.'),
  voice('grade-d', 870, 375, 'D rank.',
    'Say it gently and ruefully, sharp downward bend in pitch.'),
  voice('failed', 1890, 380, 'Stage failed. Shake it off!',
    'Drop the volume and soften the voice. Regretful low register at first, then bounce back to encourage the player, like a coach. Quick and warm.'),

  // Music. Render a full cycle between two statements of the main riff.
  { id: 'music-menu', kind: 'music', bpm: 120, bars: 48,
    prompt: `Original instrumental track, a punchy French electro-funk dance record played by a psychedelic disco band. Exactly 120 BPM, 4/4 on a steady dance grid all the way. Pure instrumental, no singing, no words or vocal chops. Real musicianship and a huge polished analog sound. Midnight on a seaside city rooftop, playful, effortlessly cool, a little dangerous, golden and bittersweet.

The lead instrument is the BASS. A filthy syncopated, palm-muted picked funk bass with popping octave jumps, slides and sixteenth-note ghost notes. Its catchy two-bar riff answers short syncopated stabs from a snarling distorted analog synth through a cranked guitar amp. Funky live drums compressed to tape over a tight four-on-the-floor kick, punchy dry snare, handclaps, open hats on the offbeat, swinging shakers and short real tom fills. Wide phased rhythm guitar on the upbeats, warm detuned Rhodes minor ninth and major seventh chords, fluttering string machine, a dreamy falsetto-like high synth with pitch bends. Pumping sidechain, tactile and clean low end, brilliant stereo detail, gritty but very danceable. Leave pockets of space in the center for an arcade announcer. No stock synthwave arpeggios, no generic EDM risers or drops.

[0:00 - 0:16] Start right on the irresistible signature bass riff with drums, dirty synth answer and choppy guitar. Establish the hook immediately.
[0:16 - 0:32] A: repeat the infectious groove with bold stop-start distorted synth chords, bass and guitar trading licks. Four bars of question and four bars of answer.
[0:32 - 0:48] B: lift into a euphoric, memorable high melodic refrain with lush shimmering string harmonies and a shimmering guitar counterline.
[0:48 - 1:04] C: duck into psychedelic half-lit disco, liquid warm electric piano, phaser swirling, a playful bass solo over the steady kick, then a cascading live drum fill.
[1:04 - 1:20] A': Slam back into the signature riff with tougher buzzing chords and new syncopated accents.
[1:20 - 1:36] B': the high refrain returns harmonized in thirds, soaring guitar bends and orchestral disco flourishes.
[1:36 - 1:52] D: strip back to bass, wah guitar and drums, build tension with a rising string line over a dominant chord to lead straight back to the groove.
[1:52 - 2:08] Repeat A and sustain the pocket all the way through. Continuous, no pauses, no fade, no final chord.` },
];

const loopMs = (asset) => (asset.bars * 4 * 60_000) / asset.bpm;
const rawFile = (asset) => path.join(rawDir, `${asset.id}.${asset.kind === 'sfx' ? 'mp3' : 'wav'}`);

function parseArgs(argv) {
  const only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1]?.split(',').filter(Boolean) : null;
  return { force: argv.includes('--force'), reprocess: argv.includes('--reprocess'), only };
}

function hasBinary(name) {
  try {
    execFileSync('which', [name], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

async function callApi(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return Buffer.from(await res.arrayBuffer());
}

async function generateGemini(asset) {
  const body = asset.kind === 'music'
    ? { model: MUSIC_MODEL, input: asset.prompt, response_format: { type: 'audio', mime_type: 'audio/wav' } }
    : {
        model: VOICE_MODEL,
        input: [{ type: 'user_input', content: [{
          type: 'text', text: asset.text, annotations: [{ type: 'speech_metadata', style: asset.style }],
        }] }],
        response_format: { type: 'audio' },
        generation_config: { speech_config: [{ voice: VOICE_ID }] },
      };
  const res = await fetch(`${GEMINI_API}/interactions`, {
    method: 'POST',
    headers: { 'x-goog-api-key': process.env.GEMINI_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  const json = await res.json();
  const audio = json.steps?.flatMap((step) => step.content ?? []).find((c) => c.type === 'audio');
  if (!audio) throw new Error(`${body.model} returned no audio (status ${json.status})`);
  return Buffer.from(audio.data, 'base64');
}

function generate(asset) {
  if (asset.kind !== 'sfx') return generateGemini(asset);
  return callApi(`${API}/sound-generation?output_format=mp3_44100_128`, {
    text: asset.prompt,
    duration_seconds: asset.duration ?? null,
    prompt_influence: asset.influence ?? 0.5,
  });
}

function ffmpeg(args, input) {
  try {
    execFileSync('ffmpeg', ['-hide_banner', '-nostats', '-y', ...args], { input, stdio: 'pipe', maxBuffer: 64 << 20 });
  } catch (e) {
    throw new Error(`ffmpeg failed: ${e.stderr?.toString().slice(-500)}`);
  }
}

function measureLoudness(file) {
  // ffmpeg writes filter reports to stderr; route it to stdout through a shell to capture it on success.
  const res = execFileSync('sh', ['-c', `ffmpeg -hide_banner -nostats -i "${file}" -af ebur128,astats=metadata=0 -f null - 2>&1`]).toString();
  const lufs = Number(res.match(/Integrated loudness:\s+I:\s+(-?[\d.]+) LUFS/)?.[1]);
  const rms = Number(res.match(/Overall[\s\S]*?RMS level dB:\s+(-?[\d.]+)/)?.[1]);
  return { lufs, rms };
}

function durationMs(file) {
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString();
  return Math.round(Number(out) * 1000);
}

function decode(file, channels = 1, filters = 'anull') {
  const raw = execFileSync('ffmpeg', ['-hide_banner', '-v', 'error', '-i', file, '-af', filters, '-ac', String(channels), '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
  return new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
}

const peakDb = (samples) => 20 * Math.log10(samples.reduce((m, s) => Math.max(m, Math.abs(s)), 1e-9));

// First sample louder than -40 dBFS in the decoded mp3, i.e. what a player actually hears after encoder delay handling.
function leadMs(samples, channels) {
  const threshold = 10 ** (-40 / 20);
  const idx = samples.findIndex((s) => Math.abs(s) > threshold);
  return idx < 0 ? null : (idx / channels / 44100) * 1000;
}

// Start of the first sustained sound, in seconds. A lone click (common at the head of TTS output)
// must not count as the onset, which is why plain silenceremove is not used for the head: its
// start_duration option would instead swallow the first milliseconds of the real attack.
function findOnset(samples, thresholdDb, sustainMs) {
  const win = 44; // ~1 ms
  const threshold = 10 ** (thresholdDb / 20);
  const loud = [];
  for (let i = 0; i < samples.length; i += win) {
    let m = 0;
    for (let j = i; j < Math.min(samples.length, i + win); j++) m = Math.max(m, Math.abs(samples[j]));
    loud.push(m > threshold);
  }
  const k = loud.findIndex((l, i) => l && loud.slice(i, i + sustainMs).filter(Boolean).length >= sustainMs / 2);
  if (k < 0) return 0;
  // Refine to the first loud sample inside the onset window so the transient sits at t=0.
  const first = samples.subarray(k * win, (k + 1) * win).findIndex((s) => Math.abs(s) > threshold);
  return (k * win + Math.max(0, first)) / 44100;
}

function announcer(asset, rawPath) {
  // Gemini returns mono 24 kHz. Measure after resampling so the trimming
  // thresholds and the hall delays use the same clock as the master.
  const samples = decode(rawPath, 1, 'aresample=44100');
  const start = findOnset(samples, -40, 20);
  const end = samples.length / 44100 - findOnset(samples.reverse(), -44, 20);
  const speed = Math.max(1, (end - start) * 1000 / asset.maxMs);
  // Large atempo factors skip samples. Keep each pass at or below 2×.
  const passes = Math.max(1, Math.ceil(Math.log2(speed)));
  const filters = [
    `atrim=start=${start}:end=${end}`, 'asetpts=PTS-STARTPTS', 'aresample=44100',
    'highpass=f=85', 'equalizer=f=310:t=q:w=1:g=-1.8', 'equalizer=f=3200:t=q:w=1:g=1.5',
    'acompressor=threshold=0.14:ratio=3:attack=5:release=75',
    ...Array(passes).fill(`atempo=${speed ** (1 / passes)}`),
    'afade=t=in:d=0.002', 'areverse', 'afade=t=in:d=0.008', 'areverse',
  ];
  return renderVoice(decode(rawPath, 1, filters.join(',')), asset.tailMs);
}

function postProcess(asset, rawPath, outPath) {
  const work = path.join(rawDir, `${asset.id}.work.wav`);
  const channels = asset.mono ? 1 : 2;
  if (asset.id === 'assist-clap') {
    const onset = findOnset(decode(rawPath), -40, 10);
    const end = asset.maxMs / 1000;
    const fade = asset.fadeOutMs / 1000;
    const filters = [
      `atrim=start=${onset}`, 'asetpts=PTS-STARTPTS', `atrim=end=${end}`,
      `afade=t=out:st=${end - fade}:d=${fade}:curve=exp`, 'afade=t=in:d=0.001',
    ];
    ffmpeg(['-i', rawPath, '-af', filters.join(','), '-ar', '44100', '-ac', '1', work]);
  } else {
    const pcm = asset.kind === 'voice' ? announcer(asset, rawPath) : renderEffect(asset.id);
    if (CROWD[asset.id]) {
      const [start, level, speed] = CROWD[asset.id];
      const crowd = decode(path.join(projectRoot, 'scripts/sfx/crowd.mp3'), 2,
        `asetrate=${Math.round(44100 * speed)},aresample=44100,highpass=f=350,lowpass=f=4300`);
      mixCrowd(pcm, crowd, start, level);
    }
    ffmpeg(['-f', 'f32le', '-ar', '44100', '-ac', '2', '-i', '-', '-ac', String(channels), '-c:a', 'pcm_f32le', work], pcm);
  }

  const { lufs, rms } = measureLoudness(work);
  // ebur128 integrates over 400 ms blocks; shorter clips report -70 LUFS, so fall back to RMS for ticks.
  const level = Number.isFinite(lufs) && lufs > -69 ? lufs : rms;
  const target = TARGET_LUFS[asset.kind] + (asset.gainDb ?? 0);
  // Linear gain capped by peak headroom instead of a limiter: limiters add lookahead latency,
  // which would push transients off t=0. MP3 encoding overshoots, so the cap is re-checked on the decoded output.
  let gain = Math.min(target - level, PEAK_CEILING_DB - peakDb(decode(work, channels)));
  let samples;
  for (let attempt = 0; attempt < 4; attempt++) {
    ffmpeg(['-i', work, '-af', `volume=${gain.toFixed(2)}dB`, '-c:a', 'libmp3lame', '-b:a', asset.mono ? '96k' : '160k', '-ar', '44100', outPath]);
    samples = decode(outPath, channels);
    const overshoot = peakDb(samples) - PEAK_CEILING_DB;
    if (overshoot <= 0) break;
    gain -= overshoot + 0.1;
  }
  fs.rmSync(work, { force: true });
  return { level, target, gain, peak: peakDb(samples), lead: leadMs(samples, channels), peakCapped: gain < target - level - 0.05 };
}

function sampleRate(file) {
  return Number(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=sample_rate', '-of', 'csv=p=0', file]).toString());
}

// In-place iterative radix-2 FFT.
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        [cr, ci] = [cr * wr - ci * wi, cr * wi + ci * wr];
      }
    }
  }
}

// Log energies in 32 log-spaced bands per frame, plus spectral flux.
function spectralFeatures(samples, sr, hop = 128, size = 1024) {
  const nBands = 32;
  const edges = Array.from({ length: nBands + 1 }, (_, b) => Math.round((40 * (16000 / 40) ** (b / nBands) * size) / sr));
  const window = Float32Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  const frames = Math.floor((samples.length - size) / hop);
  const bands = new Float32Array(frames * nBands);
  const flux = new Float32Array(frames);
  const level = new Float32Array(frames);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < size; i++) {
      re[i] = samples[f * hop + i] * window[i];
      im[i] = 0;
    }
    fft(re, im);
    let total = 0;
    for (let b = 0; b < nBands; b++) {
      let e = 0;
      for (let k = edges[b]; k < Math.max(edges[b + 1], edges[b] + 1); k++) e += re[k] * re[k] + im[k] * im[k];
      total += e;
      const v = Math.log10(e + 1e-6);
      bands[f * nBands + b] = v;
      if (f > 0) flux[f] += Math.max(0, v - bands[(f - 1) * nBands + b]);
    }
    level[f] = 10 * Math.log10(total + 1e-12);
  }
  // Frame f covers samples [f*hop, f*hop+size); its onset response is centred, hence the offset.
  return { bands, nBands, flux, level, frames, hopSec: hop / sr, offsetSec: size / 2 / sr };
}

function pearson(x, y) {
  const n = x.length;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += x[i];
    my += y[i];
  }
  mx /= n;
  my /= n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  return sxy / Math.sqrt(sxx * syy + 1e-12);
}

// Finds a loop of exactly bars*4 beats starting on a (detected) downbeat, choosing the start whose
// continuation after one loop length looks most like the start itself, so the seam is musically continuous.
function findLoop(feat, asset) {
  const { flux, level, frames, hopSec, offsetSec, bands, nBands } = feat;
  const sorted = Array.from(level).sort((a, b) => a - b);
  const median = sorted[sorted.length >> 1];
  // Usable audio ends where the smoothed level falls 6 dB under the median (the generation's ending/fade).
  const smooth = Math.round(1 / hopSec);
  let usableEnd = frames - 1;
  while (usableEnd > smooth) {
    let m = 0;
    for (let i = usableEnd - smooth; i < usableEnd; i++) m += level[i];
    if (m / smooth >= median - 6) break;
    usableEnd -= smooth >> 2;
  }

  const t0 = Math.round(MUSIC_SKIP_SEC / hopSec);
  const period = beatPeriod(flux, t0, usableEnd, hopSec);
  const phase = beatPhase(flux, t0, usableEnd, period);
  // Downbeat: chords change on bar lines, so pick the beat (mod 4) where the average spectrum of the
  // beat differs most from the previous beat. A four-on-the-floor kick carries no bar accent to use instead.
  const beatMean = (t) => {
    const v = new Float32Array(nBands);
    const from = Math.round(t);
    for (let f = from; f < from + Math.round(period); f++) for (let b = 0; b < nBands; b++) v[b] += bands[f * nBands + b];
    return v;
  };
  const changeByBeat = [0, 1, 2, 3].map((m) => {
    let s = 0;
    let n = 0;
    for (let t = t0 + phase + (m + 4) * period; t + period < usableEnd; t += 4 * period) {
      s += 1 - pearson(beatMean(t - period), beatMean(t));
      n++;
    }
    return s / n;
  });
  const downbeat = changeByBeat.indexOf(Math.max(...changeByBeat));

  const beats = asset.bars * 4;
  const nominal = beats * period;
  const win = Math.round(4 / hopSec);
  const slice = (start) => {
    const out = new Float32Array(win * (nBands + 1));
    for (let i = 0; i < win; i++) {
      const f = Math.round(start) + i;
      for (let b = 0; b < nBands; b++) out[i * (nBands + 1) + b] = bands[f * nBands + b];
      out[i * (nBands + 1) + nBands] = flux[f] * 4;
    }
    return out;
  };
  // Lyria sometimes inserts a full stop (digital silence for about a beat) mid-groove; under a menu that
  // sounds like a glitch every loop, so windows containing one are rejected.
  const dropFrames = Math.round(0.1 / hopSec);
  const hasDropout = (from, to) => {
    let run = 0;
    for (let f = Math.floor(from); f < Math.min(to, frames); f++) {
      run = level[f] < median - 30 ? run + 1 : 0;
      if (run >= dropFrames) return true;
    }
    return false;
  };
  let pick = null;
  for (let start = t0 + phase + downbeat * period; start + nominal + win + 10 < usableEnd; start += 4 * period) {
    if (hasDropout(start, start + nominal + win)) continue;
    const head = slice(start);
    const scores = [];
    for (let d = -40; d <= 40; d++) scores.push(pearson(head, slice(start + nominal + d)));
    const i = scores.indexOf(Math.max(...scores));
    const refined = i > 0 && i < scores.length - 1 ? parabolic(scores[i - 1], scores[i], scores[i + 1]) : 0;
    const candidate = { start, length: nominal + (i - 40) + refined, score: scores[i] };
    if (!pick || candidate.score > pick.score) pick = candidate;
  }
  if (!pick) throw new LoopError(`no dropout-free ${asset.bars}-bar window between ${MUSIC_SKIP_SEC}s and ${(usableEnd * hopSec).toFixed(1)}s`);
  return {
    // The seam sits one crossfade before the downbeat, so the crossfade is over by the time the beat hits.
    startSec: pick.start * hopSec + offsetSec - MUSIC_XFADE_SEC,
    lengthSec: pick.length * hopSec,
    score: pick.score,
    measuredBpm: (60 * beats) / (pick.length * hopSec),
    gridBpm: 60 / (period * hopSec),
    changeByBeat,
    usableEndSec: usableEnd * hopSec,
  };
}

class LoopError extends Error {}

function postProcessMusic(asset, rawPath, outPath) {
  const sr = sampleRate(rawPath);
  const loop = findLoop(spectralFeatures(decode(rawPath), sr), asset);
  const outRate = 44100;
  const n = Math.round((loopMs(asset) / 1000) * outRate);
  const pad = Math.round((MUSIC_PAD_MS / 1000) * outRate);
  const xfade = Math.round(MUSIC_XFADE_SEC * outRate);

  // Varispeed (resample) the measured loop so it lasts exactly bars at asset.bpm. ffmpeg here has no
  // rubberband, and atempo's WSOLA smears drum transients; varispeed only shifts pitch by the same tiny ratio.
  const stretched = path.join(rawDir, `${asset.id}.stretched.f32`);
  const rate = (sr * loop.lengthSec) / (loopMs(asset) / 1000);
  ffmpeg([
    '-i', rawPath,
    '-af', `atrim=start=${loop.startSec.toFixed(6)}:end=${(loop.startSec + loop.lengthSec + 0.2).toFixed(6)},asetpts=PTS-STARTPTS,asetrate=${rate.toFixed(4)},aresample=${outRate}`,
    '-ac', '2', '-f', 'f32le', stretched,
  ]);
  const raw = fs.readFileSync(stretched);
  fs.rmSync(stretched, { force: true });
  const y = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
  if (y.length / 2 < n + xfade) throw new Error('stretched audio shorter than loop + crossfade');

  // Equal-power crossfade into the head from the audio that follows the loop end, so the sample after
  // the loop's last one is its true continuation: the seam needs no fade at either end.
  const body = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 2; c++) {
      if (i < xfade) {
        const th = (Math.PI / 2) * (i / xfade);
        body[i * 2 + c] = y[i * 2 + c] * Math.sin(th) + y[(n + i) * 2 + c] * Math.cos(th);
      } else body[i * 2 + c] = y[i * 2 + c];
    }
  }
  const file = new Float32Array((n + 2 * pad) * 2);
  file.set(body.subarray((n - pad) * 2), 0);
  file.set(body, pad * 2);
  file.set(body.subarray(0, pad * 2), (n + pad) * 2);

  const work = path.join(rawDir, `${asset.id}.work.wav`);
  const workRaw = path.join(rawDir, `${asset.id}.work.f32`);
  fs.writeFileSync(workRaw, Buffer.from(file.buffer));
  ffmpeg(['-f', 'f32le', '-ar', String(outRate), '-ac', '2', '-i', workRaw, '-c:a', 'pcm_f32le', work]);
  fs.rmSync(workRaw, { force: true });

  const { lufs } = measureLoudness(work);
  const target = TARGET_LUFS.music + (asset.gainDb ?? 0);
  let gain = Math.min(target - lufs, PEAK_CEILING_DB - peakDb(decode(work, 2)));
  let samples;
  for (let attempt = 0; attempt < 4; attempt++) {
    ffmpeg(['-i', work, '-af', `volume=${gain.toFixed(2)}dB`, '-c:a', 'libmp3lame', '-b:a', '192k', '-ar', String(outRate), outPath]);
    samples = decode(outPath, 2);
    const overshoot = peakDb(samples) - PEAK_CEILING_DB;
    if (overshoot <= 0) break;
    gain -= overshoot + 0.1;
  }
  fs.rmSync(work, { force: true });
  // Measure the final file on the exact playback grid. The cut and varispeed
  // can move the attacks relative to the phase found on the full take.
  const { flux, hopSec, offsetSec } = spectralFeatures(decode(outPath), outRate);
  const period = 60 / asset.bpm / hopSec;
  const start = (MUSIC_PAD_MS / 1000 - offsetSec) / hopSec;
  const phase = beatPhase(flux, start, start + n / outRate / hopSec, period, period / 5);
  const beatOffsetMs = MUSIC_PAD_MS + Math.round(phase * hopSec * 1000);
  return { loop, beatOffsetMs, lufs, target, gain, peak: peakDb(samples), checks: checkLoop(samples, pad, n) };
}

// Seam diagnostics on the decoded MP3 (stereo interleaved): loop points must see identical audio,
// the jump across the seam must look like any other sample step, and head/tail levels must match (no fades).
function checkLoop(samples, start, n) {
  const ch = 2;
  const at = (i, c) => samples[i * ch + c];
  const rms = (from, len) => {
    let s = 0;
    for (let i = from; i < from + len; i++) for (let c = 0; c < ch; c++) s += at(i, c) ** 2;
    return 10 * Math.log10(s / (len * ch) + 1e-12);
  };
  const w50 = Math.round(0.05 * 44100);
  // Audio after loopEnd is the periodic extension of audio after loopStart: their difference is codec noise only.
  let sig = 0;
  let diff = 0;
  for (let i = 0; i < w50; i++) {
    for (let c = 0; c < ch; c++) {
      sig += at(start + i, c) ** 2;
      diff += (at(start + n + i, c) - at(start + i, c)) ** 2;
    }
  }
  const steps = [];
  for (let i = start + 1; i < start + n; i++) steps.push(Math.abs(at(i, 0) - at(i - 1, 0)));
  steps.sort((a, b) => a - b);
  const seamStep = Math.max(...[0, 1].map((c) => Math.abs(at(start, c) - at(start + n - 1, c))));
  return {
    headRmsDb: rms(start, w50),
    tailRmsDb: rms(start + n - w50, w50),
    periodicSnrDb: 10 * Math.log10(sig / (diff + 1e-12)),
    seamStep,
    p99Step: steps[Math.floor(steps.length * 0.99)],
    maxStep: steps[steps.length - 1],
  };
}

async function main() {
  if (typeof fetch !== 'function') throw new Error('Node 20+ required (global fetch)');
  const { force, reprocess, only } = parseArgs(process.argv.slice(2));
  const known = new Set(ASSETS.map((a) => a.id));
  const unknown = (only ?? []).filter((id) => !known.has(id));
  if (unknown.length) throw new Error(`Unknown ids: ${unknown.join(', ')}`);

  if (!hasBinary('ffmpeg') || !hasBinary('ffprobe')) throw new Error('ffmpeg and ffprobe are required');

  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(rawDir, { recursive: true });

  const targets = ASSETS.filter((a) => {
    if (only) return only.includes(a.id);
    return force || reprocess || !fs.existsSync(path.join(outDir, `${a.id}.mp3`));
  });
  const needsApi = targets.filter((a) => (a.prompt || a.text) && !(reprocess && fs.existsSync(rawFile(a))));
  if (needsApi.some((a) => a.kind === 'sfx') && !process.env.ELEVENLABS_API_KEY) throw new Error('ELEVENLABS_API_KEY is not set');
  if (needsApi.some((a) => a.kind !== 'sfx') && !process.env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY is not set');

  const beatOffsets = new Map();
  for (const asset of targets) {
    const rawPath = rawFile(asset);
    const outPath = path.join(outDir, `${asset.id}.mp3`);
    const fresh = needsApi.includes(asset);
    if (fresh) fs.writeFileSync(rawPath, await generate(asset));
    if (asset.kind === 'music') {
      // Generations are not always loopable (see findLoop); retry fresh ones a few times before giving up.
      let result;
      for (let attempt = 1; !result; attempt++) {
        try {
          result = postProcessMusic(asset, rawPath, outPath);
        } catch (e) {
          if (!(e instanceof LoopError) || !fresh || attempt >= 3) throw e;
          console.log(`${asset.id}: attempt ${attempt} rejected (${e.message}), regenerating`);
          fs.writeFileSync(rawPath, await generate(asset));
        }
      }
      const { loop, lufs, gain, peak, checks, beatOffsetMs } = result;
      beatOffsets.set(asset.id, beatOffsetMs);
      console.log(
        `${asset.id}: ${durationMs(outPath)} ms, first beat ${beatOffsetMs} ms, loop src ${loop.startSec.toFixed(3)}s +${loop.lengthSec.toFixed(4)}s ` +
          `(measured ${loop.measuredBpm.toFixed(3)} BPM, grid ${loop.gridBpm.toFixed(2)}, seam match r=${loop.score.toFixed(3)}, ` +
          `spectral change by beat ${loop.changeByBeat.map((k) => k.toFixed(3)).join('/')}, usable until ${loop.usableEndSec.toFixed(1)}s), ` +
          `${lufs.toFixed(1)} LUFS → gain ${gain.toFixed(1)} dB, peak ${peak.toFixed(1)} dB\n  checks ${JSON.stringify(checks)}`,
      );
      continue;
    }
    const r = postProcess(asset, rawPath, outPath);
    console.log(
      `${asset.id}: ${durationMs(outPath)} ms, lead ${r.lead?.toFixed(1) ?? 'silent'} ms, peak ${r.peak.toFixed(1)} dB, ` +
        `level ${r.level.toFixed(1)} → target ${r.target} (gain ${r.gain.toFixed(1)} dB${r.peakCapped ? ', peak-capped' : ''})`,
    );
  }

  const previousManifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : null;
  const assets = Object.fromEntries(
    ASSETS.filter((a) => fs.existsSync(path.join(outDir, `${a.id}.mp3`))).map((a) => {
      const file = `${a.id}.mp3`;
      const entry = { file, kind: a.kind, durationMs: durationMs(path.join(outDir, file)) };
      if (a.tailMs) entry.tailMs = a.tailMs;
      // Loop points are fixed by construction (periodic padding of MUSIC_PAD_MS around an exact loop).
      if (a.kind === 'music') Object.assign(entry, { bpm: a.bpm, loopStartMs: MUSIC_PAD_MS, loopEndMs: MUSIC_PAD_MS + loopMs(a) });
      // Keep the existing beat only when rebuilding other cues.
      const beatOffsetMs = beatOffsets.get(a.id) ?? previousManifest?.assets?.[a.id]?.beatOffsetMs;
      if (a.kind === 'music' && beatOffsetMs !== undefined) entry.beatOffsetMs = beatOffsetMs;
      return [a.id, entry];
    }),
  );
  fs.writeFileSync(manifestPath, JSON.stringify({ version: 1, voiceId: VOICE_ID, voiceModel: VOICE_MODEL, assets }, null, 2) + '\n');
  console.log(`manifest: ${Object.keys(assets).length}/${ASSETS.length} assets`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
