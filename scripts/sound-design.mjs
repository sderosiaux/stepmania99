// Offline arcade sound design. A little sprung switch, struck glass and a rush of air form
// successively bigger gestures. The menu loop sits a little flat, near C4 = 256 Hz.
const RATE = 44100;
const TAU = 2 * Math.PI;
const frames = (ms) => Math.round(ms * RATE / 1000);

// Durations include release. Gains are relative to the SFX target in generate-sfx.
export const effects = {
  'ui-move': { ms: 68, mono: true, gainDb: -5 },
  'ui-change': { ms: 136, gainDb: -5 },
  'ui-select': { ms: 340, gainDb: -3 },
  'ui-back': { ms: 264, gainDb: -3 },
  'ui-start': { ms: 780, gainDb: -1 },
  'ui-title': { ms: 3660, gainDb: 1 },
  'go-sweep': { ms: 1000, gainDb: -1 },
  'mine-explode': { ms: 458, gainDb: -2 },
  'combo-break': { ms: 330, gainDb: -5 },
  milestone: { ms: 750, gainDb: -3 },
  fail: { ms: 1780, gainDb: -2 },
  'clear-fanfare': { ms: 2380, gainDb: 1 },
  'grade-slam': { ms: 930 },
  'score-tick': { ms: 42, mono: true, gainDb: -7 },
  whoosh: { ms: 420, gainDb: -3 },
  eliminated: { ms: 565, gainDb: -2 },
};

/** Stereo interleaved PCM at 44.1 kHz, with headroom for the final mastering pass. */
export function renderEffect(id) {
  const duration = effects[id].ms;
  const pcm = new Float32Array(2 * frames(duration));
  let seed = 99;

  function mix(i, sample, pan) {
    pcm[2 * i] += sample * Math.sqrt(1 - pan);
    pcm[2 * i + 1] += sample * Math.sqrt(1 + pan);
  }

  // Times in ms. A short pitch bend gives the mallet its weight. The metallic
  // partials die away first, leaving a rounded, pitched body.
  function strike(at, hz, decay, level, pan = 0, bend = 0.08) {
    let phase = 0;
    const start = frames(at);
    const end = Math.min(pcm.length / 2, start + frames(10 * decay));
    for (let i = start; i < end; i++) {
      const t = (i - start) * 1000 / RATE;
      phase += TAU * hz / RATE * (1 + bend * Math.exp(-t / 8));
      const env = Math.min(1, t / 1.3) * Math.exp(-t / decay);
      const body = Math.sin(phase + 0.52 * env * Math.sin(phase));
      const ring = Math.sin(phase * 2.01) + 0.54 * Math.sin(phase * 3.83);
      mix(i, level * env * (body + 0.32 * ring * Math.exp(-2 * t / decay)), pan);
    }
  }

  // Band-pass noise with a moving cutoff. Different lengths and tapers take
  // the same texture from a switch contact to a wide stereo pass.
  function air(at, length, peak, fromHz, toHz, level, pan = 0) {
    let low = 0;
    let high = 0;
    let smooth = 0;
    const start = frames(at);
    const count = Math.min(frames(length), pcm.length / 2 - start);
    for (let j = 0; j < count; j++) {
      const t = j * 1000 / RATE;
      const f = fromHz * (toHz / fromHz) ** (t / length);
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      const cutoff = 1 - Math.exp(-TAU * f / RATE);
      high += cutoff * (seed / 2 ** 31 - 1 - high);
      smooth += cutoff * (high - smooth);
      low += (1 - Math.exp(-TAU * f / (5 * RATE))) * (smooth - low);
      const env = t < peak ? t / peak : ((length - t) / (length - peak)) ** 3;
      mix(start + j, level * env * (smooth - low), pan);
    }
  }

  // A stereo synth stab. Slightly detuned voices open up around the center
  // of the chord, the brighter harmonics closing down as it rings out.
  function stab(at, notes, decay, level) {
    for (const pan of [-0.85, 0.85]) {
      for (const hz of notes) {
        const start = frames(at);
        const omega = TAU * hz * (1 + pan * 0.006) / RATE;
        for (let i = start; i < pcm.length / 2; i++) {
          const t = (i - start) * 1000 / RATE;
          const p = omega * (i - start);
          const env = Math.min(1, t / 9) * Math.exp(-t / decay);
          const brass = Math.sin(p) + env * (0.45 * Math.sin(2 * p) + 0.26 * Math.sin(3 * p) + 0.16 * Math.sin(5 * p));
          mix(i, level * env * brass, pan);
        }
      }
    }
  }

  function impact(at) {
    strike(at, 63, 147, 1.2, 0, 5);
    strike(at, 128, 83, 0.54, 0, 2.1);
    air(at, 230, 2, 8400, 390, 1.65);
    for (const pan of [-0.95, 0.95]) air(at + 8, 640, 27, 5500, 320, 0.74, pan);
  }

  switch (id) {
    case 'score-tick':
      // Played up to 1.7× faster as the results counter spins up.
      air(0, 16, 1, 5200, 1400, 0.65);
      strike(0, 768, 7, 0.58, 0, 0.37);
      break;
    case 'ui-move':
      air(0, 22, 1, 7100, 2700, 0.83);
      strike(0, 384, 13, 0.68, 0, 0.65);
      strike(8, 1152, 7, 0.22);
      break;
    case 'ui-change':
      air(0, 28, 2, 4800, 1400, 0.66);
      strike(0, 512, 15, 0.63, -0.2);
      strike(28, 768, 22, 0.51, 0.2, -0.19);
      break;
    case 'ui-select':
      air(0, 56, 2, 6200, 1200, 0.52);
      strike(0, 192, 34, 0.72, 0, 1.2);
      strike(0, 384, 43, 0.64, -0.39);
      strike(66, 768, 51, 0.65, 0.48, -0.13);
      strike(74, 1152, 41, 0.25, -0.58);
      strike(155, 768, 36, 0.11, -0.74);
      break;
    case 'ui-back':
      air(0, 155, 14, 3800, 430, 0.65);
      strike(0, 512, 30, 0.52, 0.42, 0.24);
      strike(50, 256, 42, 0.73, -0.26, 0.27);
      strike(50, 128, 35, 0.51);
      break;
    case 'ui-start':
      // The launch starts a chart. Land the whole
      // figure before READY at ~280 ms, then leave just the stereo reflections.
      strike(0, 76, 87, 1.1, 0, 3.7);
      air(0, 212, 4, 6100, 550, 1);
      air(16, 560, 159, 500, 7600, 0.92, -0.91);
      air(31, 560, 154, 620, 7200, 0.92, 0.91);
      for (const [i, hz] of [256, 384, 576, 768].entries()) {
        const pan = i % 2 ? 0.45 : -0.45;
        strike(i * 56, hz, 59, 0.64, pan, -0.06);
        strike(i * 56 + 126, hz * 1.004, 76, 0.16, -2 * pan);
        strike(i * 56 + 251, hz * 0.996, 66, 0.06, 2 * pan);
      }
      break;
    case 'ui-title': {
      // Four sixteenths into the voice, then the audience swells under
      // "ninety-nine". Leave the middle free for speech and the menu kick.
      impact(0);
      for (const [i, hz] of [192, 256, 384, 576].entries()) {
        strike(i * 125, hz, 107, 0.68, i % 2 ? 0.42 : -0.42, -0.08);
        strike(i * 125 + 250, hz * 2, 166, 0.19, i % 2 ? -0.8 : 0.8);
      }
      stab(500, [128, 192, 304, 384, 576], 345, 0.14);
      air(540, 1830, 930, 240, 5600, 0.46, -0.8);
      air(580, 1830, 920, 260, 6300, 0.46, 0.8);
      strike(2000, 64, 200, 0.89, 0, 2.7);
      stab(2000, [128, 256, 384, 512, 768], 362, 0.15);
      break;
    }
    case 'go-sweep':
      // A short reverse sweep into GO. Anchor the onset with a soft tap so
      // codec padding removal keeps the impact 300 ms from the attack.
      strike(0, 192, 22, 0.19, 0, -0.3);
      for (const pan of [-0.92, 0.92]) {
        air(0, 412, 295, 340, 7500, 1.1, pan);
        air(300, 660, 8, 6100, 420, 0.84, pan);
      }
      strike(300, 64, 128, 1.18, 0, 4.6);
      strike(300, 128, 62, 0.72, 0, 1.8);
      stab(303, [128, 192, 384], 117, 0.17);
      break;
    case 'grade-slam':
      impact(0);
      strike(9, 384, 64, 0.46, 0.68);
      strike(11, 1517, 72, 0.15, 0.88);
      strike(14, 2276, 61, 0.1, -0.88);
      strike(18, 576, 89, 0.29, -0.68);
      stab(28, [96, 128, 192], 167, 0.13);
      break;
    case 'clear-fanfare':
      impact(0);
      stab(0, [128, 192, 288, 384], 200, 0.19);
      for (const [i, hz] of [256, 384, 512, 576, 768].entries()) {
        strike(i * 112, hz, 113, 0.54, i % 2 ? 0.5 : -0.5, 0.018);
        strike(i * 112 + 224, hz, 172, 0.18, i % 2 ? -0.8 : 0.8);
      }
      stab(448, [171, 256, 341, 427, 512], 143, 0.14);
      strike(1120, 64, 168, 0.97, 0, 3);
      stab(785, [192, 288, 384, 486, 576], 122, 0.14);
      stab(1120, [128, 256, 320, 384, 576, 768], 316, 0.24);
      for (const pan of [-0.95, 0.95]) air(695, 1620, 425, 1300, 9400, 0.65, pan);
      break;
    case 'milestone':
      for (const [i, hz] of [384, 576, 768].entries()) {
        strike(i * 54, hz, 80, 0.66, i * 0.55 - 0.55, -0.08);
        strike(i * 54 + 154, hz, 86, 0.15, 0.8 - i * 0.8);
      }
      break;
    case 'combo-break':
      air(0, 176, 1, 7400, 650, 1.3);
      strike(0, 193, 41, 0.8, 0, 2.8);
      strike(32, 115, 50, 0.56, -0.28, 2.1);
      strike(49, 628, 26, 0.17, 0.65, 0.37);
      break;
    case 'mine-explode':
      impact(0);
      for (let i = 0; i < 7; i++) air(i * i * 5, 42, 1, 9200, 1200, 1.45 - i * 0.13, i % 2 ? 0.65 : -0.65);
      break;
    case 'eliminated':
      for (const [i, hz] of [486, 243, 122, 61].entries()) strike(i * 54, hz, 60, 0.65, 0.6 - i * 0.4, 1.2);
      air(0, 418, 6, 3700, 200, 1.1);
      break;
    case 'fail':
      // Follow the tape stop with two short, falling minor chords.
      strike(0, 81, 143, 1, 0, 1.75);
      stab(0, [152, 256, 304, 384], 115, 0.18);
      stab(292, [96, 128, 192, 228], 274, 0.22);
      strike(292, 48, 250, 0.83, 0, 2);
      for (const pan of [-0.8, 0.8]) air(0, 1440, 277, 3200, 130, 0.72, pan);
      break;
    case 'whoosh':
      air(0, 335, 69, 4900, 230, 1.35, -0.88);
      air(12, 405, 103, 3600, 160, 1.66, 0.88);
      strike(81, 88, 60, 0.36, 0, 2.9);
      break;
  }

  const peak = pcm.reduce((max, s) => Math.max(max, Math.abs(s)), 0);
  const release = frames(6);
  return pcm.map((s, i) => {
    const remaining = pcm.length / 2 - 1 - Math.floor(i / 2);
    return 0.8 * Math.tanh(1.5 * s / peak) * Math.min(1, remaining / release);
  });
}

// The announcer stays centered. Two quiet, detuned takes and a small stereo
// hall sit behind it. Print the effect offline so it also works on low-end
// devices and follows the voice volume control, down to the last reflection.
export function renderVoice(dry, tailMs) {
  const wet = new Float32Array((dry.length + frames(tailMs)) * 2);
  const peak = dry.reduce((m, s) => Math.max(m, Math.abs(s)), 0);
  if (!peak) throw new Error('Silent announcer take');
  const voice = dry.map((s) => Math.tanh(s * 1.85 / peak));
  for (const ch of [0, 1]) {
    // Parallel comb filters with different delays and high frequency damping.
    const delays = ch ? [1423, 1987, 2579, 3251, 4093] : [1301, 1877, 2417, 3083, 3907];
    const room = new Float32Array(wet.length / 2);
    for (const delay of delays) {
      const feedback = 0.001 ** (delay / frames(1.45 * tailMs));
      const line = new Float32Array(delay);
      let tone = 0;
      for (let i = 0; i < room.length; i++) {
        const j = i % delay;
        tone += 0.47 * (line[j] - tone);
        room[i] += tone;
        line[j] = (voice[i] ?? 0) + tone * feedback;
      }
    }
    const echo = frames(ch ? 250 : 187.5);
    const spread = frames(ch ? 19 : 27);
    for (let i = 0; i < room.length; i++) {
      const pos = (i - spread) * (ch ? 1.005 : 0.995);
      const start = Math.floor(pos);
      const a = voice[start] ?? 0;
      const double = a + (pos - start) * ((voice[start + 1] ?? 0) - a);
      const reflections = 0.067 * room[i] + (tailMs >= 400 ? 0.13 * (voice[i - echo] ?? 0) : 0);
      const fade = Math.min(1, (room.length - 1 - i) / frames(100));
      wet[2 * i + ch] = ((voice[i] ?? 0) + double * 0.19 + reflections) * fade;
    }
  }
  return wet;
}

// A single audience recording sits behind the title, clear and 500-combo
// calls. Fade it up after the attack so the first words stay intelligible.
export function mixCrowd(pcm, crowd, startMs, level) {
  const start = 2 * frames(startMs);
  const length = Math.min(pcm.length - start, crowd.length);
  for (let i = 0; i < length; i++) {
    const t = i / (length - 1);
    const envelope = Math.min(1, t * 4, (1 - t) * 1.6);
    pcm[start + i] += level * crowd[i] * envelope;
  }
}
