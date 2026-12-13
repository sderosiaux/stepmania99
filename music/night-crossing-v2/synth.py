"""Pulse instruments. Complement the free-running harmonic parts in performance.py.
A two-course string, a dark pick, a sustained sub and short rhythmic chord pushes."""

from piece import A, B, H, N, U, Z, chord, gated, refrain, rolling, sr
import numpy as np
import json
from scipy import signal
from scipy.io import wavfile
from pathlib import Path
from functools import lru_cache

pi = np.pi
tau = 2 * pi
step = U / sr
rng = np.random.default_rng(498)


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
def courses(m, token):
    # Simulate the sympathetic second string of a plucked instrument. The excitation point
    # and the moving bridge give each course distinct attack notches and decay.
    rr = np.random.default_rng(25921 + 139 * m + token)
    t = time(round(sr * 0.93))
    y = np.zeros((len(t), 2), "f")
    tap = y.copy()
    for j, (c, loc) in enumerate([(0.0, -0.35), (rr.uniform(2.5, 6.2), 0.451)]):
        hz = f(m) * 2 ** (c / 1200)
        ph = tau * hz * (t + 0.000096 * (1 - np.exp(-t / 0.031)))
        strike = rr.uniform(0.143, 0.273)
        for n in range(1, min(23, 1 + int(13700 / hz))):
            pick = np.sin(n * pi * strike) * np.sin(n * pi * 0.389)
            decay = 1 / (4.27 + 0.37 * n + 0.055 * n * n + 0.001 * hz)
            wt = (pick / n**1.08) * np.exp(-t / decay)
            tone = np.sin(n * ph * np.sqrt(1 + 0.000061 * n * n) + rr.uniform(-0.314, 0.314))
            z = st(wt * tone, loc)
            y += z
            if n > 3:
                tap += z
    rasp = filt(rr.normal(size=(len(t), 2)), [1800, 8500], "bandpass")
    y += rasp * (0.136 * np.exp(-t / 0.0089))[:, None]
    z = env(t, 0.0019, 0.673, 0.037)[:, None]
    scale = 0.264 / rms(y[: int(sr * 0.153)])
    return y * z * scale, tap * z * scale


@lru_cache(None)
def chord_voice(m, token):
    t = time(round(sr * 1.65))
    hz = f(m)
    rr = np.random.default_rng(m + token * 1172)
    x = np.zeros((len(t), 2), "f")
    for k, (c, p) in enumerate([(0, 0), (-6.1, -0.72), (6.9, 0.77), (-14, 0.21), (14.4, -0.32)]):
        ph = hz * t * 2 ** (c / 1200) + rr.random() + 0.023 * np.sin(t * (5.1 + k * 1.32) + k)
        y = saw(ph, hz / sr) + 0.44 * np.sin(tau * ph)
        x += st(y * (0.79 + 0.11 * np.sin(17 * t + k)), p)
    x = norm(np.tanh(x * 0.72), 0.196)
    return filt(x, 750), filt(x, 6290)


def render_note(m, k, d, br, role):
    if role == "prism":
        x, z = courses(m, k)
        blend = 0.11 + br * 0.995
        return (x + z * (blend - 1)) * (0.78 + 0.32 * br)
    a, b = chord_voice(m, k)
    dur = d * step
    t = time(len(a))
    tone = np.minimum(1.0, br * (0.38 + 0.61 * np.exp(-t / 0.147)))[:, None]
    return (a + tone * (b - a)) * env(t, 0.006, dur - 0.004, 0.102 if d < 3 else 0.145)[:, None]


buses = {k: np.zeros((N, 2), "f") for k in ["low", "grit", "sequence", "wall", "lead", "answer", "harp"]}
events = []


def put(tag, b, k, x, g, m=None, d=None, pan=0):
    i = Z + b * B + int(k * U)
    assert i >= 0
    n = min(len(x), N - i)
    buses[tag][i : i + n] += spread(x[:n], pan) * g
    events.append((b * 16 + k, tag, m, d, round(g, 3)))


@lru_cache(None)
def sub(m, mode):
    dur = [0.103, 0.121, 0.182, 0.215][mode]
    t = time(round((dur + 0.121) * sr))
    h = f(m)
    ph = tau * (t * h + 0.071 * (1 - np.exp(-t / 0.0064)))
    y = np.sin(ph) + 0.24 * np.sin(2 * ph + 0.16) + 0.106 * np.sin(3 * ph + 0.45) * np.exp(-t / 0.076)
    return st(0.525 * np.tanh(1.57 * y) * env(t, 0.0037, dur, 0.023))


@lru_cache(None)
def mid(m, token):
    t = time(round(0.318 * sr))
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
    return np.tanh(z * 1.85) * env(t, 0.0026, 0.071, 0.041)[:, None] * 0.32


def note(tag, b, k, m, d, g, br=1, role="gate", pan=0):
    x = render_note(m, (b * 13 + k + m) % 6, d, br, role)
    put(tag, b, k, x, g * (0.953 + 0.061 * np.sin((b * 16 + k) * 0.72 + m)), m, d, pan)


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


def throb(b, g, br):
    pitches = chord(b)[1][:3]
    for k in (2, 6, 10, 14):
        for i, m in enumerate(pitches):
            note("wall", b, k, m, 1.66, g * 0.425, br, "gate", (-1) ** (i + b) * 0.44)


def sing(b, phrase, g, br, octave, counter=False):
    for k, m, d in phrase:
        # The actual long notes render in a single breath in performance.py.
        events.append((b * 16 + k, "lead", m, d, g))
        if counter and k in (0, 4, 8, 10, 12):
            note("answer", b, k, m - 12, 0.78, 0.32, 0.77, "prism", 0.35)
        if octave and b >= 88 and (d >= 3.0 or k in (3, 10)):
            note("harp", b, k, m - 12, 1.535, 0.66 * octave, 0.73 * br, "prism", (-1) ** (b + k) * 0.62)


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
        if b >= 12:
            seq(b, (b - 11) * 0.079, 0.17, 0)
    elif b < 32:
        seq(b, 0.59 if b < 24 else 0.71, 0.25 + (b - 16) * 0.038, 0 if b < 24 else 1)
    elif b < 48:
        seq(b, 0.77, 0.66 + 0.19 * np.sin((b - 32) * 0.39), 2)
        if b >= 40:
            throb(b, 0.62, 0.56)
    elif b < 64:
        seq(b, 0.64 if b < 56 else 0.54, 0.78, 2)
        if b < 56:
            if j % 2 == 0:
                sing(b, A[j][:4], 0.68, 0.32 + 0.044 * j, 0.18)
            else:
                for k in (3, 7, 11, 14):
                    note("answer", b, k, chord(b)[1][3] + 12, 1.55, 0.43, 0.66, "prism", 0.43)
        else:
            sing(b, A[j], 0.617, 0.64, 0.222)
    elif b < 72:
        return
    elif gated(b):
        gates(b)
    elif rolling(b) or b in (79, 175, 215):
        rolling_up(b)
    elif 80 <= b < 112:
        thin = b < 88
        seq(b, 0.70 if thin else 0.59, 0.88, 2)
        if not thin:
            throb(b, 0.75, 0.78)
        if 96 <= b < 104:
            sing(b, H[j], 0.68, 0.72, 0.41)
        else:
            line = A[j] if b != 107 else [(0, 76, 5.7), (6, 74, 3.5), (10, 72, 5.4)]
            sing(b, line, 0.74 if thin else 0.792, 0.54 + (b - 80) / 79, 0.48 if thin else 0.41, True)
    elif 112 <= b < 120:
        if j < 7:
            seq(b, 0.54 - 0.04 * j, 0.54 - 0.049 * j, 1 if j < 4 else 0)
    elif 120 <= b < 144:
        return
    elif 144 <= b < 152:
        if j >= 4:
            seq(b, 0.155 + 0.044 * (j - 4), 0.29, 0)
    elif 152 <= b < 168:
        u = (b - 152) / 15
        if b >= 156:
            seq(b, 0.32 + 0.255 * u, 0.27 + 0.55 * u, 0 if b < 160 else 1 if b < 164 else 2)
        sing(b, refrain(b), 0.674 + 0.19 * u, 0.42 + 0.56 * u, 0.286 + 0.22 * u)
    elif 176 <= b < 208 or 216 <= b < 232:
        peak = b >= 216
        fb = peak or b >= 192
        throb(b, 0.79 if not peak else 0.92, 0.981)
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
                note("answer", b, k, m, d, 0.348, 0.67, "gate", -0.42)
        if peak:
            # High plucked reply emerges between the sustained notes.
            for k, m in zip([2, 6, 10, 13], [chord(b)[1][i] + 12 for i in (2, 3, 4, 3)]):
                note("harp", b, k, m, 1.13, 0.66, 0.953, "prism", 0.57 if k in (2, 10) else -0.57)
    elif 208 <= b < 212:
        return
    elif 232 <= b < 248:
        seq(b, 0.74 - 0.027 * (b - 232), 0.72 - 0.036 * (b - 232), 2 if b < 240 else 0)
        if b < 236:
            throb(b, 0.69, 0.57)
    elif 248 <= b < 256:
        return


if __name__ == "__main__":
    for b in range(256):
        paint(b)
        if b % 32 == 0:
            print("bar", b, flush=True)
    for tag, y in buses.items():
        wavfile.write(tag + ".wav", sr, y)
    Path("pattern.json").write_text(json.dumps(events))
