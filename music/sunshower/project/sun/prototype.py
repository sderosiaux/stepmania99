"""Sunshower. 140 bpm. A celesta hook, two gates, then the same hook above a pumping saw choir."""

import json
from math import pi
from pathlib import Path

import numpy as np
from scipy.io.wavfile import write
from scipy.signal import butter, sosfilt

from themes import hook as motifs

rng = np.random.default_rng(5273)
sr = 44100
u = 4725
zero = 4 * u
dt = u / sr
N = zero + 16 * 16 * u + 3 * sr
sin = np.sin
tau = pi * 2


def time(d):
    return np.arange(round(d * sr)) / sr


def filt(y, cut, kind="lowpass", order=2):
    return sosfilt(butter(order, cut, fs=sr, btype=kind, output="sos"), y, axis=0)


def stereo(y, p=0):
    return y[:, None] * np.sqrt([1 - p, 1 + p])


def hz(m):
    return 440.0 * 2.0 ** ((m - 69) / 12)


def env(t, d, a=0.006, r=0.07):
    return np.minimum(1, t / a) * np.exp(-np.maximum(t - d, 0) / r) * np.minimum(1, (t[-1] - t) / 0.008)


def noise(t, cut):
    return filt(rng.normal(size=t.size), cut, "highpass")


buses = {b: np.zeros((N, 2), float) for b in ("kick", "kit", "bass", "pads", "theme", "chime")}
events = []


def put(b, at, y, note=None, length=None):
    i = zero + round(at * u)
    if y.ndim == 1:
        y = stereo(y)
    k = min(len(y), N - i)
    buses[b][i : i + k] += y[:k]
    events.append(dict(tick=at, sec=i / sr, part=b, note=note, duration_ticks=length))


# Reproduce the sketch rhythm to key the pads and keep the oscillator
# phases from the same random sequence. The full mix has a separate kit.
def kick(at, g=1.0):
    t = time(0.396)
    # pitch envelope and a short hammer transient
    ph = tau * (47.3 * t + 2.90 * (1 - np.exp(-t / 0.024)) + 0.96 * (1 - np.exp(-t / 0.0031)))
    out = (
        np.tanh(1.85 * sin(ph))
        * np.exp(-t / 0.166)
        * np.minimum(1, t / 0.00055)
        * np.clip((0.375 - t) / 0.055, 0, 1)
    )
    out += 0.15 * noise(t, 2900) * np.exp(-t / 0.004) + 0.17 * sin(2 * ph) * np.exp(-t / 0.034)
    put("kick", at, g * out, "kick")


def snare(at, g=1, roll=False):
    t = time(0.29)
    body = sin(tau * (194 * t + 1.25 * (1 - np.exp(-t / 0.016)))) * np.exp(-t / 0.052)
    x = filt(rng.normal(size=t.size), [870, 11200], "bandpass")
    burst = np.zeros_like(t)
    for delay, k in ((0, 1.0), (0.007, 0.76), (0.016, 0.7), (0.024, 0.5)):
        burst += k * np.exp(-np.maximum(t - delay, 0) / (0.005 if delay < 0.023 else 0.058)) * (t >= delay)
    y = 0.40 * body + burst * x * 0.53 + 0.075 * noise(t, 4400) * np.exp(-t / 0.043)
    if roll:
        y = 0.55 * body + x * 0.43 * np.exp(-t / 0.029)
    put("kit", at, g * np.tanh(y * 1.54) * env(t, 0.25, 0.00035, 0.01), "snare")


def hat(at, g, op=False, p=0):
    d = 0.214 if op else 0.069
    t = time(d)
    z = noise(t, 7100) + 0.16 * sin(2 * pi * t * 9010 + 2 * sin(2 * pi * t * 1373))
    y = (z + 0.38 * noise(t, 4600)) * np.exp(-t / (d * 0.32)) * env(t, d * 0.86, 0.0007, 0.004)
    put("kit", at, g * stereo(y, p), "open" if op else "tick")


def sub(at, m, g=0.57):
    t = time(0.112)
    f = hz(m)
    ph = tau * (f * t + 0.042 * (1 - np.exp(-t / 0.004)))
    # sub and a short, brighter bass pick
    saw = 2 * ((f * t + 0.52) % 1) - 1
    y = (
        0.79 * sin(ph)
        + 0.33 * sin(2 * ph) * np.exp(-t / 0.106)
        + 0.19 * sin(3 * ph) * np.exp(-t / 0.052)
        + 0.34 * filt(saw, 620) * np.exp(-t / 0.069)
    )
    put("bass", at, g * np.tanh(1.32 * y) * env(t, 0.074, 0.003, 0.012), "bass " + str(m), 0.84)


def cloud(t, m, num, width, fixed=False):
    v = np.zeros((len(t), 2))
    f = hz(m)
    for j in range(num):
        pan = 0 if j == 0 else (-1 if j % 2 else 1) * ((j + 1) // 2) / (num // 2) * 0.84
        drift = pan * width + rng.uniform(-0.0011, 0.0011)
        phase = (f * (1 + drift) * t + rng.random() + 0.016 * sin(tau * (rng.uniform(3, 5)) * t)) % 1
        v += stereo(phase * 2 - 1, pan)
    return v / np.sqrt(num)


def harmony(at, ch, d, g, gate=False):
    t = time(dt * d + (0.055 if gate else 0.47))
    v = sum(cloud(t, m, 5, 0.012) for m in ch) / np.sqrt(len(ch))
    col = filt(v, 4100 if gate else 2050)
    body = filt(v, 890 if gate else 640)
    tone = body + (col - body) * (0.31 + 0.65 * np.exp(-t / 0.18))[:, None]
    e = env(t, dt * d - 0.012, 0.005 if gate else 0.054, 0.015 if gate else 0.113)
    put("pads", at, g * tone * e[:, None], list(ch), d)


def bell(at, m, d, g, p=0.0):
    t = time(d * dt + 0.44)
    ph = tau * hz(m) * t
    y = (
        sin(ph + 1.42 * sin(2.002 * ph) * np.exp(-t / 0.054))
        + 0.37 * sin(2.01 * ph) * np.exp(-t / 0.084)
        + 0.18 * sin(4.06 * ph) * np.exp(-t / 0.042)
    )
    y += 0.28 * sin(ph * 1.005 + 0.2) + 0.22 * sin(ph * 0.5)
    y *= env(t, d * dt - 0.008, 0.0025, 0.095) * (0.30 + 0.72 * np.exp(-t / 0.129))
    put("chime", at, g * stereo(y, p), m, d)


def lead(at, m, d, g, bright):
    t = time(d * dt + 0.17)
    v = cloud(t, m, 7, 0.014) + 0.44 * cloud(t, m - 12, 5, 0.011)
    f = hz(m)
    body = filt(v, 1280)
    edge = filt(v, 6900 if bright else 3800) - body
    tone = body + edge * (0.29 + 0.71 * np.exp(-t / 0.089))[:, None]
    tone += stereo(0.52 * sin(tau * f * t + 0.09 * sin(t * 32)) + 0.18 * sin(tau * f * t * 2))
    out = np.tanh(tone * 1.08) * env(t, d * dt - 0.014, 0.0042, 0.03)[:, None]
    put("theme", at, g * out, m, d)


# Dmaj9 - E6 - F#m9 - C#m7. The high A is the crest of the opening call.
chords = [[50, 57, 61, 64, 69], [52, 59, 64, 68, 73], [54, 61, 64, 69, 73], [49, 56, 59, 64, 68]]
bassnotes = [38, 40, 30, 37]
for b in list(range(8)) + list(range(12, 16)):
    a = b * 16
    j = b % 4
    full = b >= 4
    ch = chords[j]
    harmony(a, ch, 15.8 if j != 3 else 13.7, 0.27 if full else 0.30)
    if not full:
        t = time(1.83)
        put("pads", a, 0.226 * sin(tau * hz(bassnotes[j]) * t) * env(t, 1.54, 0.053, 0.118), "pedal", 15)
    tune = motifs[j]
    if b in (7, 15):
        tune = tune[:3] + (
            [(10, 71, 1.5), (12, 73, 1.7)]
            if b == 7
            else [(10, 71, 1.5), (12, 73, 0.88), (13, 76, 0.88), (14, 80, 0.87), (15, 76, 0.88)]
        )
    for k, m, d in tune:
        bell(a + k, m, d, 0.20 if full else 0.336, p=0.19 if k in (3, 10, 14) else -0.10)
        if full:
            lead(a + k, m, d, 0.36 if b < 8 else 0.46, b >= 12)
    if not full:
        if b >= 2:
            kick(a, 0.65)
            for k in [2, 6, 10, 14]:
                hat(a + k, 0.052, False, 0.46)
        if b == 3:
            for k in [8, 10, 12, 13, 14, 15]:
                snare(a + k, 0.28 + (k - 8) * 0.063, True)
        continue
    for k in range(0, 16, 4):
        if b == 7 and k >= 12:
            continue
        kick(a + k)
        if k in (4, 12):
            snare(a + k, 0.76)
        hat(a + k + 2, 0.145, True, 0.22)
        for offs, g in [(1, 0.30), (2, 0.62), (3, 0.37)]:
            if b == 15 and k == 12 and offs >= 3:
                continue
            sub(a + k + offs, bassnotes[j] + (12 if offs == 3 and k in [4, 12] else 0), g)
        if b >= 12:
            hat(a + k + 1, 0.065, False, -0.52)
            hat(a + k + 3, 0.081, False, 0.6)
            # A glass response is only present on the return of the hook.
            bell(a + k + 1, [69, 71, 73, 68][j], 0.78, 0.16, -0.66)
            bell(a + k + 3, [73, 76, 76, 71][j], 0.80, 0.14, 0.62)
    if b in (5, 13):
        for k in [13, 14, 15]:
            snare(a + k, 0.42 + 0.084 * (k - 13), True)
# Stop-time chords. The gate closes in the mix just as the held pair releases.
for b in (8, 9, 10):
    a = b * 16
    j = b - 8
    for k, d, m in [(0, 4, 73), (6, 5, [78, 76, 81][j])]:
        harmony(a + k, chords[j], d, 0.54, True)
        lead(a + k, m, d, 0.32, False)
        bell(a + k, m, d, 0.23)
        kick(a + k, 0.67)
    for k, m in [(12, [81, 76, 81][j]), (14, [80, 73, 80][j])]:
        bell(a + k, m, 1.55, 0.37, 0.33)
    if b == 10:
        for k in [8, 10, 12, 14]:
            snare(a + k, 0.30 + 0.04 * (k - 8), True)
a = 11 * 16
harmony(a, chords[1], 13, 0.35)
for k, m in zip([0, 2, 4, 6, 8, 9, 10, 11, 12, 13], [71, 73, 76, 78, 80, 81, 83, 85, 88, 90]):
    snare(a + k, 0.57 + 0.029 * k, True)
    bell(a + k, m, 1 if k >= 8 else 1.5, 0.268)
duck = np.ones(N)
for ev in events:
    if ev["part"] != "kick":
        continue
    i = round(ev["sec"] * sr)
    t = time(0.26)
    duck[i : i + len(t)] = np.minimum(duck[i : i + len(t)], 1 - 0.73 * np.exp(-((t / 0.123) ** 2)))
buses["bass"] *= np.maximum(0.5, duck[:, None])
buses["pads"] *= duck[:, None]
buses["theme"] *= 0.68 + 0.32 * duck[:, None]
buses["pads"] *= 0.87
buses["chime"] *= 0.66
buses["theme"] *= 0.87
Path("events.json").write_text(
    json.dumps(sorted((e for e in events if e["part"] == "chime"), key=lambda e: e["tick"]))
)
for b in ("pads", "bass", "chime", "theme"):
    v = buses[b]
    print(b, "rms dB", round(10 * np.log10(np.mean(v**2)), 2))
    write(b + ".wav", sr, v.astype("float32"))
