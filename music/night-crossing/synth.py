"""Night Crossing. Free-running detuned oscillator banks and envelope morphs.
Each dry bus preserves the actual performance onset and the tail of each voice."""

from piece import A, B, H, N, U, Z, chord, gated, plan, refrain, rolling, sr
import numpy as np
import json
from scipy import signal
from scipy.io import wavfile
from pathlib import Path
from functools import lru_cache

pi = np.pi
tau = 2 * pi
step = U / sr
rng = np.random.default_rng(882)


def f(m):
    return 440 * 2 ** ((m - 69) / 12)


def rms(x):
    return np.sqrt(np.mean(x * x) + 1e-14)


def norm(x, level=0.21):
    return np.float32(x * (level / rms(x)))


def spread(x, p):
    return np.float32(x * np.sqrt([1.0 - p, 1.0 + p]))


def st(x, p=0):
    return spread(x[:, None], p)


def filt(x, cut, kind="lowpass", order=2):
    return signal.sosfilt(signal.butter(order, cut, fs=sr, btype=kind, output="sos"), x, axis=0).astype("f")


def time(n):
    return np.arange(n) / sr


def env(t, a, d, r):
    return (
        np.sin(np.clip(t / a, 0, 1) * pi * 0.5) ** 2
        * np.exp(-np.maximum(0, t - d) / r)
        * np.clip((t[-1] - t) / 0.016, 0, 1)
    ).astype("f")


def saw(p, dt):
    v = p % 1
    return 2 * v - 1 + np.maximum(1 - v / dt, 0) ** 2 - np.maximum(1 - (1 - v) / dt, 0) ** 2


@lru_cache(None)
def cloud(m, token):
    # A wide pair, two chorus pairs, two close pairs, and a stable centre.
    rr = np.random.default_rng(1534 + m * 219 + token * 75)
    t = time(round(sr * 2.56))
    x = np.zeros((len(t), 2), "f")
    for i, (c, pan, lev) in enumerate(
        [
            (0, 0, 1.48),
            (2.1, 0.30, 1),
            (-2.4, -0.29, 1),
            (-5.7, 0.69, 0.96),
            (5.8, -0.66, 0.97),
            (-10.3, -0.95, 0.79),
            (10.5, 0.97, 0.81),
            (-17, 0.54, 0.48),
            (16.8, -0.49, 0.46),
        ]
    ):
        freq = f(m) * 2 ** ((c + rr.uniform(-0.45, 0.45)) / 1200)
        phase = (
            freq * t
            + rr.random()
            + 0.038 * np.sin(t * rr.uniform(2, 11) + i * 2)
            + 0.012 * np.sin(t * rr.uniform(12, 24) + i)
        )
        x += st(saw(phase, freq / sr) * lev, pan)
    return norm(x, 0.238)


@lru_cache(None)
def timbre(m, token, kind):
    a = cloud(m, token)
    if kind == "solo":
        a = a + 0.43 * cloud(m - 12, 1 - token) + 0.13 * cloud(m + 12, token)
        # Controlled focus in the middle. The moving voices live outside it.
        t = time(len(a))
        a += st(0.140 * np.sin(tau * f(m) * t + 0.39) + 0.037 * np.sin(2 * tau * f(m) * t + 0.11))
        a = np.tanh(a * 1.22) * 0.89
        return filt(a, 1350), filt(a, 4160), filt(a, 10750)
    if kind == "prism":
        t = time(len(a))
        a = 0.64 * a + st(
            0.21 * np.sin(tau * f(m) * t + 1.35 * np.exp(-t / 0.076) * np.sin(2 * tau * f(m) * t))
        )
        return filt(a, 1150), filt(a, 3370), filt(a, 9210)
    return filt(a, 564), filt(a, 2220), filt(a, 7780)


def render_note(m, k, d, br, role):
    lo, mid, hi = timbre(int(m), int(k) % 2, role)
    hold = d * step
    att, rel, ex, tail = {
        "solo": (0.0048, 0.113, 0.198, 0.66),
        "prism": (0.0021, 0.089, 0.081, 0.23),
        "pad": (0.19, 0.254, 0.42, 0.78),
        "gate": (0.005, 0.030, 0.149, 0.63),
        "wash": (0.052, 0.154, 0.29, 0.64),
    }[role]
    n = min(len(lo), int((hold + 5.3 * rel + 0.014) * sr))
    t = time(n)
    e = env(t, att, hold - 0.009, rel)
    if role == "prism":
        e *= 0.34 + 0.66 * np.exp(-t / 0.096)
    elif role == "solo":
        e *= 0.818 + 0.182 * np.exp(-t / 0.09)
    colour = (br * (tail + (1 - tail) * np.exp(-t / ex)) + 0.014 * np.sin(27 * t))[:, None]
    dark = np.clip(colour * 1.56, 0, 1).astype("f")
    bright = np.clip((colour - 0.395) * 1.75, 0, 1).astype("f")
    voice = lo[:n] + (mid[:n] - lo[:n]) * dark + (hi[:n] - mid[:n]) * bright
    return voice * e[:, None]


buses = {
    k: np.zeros((N, 2), "f") for k in ["low", "grit", "sequence", "harp", "wall", "lead", "answer", "air"]
}
events = []


def put(tag, b, k, x, g, m=None, d=None, pan=0):
    i = Z + b * B + int(k * U)
    assert i >= 0
    n = min(len(x), N - i)
    buses[tag][i : i + n] += spread(x[:n], pan) * g
    events.append((b * 16 + k, tag, m, d, round(g, 3)))


def note(tag, b, k, m, d, g, br=1, role="solo", pan=0):
    # Resolve the suspension with the bowed viola, not seven sixteenths before it.
    if b in (207, 231) and k < 7 and tag in ("wall", "sequence", "answer") and m % 12 == 1:
        if k == 0 and d > 7:
            note(tag, b, 7, m, d - 7, g * 0.974, br, role, pan)
            d = 6.76
        m += 1
    x = render_note(m, b + k + m + (216 <= b < 232), d, br, role)
    put(tag, b, k, x, g, m, d, pan)


@lru_cache(None)
def sub(m, mode):
    dur = [0.084, 0.093, 0.161, 0.198][mode]
    t = time(round((dur + 0.056) * sr))
    h = f(m)
    ph = tau * (t * h + 0.071 * (1 - np.exp(-t / 0.0064)))
    y = np.sin(ph) + 0.24 * np.sin(2 * ph + 0.16) + 0.106 * np.sin(3 * ph + 0.45) * np.exp(-t / 0.076)
    return st(0.525 * np.tanh(1.57 * y) * env(t, 0.003, dur, 0.011))


@lru_cache(None)
def mid(m, token):
    t = time(round(0.198 * sr))
    # Plucked upper bass. The resonant layer slides down from the attack.
    f0 = f(m)
    phase = f0 * t + 0.121 * (1 - np.exp(-t / 0.010))
    wave = (
        st(saw(phase + 0.32, f0 / sr))
        + 0.50 * st(saw(phase * 1.994 + 0.71, f0 * 2 / sr), -0.63)
        + 0.48 * st(saw(phase * 2.011 + 0.23, f0 * 2 / sr), 0.66)
    )
    wave += 0.29 * st(np.sin(tau * 4.0 * phase + 0.22 * np.sin(tau * 8 * phase)))
    wave = filt(wave, 115, "highpass")
    body = filt(wave, 470)
    edge = filt(wave, 3900)
    core = body + (edge - body) * (0.07 + 0.9 * np.exp(-t / 0.021))[:, None]
    growl = filt(wave, [445 + 77 * token, 870 + 99 * token], "bandpass")
    z = core + 0.443 * growl * np.exp(-t / 0.062)[:, None]
    return np.tanh(z * 1.85) * env(t, 0.0016, 0.065, 0.023)[:, None] * 0.32


def engine(b):
    r, ch = chord(b)
    j = b % 8
    if b in [119]:
        return
    hot = 32 <= b <= 61 or 80 <= b <= 111 or 176 <= b <= 207 or 216 <= b <= 239
    amount = np.interp(
        b,
        [16, 20, 24, 31, 32, 60, 63, 80, 108, 112, 119, 176, 208, 216, 232, 240, 248],
        [0.31, 0.52, 0.78, 0.86, 1.0, 1.0, 0.51, 1.04, 1.03, 0.86, 0.19, 1.09, 1.07, 1.10, 1, 0.78, 0.25],
    )
    for beat in range(4):
        if b == 63 and beat >= 2 or b == 247 and beat >= 2:
            continue
        if b % 8 == 7 and beat == 3 and b not in (87, 103, 183, 199, 223):
            continue
        notes = [1, 2, 3] if hot or 24 <= b < 32 or 112 <= b < 116 or 240 <= b < 244 else [2]
        for p in notes:
            k = 4 * beat + p
            if p == 3 and beat in (1, 3) and b % 4 in (1, 3):
                rise = 12
            else:
                rise = 0
            amp = {1: 0.47, 2: 1.0, 3: 0.62}[p] * amount
            mode = 2 if len(notes) == 1 else (1 if p == 2 else 0)
            put("low", b, k, sub(r + rise, mode), amp * (0.7 if rise else 1), r + rise, mode + 1)
            if b >= 20:
                rat = (0.61 if p == 1 else 0.95 if p == 2 else 0.70) * amount
                if j in (3, 7) and k in (7, 11):
                    rat *= 1.14
                put("grit", b, k, mid(r + 12 + rise, beat % 3), rat, r + 12 + rise, 0.78)


def pedal(b, g):
    m = chord(b)[0]
    t = time(round(1.93 * sr))
    x = st((np.sin(tau * f(m) * t) + 0.22 * np.sin(tau * 2 * f(m) * t)) * env(t, 0.117, 1.566, 0.13))
    put("low", b, 0, x, g, m, 15)


def seq(b, g, br, mode):
    _, ch = chord(b)
    # Cross accents on 3+3+2 converse with a descending echo. Octave flip every fourth bar.
    order = [0, 2, 0, 3, 1, 2, 4, 2, 0, 2, 1, 3, 1, 0, 2, 1]
    if b % 4 == 1:
        order[7:] = [3, 1, 2, 1, 4, 2, 1, 3, 1]
    if b % 4 == 3:
        order[8:] = [1, 2, 3, 4, 3, 2, 1, 0]
    if b % 8 in (5, 6):
        order = [1, 0, 2, 3, 1, 2, 4, 2, 1, 2, 3, 4, 2, 1, 0, 2]
    for k, ix in enumerate(order):
        accents = k in (0, 3, 6, 8, 11, 14)
        if mode == 0 and not accents:
            continue
        if mode == 1 and not (accents or k in [2, 5, 10, 13]):
            continue
        if mode == 3 and not k % 2:
            continue
        if b in (63, 247) and k >= 8:
            continue
        m = ch[ix] + (12 if ix <= 1 else 0)
        if k % 8 == 3 and b % 8 >= 4:
            m += 12
        if mode == 3:
            m += 12
        factor = g * (1.10 if accents else 0.61)
        note(
            "sequence",
            b,
            k,
            m,
            1.46 if not mode else 0.785,
            factor,
            br * (1 if accents else 0.82),
            "prism",
            0.58 if k % 4 >= 2 else -0.59,
        )


def voicing(b, g, br, style):
    r, ch = chord(b)
    notes = ch[:4] if plan[b] != "x" else [50, 53, 57, 62]
    if style == "throb":
        for k in (2, 6, 10, 14):
            for i, m in enumerate(notes[:3]):
                note("wall", b, k, m, 1.41, g * 0.37, br, "gate", (-1) ** (i + b) * 0.44)
    else:
        for i, m in enumerate(notes):
            note("wall" if style == "wash" else "harp", b, 0, m, 15.78, g * 0.48, br, style, (-1) ** i * 0.52)


def sing(b, line, g, br, octave, counter=False):
    # Close mono core for the tune and a moving stereo octave behind the lead.
    for k, m, d in line:
        note("lead", b, k, m, d, g, br, "solo", -0.055)
        if octave > 0:
            note("answer", b, k, m - 12, d, octave, 0.88 * br, "solo", 0.18)
            note("answer", b, k, m + 12, d, octave * 0.268, br, "solo", -0.34)
        if counter and k in (0, 4, 8, 10, 12):
            note("answer", b, k, m - 12, 0.78, 0.20, 0.77, "prism", 0.35)


def gates(b):
    r, ch = chord(b)
    for k, d in [(0, 5), (7, 4)]:
        for j, m in enumerate(ch[:5]):
            note("wall", b, k, m + (12 if k and j >= 3 else 0), d, 0.56, 0.94, "gate", (-1) ** j * 0.52)
        t = time(d * U)
        put("low", b, k, st(np.sin(tau * f(r) * t) * env(t, 0.004, t[-1], 0.02)), 0.37, r, d)
    for k, m in [(12, ch[3] + 12), (14, ch[2] + 12)]:
        note("lead", b, k, m, 1.27, 0.77, 0.91, "prism")


def rolling_up(b):
    r, ch = chord(b)
    if b in (79, 175, 215):
        for k in [0, 3, 6] if b == 175 else [0]:
            for j, m in enumerate([45, 52, 61, 69, 76]):
                note("wall", b, k, m, 1.69, 0.57, 1, "gate", (-1) ** j * 0.45)
        return
    idx = b - 76 if b < 80 else b - 172 if b < 176 else b - 212
    voicing(b, 0.72 - 0.09 * idx, 0.55 + 0.18 * idx, "wash")
    points = range(0, 16, 4 if idx == 0 and b < 80 else 2 if idx <= 1 else 1)
    if b == 173:
        points = list(range(0, 8, 2)) + list(range(8, 16))
    if b == 212:
        points = [0, 4, 7, 10, 12, 14]
    if b == 213:
        points = [0, 2, 4, 6, 8, 9, 10, 12, 13, 14, 15]
    up = [62, 64, 65, 67, 69, 70, 72, 74, 76, 77, 79, 81, 82, 84, 86, 88, 89, 91, 93]
    for n, k in enumerate(points):
        ix = n + idx * 3
        if b in (78, 174, 214):
            ix = 4 + (n % 8) + 4 * (n // 8)
        m = up[ix]
        note("lead", b, k, m, 1.3 if idx == 0 else 0.845, 0.87, 0.57 + 0.16 * idx, "prism", (-1) ** k * 0.48)
        if k % 2 == 0:
            note("answer", b, k, m - 12, 1.46, 0.58, 0.63, "prism", 0.24)


def paint(b):
    j = b % 8
    if 16 <= b < 64 or 80 <= b < 119 or 176 <= b < 208 or 216 <= b < 248:
        engine(b)
    if b < 16:
        if b in (0, 4, 8, 10, 12, 14):
            pedal(b, 0.078)
        voicing(b, 0.31 + 0.014 * b, 0.16 + 0.011 * b, "pad")
        if b >= 12:
            seq(b, (b - 11) * 0.079, 0.17, 0)
    elif b < 32:
        seq(b, 0.59 if b < 24 else 0.71, 0.25 + (b - 16) * 0.038, 0 if b < 24 else 1)
        voicing(b, 0.41, 0.27, "pad")
    elif b < 48:
        seq(b, 0.77, 0.66 + 0.19 * np.sin((b - 32) * 0.39), 2)
        voicing(b, 0.49, 0.46, "wash")
        if b >= 40:
            voicing(b, 0.62, 0.56, "throb")
    elif b < 64:
        seq(b, 0.64 if b < 56 else 0.54, 0.78, 2)
        voicing(b, 0.59, 0.47, "wash")
        if b < 56:
            if j % 2 == 0:
                sing(b, A[j][:4], 0.68, 0.32 + 0.044 * j, 0.18)
            else:
                for k in (3, 7, 11, 14):
                    note("answer", b, k, chord(b)[1][3] + 12, 1.55, 0.43, 0.66, "prism", 0.43)
        else:
            sing(b, A[j], 0.617, 0.64, 0.222)
    elif b < 72:
        voicing(b, 0.47, 0.26, "pad")
        if j in (0, 2, 5):
            pedal(b, 0.087)
    elif gated(b):
        gates(b)
    elif rolling(b) or b in (79, 175, 215):
        rolling_up(b)
    elif 80 <= b < 112:
        thin = b < 88
        seq(b, 0.70 if thin else 0.59, 0.88, 2)
        voicing(b, 0.64 if thin else 0.79, 0.52 if thin else 0.69, "wash")
        if not thin:
            voicing(b, 0.75, 0.78, "throb")
        if 96 <= b < 104:
            sing(b, H[j], 0.68, 0.72, 0.41)
        else:
            line = A[j] if b != 107 else [(0, 76, 5.7), (6, 74, 3.5), (10, 72, 5.4)]
            sing(b, line, 0.74 if thin else 0.792, 0.54 + (b - 80) / 79, 0.48 if thin else 0.41, True)
    elif 112 <= b < 120:
        if j < 7:
            seq(b, 0.54 - 0.04 * j, 0.54 - 0.049 * j, 1 if j < 4 else 0)
        voicing(b, 0.63 - 0.055 * j, 0.22, "pad")
    elif 120 <= b < 144:
        if b >= 128:
            voicing(b, 0.27 + 0.023 * (b - 128), 0.18 + 0.018 * (b - 128), "pad")
        if b in (128, 132, 136, 138, 140, 142):
            pedal(b, 0.068)
    elif 144 <= b < 152:
        voicing(b, 0.58 + 0.023 * j, 0.33 + 0.028 * j, "pad")
        if j >= 4:
            seq(b, 0.155 + 0.044 * (j - 4), 0.29, 0)
    elif 152 <= b < 168:
        u = (b - 152) / 15
        voicing(b, 0.80 + 0.16 * u, 0.50 + 0.422 * u, "wash")
        pedal(b, 0.148 * (1 - 0.59 * u))
        if b >= 156:
            seq(b, 0.32 + 0.255 * u, 0.27 + 0.55 * u, 0 if b < 160 else 1 if b < 164 else 2)
        sing(b, refrain(b), 0.674 + 0.19 * u, 0.42 + 0.56 * u, 0.286 + 0.22 * u)
    elif 176 <= b < 208 or 216 <= b < 232:
        peak = b >= 216
        fb = peak or b >= 192
        voicing(b, 0.884 if not peak else 0.986, 0.86 if not peak else 1.0, "wash")
        voicing(b, 0.79 if not peak else 0.92, 0.981, "throb")
        seq(b, 0.59 if b < 184 else 0.615, 0.77 if b < 184 else 0.996, 2 if b < 192 or peak else 3)
        line = refrain(b)
        sing(
            b,
            line,
            (0.92 if j < 4 else 0.876) if peak else 0.872,
            (0.92 + 0.055 * np.sin(b * 1.2)) if peak else (1.0 if fb else 0.948),
            0.54 if fb else 0.42,
            fb,
        )
        if fb:
            # Quiet contrary line from an octave below, stretched over the chord.
            base = chord(b)[1]
            lo, hi = base[1], base[3]
            for k, m, d in [(0, lo, 6.6), (7, hi, 4.55), (12, base[2], 3.7)]:
                note("answer", b, k, m, d, 0.448, 0.728, "solo", -0.42)
        if peak:
            # High plucked reply emerges between the sustained notes.
            for k, m in zip([2, 6, 10, 13], [chord(b)[1][i] + 12 for i in (2, 3, 4, 3)]):
                note("harp", b, k, m, 1.13, 0.66, 0.953, "prism", 0.57 if k in (2, 10) else -0.57)
    elif 208 <= b < 212:
        voicing(b, 0.32, 0.21, "pad")
    elif 232 <= b < 248:
        seq(b, 0.74 - 0.027 * (b - 232), 0.72 - 0.036 * (b - 232), 2 if b < 240 else 0)
        voicing(b, 0.52, 0.35, "pad")
        if b < 236:
            voicing(b, 0.69, 0.57, "throb")
    elif 248 <= b < 256:
        if b < 255:
            voicing(b, 0.29 - 0.025 * j, 0.172, "pad")
        if b == 255:
            pedal(b, 0.081)


if __name__ == "__main__":
    for b in range(256):
        paint(b)
        if b % 32 == 0:
            print("bar", b, flush=True)
    for tag, y in buses.items():
        if tag != "air":
            wavfile.write(tag + ".wav", sr, y)
    Path("pattern.json").write_text(json.dumps(events))
