/** Draw the jacket ridges from the finished mix. */
import { execFileSync as run } from 'node:child_process';
import { writeFileSync as save } from 'node:fs';
const records = [
  ['night-crossing-v2', 'Night Crossing', 135, '070c20', '183075', '185ba9', '87d2ef', 'f0e0bf', 336, 1],
  ['night-crossing', 'Night Crossing', 135, '090b23', '25278f', '2677fa', '54e5fa', 'd3fbfa', 300, 1],
  ['what-remains', 'What Remains', 140, '17091d', '72102c', 'e0483e', 'ff9665', 'fff2c0', 367, 2],
  ['sunshower', 'Sunshower', 140, '230e38', 'b91d60', 'ff6044', 'ffbb44', 'fff599', 358, 3],
  ['pocket-change', 'Pocket Change', 125, '051738', '16409b', '4a89fb', 'ffb33c', 'fffab0', 270, 4],
  ['slipstream', 'Slipstream', 172, '080828', '153d67', '1186a6', '1aeab8', '93ffcf', 315, 5],
];
const { sin, cos, exp, pow, PI, abs } = Math;
const xy = (x, y) => x.toFixed(1) + ' ' + y.toFixed(1);
const record = records.find(([source]) => source === process.argv[2]);
if (!record) throw new Error('Missing jacket palette for ' + process.argv[2]);
draw(record);

function draw([, title, bpm, ink, sky, tide, gold, hi, ox, num]) {
  const bytes = run(
    'ffmpeg',
    ['-v', 'error', '-i', 'music.ogg', '-ac', '1', '-ar', '4800', '-f', 'f32le', '-'],
    { maxBuffer: 18000000 },
  );
  const signal = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
  let z = 45 + num,
    rand = () => (z = (z * 48271) % 2147483647) / 2147483647;
  let q = '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="720" viewBox="0 0 720 720">';
  const stops = (colors) =>
    colors.map((k, i) => '<stop offset="' + i / (colors.length - 1) + '" stop-color="#' + k + '"/>').join('');
  const ellipse = (x, y, r, c, opacity = 1, stroke = 'none', s = 0) =>
    (q +=
      '<circle cx="' +
      x +
      '" cy="' +
      y +
      '" r="' +
      r +
      '" fill="' +
      c +
      '" stroke="' +
      stroke +
      '" stroke-width="' +
      s +
      '" opacity="' +
      opacity +
      '"/>');
  const line = (d, c, w = 1, o = 1, f = 'none') =>
    (q +=
      '<path d="' +
      d +
      '" fill="' +
      f +
      '" stroke="' +
      c +
      '" stroke-width="' +
      w +
      '" opacity="' +
      o +
      '"/>');
  const text = (label, x, y, pt, weight, ls, color, anchor = 'start') =>
    (q +=
      '<text font-family="Helvetica Neue,Arial,sans-serif" font-weight="' +
      weight +
      '" x="' +
      x +
      '" y="' +
      y +
      '" font-size="' +
      pt +
      '" fill="#' +
      color +
      '" text-anchor="' +
      anchor +
      '" letter-spacing="' +
      ls +
      '">' +
      label +
      '</text>');
  q +=
    '<defs><linearGradient id="sky" x2="0" y2="1">' +
    stops([ink, sky, tide, ink]) +
    '</linearGradient><linearGradient id="light" x2=".2" y2="1">' +
    stops([hi, gold, tide]) +
    '</linearGradient><linearGradient id="ridge">' +
    stops([tide, gold, hi, gold, tide]) +
    '</linearGradient><radialGradient id="glow"><stop stop-color="#' +
    gold +
    '"/><stop offset="1" stop-color="#' +
    gold +
    '" stop-opacity="0"/></radialGradient></defs>';
  q += '<rect width="720" height="720" fill="url(#sky)"/>';
  for (let i = 0; i < 450; i++)
    ellipse(rand() * 720, rand() * 390, 0.25 + rand() ** 3 * 1.15, '#' + hi, rand() * 0.65 + 0.1);
  ellipse(ox, 287, 258, 'url(#glow)', 0.77);
  for (let r of [130, 147, 217]) ellipse(ox, 287, r, 'none', 0.55, '#' + hi, 0.7);
  ellipse(ox, 287, 111, 'url(#light)');
  if (num === 1) ellipse(ox - 21, 287 - 20, 97, '#' + sky);
  if (num === 2) {
    ellipse(ox, 287, 106, '#' + ink);
    ellipse(ox, 287, 111, 'none', 0.75, '#' + hi, 3);
  }
  if (num === 4) {
    for (let r = 50; r < 109; r += 3.5) ellipse(ox, 287, r, 'none', 0.75, '#' + ink, 2);
    ellipse(ox, 287, 13, '#' + sky);
  }
  if (num === 3 || num === 5)
    for (let j = 0; j < 10; j++) line('M' + xy(ox - 116, 289 + j * 11) + 'h232', '#' + tide, j * 0.87);
  const amplitude = Array.from({ length: 64 }, (_, j) => {
    let lo = Math.floor((j * signal.length) / 64),
      hi = Math.floor(((j + 1) * signal.length) / 64),
      sp = [];
    for (let k = 0; k < 154; k++) {
      let a = Math.floor(lo + (k * (hi - lo)) / 154),
        b = Math.floor(lo + ((k + 1) * (hi - lo)) / 154),
        e = 0;
      for (let n = a; n < b; n++) e += signal[n] ** 2;
      sp.push(Math.sqrt(e / (b - a)));
    }
    return sp;
  });
  for (let j = 0; j < 64; j++) {
    let h = j / 63,
      d = '';
    for (let i = 0; i < 154; i++) {
      let x = (730 * i) / 153 - 5,
        u = x / 720;
      let r = amplitude[j][i],
        v = 0;
      for (let p = -5; p <= 5; p++) v += (amplitude[j][Math.min(153, Math.max(0, i + p))] * (6 - abs(p))) / 36;
      let l =
        num === 2
          ? exp(-((x - ox - 26 * sin(h * 6)) ** 2) / 5200)
          : num === 5
            ? (u + 0.14) * (0.49 + 0.28 * sin(h * 8 + u * 5))
            : num === 4
              ? 0.46 + 0.43 * sin(11 * u + 3 * h)
              : pow(abs(x - ox) / 420, 1.5);
      let y =
        396 +
        332 * h -
        126 * l * (1 - h) -
        56 * v -
        39 * (r - v) -
        sin(h * 5.2 + 13 * u + num * 0.6) * 18 * (1 - h) -
        12 * cos(u * 6 + h * 8);
      if (num === 2) y -= 76 * l * v;
      d += (i ? 'L' : 'M') + xy(x, y);
    }
    line(d + 'L730 740H-10Z', 'none', 0, 1, '#' + ink);
    line(
      d,
      'url(#ridge)',
      j % 8 === 0 ? 2 : 1.25,
      (0.94 - 0.42 * h) * (1 - Math.max(0, (h - 0.46) * 2)) + 0.05,
    );
  }
  for (let j = 0; j < 6; j++) {
    let a = (PI * j) / 6;
    line('M' + xy(48 - 13 * cos(a), 48 - 13 * sin(a)) + 'l' + xy(26 * cos(a), 26 * sin(a)), '#' + hi, 2);
  }
  text('ASTRA', 75, 55, 19, 700, 5, hi);
  text('0' + num + '   /   05', 678, 55, 16, 500, 2, hi, 'end');
  const size = title.length > 12 ? 65 : title.length > 10 ? 68 : 81;
  text(title.toUpperCase(), 36, 625, size, 800, -2, 'fffaf5');
  line('M40 649H680', '#' + hi, 1.2, 0.85);
  text('O R I G I N A L S', 41, 684, 17, 600, 1, hi);
  text(bpm + ' BPM', 681, 684, 17, 600, 2, hi, 'end');
  q += '</svg>';
  save('cover.svg', q);
  run('rsvg-convert', ['-w', '640', '-h', '640', '-o', 'jacket.png'], { input: q });
}
