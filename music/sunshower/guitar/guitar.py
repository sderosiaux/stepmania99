"""Sunshower • play the local Logic Vintage Strat, with fret changes and continuous phrasing."""

from functools import lru_cache
from pathlib import Path
from struct import unpack_from

import numpy as np
from scipy import signal
from scipy.io import wavfile
from scipy.ndimage import map_coordinates, maximum_filter1d, uniform_filter1d

from themes import answer, flight, hook

SR = 44100
Z, U, B = 18900, 4725, 75600
N = Z + 224 * B + 4 * SR
LOGIC = Path("/Library/Application Support/Logic")
EXS = LOGIC / "Sampler Instruments/08 Guitars/Vintage Strat.exs"
CAF = LOGIC / "EXS Factory Samples/07 Guitars/01 Electric Guitars/Vintage Strat_consolidated.caf"
PCM = np.memmap(CAF, dtype=">i2", offset=4096, mode="r")


def zones():
    """Find the actual pick, accent and finger tap recordings for the top strings."""
    blob = EXS.read_bytes()
    pos = 0
    result = {}
    while pos < len(blob):
        typ, size = unpack_from("<II", blob, pos)
        if typ == 0x1000101:
            (group,) = unpack_from("<i", blob, pos + 172)
            root = blob[pos + 85]
            lo, hi = blob[pos + 93 : pos + 95]
            start, end = unpack_from("<II", blob, pos + 96)
            if 65 <= root <= 79:
                if group in (4, 5) and blob[pos + 84] == 8:
                    result[root, "accent" if lo == 114 else "pick"] = start, end
                elif group in (17, 18, 19):
                    result[root, "tap"] = start, end
        pos += size + 84
    return result


BANK = zones()


def hz(m):
    return 440 * 2 ** ((m - 69) / 12)


def pitch(x, expected):
    fftlen = 65536
    power = abs(np.fft.rfft(x * np.hanning(len(x)), n=fftlen)) ** 2
    lo, hi = [round(x * expected * fftlen / SR) for x in (0.96, 1.04)]
    k = lo + np.argmax(power[lo:hi])
    left, c, r = np.log(power[k - 1 : k + 2])
    observed = (k + 0.5 * (left - r) / (left - 2 * c + r)) * SR / fftlen
    return 1200 * np.log2(observed / expected)


HERE = Path(__file__).resolve().parent
themes = {"answer": answer, "flight": flight, "hook": hook}

# p = picked, a = strong attack, h = hammer on / pull off, s = shift on a
# ringing string, b = approach from below. Each token is one bar of the score.
# Different fingerings and accents at every return.
phrases = [
    (40, "answer", "pphs phph bhshp apsp ppah hpab ppsh phps"),
    (64, "answer", "bpah phpa ashhp pphs apbs apah bphp phpa"),
    (72, "answer", "pphb paph phsha phph ppha phpb aphp pphs"),
    (80, "answer", "apah phpa bphhp apsp bpah ppas phsp phpb"),
    (144, "flight", "bsph phpa pphb shph ahpp bphs apaph bshph"),
    (152, "flight", "ahph bphp apsb hphp phap ppha phpah aspha"),
    (168, "hook", "phashp pphpah bpsahp phpphs phapsh apspph ppsahp phpbhs"),
    (176, "hook", "bpaphs ahppha phsaph ppaphp ppsaha pphpps apbhsh phaphp"),
    (184, "answer", "bphs pphp ahshp bhpa ppab ppas aphh phpq"),
]
# No guitar pickups in the introduction or the break. The concluding q
# releases the answer a little more softly than the previous cycles.
sections = [(40, 48), (64, 88), (144, 160), (168, 192)]


def smooth(u):
    u = np.clip(u, 0, 1)
    return u * u * (3 - 2 * u)


@lru_cache(None)
def take(root, mode):
    start, end = BANK[root, mode]
    x = PCM[start:end].astype(float) / 32768
    attack = np.argmax(abs(x[:3000]) > 0.105 * abs(x[:3000]).max())
    x = x[max(0, attack - 34) :]
    cents = pitch(x[3000:18100], hz(root))
    # Remove very high pickup hiss before variable-speed playback.
    x = signal.sosfilt(signal.butter(4, 11700, fs=SR, output="sos"), x)
    return x, hz(root) * np.exp2(cents / 1200)


def score():
    rows = []
    for first, name, marks in phrases:
        theme = themes[name]
        assert len(marks.split()) == 8
        for j, bar in enumerate(marks.split()):
            notes = theme[j % len(theme)]
            assert len(notes) == len(bar), (first + j, notes, bar)
            for (k, m, d), art in zip(notes, bar):
                rows.append((Z + (first + j) * B + U * k, m, d, art, first + j, k))
    return rows


def player(rows, rng):
    """Join quiet shifts onto their preceding pick and keep the same sample phase."""
    strokes = []
    for row in rows:
        n, m, d, art, bar, k = row
        if art == "s":
            last = strokes[-1][-1]
            assert abs(last[1] - m) <= 5 and n - last[0] <= U * (last[2] + 1.7), (row, last)
            strokes[-1].append(row)
        else:
            strokes.append([row])
    mono = np.zeros(N, "f")
    for i, stroke in enumerate(strokes):
        n, m, d, art, bar, k = stroke[0]
        stop, _, length, *_ = stroke[-1]
        nxt = strokes[i + 1][0] if i + 1 < len(strokes) else (N, 0, 1, "p", 224, 0)
        interval = (nxt[0] - n) / SR
        gap = (nxt[0] - stop - length * U) / SR
        closing = gap > 0.28
        # Let notes ring up to a change of fret, with occasional breaths.
        linked = not closing and (gap < 0.081 or nxt[3] == "h")
        release = 0.11 if closing else 0.042 if linked else 0.069
        gate = (stop - n + length * U) / SR
        if linked:
            gate = interval - rng.uniform(0.008, 0.023)
        elif not closing:
            gate += max(0, gap) * rng.uniform(0.14, 0.56)
        else:
            gate += min(0.068, 0.18 * gap)
        count = round((gate + release) * SR)
        t = np.arange(count) / SR
        mode = {"a": "accent", "h": "tap", "p": "pick", "q": "tap", "b": "pick"}[art]
        roots = sorted(r for r, a in BANK if a == mode)
        # Occasional change of string when two nearby recorded pitches work.
        root = min(roots, key=lambda r: abs(r - m) + rng.uniform(-0.86, 0.86))
        x, f0 = take(root, mode)
        cents = np.full(len(t), rng.uniform(-1.6, 1.2))
        cents += rng.uniform(1, 5) * np.exp(-t / 0.05)
        if art == "b":
            width = rng.uniform(0.061, 0.088) if d >= 4 else rng.uniform(0.034, 0.055)
            cents -= rng.uniform(48, 112) * (1 - smooth(t / width))
        for shift, target, _, _, _, _ in stroke[1:]:
            at = (shift - n) / SR
            w = rng.uniform(0.026, 0.048)
            u = smooth((t - at + 0.60 * w) / w)
            cents += 100 * (target - m) * u
            m = target
        rate = rng.uniform(4.65, 5.85)
        depth = rng.uniform(8, 18) if gate > 0.39 else rng.uniform(1.5, 5)
        phase = 2 * np.pi * rate * t + 0.29 * np.sin(2 * np.pi * 1.7 * t) + rng.uniform(-0.5, 0.6)
        cents += smooth((t - 0.088) / 0.19) * depth * (0.10 + np.sin(phase))
        if gap > 0.115:
            cents -= rng.uniform(11, 36) * smooth((t - gate + 0.019) / 0.070)
        pos = np.cumsum(hz(stroke[0][1]) / f0 * np.exp2(cents / 1200))
        assert pos[-1] < len(x) - 1
        y = map_coordinates(x[: int(pos[-1]) + 34], pos[None, :], order=3)
        # A little sustain from the input compressor. Retain the original pluck.
        ref = y[350:6100].std()
        y *= 0.172 / ref
        # Bring out longer slides as the vibrating string loses energy.
        power = uniform_filter1d(y * y, 3321)
        weight = np.clip(0.171 / np.sqrt(power + 0.00012), 0.40, 4.5)
        y *= uniform_filter1d(weight**0.66, 2601)
        y *= smooth(t / (0.0038 if mode == "tap" else 0.00094))
        y *= 1 - smooth((t - gate) / release)
        vel = {"a": 1.13, "p": 1.0, "h": 0.84, "b": 1.05, "q": 0.8}[art]
        vel *= (1.06 if k in (0, 6, 11) else 0.968) * rng.uniform(0.95, 1.05)
        mono[n : n + count] += vel * y
    return mono


def filter_at(x, cut, kind="lowpass", order=2):
    return signal.sosfilt(signal.butter(order, cut, kind, output="sos", fs=SR), x)


def amp(x):
    """Warm, clean amp with slight pick breakup. Two mics on a small open back cab."""
    x = filter_at(x, 128, "highpass")
    x = 0.85 * x + 0.33 * filter_at(x, 1300)
    # Clip at 2x rate to keep the high notes clear.
    hi = signal.resample_poly(x, 2, 1)
    hi = 0.27 * hi + 0.36 * (np.tanh(2.14 * hi + 0.14) - np.tanh(0.14))
    x = signal.resample_poly(hi, 1, 2)
    x = filter_at(x, 156, "highpass")
    front = filter_at(x, 5240, order=3)
    edge = filter_at(x, 4260, order=3)
    out = np.column_stack((front, edge))
    # Short local reflections from the two microphones, with the direct path
    # dominant and centred. Leave all ambience to the final mix.
    for c, paths in enumerate(
        [
            [(34, 0.11), (72, -0.082), (126, 0.043), (174, 0.035)],
            [(26, -0.074), (59, 0.092), (104, 0.062), (182, -0.039)],
        ]
    ):
        for offset, level in paths:
            out[offset:, c] += level * edge[:-offset]
    out /= out.std(axis=0)
    # Tame only the loudest pluck transients. Link the microphones and
    # apply smooth gain ahead of each peak, avoiding waveshaping.
    peak = maximum_filter1d(np.max(abs(out), axis=1), 573)
    out *= uniform_filter1d(4.67 / np.maximum(4.67, peak), 437)[:, None]
    out /= out.std()
    out[-1800:] *= (1 - smooth(np.linspace(0, 1, 1800)))[:, None]
    return out


def db(x):
    return 20 * np.log10(np.maximum(1e-12, x))


def render(rows):
    mono = player(rows, np.random.default_rng(2274))
    out = np.zeros((N, 2), "f")
    for start, stop in sections:
        part = slice(Z + B * start, Z + B * stop)
        y = amp(mono[part].astype(float))
        out[part] = y * 10 ** (-15 / 20)
    return out


def verify(rows, out):
    assert out.shape == (17129700, 2) and out.dtype == np.float32
    assert np.isfinite(out).all() and np.max(abs(out)) < 1
    ptr = 0
    for start, stop in sections:
        first, last = Z + B * start, Z + B * stop
        assert not out[ptr:first].any()
        ptr = last
        x = out[first:last]
        print(
            "bars",
            start,
            stop - 1,
            "RMS %.2f dBFS, peak %.2f dBFS, L/R corr %.2f, max step %.3f"
            % (db(x.std()), db(abs(x).max()), np.corrcoef(x.T)[0, 1], abs(np.diff(x, axis=0)).max()),
        )
    assert not out[ptr:].any()
    errors = []
    for n, m, d, art, bar, k in rows:
        a = n + round((0.075 if art == "b" else 0.025) * SR)
        b = min(n + round(d * U), a + 8700)
        # A short note in the ornamental figure can be just one sixteenth.
        b = min(b, next((r[0] - 530 for r in rows if r[0] > n), N))
        x = out[a:b].mean(axis=1)
        error = pitch(x, hz(m))
        errors.append(abs(error))
        if abs(error) > 14:
            print("check pitch", bar, k, m, art, "%.2f" % error)
    print(len(rows), "notes, pitch error abs. cents p50/p95/max", np.percentile(errors, [50, 95, 100]).round(2))


if __name__ == "__main__":
    rows = score()
    out = render(rows)
    verify(rows, out)
    wavfile.write(HERE / "guitar.wav", SR, out)
