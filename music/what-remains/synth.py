"""Pulse instruments. Complement the free-running harmonic parts in performance.py.
A two-course string, a dark pick, a sustained sub and short rhythmic chord pushes."""

import json
from functools import lru_cache
from pathlib import Path

import numpy as np
from scipy import signal
from scipy.io import wavfile

from piece import B, N, U, Z, beats, chord, gate, motto, sr, tune

pi = np.pi
tau = 2 * pi
step = U / sr
rng = np.random.default_rng(498)


def f(m):
    return 440 * 2 ** ((m - 69) / 12)


def rms(x):
    return np.sqrt(np.mean(x * x) + 1e-14)


def norm(x, target_level=0.21):
    return np.float32(x * (target_level / rms(x)))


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


buses = {k: np.zeros((N, 2), "f") for k in ["low", "grit", "sequence", "wall", "call", "answer"]}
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


def roll(b, hot):
    # G1 drum body and a longer bass answer. Midrange chops are independent of the sub.
    r, _ = chord(b)
    vol = np.interp(
        b,
        [16, 23, 31, 50, 61, 63, 72, 95, 96, 103, 152, 207, 208, 215],
        [0.26, 0.64, 0.981, 1, 0.95, 0.61, 1.06, 1.083, 0.857, 0.32, 1.12, 1.1, 0.85, 0.23],
    )
    for q in range(4):
        if b in (63, 102, 215) and q >= 2 or (b in (31, 47, 79, 95, 167, 183, 207) and q == 3):
            continue
        # Offbeat main weight, with anticipations in the odd beats.
        start = 4 * q
        if hot and (q % 2 == 1 or b % 8 >= 4):
            put("low", b, start + 1, sub(r, 0), vol * 0.393, r, 0.78)
        put("low", b, start + 2, sub(r, 2 if hot else 3), vol, r, 1.58)
        for k in [1, 2, 3] if hot else [2]:
            p = r + 12
            if hot and q in (1, 3) and k == 3:
                p += 12 if q == 3 else 7
            put("grit", b, start + k, mid(p, (b + q) % 3), vol * ({1: 0.62, 2: 0.842, 3: 0.65}[k]), p, 0.79)


@lru_cache(None)
def wire(m, idx):
    # Non-stationary resonant pluck with a pitched filter sweep over a saw.
    t = time(round(0.42 * sr))
    hz = f(m)
    ph = hz * t + 0.042 * (1 - np.exp(-t / 0.0018))
    w = np.zeros_like(t)
    a = tau * ph
    pk = 1.9 + (3 + idx * 2.74) * np.exp(-t / 0.049)
    for n in range(1, min(21, round(12500 / hz))):
        res = 0.85 * np.exp(-(((n - pk) / 1.42) ** 2))
        w += np.sin(a * n - 0.32 / n) * ((1 / n) ** 0.86 + res) * (1 / (1 + (n / (pk * 1.6)) ** 2))
    e = env(t, 0.0029, 0.076, 0.061) * (0.54 + 0.46 * np.exp(-t / 0.03))
    return st(np.tanh(w * 0.95) * e * 0.42)


def glass(b, g, br, dense=False):
    r, ch = chord(b)
    motif = motto(b)
    picks = (
        [1, 0, 1, 3, 0, 1, 4, 2, 1, 3, 2, 1, 2, 0, 3, 2]
        if not b % 2
        else [2, 1, 0, 1, 3, 0, 2, 4, 2, 1, 3, 4, 1, 0, 2, 1]
    )
    for k in range(16):
        hard = k in motif
        if not dense and not hard:
            continue
        if b in (63, 102, 215) and k >= 8:
            continue
        idx = picks[k]
        m = ch[idx] + (12 if idx < 2 else 0)
        if b % 8 == 7 and k >= 8:
            m = ch[3 - (k - 8) // 2] + 12
        if b % 4 == 3 and k in (6, 12):
            m = ch[-1] + 12
        if 152 <= b < 208 and k in (3, 6, 11, 14):
            m += 12
        if hard:
            note("sequence", b, k, m, 1.12 if dense else 1.77, g, br, "prism", (-1) ** (k // 2) * 0.56)
        if dense or b < 32:
            p = ch[0] + (12 if k % 4 == 3 else 0) if not hard else m - 12
            put(
                "grit",
                b,
                k,
                wire(p, int(np.clip(round(br * 3.22) + int(hard) - 1, 0, 4))),
                g * (0.73 if hard else 0.412),
                p,
                0.77,
                0.245 * (-1) ** k,
            )


def choir(b, level, wide):
    r, ch = chord(b)
    # The legato voices are already sounding. Bow short chords against them, accent
    # the gaps between the solo notes, leaving the top register for violin and piano.
    starts = [2, 6, 10, 14] if b % 4 in (0, 1) else [2, 5, 8, 11, 14]
    if not wide:
        starts = [2, 6, 10, 14]
    for k in starts:
        for i, m in enumerate(ch[:3]):
            gain = (0.396 if k in (2, 10, 11) else 0.302) * level
            note(
                "wall",
                b,
                k,
                m + (12 if wide and i == 1 else 0),
                1.77,
                gain,
                0.88 if wide else 0.55,
                "gate",
                0.62 * (-1) ** i,
            )


def impacts(b):
    r, ch = chord(b)
    for k, d in [(0, 4), (6, 4), (12, 2)]:
        for i, m in enumerate(ch[:5]):
            note("wall", b, k, m + (12 if k == 6 and i == 3 else 0), d, 0.55, 0.93, "gate", (-1) ** i * 0.47)
        note(
            "call",
            b,
            k,
            ([75, 74, 72] if b < 66 else [74, 72 if b == 66 else 71, 67])[k // 6],
            d,
            0.66,
            0.899,
            "gate",
        )
        t = time(d * U)
        put("low", b, k, st(np.sin(tau * f(r) * t) * env(t, 0.004, t[-1], 0.02)), 0.33, r, d)


def march(b):
    r, ch = chord(b)
    for n, k in enumerate(beats(b)):
        if b == 71 or b == 150:
            for i, m in enumerate(ch):
                note("wall", b, k, m, 2 if b == 71 else 8, 0.575, 0.95, "gate", (-1) ** i * 0.58)
        else:
            scale = [55, 56, 60, 62, 63, 65, 67, 68, 70, 72, 74, 75, 77, 79, 80, 82, 84, 86]
            j = k // 2 if b in (68, 69, 190) else 5 + n % 8 + (4 if n > 7 else 0)
            m = scale[min(17, j + (3 if b in [69, 190] else 0))]
            note("sequence", b, k, m, 1.3 if b in (68, 69) else 0.818, 0.74, 1, "prism", (-1) ** (n + 1) * 0.352)


def riffs(b):
    # Minor-second figure on the faint offbeats later forms the release before the adagio.
    r, ch = chord(b)
    if b < 48:
        ks = [0, 6, 14] if b % 2 == 0 else [6, 12]
    else:
        ks = [0, 3, 6, 9, 12, 14] if not b % 2 else [2, 6, 8, 11, 14]
    for i, k in enumerate(ks):
        m = ch[[1, 3, 1, 2, 0, 3][i]] + 12
        if b % 2 and i in (1, 2):
            m -= 12
        if b in (63,) and k >= 8:
            continue
        emphasis = 1.4 if b >= 72 and k in (0, 6) else 0.886
        note("answer", b, k, m, 2.5 if b < 48 else 1.26, 0.645 * emphasis, 0.91, "gate", (-1) ** i * 0.355)


def response(t, m, d):
    # A high, picked answer, first heard at the second pass of the chorus.
    b = t // 16
    if not (152 <= b < 184 or 192 <= b < 208):
        return
    for u in range(t, t + d):
        if u % 4 == 2 or (b >= 192 and u % 8 in (1, 7)):
            note(
                "answer",
                u // 16,
                u % 16,
                m if u % 8 == 2 else m - 12,
                1.28 if u % 2 == 0 else 0.82,
                0.47 if b >= 192 else 0.35,
                0.837,
                "prism",
                (-1) ** (u // 4) * 0.49,
            )


def paint(b):
    j = b % 8
    if 16 <= b < 32:
        if b >= 20:
            roll(b, False)
        glass(b, 0.32 + 0.032 * (b - 16), 0.19 + 0.04 * (b - 16))
    elif 32 <= b < 64:
        roll(b, True)
        light = 0.56 + 0.28 * np.sin((b - 34) * 0.253) + 0.118 * np.sin(b * 1.04)
        glass(b, 0.76, light, True)
        if b >= 40:
            riffs(b)
        if b >= 48:
            choir(b, 0.518 + 0.147 * np.sin(b * 0.52), False)
    elif gate(b):
        impacts(b)
    elif 68 <= b < 72:
        march(b)
    elif 72 <= b < 96:
        roll(b, True)
        choir(b, 0.763 + 0.033 * j, b >= 88)
        glass(b, 0.812 if b < 80 else 0.722, 0.798 if b < 88 else 0.975, True)
        if b < 88:
            riffs(b)
    elif 96 <= b < 103:
        roll(b, b < 100)
        glass(b, 0.604 - 0.068 * j, 0.607 - 0.061 * j, b < 100)
    elif 146 <= b < 150:
        glass(b, 0.305 + 0.046 * j, 0.482 + 0.042 * j, b >= 148)
    elif b == 150:
        march(b)
    elif 152 <= b < 184 or 192 <= b < 208:
        roll(b, True)
        choir(b, 1.123 if b >= 192 else 0.987, b >= 160)
        glass(b, 0.56 if b < 168 else 0.632, 0.951, True)
        if b >= 168:
            r, ch = chord(b)
            for n, k in enumerate([0, 6, 10]):
                note("answer", b, k, ch[1 + n], (5.84, 3.77, 5.7)[n], 0.387, 0.735, "gate", 0.34)
    elif b in (190, 191):
        march(b)
    elif 208 <= b < 216:
        roll(b, False)
        glass(b, 0.69 - 0.069 * j, 0.671 - 0.074 * j, b < 212)


for b in range(224):
    paint(b)
for event in tune:
    response(*event)
for tag, x in buses.items():
    wavfile.write(tag + ".wav", sr, x)
    print(tag, round(20 * np.log10(rms(x)), 2), round(abs(x).max(), 2))
Path("pattern.json").write_text(json.dumps(events))
